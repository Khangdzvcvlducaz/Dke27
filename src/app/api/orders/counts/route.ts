import { NextResponse } from 'next/server'
import { db, ensureDbReady } from '@/lib/db'

export const runtime = 'nodejs'

// GET /api/orders/counts — lightweight badge counts (<80 B) for AppShell polling
export async function GET() {
  try {
    await ensureDbReady()
    const grouped = await db.order.groupBy({
      by: ['status'],
      where: { status: { in: ['new', 'notified', 'making', 'done'] } },
      _count: { _all: true },
    })
    let waiting = 0
    let making = 0
    let ready = 0
    for (const g of grouped) {
      if (g.status === 'new' || g.status === 'notified') waiting += g._count._all
      else if (g.status === 'making') making += g._count._all
      else if (g.status === 'done') ready += g._count._all
    }
    return NextResponse.json({ waiting, making, ready })
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 500 })
  }
}
