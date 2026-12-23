import { NextRequest, NextResponse } from 'next/server'
import { db, ensureDbReady } from '@/lib/db'

export const runtime = 'nodejs'

export async function GET() {
  try {
    await ensureDbReady()
    const tables = await db.table.findMany({ orderBy: { sortOrder: 'asc' } })
    return NextResponse.json({ tables })
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 500 })
  }
}

export async function POST(req: NextRequest) {
  try {
    await ensureDbReady()
    const body = await req.json()
    const { action } = body

    if (action === 'add') {
      const { code, seats } = body
      const trimmed = typeof code === 'string' ? code.trim() : ''
      if (!trimmed) return NextResponse.json({ error: 'Thiếu mã bàn' }, { status: 400 })
      const maxSort = await db.table.aggregate({ _max: { sortOrder: true } }).catch(() => ({ _max: { sortOrder: -1 } }))
      const t = await db.table.create({
        data: { code: trimmed, seats: seats || 4, sortOrder: (maxSort._max.sortOrder ?? -1) + 1 },
      })
      return NextResponse.json({ ok: true, table: t })
    }

    if (action === 'seedRange') {
      const rawCount = Number(body?.count) || 40
      const count = Math.max(1, Math.min(200, Math.floor(rawCount)))
      let created = 0
      for (let i = 1; i <= count; i++) {
        const code = `Bàn ${i}`
        const exists = await db.table.findUnique({ where: { code }, select: { id: true } })
        if (!exists) {
          await db.table.create({
            data: { code, seats: 4, status: 'free', sortOrder: i - 1 },
          })
          created++
        }
      }
      return NextResponse.json({ ok: true, created, totalTarget: count })
    }

    if (action === 'update') {
      const { id, code, seats, status } = body
      const data: { code?: string; seats?: number; status?: string } = {}
      if (code !== undefined) data.code = code
      if (seats !== undefined) data.seats = seats
      if (status !== undefined) data.status = status
      await db.table.update({ where: { id }, data })
      return NextResponse.json({ ok: true })
    }

    if (action === 'delete') {
      const { id } = body
      await db.table.deleteMany({ where: { id } })
      return NextResponse.json({ ok: true })
    }

    if (action === 'reset') {
      await db.table.updateMany({ data: { status: 'free' } })
      return NextResponse.json({ ok: true })
    }

    return NextResponse.json({ error: 'Unknown action' }, { status: 400 })
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 500 })
  }
}
