'use client'

import { toast } from 'sonner'
import { useCafeStore } from '@/store/cafe-store'
import { getDeviceId } from '@/lib/format'
import { broadcastOrderNew } from '@/lib/socket-client'

export async function submitCartOrder(): Promise<boolean> {
  const {
    user,
    cart,
    cartCustomer,
    cartTableCode,
    cartType,
    cartDiscountCode,
    submittingOrder,
    setSubmittingOrder,
    clearCart,
    setCartSheetOpen,
  } = useCafeStore.getState()

  if (!user || cart.length === 0 || submittingOrder) return false

  setSubmittingOrder(true)
  try {
    const r = await fetch('/api/orders', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'create',
        customer: cartCustomer || 'Khách lẻ',
        tableCode: cartType === 'stay' ? cartTableCode : null,
        type: cartType,
        discountCode: cartDiscountCode || undefined,
        items: cart,
        by: user.name,
        device: getDeviceId(),
      }),
    })
    const d = await r.json()
    if (!r.ok) throw new Error(d.error)
    broadcastOrderNew('cafe', d.order)
    clearCart()
    setCartSheetOpen(false)
    toast.success(`✓ Đã gửi ${d.order.code}${d.order.tableCode ? ` · ${d.order.tableCode}` : ''} → Quầy pha`)
    return true
  } catch (e) {
    toast.error((e as Error).message)
    return false
  } finally {
    setSubmittingOrder(false)
  }
}
