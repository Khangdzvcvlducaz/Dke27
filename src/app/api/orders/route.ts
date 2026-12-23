import { NextRequest, NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { sendNewOrderPush, sendDoneOrderPush } from '@/lib/push'
import { broadcastOrderNew, broadcastOrderUpdate } from '@/lib/socket-server-broadcast'

export const runtime = 'nodejs'

function pad2(n: number) {
  return n < 10 ? `0${n}` : `${n}`
}

function todayStr(d = new Date()) {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`
}

// GET — danh sách đơn (filter theo status comma-separated, day, sort=asc|desc)
export async function GET(req: NextRequest) {
  try {
    const url = new URL(req.url)
    const status = url.searchParams.get('status')
    const day = url.searchParams.get('day')
    const sort = url.searchParams.get('sort')
    const where: { status?: string | { in: string[] }; day?: string } = {}
    if (status) {
      const statuses = status.split(',').map((s) => s.trim()).filter(Boolean)
      if (statuses.length > 1) where.status = { in: statuses }
      else if (statuses.length === 1) where.status = statuses[0]
    }
    if (day) where.day = day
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
    const body = await req.json()
    const { action } = body

    if (action === 'create') {
      const { customer, type, tableCode, items, by, device, discountCode, note } = body
      if (!items?.length) return NextResponse.json({ error: 'Đơn không có món' }, { status: 400 })

      const day = todayStr()
      const dayCount = await db.order.count({ where: { day } })
      const code = `#${pad2(dayCount + 1)}`

      // validate discount
      let discount = 0
      let usedCode: string | null = null
      if (discountCode) {
        const d = await db.discount.findFirst({ where: { code: discountCode, active: true } })
        if (d) {
          usedCode = d.code
          const subtotal = items.reduce((s: number, i: any) => s + i.price * i.qty, 0)
          if (d.kind === 'percent') discount = Math.round((subtotal * d.value) / 100)
          else discount = Math.min(d.value, subtotal)
        }
      }

      const subtotal = items.reduce((s: number, i: any) => s + i.price * i.qty, 0)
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

      // Fire Web Push non-blocking in background (parallel across all devices)
      // so POS returns in <200ms instead of stalling on push gateway latency.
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
      const order = await db.order.findUnique({ where: { id }, include: { items: true } })
      if (!order) return NextResponse.json({ error: 'Không thấy đơn' }, { status: 404 })

      const data: { status: string; payMethod?: string | null; paidAt?: Date; paidBy?: string | null; assignedTo?: string | null } = {
        status: status || order.status,
      }
      if (status === 'paid') {
        data.payMethod = payMethod || 'cash'
        data.paidAt = new Date()
        data.paidBy = by || null
      }
      if (status === 'done' && !order.assignedTo && by) {
        data.assignedTo = by
      }
      const updated = await db.order.update({ where: { id }, data, include: { items: true } })

      // Free up table only when no other active orders remain on it.
      if ((status === 'paid' || status === 'canceled') && order.tableCode) {
        const otherActive = await db.order.count({
          where: {
            id: { not: id },
            tableCode: order.tableCode,
            status: { in: ['new', 'notified', 'making', 'done'] },
          },
        })
        if (otherActive === 0) {
          await db.table.updateMany({ where: { code: order.tableCode }, data: { status: 'free' } })
        }
      }

      // SERVER-SIDE BROADCAST for order updates (status change to making/done/paid/canceled).
      try {
        broadcastOrderUpdate('cafe', updated)
      } catch (e) {
        console.warn('[orders] update broadcast failed:', (e as Error).message)
      }

      // If the order just became 'done', log events and fire Web Push non-blocking.
      if (status === 'done' && order.status !== 'done') {
        if (!order.assignedTo && by) {
          try {
            await db.notificationLog.create({
              data: { orderId: id, staffId: staffId || null, staffName: by, event: 'accepted', reason: 'quick-finish' },
            })
          } catch (e) {
            console.warn('[orders] quick-finish accepted log failed:', (e as Error).message)
          }
        }
        try {
          await db.notificationLog.create({
            data: { orderId: id, staffName: updated.assignedTo || null, event: 'done' },
          })
        } catch (e) {
          console.warn('[orders] done log failed:', (e as Error).message)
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
      }

      return NextResponse.json({ ok: true, order: updated })
    }

    return NextResponse.json({ error: 'Unknown action' }, { status: 400 })
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 500 })
  }
}
