import { NextRequest, NextResponse } from 'next/server'
import { db, ensureDbReady } from '@/lib/db'
import { sendNewOrderPush, sendDoneOrderPush } from '@/lib/push'
import { broadcastOrderNew, broadcastOrderUpdate } from '@/lib/socket-server-broadcast'

export const runtime = 'nodejs'

function pad2(n: number) {
  return n < 10 ? `0${n}` : `${n}`
}

function todayStr(d = new Date()) {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`
}

const globalForOrderSeq = globalThis as unknown as {
  __orderSeqChain?: Promise<void>
  __orderSeqDay?: string
  __orderSeqNext?: number
}

/**
 * Serialized per-day order code allocator (#01, #02, ...).
 * Prevents duplicate #XX codes under concurrent POS creates and avoids
 * running db.order.count() on every single order creation.
 */
async function allocateOrderCode(day: string): Promise<string> {
  let release!: () => void
  const prev = globalForOrderSeq.__orderSeqChain || Promise.resolve()
  globalForOrderSeq.__orderSeqChain = prev.then(
    () => new Promise<void>((res) => { release = res })
  )
  await prev
  try {
    if (globalForOrderSeq.__orderSeqDay !== day || globalForOrderSeq.__orderSeqNext === undefined) {
      const existing = await db.order.findMany({
        where: { day },
        select: { code: true },
      })
      let maxNum = existing.length
      for (const row of existing) {
        const m = /^#(\d+)$/.exec(row.code)
        if (m) {
          const n = parseInt(m[1], 10)
          if (n > maxNum) maxNum = n
        }
      }
      globalForOrderSeq.__orderSeqDay = day
      globalForOrderSeq.__orderSeqNext = maxNum
    }
    globalForOrderSeq.__orderSeqNext += 1
    return `#${pad2(globalForOrderSeq.__orderSeqNext)}`
  } finally {
    release()
  }
}

async function freeTableIfUnused(orderId: string, tableCode: string | null) {
  if (!tableCode) return
  const otherActive = await db.order.count({
    where: {
      id: { not: orderId },
      tableCode,
      status: { in: ['new', 'notified', 'making', 'done'] },
    },
  })
  if (otherActive === 0) {
    await db.table.updateMany({ where: { code: tableCode }, data: { status: 'free' } })
  }
}

// GET — danh sách đơn (filter theo status comma-separated, day, sort=asc|desc, summary=1)
export async function GET(req: NextRequest) {
  try {
    await ensureDbReady()
    const url = new URL(req.url)
    const status = url.searchParams.get('status')
    const day = url.searchParams.get('day')
    const sort = url.searchParams.get('sort')
    const summary = url.searchParams.get('summary') === '1'
    const where: { status?: string | { in: string[] }; day?: string } = {}
    if (status) {
      const statuses = status.split(',').map((s) => s.trim()).filter(Boolean)
      if (statuses.length > 1) where.status = { in: statuses }
      else if (statuses.length === 1) where.status = statuses[0]
    }
    if (day) where.day = day

    if (summary) {
      const orders = await db.order.findMany({
        where,
        select: {
          id: true,
          code: true,
          status: true,
          total: true,
          customer: true,
          by: true,
          createdAt: true,
        },
        orderBy: { createdAt: sort === 'asc' ? 'asc' : 'desc' },
        take: 500,
      })
      return NextResponse.json({ orders })
    }

    const orders = await db.order.findMany({
      where,
      include: { items: true },
      orderBy: { createdAt: sort === 'asc' ? 'asc' : 'desc' },
      take: 500,
    })
    return NextResponse.json({ orders })
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 500 })
  }
}

