import { NextRequest, NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { getVapidPublicKey, sendTestPush } from '@/lib/push'

export const runtime = 'nodejs'

export async function POST(req: NextRequest) {
  try {
    const body = await req.json()
    const staffId = body?.staffId
    if (!staffId) {
      return NextResponse.json({ error: 'Thiếu staffId' }, { status: 400 })
    }

    const staff = await db.staff.findUnique({ where: { id: staffId } })
    if (!staff) {
      return NextResponse.json({ error: 'Không thấy nhân viên' }, { status: 404 })
    }

    if (!getVapidPublicKey()) {
      return NextResponse.json({ error: 'Chưa cấu hình VAPID trên server' }, { status: 503 })
    }

    const result = await sendTestPush(staff.id, staff.name)
    if (result.sent === 0 && result.failed === 0) {
      return NextResponse.json({ error: 'Thiết bị chưa đăng ký nhận thông báo' }, { status: 400 })
    }

    return NextResponse.json({ ok: true, sent: result.sent, failed: result.failed })
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 500 })
  }
}
