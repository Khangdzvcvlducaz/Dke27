'use client'

import { useEffect, useState } from 'react'
import { useCafeStore, cartTotal } from '@/store/cafe-store'
import { submitCartOrder } from '@/lib/create-order'
import { fmtVND, NOTES_OPTIONS } from '@/lib/format'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetFooter } from '@/components/ui/sheet'
import { Trash2, Plus, Minus, Home, ShoppingBag, Table2, Split, Loader2, X } from 'lucide-react'
import { TablePickerSheet } from '@/components/table-picker-sheet'

export function CartSheet() {
  const cart = useCafeStore((s) => s.cart)
  const open = useCafeStore((s) => s.cartSheetOpen)
  const setOpen = useCafeStore((s) => s.setCartSheetOpen)
  const updateQty = useCafeStore((s) => s.updateQty)
  const toggleNote = useCafeStore((s) => s.toggleNote)
  const clearCart = useCafeStore((s) => s.clearCart)
  const cartType = useCafeStore((s) => s.cartType)
  const setCartType = useCafeStore((s) => s.setCartType)
  const cartCustomer = useCafeStore((s) => s.cartCustomer)
  const setCartCustomer = useCafeStore((s) => s.setCartCustomer)
  const cartDiscountCode = useCafeStore((s) => s.cartDiscountCode)
  const setCartDiscount = useCafeStore((s) => s.setCartDiscount)
  const cartTableCode = useCafeStore((s) => s.cartTableCode)
  const setCartTable = useCafeStore((s) => s.setCartTable)
  const splitCartItem = useCafeStore((s) => s.splitCartItem)
  const submittingOrder = useCafeStore((s) => s.submittingOrder)

  const [tables, setTables] = useState<{ id: string; code: string; status: string }[]>([])
  const [tablePickerOpen, setTablePickerOpen] = useState(false)

  async function loadTables() {
    try {
      const r = await fetch('/api/tables')
      const d = await r.json()
      const list: { id: string; code: string; status: string }[] = d.tables || []
      setTables(list)
      const selected = useCafeStore.getState().cartTableCode
      if (selected) {
        const match = list.find((t) => t.code === selected)
        if (!match) {
          setCartTable(null)
        }
      }
    } catch {}
  }

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (open) void loadTables()
  }, [open])

  const total = cartTotal(cart)

  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetContent side="bottom" className="h-[88vh] flex flex-col p-0">
        <SheetHeader className="px-4 py-4 border-b border-dashed border-border flex-row items-center justify-between">
          <SheetTitle className="uppercase tracking-wide" style={{ fontFamily: 'var(--font-oswald)' }}>
            Đơn mới
          </SheetTitle>
          <Button variant="ghost" size="sm" onClick={() => { if (confirm('Dọn giỏ hàng?')) clearCart() }} className="text-xs">
            <Trash2 className="size-3.5 mr-1" /> Dọn giỏ
          </Button>
        </SheetHeader>

        <div className="flex-1 overflow-y-auto scroll-coffee p-4 space-y-3">
          <div>
            <Label>Khách / Bàn (để trống = khách lẻ)</Label>
            <Input
              value={cartCustomer}
              onChange={(e) => setCartCustomer(e.target.value)}
              placeholder="VD: Chị Hồng / Bàn 2"
            />
          </div>

          <div>
            <Label>Loại đơn</Label>
            <div className="grid grid-cols-2 gap-2">
              <Button
                variant={cartType === 'stay' ? 'default' : 'outline'}
                onClick={() => setCartType('stay')}
                className="justify-start"
              >
                <Home className="size-4 mr-2" /> Tại chỗ
              </Button>
              <Button
                variant={cartType === 'take' ? 'default' : 'outline'}
                onClick={() => setCartType('take')}
                className="justify-start"
              >
                <ShoppingBag className="size-4 mr-2" /> Mang đi
              </Button>
            </div>
          </div>

          {cartType === 'stay' && tables.length > 0 && (
            <div>
              <Label>Bàn ({tables.length} bàn)</Label>
              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  variant={cartTableCode ? 'default' : 'outline'}
                  onClick={() => {
                    void loadTables()
                    setTablePickerOpen(true)
                  }}
                  className="flex-1 justify-between h-10"
                >
                  <span className="flex items-center gap-2">
                    <Table2 className="size-4" />
                    {cartTableCode ? (
                      <>
                        <b>{cartTableCode}</b>
                        {tables.find((t) => t.code === cartTableCode)?.status === 'occupied' && (
                          <span className="text-[11px] bg-amber-400/25 px-1.5 py-0.5 rounded-full">Đang ngồi</span>
                        )}
                      </>
                    ) : (
                      'Chạm để chọn bàn (1–40)...'
                    )}
                  </span>
                  <span className="text-xs opacity-75">Đổi bàn</span>
                </Button>
                {cartTableCode && (
                  <Button
                    type="button"
                    variant="outline"
                    size="icon"
                    className="h-10 w-10 shrink-0"
                    onClick={() => setCartTable(null)}
                    aria-label="Bỏ chọn bàn"
                  >
                    <X className="size-4" />
                  </Button>
                )}
              </div>
              <TablePickerSheet
                open={tablePickerOpen}
                onOpenChange={setTablePickerOpen}
                tables={tables}
                selectedCode={cartTableCode}
                onSelect={setCartTable}
              />
            </div>
          )}

          <div>
            <Label>Mã giảm giá (nếu có)</Label>
            <Input
              value={cartDiscountCode}
              onChange={(e) => setCartDiscount(e.target.value.toUpperCase())}
              placeholder="VD: SUMMER10"
            />
          </div>

          {cart.length === 0 ? (
            <div className="text-center text-muted-foreground py-8 border border-dashed border-border rounded-xl">
              Chưa chọn món — chạm món bên dưới.
            </div>
          ) : (
            <div className="space-y-2">
              {cart.map((c, i) => (
                <div key={i} className="border-b border-dashed border-border pb-3">
                  <div className="flex items-center gap-2">
                    <span className="text-2xl">{c.icon}</span>
                    <div className="flex-1 min-w-0">
                      <b className="block text-sm">{c.name}</b>
                      <small className="text-muted-foreground">{fmtVND(c.price)}</small>
                    </div>
                    <div className="flex items-center gap-1">
                      <Button size="icon" variant="outline" className="size-8" onClick={() => updateQty(i, -1)}>
                        <Minus className="size-3" />
                      </Button>
                      <b className="w-6 text-center text-sm">{c.qty}</b>
                      <Button size="icon" variant="outline" className="size-8" onClick={() => updateQty(i, 1)}>
                        <Plus className="size-3" />
                      </Button>
                    </div>
                    <b className="text-primary font-semibold w-20 text-right" style={{ fontFamily: 'var(--font-oswald)' }}>
                      {fmtVND(c.price * c.qty)}
                    </b>
                  </div>
                  <div className="flex flex-wrap items-center gap-1 mt-2">
                    {NOTES_OPTIONS.map((n) => {
                      const on = c.notes.includes(n)
                      return (
                        <button
                          key={n}
                          type="button"
                          onClick={() => toggleNote(i, n)}
                          className={`px-2.5 py-1 rounded-full text-xs border ${on ? 'bg-primary text-primary-foreground border-primary' : 'border-border bg-card text-muted-foreground'}`}
                        >
                          {n}
                        </button>
                      )
                    })}
                    <button
                      type="button"
                      onClick={() => splitCartItem(i)}
                      className="px-2.5 py-1 rounded-full text-xs border border-dashed border-primary/60 text-primary flex items-center gap-1 hover:bg-primary/5"
                      title="Tách thành 1 ly riêng để ghi chú khác"
                    >
                      <Split className="size-3" /> Tách ly
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <SheetFooter className="border-t border-dashed border-border px-4 py-3 pb-safe space-y-2">
          <div className="flex justify-between items-baseline">
            <span className="text-sm text-muted-foreground">Tổng tiền</span>
            <b className="text-2xl text-primary" style={{ fontFamily: 'var(--font-oswald)' }}>{fmtVND(total)}</b>
          </div>
          <Button
            disabled={cart.length === 0 || submittingOrder}
            className="w-full btn-push"
            size="lg"
            onClick={() => void submitCartOrder()}
          >
            {submittingOrder ? (
              <>
                <Loader2 className="size-4 mr-1.5 animate-spin" /> Đang gửi...
              </>
            ) : (
              'Gửi đơn → Quầy pha'
            )}
          </Button>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  )
}