// POST — tạo đơn mới hoặc cập nhật trạng thái
export async function POST(req: NextRequest) {
  try {
    await ensureDbReady()
    const body = await req.json()
    const { action } = body

    if (action === 'create') {
      const { customer, type, tableCode, items, by, device, discountCode, note } = body
      if (!items?.length) return NextResponse.json({ error: 'Đơn không có món' }, { status: 400 })

      const day = todayStr()
      const code = await allocateOrderCode(day)

      // validate discount
      let discount = 0
      let usedCode: string | null = null
      const subtotal = items.reduce((s: number, i: any) => s + i.price * i.qty, 0)
      if (discountCode) {
        const d = await db.discount.findFirst({ where: { code: discountCode, active: true } })
        if (d) {
          usedCode = d.code
          if (d.kind === 'percent') discount = Math.round((subtotal * d.value) / 100)
          else discount = Math.min(d.value, subtotal)
        }
      }
      const total = Math.max(0, subtotal - discount)

      const order = await db.order.create({
        data: {
          code,
          day,
          customer: customer || 'Khách lẻ',
          tableCode: tableCode || null,
          type: type || 'stay',
          status: 'notified',
          notifiedAt: new Date(),
          total,
          discount,
          discountCode: usedCode,
          note: note || null,
          by: by || null,
          device: device || null,
          items: {
            create: items.map((i: any) => ({
              menuId: i.menuId || null,
              icon: i.icon,
              name: i.name,
              price: i.price,
              qty: i.qty,
              notes: i.notes?.length ? i.notes.join(', ') : null,
            })),
          },
        },
        include: { items: true },
      })

      // update table status
      if (tableCode) {
        await db.table.updateMany({ where: { code: tableCode }, data: { status: 'occupied' } })
      }

      // SERVER-SIDE BROADCAST immediately so kitchen/pay views update right away.
      try {
        broadcastOrderNew('cafe', {
          ...order,
          items: order.items.map((i: any) => ({
            id: i.id,
            icon: i.icon,
            name: i.name,
            price: i.price,
            qty: i.qty,
            notes: i.notes,
          })),
        })
      } catch (e) {
        console.warn('[orders] server-side broadcast failed:', (e as Error).message)
      }

      // Fire Web Push non-blocking in background (parallel across all devices).
      void sendNewOrderPush({
        id: order.id,
        code: order.code,
        customer: order.customer,
        tableCode: order.tableCode,
        type: order.type,
        items: order.items.map((i: any) => ({ icon: i.icon, name: i.name, qty: i.qty, notes: i.notes })),
      }).catch((e) => {
        console.error('[orders] push send failed:', (e as Error).message)
      })

      return NextResponse.json({ ok: true, order })
    }

    if (action === 'update') {
      const { id, status, payMethod, by, staffId } = body
      if (!id) return NextResponse.json({ error: 'Thiếu id' }, { status: 400 })

      // Atomic guard for paid: prevents concurrent cashiers overwriting paidBy/payMethod/paidAt.
      if (status === 'paid') {
        const claim = await db.order.updateMany({
          where: { id, status: { notIn: ['paid', 'canceled'] } },
          data: {
            status: 'paid',
            payMethod: payMethod || 'cash',
            paidAt: new Date(),
            paidBy: by || null,
          },
        })
        if (claim.count === 0) {
          const current = await db.order.findUnique({ where: { id }, include: { items: true } })
          if (!current) return NextResponse.json({ error: 'Không thấy đơn' }, { status: 404 })
          return NextResponse.json({ ok: true, order: current, alreadyPaid: true })
        }
        const updated = await db.order.findUnique({ where: { id }, include: { items: true } })
        if (!updated) return NextResponse.json({ error: 'Không thấy đơn' }, { status: 404 })
        await freeTableIfUnused(id, updated.tableCode)
        try {
          broadcastOrderUpdate('cafe', updated)
        } catch (e) {
          console.warn('[orders] update broadcast failed:', (e as Error).message)
        }
        return NextResponse.json({ ok: true, order: updated })
      }

      // Atomic guard for done: prevents duplicate done logs/pushes and supports 1-tap quick-finish.
      if (status === 'done') {
        const pre = await db.order.findUnique({
          where: { id },
          select: { id: true, status: true, assignedTo: true },
        })
        if (!pre) return NextResponse.json({ error: 'Không thấy đơn' }, { status: 404 })

        const claim = await db.order.updateMany({
          where: { id, status: { in: ['new', 'notified', 'making'] } },
          data: {
            status: 'done',
            ...(!pre.assignedTo && by ? { assignedTo: by } : {}),
          },
        })
        if (claim.count === 0) {
          const current = await db.order.findUnique({ where: { id }, include: { items: true } })
          if (!current) return NextResponse.json({ error: 'Không thấy đơn' }, { status: 404 })
          return NextResponse.json({ ok: true, order: current, alreadyDone: true })
        }

        const updated = await db.order.findUnique({ where: { id }, include: { items: true } })
        if (!updated) return NextResponse.json({ error: 'Không thấy đơn' }, { status: 404 })

        const logs: Array<{ orderId: string; staffId?: string | null; staffName: string | null; event: string; reason?: string }> = []
        if (!pre.assignedTo && by) {
          logs.push({ orderId: id, staffId: staffId || null, staffName: by, event: 'accepted', reason: 'quick-finish' })
        }
        logs.push({ orderId: id, staffName: updated.assignedTo || null, event: 'done' })
        try {
          await db.notificationLog.createMany({ data: logs })
        } catch (e) {
          console.warn('[orders] done log failed:', (e as Error).message)
        }

        try {
          broadcastOrderUpdate('cafe', updated)
        } catch (e) {
          console.warn('[orders] update broadcast failed:', (e as Error).message)
        }

        void sendDoneOrderPush({
          id: updated.id,
          code: updated.code,
          customer: updated.customer,
          tableCode: updated.tableCode,
          type: updated.type,
          items: updated.items.map((i: any) => ({ icon: i.icon, name: i.name, qty: i.qty, notes: i.notes })),
        }).catch((e) => {
          console.warn('[orders] done push failed:', (e as Error).message)
        })

        return NextResponse.json({ ok: true, order: updated })
      }

      // Other status updates (e.g. canceled)
      const order = await db.order.findUnique({
        where: { id },
        select: { id: true, status: true, tableCode: true },
      })
      if (!order) return NextResponse.json({ error: 'Không thấy đơn' }, { status: 404 })

      const updated = await db.order.update({
        where: { id },
        data: { status: status || order.status },
        include: { items: true },
      })

      if (status === 'canceled') {
        await freeTableIfUnused(id, order.tableCode)
      }

      try {
        broadcastOrderUpdate('cafe', updated)
      } catch (e) {
        console.warn('[orders] update broadcast failed:', (e as Error).message)
      }

      return NextResponse.json({ ok: true, order: updated })
    }

    return NextResponse.json({ error: 'Unknown action' }, { status: 400 })
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 500 })
  }
}
