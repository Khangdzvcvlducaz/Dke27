'use client'

import { useEffect, useState } from 'react'
import { motion } from 'framer-motion'
import { toast } from 'sonner'
import { useCafeStore, cartCount } from '@/store/cafe-store'
import { fmtVND } from '@/lib/format'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Badge } from '@/components/ui/badge'
import { Card, CardContent } from '@/components/ui/card'
import { Search, ShoppingCart, Home, ShoppingBag, Minus, Table2, X } from 'lucide-react'
import { VoiceInputButton } from '@/components/voice-input-button'
import { TablePickerSheet } from '@/components/table-picker-sheet'
import { getSocket } from '@/lib/socket-client'

export interface MenuItemDTO {
  id: string
  icon: string
  name: string
  price: number
  available: boolean
  imageUrl?: string | null
  sortOrder: number
}

interface TableDTO {
  id: string
  code: string
  status: string
}

export function PosView() {
  const addToCart = useCafeStore((s) => s.addToCart)
  const decrementMenuItem = useCafeStore((s) => s.decrementMenuItem)
  const setCartSheetOpen = useCafeStore((s) => s.setCartSheetOpen)
  const cart = useCafeStore((s) => s.cart)
  const cartType = useCafeStore((s) => s.cartType)
  const setCartType = useCafeStore((s) => s.setCartType)
  const cartTableCode = useCafeStore((s) => s.cartTableCode)
  const setCartTable = useCafeStore((s) => s.setCartTable)

  const [items, setItems] = useState<MenuItemDTO[]>([])
  const [tables, setTables] = useState<TableDTO[]>([])
  const [loading, setLoading] = useState(true)
  const [query, setQuery] = useState('')
  const [tablePickerOpen, setTablePickerOpen] = useState(false)
  const [quickTableInput, setQuickTableInput] = useState('')
  const [quickTableFocused, setQuickTableFocused] = useState(false)

  async function load() {
    setLoading(true)
    try {
      const r = await fetch('/api/menu')
      const d = await r.json()
      setItems(d.items || [])
    } catch {
      toast.error('Không tải được menu')
    } finally {
      setLoading(false)
    }
  }

  async function loadTables() {
    try {
      const r = await fetch('/api/tables')
      const d = await r.json()
      setTables(d.tables || [])
    } catch {}
  }

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load()
    void loadTables()
    const socket = getSocket('cafe')
    const onMenuUpdate = () => {
      void load()
    }
    const onOrderChange = () => {
      void loadTables()
    }
    socket.on('menu:update', onMenuUpdate)
    socket.on('order:new', onOrderChange)
    socket.on('order:update', onOrderChange)
    return () => {
      socket.off('menu:update', onMenuUpdate)
      socket.off('order:new', onOrderChange)
      socket.off('order:update', onOrderChange)
    }
  }, [])

  const filtered = items.filter(
    (m) => !query || m.name.toLowerCase().includes(query.toLowerCase())
  )

  function handleAdd(m: MenuItemDTO) {
    if (!m.available) {
      toast.error(`${m.name} đang hết`)
      return
    }
    addToCart({ menuId: m.id, icon: m.icon, name: m.name, price: m.price })
  }

  async function onVoiceTranscript(text: string) {
    setQuery(text)
    // try match items by name keywords
    const matched = items.filter((m) => {
      const t = text.toLowerCase()
      return m.name.toLowerCase().split(/\s+/).some((w) => w.length > 2 && t.includes(w))
    })
    if (matched.length) {
      for (const m of matched.slice(0, 3)) {
        if (m.available) addToCart({ menuId: m.id, icon: m.icon, name: m.name, price: m.price })
      }
      toast.success(`Đã thêm ${matched.length} món từ giọng nói`)
    } else {
      toast.info('Không nhận ra món, dùng thanh tìm kiếm')
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-xl font-semibold uppercase tracking-wide flex items-center gap-2" style={{ fontFamily: 'var(--font-oswald)' }}>
          🧾 Chọn món
          <Badge variant="secondary" className="ml-1">{filtered.length}</Badge>
        </h2>
        {cart.length > 0 && (
          <Button size="sm" onClick={() => setCartSheetOpen(true)} className="btn-push gap-1">
            <ShoppingCart className="size-4" />
            {cartCount(cart)} · {fmtVND(cart.reduce((s, c) => s + c.price * c.qty, 0))}
          </Button>
        )}
      </div>

      <div className="flex gap-2">
        <div className="relative flex-1">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 size-4 text-muted-foreground" />
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Tìm món theo tên..."
            className="pl-9"
          />
        </div>
        <VoiceInputButton onTranscript={onVoiceTranscript} />
      </div>

      {/* Quick order type & 40-table fast selector */}
      <div className="flex items-center gap-2 flex-wrap">
        <Button
          type="button"
          size="sm"
          variant={cartType === 'stay' ? 'default' : 'outline'}
          onClick={() => setCartType('stay')}
          className="h-8 gap-1.5"
        >
          <Home className="size-3.5" /> Tại chỗ
        </Button>
        <Button
          type="button"
          size="sm"
          variant={cartType === 'take' ? 'default' : 'outline'}
          onClick={() => {
            setCartType('take')
            setCartTable(null)
            setQuickTableInput('')
          }}
          className="h-8 gap-1.5"
        >
          <ShoppingBag className="size-3.5" /> Mang đi
        </Button>

        {cartType === 'stay' && tables.length > 0 && (
          <>
            <Button
              type="button"
              size="sm"
              variant={cartTableCode ? 'default' : 'outline'}
              onClick={() => {
                void loadTables()
                setTablePickerOpen(true)
              }}
              className={`h-8 gap-1.5 ${
                cartTableCode
                  ? 'bg-amber-600 hover:bg-amber-700 text-white'
                  : 'border-primary/50 text-foreground'
              }`}
            >
              <Table2 className="size-3.5" />
              {cartTableCode ? cartTableCode : `Chọn bàn (${tables.length})`}
            </Button>
            {cartTableCode && (
              <button
                type="button"
                aria-label="Bỏ chọn bàn"
                onClick={() => {
                  setCartTable(null)
                  setQuickTableInput('')
                }}
                className="size-7 rounded-full border border-border bg-card flex items-center justify-center text-muted-foreground hover:text-foreground"
              >
                <X className="size-3.5" />
              </button>
            )}
            <Input
              value={
                quickTableFocused
                  ? quickTableInput
                  : (cartTableCode?.match(/^Bàn\s+(\d+)$/i)?.[1] ?? '')
              }
              onFocus={() => {
                const m = cartTableCode ? /^Bàn\s+(\d+)$/i.exec(cartTableCode) : null
                setQuickTableInput(m ? m[1] : '')
                setQuickTableFocused(true)
              }}
              onBlur={() => setQuickTableFocused(false)}
              onChange={(e) => {
                const digits = e.target.value.replace(/\D/g, '').slice(0, 3)
                setQuickTableInput(digits)
                if (!digits) {
                  setCartTable(null)
                  return
                }
                const exact = tables.find(
                  (t) => t.code.toLowerCase() === `bàn ${digits}` || t.code === digits
                )
                if (exact) setCartTable(exact.code)
              }}
              inputMode="numeric"
              placeholder="# bàn..."
              aria-label="Nhập nhanh số bàn"
              className="h-8 w-20 text-xs px-2.5"
            />
          </>
        )}
      </div>

      <TablePickerSheet
        open={tablePickerOpen}
        onOpenChange={setTablePickerOpen}
        tables={tables}
        selectedCode={cartTableCode}
        onSelect={(code) => {
          setCartTable(code)
          const m = code ? /^Bàn\s+(\d+)$/i.exec(code) : null
          setQuickTableInput(m ? m[1] : '')
        }}
      />

      {loading ? (
        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-3">
          {Array.from({ length: 8 }).map((_, i) => (
            <div key={i} className="shimmer h-36 rounded-2xl"></div>
          ))}
        </div>
      ) : filtered.length === 0 ? (
        <Card><CardContent className="py-12 text-center text-muted-foreground">
          {items.length === 0 ? 'Chưa có món nào trong menu.' : `Không thấy món "${query}"`}
        </CardContent></Card>
      ) : (
        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-3">
          {filtered.map((m, i) => {
            const qtyInCart = cart.filter((c) => c.menuId === m.id).reduce((s, c) => s + c.qty, 0)
            return (
              <motion.div
                key={m.id}
                role="button"
                tabIndex={m.available ? 0 : -1}
                aria-disabled={!m.available}
                initial={{ opacity: 0, y: 20 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: i * 0.03, type: 'spring', stiffness: 200, damping: 20 }}
                whileHover={m.available ? { y: -4, scale: 1.02 } : undefined}
                whileTap={m.available ? { scale: 0.96 } : undefined}
                onClick={() => handleAdd(m)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault()
                    handleAdd(m)
                  }
                }}
                className={`group relative bg-card border rounded-2xl p-3 flex flex-col items-center gap-1.5 min-h-[140px] justify-center text-center overflow-hidden select-none ${
                  !m.available
                    ? 'opacity-50 border-border cursor-not-allowed'
                    : qtyInCart > 0
                    ? 'border-primary ring-1 ring-primary/30 cursor-pointer'
                    : 'border-border cursor-pointer'
                }`}
              >
                {m.imageUrl ? (
                  <img src={m.imageUrl} alt={m.name} className="absolute inset-0 w-full h-full object-cover rounded-2xl opacity-25 group-hover:opacity-40 group-hover:scale-110 transition-all duration-300" />
                ) : null}
                <div className="absolute inset-0 bg-gradient-to-t from-primary/5 to-transparent opacity-0 group-hover:opacity-100 transition-opacity"></div>
                {qtyInCart > 0 && (
                  <span className="absolute top-2 left-2 z-20 bg-primary text-primary-foreground text-xs font-bold px-2 py-0.5 rounded-full shadow-sm">
                    ×{qtyInCart}
                  </span>
                )}
                {qtyInCart > 0 && m.available && (
                  <button
                    type="button"
                    aria-label={`Giảm 1 ${m.name}`}
                    onClick={(e) => {
                      e.stopPropagation()
                      decrementMenuItem(m.id)
                    }}
                    className="absolute top-2 right-2 z-20 size-7 rounded-full bg-card border border-primary text-primary flex items-center justify-center shadow-sm hover:bg-primary hover:text-primary-foreground transition-colors"
                  >
                    <Minus className="size-3.5" />
                  </button>
                )}
                <span className="text-3xl relative z-10 group-hover:scale-110 transition-transform">{m.icon}</span>
                <span className="text-sm font-semibold leading-tight relative z-10">{m.name}</span>
                <span className="text-primary font-bold text-sm tracking-wide relative z-10 gradient-text" style={{ fontFamily: 'var(--font-oswald)' }}>
                  {fmtVND(m.price)}
                </span>
                {!m.available && <Badge variant="destructive" className="absolute top-2 right-2 z-20 text-[10px] stamp">Hết</Badge>}
              </motion.div>
            )
          })}
        </div>
      )}
    </div>
  )
}
