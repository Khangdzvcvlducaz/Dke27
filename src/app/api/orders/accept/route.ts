import { NextRequest, NextResponse } from 'next/server'
import { db, ensureDbReady } from '@/lib/db'
import { broadcastOrderUpdate } from '@/lib/socket-server-broadcast'

export const runtime = 'nodejs'

/**
 * POST /api/orders/accept
 * Body: { orderId, staffId, staffName }
 *
 * Called from:
 *   - The service worker "Accept" notification action (data + notification click)
 *   - The kitchen view "Accept" button
 *
 * This is the explicit acceptance step that moves the order from "notified"
 * (delivery sent) to "making" (accepted for preparation). Push delivery is
 * NOT considered acceptance.
 */
export async function POST(req: NextRequest) {
  try {
    await ensureDbReady()
    const body = await req.json()
    const orderId = body?.orderId
    const staffId = body?.staffId
    const staffName = body?.staffName
    if (!orderId) return NextResponse.json({ error: 'Thiếu orderId' }, { status: 400 })

    const order = await db.order.findUnique({
      where: { id: orderId },
      select: { id: true, status: true, assignedTo: true },
    })
    if (!order) return NextResponse.json({ error: 'Không thấy đơn' }, { status: 404 })

    if (order.status === 'making' || order.status === 'done' || order.status === 'paid') {
      const current = await db.order.findUnique({ where: { id: orderId }, include: { items: true } })
      return NextResponse.json({ ok: true, order: current, alreadyAccepted: true })
    }
    if (order.status === 'canceled') {
      return NextResponse.json({ error: 'Đơn đã bị hủy' }, { status: 400 })
    }

    // Atomic conditional claim prevents two baristas claiming the same waiting
    // order simultaneously while allowing each barista to batch multiple orders.
    const claim = await db.order.updateMany({
      where: { id: orderId, status: { in: ['new', 'notified'] } },
      data: { status: 'making', assignedTo: staffName || order.assignedTo },
    })
    if (claim.count === 0) {
      const latest = await db.order.findUnique({ where: { id: orderId }, include: { items: true } })
      return NextResponse.json({ ok: true, order: latest, alreadyAccepted: true })
    }

    const updated = await db.order.findUnique({ where: { id: orderId }, include: { items: true } })
    if (!updated) return NextResponse.json({ error: 'Không thấy đơn' }, { status: 404 })

    // Audit log: who accepted.
    if (staffId || staffName) {
      await db.notificationLog.create({
        data: { orderId, staffId: staffId || null, staffName: staffName || null, event: 'accepted' },
      })
    }

    // Broadcast to other devices.
    broadcastOrderUpdate('cafe', updated)
    return NextResponse.json({ ok: true, order: updated })
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 500 })
  }
}
