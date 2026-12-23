'use client'

import { useCafeStore, cartTotal, cartCount } from '@/store/cafe-store'
import { submitCartOrder } from '@/lib/create-order'
import { fmtVND } from '@/lib/format'
import { Button } from '@/components/ui/button'
import { ShoppingCart, Loader2 } from 'lucide-react'

export function CartBar() {
  const cart = useCafeStore((s) => s.cart)
  const cartType = useCafeStore((s) => s.cartType)
  const cartTableCode = useCafeStore((s) => s.cartTableCode)
  const submittingOrder = useCafeStore((s) => s.submittingOrder)
  const setCartSheetOpen = useCafeStore((s) => s.setCartSheetOpen)
  const currentView = useCafeStore((s) => s.currentView)

  if (currentView !== 'pos' || cart.length === 0) return null

  const total = cartTotal(cart)
  const n = cartCount(cart)
  const contextLabel = cartType === 'take' ? 'Mang đi' : (cartTableCode || 'Tại chỗ')

  return (
    <div
      className="fixed left-3 right-3 z-40 bg-primary text-primary-foreground rounded-2xl shadow-lg flex items-center justify-between gap-2 px-3.5 py-2.5"
      style={{ bottom: 'calc(76px + env(safe-area-inset-bottom))' }}
    >
      <div className="flex items-center gap-2 min-w-0">
        <ShoppingCart className="size-5 shrink-0" />
        <div className="min-w-0 leading-tight">
          <b className="block truncate text-sm font-semibold">{n} món · {fmtVND(total)}</b>
          <span className="block truncate text-[11px] opacity-85">{contextLabel}</span>
        </div>
      </div>
      <div className="flex items-center gap-1.5 shrink-0">
        <Button
          type="button"
          onClick={() => setCartSheetOpen(true)}
          variant="secondary"
          className="bg-white/15 hover:bg-white/25 text-primary-foreground border border-white/25 font-semibold"
          size="sm"
        >
          Ghi chú
        </Button>
        <Button
          type="button"
          disabled={submittingOrder}
          onClick={() => void submitCartOrder()}
          className="bg-primary-foreground text-primary hover:bg-primary-foreground/90 btn-push font-semibold"
          size="sm"
        >
          {submittingOrder ? (
            <>
              <Loader2 className="size-3.5 mr-1 animate-spin" /> Đang gửi...
            </>
          ) : (
            'Gửi bếp →'
          )}
        </Button>
      </div>
    </div>
  )
}
