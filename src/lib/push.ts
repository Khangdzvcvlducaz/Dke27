import webpush from 'web-push'
import { db } from '@/lib/db'

// Push subscription info per device — never log secrets.
interface SubRow {
  id: string
  staffId: string
  endpoint: string
  p256dhKey: string
  authKey: string
}

interface OrderForPush {
  id: string
  code: string
  customer: string
  tableCode: string | null
  type: string
  items: { icon: string; name: string; qty: number; notes: string | null }[]
}

// Configure once at module load. If env vars are missing, push is disabled gracefully.
let configured = false
function ensureConfigured() {
  if (configured) return true
  const publicKey = process.env.VAPID_PUBLIC_KEY
  const privateKey = process.env.VAPID_PRIVATE_KEY
  const subject = process.env.VAPID_SUBJECT || 'mailto:admin@example.com'
  if (!publicKey || !privateKey) {
    console.warn('[push] VAPID env vars missing — push notifications disabled.')
    return false
  }
  webpush.setVapidDetails(subject, publicKey, privateKey)
  configured = true
  return true
}

/** Get the public VAPID key (safe to expose to clients). */
export function getVapidPublicKey(): string | null {
  return process.env.VAPID_PUBLIC_KEY || null
}

/**
 * Send a new-order push notification to all eligible drink-prep staff.
 * Eligible = staff.view === 'kitchen' AND onShift === true AND notifyEnabled === true.
 * Returns the list of attempted deliveries; failures are logged but don't block the order.
 */
export async function sendNewOrderPush(order: OrderForPush): Promise<void> {
  if (!ensureConfigured()) return

  // Compose a concise, customer-safe payload.
  const itemsLine = order.items
    .map((it) => `${it.qty}× ${it.name}`)
    .join(', ')
  const tableLine = order.tableCode ? ` — ${order.tableCode}` : ''
  const title = `Đơn mới ${order.code}`
  const body = `${itemsLine}${tableLine}`

  // Find eligible KITCHEN staff (drink-prep role + on shift + opted-in).
  // These get the Ho Ho Ho sound + "Nhận pha" action.
  const kitchenStaff = await db.staff.findMany({
    where: { view: 'kitchen', onShift: true, notifyEnabled: true },
    include: { subscriptions: true },
  })

  // Find eligible PAY staff (on shift + opted-in).
  // These get the Cha-Ching sound (Shopify-style: new order = potential money).
  // This ensures pay staff hear Cha-Ching EVEN WHEN THEIR APP TAB IS CLOSED.
  const payStaff = await db.staff.findMany({
    where: { view: 'pay', onShift: true, notifyEnabled: true },
    include: { subscriptions: true },
  })

  if (kitchenStaff.length === 0 && payStaff.length === 0) {
    await db.notificationLog.create({
      data: { orderId: order.id, event: 'failed', reason: 'no-eligible-staff' },
    })
    return
  }

  // Payload builder for KITCHEN staff — Ho Ho Ho sound, "Nhận pha" action.
  const buildKitchenPayload = (staffId: string, staffName: string) => ({
    title,
    body,
    tag: `dke-order-${order.id}`,
    data: { orderId: order.id, staffId, staffName, targetView: 'kitchen', ts: Date.now() },
    sound: '/notif.mp3',
    vibrate: [300, 150, 300, 150, 300],
    silent: false,
    requireInteraction: true,
    actions: [
      { action: 'accept', title: '✓ Nhận pha' },
      { action: 'view', title: '👀 Xem đơn' },
    ],
  })

  // Payload builder for PAY staff — Cha-Ching sound, "Thu tiền" action.
  // Different tag so it doesn't collapse with the kitchen notification.
  const buildPayPayload = (staffId: string, staffName: string) => ({
    title: `🔔 Đơn mới ${order.code}`,
    body: `${itemsLine}${tableLine} — ${fmtVNDLine(order)}`,
    tag: `dke-pay-new-${order.id}`,
    data: { orderId: order.id, staffId, staffName, targetView: 'pay', soundType: 'cha-ching', ts: Date.now() },
    sound: '/pay-notif.mp3',
    vibrate: [300, 150, 300, 150, 300],
    silent: false,
    requireInteraction: false,
    actions: [{ action: 'view', title: '👀 Xem' }],
  })

  // Send to kitchen staff (Ho Ho Ho) and pay staff (Cha-Ching) in parallel.
  const tasks: Promise<void>[] = []
  for (const staff of kitchenStaff) {
    for (const sub of staff.subscriptions) {
      tasks.push(sendPushToSub(sub, order.id, staff.id, staff.name, buildKitchenPayload(staff.id, staff.name)))
    }
  }
  for (const staff of payStaff) {
    for (const sub of staff.subscriptions) {
      tasks.push(sendPushToSub(sub, order.id, staff.id, staff.name, buildPayPayload(staff.id, staff.name)))
    }
  }
  await Promise.allSettled(tasks)
}

/** Helper: format total VND for push body. */
function fmtVNDLine(order: OrderForPush): string {
  // We don't have the total in OrderForPush, so just use items count.
  return `${order.items.length} món`
}

