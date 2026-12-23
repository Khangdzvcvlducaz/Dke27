'use client'

import { useMemo, useState } from 'react'
import { Sheet, SheetContent, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { Input } from '@/components/ui/input'
import { Button } from '@/components/ui/button'
import { Search, Table2, X } from 'lucide-react'

export interface TableItemDTO {
  id: string
  code: string
  status: string
  seats?: number
}

interface TablePickerSheetProps {
  open: boolean
  onOpenChange: (b: boolean) => void
  tables: TableItemDTO[]
  selectedCode: string | null
  onSelect: (code: string | null) => void
}

function shortTableLabel(code: string): string {
  const m = /^Bàn\s+(\d+)$/i.exec(code.trim())
  return m ? m[1] : code
}

export function TablePickerSheet({
  open,
  onOpenChange,
  tables,
  selectedCode,
  onSelect,
}: TablePickerSheetProps) {
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<'all' | 'free' | 'occupied'>('all')

  const occupiedCount = useMemo(
    () => tables.filter((t) => t.status === 'occupied').length,
    [tables]
  )
  const freeCount = tables.length - occupiedCount

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    return tables.filter((t) => {
      if (filter === 'free' && t.status === 'occupied') return false
      if (filter === 'occupied' && t.status !== 'occupied') return false
      if (!q) return true
      const shortNum = shortTableLabel(t.code).toLowerCase()
      return t.code.toLowerCase().includes(q) || shortNum === q || shortNum.includes(q)
    })
  }, [tables, query, filter])

  function pick(code: string | null) {
    onSelect(code)
    setQuery('')
    onOpenChange(false)
  }

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="bottom" className="h-[82vh] flex flex-col p-0">
        <SheetHeader className="px-4 py-3 border-b border-dashed border-border flex-row items-center justify-between">
          <SheetTitle className="uppercase tracking-wide flex items-center gap-2 text-base" style={{ fontFamily: 'var(--font-oswald)' }}>
            <Table2 className="size-4 text-primary" /> Chọn bàn ({tables.length})
          </SheetTitle>
          {selectedCode && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="h-7 text-xs text-muted-foreground"
              onClick={() => pick(null)}
            >
              <X className="size-3.5 mr-1" /> Bỏ chọn bàn
            </Button>
          )}
        </SheetHeader>

        <div className="p-3 border-b border-border space-y-2.5">
          <div className="flex gap-2">
            <div className="relative flex-1">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 size-4 text-muted-foreground" />
              <Input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && filtered.length > 0) {
                    const q = query.trim().toLowerCase()
                    const exact = filtered.find(
                      (t) => t.code.toLowerCase() === q || shortTableLabel(t.code).toLowerCase() === q
                    )
                    pick((exact || filtered[0]).code)
                  }
                }}
                inputMode="search"
                placeholder="Gõ số bàn (VD: 12, 37) rồi Enter..."
                className="pl-9 h-9"
              />
            </div>
            <Button type="button" variant="outline" size="sm" className="h-9 shrink-0" onClick={() => pick(null)}>
              Không bàn
            </Button>
          </div>

          <div className="flex items-center gap-1.5 flex-wrap">
            <button
              type="button"
              onClick={() => setFilter('all')}
              className={`px-2.5 py-1 rounded-full text-xs font-semibold border ${
                filter === 'all'
                  ? 'bg-primary text-primary-foreground border-primary'
                  : 'border-border bg-card text-muted-foreground'
              }`}
            >
              Tất cả ({tables.length})
            </button>
            <button
              type="button"
              onClick={() => setFilter('free')}
              className={`px-2.5 py-1 rounded-full text-xs font-semibold border ${
                filter === 'free'
                  ? 'bg-emerald-600 text-white border-emerald-600'
                  : 'border-border bg-card text-muted-foreground'
              }`}
            >
              Trống ({freeCount})
            </button>
            <button
              type="button"
              onClick={() => setFilter('occupied')}
              className={`px-2.5 py-1 rounded-full text-xs font-semibold border flex items-center gap-1 ${
                filter === 'occupied'
                  ? 'bg-amber-500 text-white border-amber-500'
                  : 'border-border bg-card text-muted-foreground'
              }`}
            >
              <span className={`size-2 rounded-full ${filter === 'occupied' ? 'bg-white' : 'bg-amber-500'}`} />
              Đang ngồi ({occupiedCount})
            </button>
            <span className="text-[11px] text-muted-foreground ml-auto hidden sm:inline">
              Bàn đang ngồi vẫn chọn được để gọi thêm
            </span>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto scroll-coffee p-3">
          {filtered.length === 0 ? (
            <div className="text-center text-muted-foreground py-10 text-sm">
              Không tìm thấy bàn phù hợp
            </div>
          ) : (
            <div className="grid grid-cols-5 sm:grid-cols-8 gap-2">
              {filtered.map((t) => {
                const selected = selectedCode === t.code
                const occupied = t.status === 'occupied'
                const label = shortTableLabel(t.code)
                const isNumbered = label !== t.code
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => pick(selected ? null : t.code)}
                    className={`relative h-14 rounded-xl border flex flex-col items-center justify-center transition-all active:scale-95 ${
                      selected
                        ? 'bg-primary text-primary-foreground border-primary shadow-md ring-2 ring-primary/40'
                        : occupied
                        ? 'border-amber-400 bg-amber-50/80 dark:bg-amber-950/30 text-foreground hover:border-primary'
                        : 'border-border bg-card text-foreground hover:border-primary'
                    }`}
                  >
                    {occupied && (
                      <span
                        className={`absolute top-1.5 right-1.5 size-2 rounded-full ${
                          selected ? 'bg-amber-300' : 'bg-amber-500'
                        }`}
                      />
                    )}
                    {isNumbered && (
                      <span className={`text-[10px] leading-none ${selected ? 'opacity-80' : 'text-muted-foreground'}`}>
                        Bàn
                      </span>
                    )}
                    <b
                      className={`${isNumbered ? 'text-lg' : 'text-xs px-1 truncate max-w-full'} leading-tight`}
                      style={{ fontFamily: 'var(--font-oswald)' }}
                    >
                      {label}
                    </b>
                  </button>
                )
              })}
            </div>
          )}
        </div>
      </SheetContent>
    </Sheet>
  )
}