/** Helper: send a single push to a subscription, with logging. */
async function sendPushToSub(
  sub: { id: string; endpoint: string; p256dhKey: string; authKey: string },
  orderId: string,
  staffId: string,
  staffName: string,
  payload: any
): Promise<void> {
  const subscription = {
    endpoint: sub.endpoint,
    expirationTime: null,
    keys: { p256dh: sub.p256dhKey, auth: sub.authKey },
  }
  try {
    const result = await webpush.sendNotification(subscription, JSON.stringify(payload))
    await db.notificationLog.create({
      data: { orderId, staffId, staffName, event: 'sent', status: result.statusCode },
    })
  } catch (err: any) {
    const statusCode = err?.statusCode || 0
    await db.notificationLog.create({
      data: { orderId, staffId, staffName, event: 'failed', status: statusCode, reason: (err?.message || 'unknown').slice(0, 200) },
    })
    if (statusCode === 404 || statusCode === 410) {
      try { await db.pushSubscription.delete({ where: { id: sub.id } }) } catch (e) {}
    }
  }
}

/**
 * Send a "done order" push notification to all eligible PAY staff.
 * Eligible = staff.view === 'pay' AND onShift === true AND notifyEnabled === true.
 * This fires when kitchen marks an order as 'done' (ready for payment collection).
 *
 * The push payload includes soundType='cha-ching' so the SW knows to play
 * the Cha-Ching sound (not Ho Ho Ho) when the notification arrives — even
 * if the app tab is fully CLOSED (the OS notification shows with system
 * default sound on Chrome; on iOS PWA the custom sound field is honored).
 *
 * When the user clicks the notification → app opens to Pay view.
 */
export async function sendDoneOrderPush(order: OrderForPush): Promise<void> {
  if (!ensureConfigured()) return

  const itemsLine = order.items.map((it) => `${it.qty}× ${it.name}`).join(', ')
  const tableLine = order.tableCode ? ` — ${order.tableCode}` : ''
  const title = `💰 Đơn ${order.code} xong`
  const body = `${itemsLine}${tableLine} — chờ thu tiền`

  const eligible = await db.staff.findMany({
    where: { view: 'pay', onShift: true, notifyEnabled: true },
    include: { subscriptions: true },
  })

  if (eligible.length === 0) {
    await db.notificationLog.create({
      data: { orderId: order.id, event: 'failed', reason: 'no-eligible-pay-staff' },
    })
    return
  }

  const buildPayloadFor = (staffId: string, staffName: string) => ({
    title,
    body,
    tag: `dke-pay-${order.id}`,
    data: { orderId: order.id, staffId, staffName, targetView: 'pay', soundType: 'cha-ching', ts: Date.now() },
    sound: '/pay-notif.mp3',
    vibrate: [300, 150, 300, 150, 300],
    silent: false,
    requireInteraction: true,
    actions: [{ action: 'view', title: '👀 Thu tiền' }],
  })

  const tasks: Promise<void>[] = []
  for (const staff of eligible) {
    for (const sub of staff.subscriptions) {
      tasks.push(sendPushToSub(sub, order.id, staff.id, staff.name, buildPayloadFor(staff.id, staff.name)))
    }
  }
  await Promise.allSettled(tasks)
}

/**
 * Send a test push to all subscriptions of a staff member.
 * Used by the "Send test notification" button in the staff profile.
 */
export async function sendTestPush(staffId: string, staffName: string): Promise<{ sent: number; failed: number }> {
  if (!ensureConfigured()) return { sent: 0, failed: 0 }
  const subs = await db.pushSubscription.findMany({ where: { staffId } })
  if (subs.length === 0) return { sent: 0, failed: 0 }

  const payload = {
    title: '🔔 Thông báo thử',
    body: `Xin chào ${staffName}. Đơn mới sẽ hiện thông báo như thế này khi có khách đặt.`,
    tag: 'dke-test',
    data: { targetView: 'kitchen', ts: Date.now() },
    vibrate: [300, 150, 300, 150, 300],
    silent: false,
    requireInteraction: false,
    actions: [{ action: 'view', title: 'Đã hiểu' }],
  }

  let sent = 0
  let failed = 0
  const tasks = subs.map(async (sub) => {
    const subscription = {
      endpoint: sub.endpoint,
      expirationTime: null,
      keys: { p256dh: sub.p256dhKey, auth: sub.authKey },
    }
    try {
      await webpush.sendNotification(subscription, JSON.stringify(payload))
      sent++
      await db.notificationLog.create({
        data: { staffId, staffName, event: 'sent', reason: 'test' },
      })
    } catch (err: any) {
      failed++
      const statusCode = err?.statusCode || 0
      await db.notificationLog.create({
        data: { staffId, staffName, event: 'failed', status: statusCode, reason: (err?.message || 'unknown').slice(0, 200) },
      })
      if (statusCode === 404 || statusCode === 410) {
        try {
          await db.pushSubscription.delete({ where: { id: sub.id } })
        } catch (e) {
          // ignore
        }
      }
    }
  })
  await Promise.allSettled(tasks)
  return { sent, failed }
}

/** Convert a base64url public key to Uint8Array for the browser. */
export function urlBase64ToUint8Array(base64String: string): Uint8Array {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4)
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/')
  const rawData = typeof Buffer !== 'undefined'
    ? Buffer.from(base64, 'base64')
    : Uint8Array.from(atob(base64), (c) => c.charCodeAt(0))
  return new Uint8Array(rawData as unknown as number[])
}
