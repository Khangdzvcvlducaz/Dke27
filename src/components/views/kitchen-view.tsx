'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { motion, AnimatePresence } from 'framer-motion'
import { toast } from 'sonner'
import { useCafeStore } from '@/store/cafe-store'
import { fmtVND, fmtTime, minsAgo } from '@/lib/format'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { getSocket, broadcastOrderUpdate } from '@/lib/socket-client'
import { Play, Check, X, Clock, Flame, Hourglass, Vibrate, Volume2, Zap, User, Loader2 } from 'lucide-react'

export interface OrderDTO {
  id: string
  code: string
  day: string
  customer: string
  tableCode: string | null
  type: string
  status: string
  total: number
  discount: number
  discountCode: string | null
  note: string | null
  payMethod: string | null
  paidAt: string | null
  notifiedAt: string | null
  assignedTo: string | null
  by: string | null
  paidBy: string | null
  createdAt: string
  updatedAt: string
  items: { id: string; icon: string; name: string; price: number; qty: number; notes: string | null }[]
}

function sortFifo(list: OrderDTO[]): OrderDTO[] {
  return [...list].sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime())
}

function isSameOrderList(prev: OrderDTO[], next: OrderDTO[]): boolean {
  return (
    prev.length === next.length &&
    prev.every(
      (o, i) =>
        o.id === next[i]?.id &&
        o.status === next[i]?.status &&
        o.assignedTo === next[i]?.assignedTo &&
        o.updatedAt === next[i]?.updatedAt
    )
  )
}

export function KitchenView() {
  const user = useCafeStore((s) => s.user)
  const [wait, setWait] = useState<OrderDTO[]>([])
  const [making, setMaking] = useState<OrderDTO[]>([])
  const [loading, setLoading] = useState(true)
  const [selectedDrink, setSelectedDrink] = useState<string | null>(null)
  const [makingFilter, setMakingFilter] = useState<'all' | 'mine'>('all')
  const [busyIds, setBusyIds] = useState<Set<string>>(new Set())
  const [batchBusy, setBatchBusy] = useState(false)
  const [, setTick] = useState(0)
  const audioRef = useRef<HTMLAudioElement | null>(null)
  const seenOrderIdsRef = useRef<Set<string>>(new Set())
  const pollInFlightRef = useRef(false)

  const isIOS = typeof navigator !== 'undefined' &&
    /iPad|iPhone|iPod/.test(navigator.userAgent) &&
    !((window as any).MSStream)

  const myMakingCount = useMemo(
    () => making.filter((o) => o.assignedTo === user?.name).length,
    [making, user?.name]
  )

  const drinkSummary = useMemo(() => {
    const map = new Map<string, { icon: string; name: string; totalQty: number; orderIds: string[] }>()
    for (const o of wait) {
      const seenInOrder = new Set<string>()
      for (const it of o.items) {
        let entry = map.get(it.name)
        if (!entry) {
          entry = { icon: it.icon, name: it.name, totalQty: 0, orderIds: [] }
          map.set(it.name, entry)
        }
        entry.totalQty += it.qty
        if (!seenInOrder.has(it.name)) {
          seenInOrder.add(it.name)
          entry.orderIds.push(o.id)
        }
      }
    }
    return [...map.values()].sort((a, b) => b.totalQty - a.totalQty)
  }, [wait])

  const totalWaitingCups = useMemo(
    () => drinkSummary.reduce((s, d) => s + d.totalQty, 0),
    [drinkSummary]
  )

  const activeDrink = drinkSummary.some((d) => d.name === selectedDrink) ? selectedDrink : null

  const visibleWait = useMemo(() => {
    if (!activeDrink) return wait
    return wait.filter((o) => o.items.some((it) => it.name === activeDrink))
  }, [wait, activeDrink])

  const visibleMaking = useMemo(() => {
    if (makingFilter === 'mine') return making.filter((o) => o.assignedTo === user?.name)
    return making
  }, [making, makingFilter, user?.name])

  const playNotifSound = useCallback((orderId?: string) => {
    if (orderId) {
      const key = orderId
      const now = Date.now()
      const lastKey = (window as any).__lastSoundKey || ''
      const lastAt = (window as any).__lastSoundAt || 0
      if (key === lastKey && now - lastAt < 5000) return
      ;(window as any).__lastSoundKey = key
      ;(window as any).__lastSoundAt = now
    }
    try {
      const a = audioRef.current
      if (!a) return
      a.currentTime = 0
      void a.play().catch(() => {
        tryBeep()
      })
    } catch {
      tryBeep()
    }
  }, [])

  const applyOrders = useCallback((orders: OrderDTO[]) => {
    const newWait = sortFifo(orders.filter((o) => o.status === 'new' || o.status === 'notified'))
    const newMaking = sortFifo(orders.filter((o) => o.status === 'making'))
    setWait((prev) => (isSameOrderList(prev, newWait) ? prev : newWait))
    setMaking((prev) => (isSameOrderList(prev, newMaking) ? prev : newMaking))
  }, [])

  const fetchActiveOrders = useCallback(async (showSpinner: boolean) => {
    if (!showSpinner && pollInFlightRef.current) return
    pollInFlightRef.current = true
    if (showSpinner) setLoading(true)
    try {
      const r = await fetch('/api/orders?status=new,notified,making&sort=asc')
      const d = await r.json()
      if (r.ok) applyOrders(d.orders || [])
    } catch {
      // Network error — retry on next tick.
    } finally {
      pollInFlightRef.current = false
      if (showSpinner) setLoading(false)
    }
  }, [applyOrders])

  // Refresh waiting-time badges and urgency borders every 30s.
  useEffect(() => {
    const timer = setInterval(() => setTick((t) => t + 1), 30000)
    return () => clearInterval(timer)
  }, [])

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void fetchActiveOrders(true)
    const socket = getSocket('cafe')
    const onNew = (o: OrderDTO) => {
      if (seenOrderIdsRef.current.has(o.id)) return
      seenOrderIdsRef.current.add(o.id)
      setTimeout(() => { seenOrderIdsRef.current.delete(o.id) }, 30000)

      setWait((w) => {
        if (w.some((x) => x.id === o.id)) return w
        return sortFifo([...w, o])
      })
      if (o.by !== user?.name) {
        toast.success(`🔔 Đơn mới ${o.code} — ${o.by || 'Khách'}`)
        playNotifSound(o.id)
        tryBeep()
      }
    }
    const onUpdate = (o: OrderDTO) => {
      setWait((w) => w.filter((x) => x.id !== o.id))
      setMaking((m) => {
        const exists = m.some((x) => x.id === o.id)
        if (o.status === 'making') {
          if (exists) return sortFifo(m.map((x) => (x.id === o.id ? o : x)))
          return sortFifo([...m, o])
        }
        if (o.status === 'done' || o.status === 'paid' || o.status === 'canceled') {
          return m.filter((x) => x.id !== o.id)
        }
        return m
      })
      if (o.status === 'new' || o.status === 'notified') {
        setWait((w) => (w.some((x) => x.id === o.id) ? w : sortFifo([...w, o])))
        if (o.by !== user?.name) {
          playNotifSound(o.id)
        }
      }
    }
    const onDelete = ({ id }: { id: string }) => {
      setWait((w) => w.filter((x) => x.id !== id))
      setMaking((m) => m.filter((x) => x.id !== id))
    }
    const onConnect = () => {
      socket.emit('join', 'cafe')
      void fetchActiveOrders(false)
    }
    socket.on('order:new', onNew)
    socket.on('order:update', onUpdate)
    socket.on('order:delete', onDelete)
    socket.on('connect', onConnect)
    return () => {
      socket.off('order:new', onNew)
      socket.off('order:update', onUpdate)
      socket.off('order:delete', onDelete)
      socket.off('connect', onConnect)
    }
  }, [user, fetchActiveOrders, playNotifSound])

  // Fast single-request 3s polling fallback (critical when cloud runs without public WS port).
  useEffect(() => {
    if (!user) return
    const interval = setInterval(() => {
      void fetchActiveOrders(false)
    }, 3000)
    const onVisibility = () => {
      if (document.visibilityState === 'visible') void fetchActiveOrders(false)
    }
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      clearInterval(interval)
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [user, fetchActiveOrders])

  // Vibration burst when SW push arrives on Android Chrome.
  useEffect(() => {
    if (isIOS) return
    if (!('vibrate' in navigator)) return
    const onPushReceived = () => {
      try { navigator.vibrate([600, 100, 600, 100, 600]) } catch {}
    }
    window.addEventListener('dke-notif-received', onPushReceived)
    return () => window.removeEventListener('dke-notif-received', onPushReceived)
  }, [isIOS])

  // Continuous vibration when idle and there are waiting orders.
  useEffect(() => {
    if (typeof navigator === 'undefined' || !('vibrate' in navigator)) return
    if (!user?.staffId) return
    const needsAttention = wait.length > 0 && myMakingCount === 0
    if (!needsAttention) {
      try { navigator.vibrate(0) } catch {}
      return
    }
    const pattern = [600]
    let active = true
    let timeoutId: ReturnType<typeof setTimeout> | undefined
    const loop = () => {
      if (!active) return
      try { navigator.vibrate(pattern) } catch {}
      timeoutId = setTimeout(loop, 650)
    }
    loop()
    return () => {
      active = false
      if (timeoutId) clearTimeout(timeoutId)
      try { navigator.vibrate(0) } catch {}
    }
  }, [wait.length, myMakingCount, user?.staffId])

  // Wake Lock API while waiting orders need attention.
  useEffect(() => {
    if (typeof navigator === 'undefined') return
    if (!('wakeLock' in navigator)) return
    if (!user?.staffId) return
    const needsAttention = wait.length > 0 && myMakingCount === 0
    if (!needsAttention) return
    let wakeLock: any = null
    const request = async () => {
      try {
        wakeLock = await (navigator as any).wakeLock.request('screen')
      } catch {}
    }
    void request()
    const onVisibility = () => {
      if (document.visibilityState === 'visible' && !wakeLock) {
        void request()
      }
    }
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      document.removeEventListener('visibilitychange', onVisibility)
      if (wakeLock?.release) {
        try { wakeLock.release() } catch {}
      }
      wakeLock = null
    }
  }, [wait.length, myMakingCount, user?.staffId])

  // Sound loop fallback for iOS / devices without Vibration API.
  useEffect(() => {
    if (!user?.staffId) return
    const needsAttention = wait.length > 0 && myMakingCount === 0
    if (!needsAttention) return
    const hasVibration = !isIOS && 'vibrate' in navigator
    if (hasVibration) return
    const audio = audioRef.current
    if (!audio) return
    let active = true
    let timeoutId: ReturnType<typeof setTimeout> | undefined
    const loop = () => {
      if (!active) return
      try {
        audio.currentTime = 0
        void audio.play().catch(() => {})
      } catch {}
      timeoutId = setTimeout(loop, 6000)
    }
    loop()
    return () => {
      active = false
      if (timeoutId) clearTimeout(timeoutId)
      try { audio.pause() } catch {}
    }
  }, [wait.length, myMakingCount, user?.staffId, isIOS])

  function setOrderBusy(id: string, busy: boolean) {
    setBusyIds((prev) => {
      const next = new Set(prev)
      if (busy) next.add(id)
      else next.delete(id)
      return next
    })
  }

  async function acceptBatch(orderIds: string[]) {
    if (batchBusy || orderIds.length === 0) return
    const u = useCafeStore.getState().user
    if (!u) return
    setBatchBusy(true)
    let acceptedCount = 0
    let takenCount = 0
    try {
      const results = await Promise.allSettled(
        orderIds.map(async (orderId) => {
          const r = await fetch('/api/orders/accept', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ orderId, staffId: u.staffId, staffName: u.name }),
          })
          const d = await r.json()
          if (!r.ok) throw new Error(d.error)
          return d
        })
      )
      const claimedOrders: OrderDTO[] = []
      for (const res of results) {
        if (res.status === 'fulfilled') {
          if (res.value.alreadyAccepted) takenCount++
          else {
            acceptedCount++
            claimedOrders.push(res.value.order)
            broadcastOrderUpdate('cafe', res.value.order)
          }
        }
      }
      if (claimedOrders.length > 0) {
        const claimedIds = new Set(claimedOrders.map((o) => o.id))
        setWait((w) => w.filter((x) => !claimedIds.has(x.id)))
        setMaking((m) => sortFifo([...m.filter((x) => !claimedIds.has(x.id)), ...claimedOrders]))
        toast.success(`Đã nhận ${acceptedCount} đơn${takenCount ? ` (${takenCount} đơn đã có người nhận)` : ''}`)
      } else if (takenCount > 0) {
        toast.info('Các đơn này đã có người nhận')
      }
      setSelectedDrink(null)
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setBatchBusy(false)
      void fetchActiveOrders(false)
    }
  }

  async function doAction(act: 'start' | 'finish' | 'quickFinish' | 'cancel', id: string) {
    if (busyIds.has(id)) return
    setOrderBusy(id, true)
    try {
      const u = useCafeStore.getState().user
      if (act === 'start') {
        const r = await fetch('/api/orders/accept', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ orderId: id, staffId: u?.staffId, staffName: u?.name }),
        })
        const d = await r.json()
        if (!r.ok) throw new Error(d.error)
        broadcastOrderUpdate('cafe', d.order)
        setWait((w) => w.filter((x) => x.id !== id))
        if (!d.alreadyAccepted) {
          setMaking((m) => sortFifo([...m.filter((x) => x.id !== id), d.order]))
          toast.success(`Bắt đầu pha ${d.order.code}`)
        } else {
          setMaking((m) =>
            d.order.status === 'making' ? sortFifo([...m.filter((x) => x.id !== id), d.order]) : m.filter((x) => x.id !== id)
          )
          toast.info(`${d.order.code} đã có người nhận`)
        }
      } else {
        const status = act === 'cancel' ? 'canceled' : 'done'
        const r = await fetch('/api/orders', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'update', id, status, by: u?.name, staffId: u?.staffId }),
        })
        const d = await r.json()
        if (!r.ok) throw new Error(d.error)
        broadcastOrderUpdate('cafe', d.order)
        if (act === 'finish' || act === 'quickFinish') {
          setWait((w) => w.filter((x) => x.id !== id))
          setMaking((m) => m.filter((x) => x.id !== id))
          toast.success(`✓ ${d.order.code} xong — chờ thu tiền`)
        } else {
          setWait((w) => w.filter((x) => x.id !== id))
          setMaking((m) => m.filter((x) => x.id !== id))
          toast(`Đã hủy ${d.order.code}`)
        }
      }
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setOrderBusy(id, false)
    }
  }

  return (
    <div className="space-y-4">
      <audio ref={audioRef} src="/notif.mp3" preload="auto" />

      <div className="flex items-center justify-between gap-2 flex-wrap">
        <h2 className="text-xl font-semibold uppercase tracking-wide" style={{ fontFamily: 'var(--font-oswald)' }}>
          ☕ Quầy pha
        </h2>
        <span className="text-xs text-muted-foreground">
          Ưu tiên đơn cũ lên trước (FIFO)
          {myMakingCount > 0 && ` · Bạn đang pha ${myMakingCount} đơn`}
        </span>
      </div>

      {/* Status indicator when idle with waiting orders */}
      {wait.length > 0 && myMakingCount === 0 && user?.staffId && (
        isIOS ? (
          <motion.div
            initial={{ opacity: 0, x: -20 }}
            animate={{ opacity: 1, x: 0 }}
            className="glass border border-primary/40 rounded-xl px-3 py-2 flex items-center gap-2 text-xs text-primary glow"
          >
            <Volume2 className="size-4 float shrink-0" />
            <span>🔔 Đang phát âm thanh &quot;Ho Ho Ho&quot; liên tục để báo có đơn chờ — bấm &quot;Nhận pha&quot; hoặc &quot;Xong ngay&quot; để dừng.</span>
          </motion.div>
        ) : 'vibrate' in navigator ? (
          <motion.div
            initial={{ opacity: 0, x: -20 }}
            animate={{ opacity: 1, x: 0 }}
            className="glass border border-primary/40 rounded-xl px-3 py-2 flex items-center gap-2 text-xs text-primary glow"
          >
            <Vibrate className="size-4 float shrink-0" />
            <span>Thiết bị đang rung liên tục + phát âm thanh báo có đơn chờ — bấm &quot;Nhận pha&quot; hoặc &quot;Xong ngay&quot; để dừng.</span>
          </motion.div>
        ) : (
          <motion.div
            initial={{ opacity: 0, x: -20 }}
            animate={{ opacity: 1, x: 0 }}
            className="glass border border-primary/40 rounded-xl px-3 py-2 flex items-center gap-2 text-xs text-primary"
          >
            <Volume2 className="size-4 float shrink-0" />
            <span>🔔 Đang phát âm thanh báo có đơn chờ — thiết bị này không hỗ trợ rung.</span>
          </motion.div>
        )
      )}

      {/* Batch Summary Bar — aggregate drinks across waiting orders */}
      {drinkSummary.length > 0 && (
        <div className="bg-card border border-border rounded-2xl p-3 space-y-2.5 shadow-sm">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <div className="flex items-center gap-1.5 text-sm font-semibold">
              <Zap className="size-4 text-amber-500" />
              <span>Gom món đang chờ ({totalWaitingCups} ly · {wait.length} đơn)</span>
            </div>
            {activeDrink && (
              <Button
                type="button"
                size="sm"
                disabled={batchBusy}
                onClick={() => void acceptBatch(visibleWait.map((o) => o.id))}
                className="h-8 btn-push"
              >
                {batchBusy ? (
                  <>
                    <Loader2 className="size-3.5 mr-1 animate-spin" /> Đang nhận...
                  </>
                ) : (
                  <>
                    <Play className="size-3.5 mr-1" /> Nhận cả {visibleWait.length} đơn
                  </>
                )}
              </Button>
            )}
          </div>
          <div className="flex flex-wrap gap-1.5">
            <button
              type="button"
              onClick={() => setSelectedDrink(null)}
              className={`px-3 py-1.5 rounded-full text-xs font-semibold border transition-colors ${
                !activeDrink
                  ? 'bg-primary text-primary-foreground border-primary'
                  : 'bg-background border-border text-muted-foreground hover:bg-accent'
              }`}
            >
              Tất cả ({wait.length})
            </button>
            {drinkSummary.map((d) => {
              const on = activeDrink === d.name
              return (
                <button
                  key={d.name}
                  type="button"
                  onClick={() => setSelectedDrink(on ? null : d.name)}
                  className={`px-3 py-1.5 rounded-full text-xs font-semibold border transition-colors flex items-center gap-1 ${
                    on
                      ? 'bg-amber-500 text-white border-amber-500 shadow-sm'
                      : 'bg-background border-border text-foreground hover:bg-accent'
                  }`}
                >
                  <span>{d.icon}</span>
                  <span>{d.name}</span>
                  <span className={`px-1.5 py-0.5 rounded-full text-[10px] font-bold ${on ? 'bg-white/25' : 'bg-primary/10 text-primary'}`}>
                    ×{d.totalQty}
                  </span>
                </button>
              )
            })}
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {/* Wait column */}
        <div>
          <div className="flex items-center justify-between mb-3 px-3 py-2 rounded-xl border border-border bg-card">
            <div className="flex items-center gap-2 font-semibold text-sm uppercase tracking-wide" style={{ fontFamily: 'var(--font-oswald)' }}>
              <Hourglass className="size-4 text-amber-600" />
              Chờ pha
              {activeDrink && (
                <span className="text-xs font-normal normal-case text-amber-600">· lọc {activeDrink}</span>
              )}
            </div>
            <Badge variant="secondary">{visibleWait.length}</Badge>
          </div>
          <div className="space-y-3">
            <AnimatePresence>
              {visibleWait.map((o) => (
                <KitchenCard
                  key={o.id}
                  order={o}
                  currentUserName={user?.name}
                  isAdmin={user?.role === 'admin'}
                  highlightDrink={activeDrink}
                  busy={busyIds.has(o.id)}
                  onAction={doAction}
                />
              ))}
            </AnimatePresence>
            {visibleWait.length === 0 && !loading && (
              <EmptyState msg={activeDrink ? `Không có đơn chờ món ${activeDrink}` : 'Hết đơn chờ 🎉'} />
            )}
          </div>
        </div>

        {/* Making column */}
        <div>
          <div className="flex items-center justify-between gap-2 mb-3 px-3 py-2 rounded-xl border border-border bg-card flex-wrap">
            <div className="flex items-center gap-2 font-semibold text-sm uppercase tracking-wide text-primary" style={{ fontFamily: 'var(--font-oswald)' }}>
              <Flame className="size-4" />
              Đang pha
            </div>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => setMakingFilter('all')}
                className={`px-2.5 py-1 rounded-full text-[11px] font-semibold border transition-colors ${
                  makingFilter === 'all'
                    ? 'bg-primary text-primary-foreground border-primary'
                    : 'border-border bg-background text-muted-foreground'
                }`}
              >
                Tất cả ({making.length})
              </button>
              <button
                type="button"
                onClick={() => setMakingFilter('mine')}
                className={`px-2.5 py-1 rounded-full text-[11px] font-semibold border transition-colors ${
                  makingFilter === 'mine'
                    ? 'bg-emerald-600 text-white border-emerald-600'
                    : 'border-border bg-background text-muted-foreground'
                }`}
              >
                Của tôi ({myMakingCount})
              </button>
            </div>
          </div>
          <div className="space-y-3">
            <AnimatePresence>
              {visibleMaking.map((o) => (
                <KitchenCard
                  key={o.id}
                  order={o}
                  currentUserName={user?.name}
                  isAdmin={user?.role === 'admin'}
                  highlightDrink={activeDrink}
                  busy={busyIds.has(o.id)}
                  onAction={doAction}
                />
              ))}
            </AnimatePresence>
            {visibleMaking.length === 0 && !loading && (
              <EmptyState msg={makingFilter === 'mine' ? 'Bạn chưa nhận đơn nào' : 'Chưa có món đang pha'} />
            )}
          </div>
        </div>
      </div>
    </div>
  )
}

function EmptyState({ msg }: { msg: string }) {
  return (
    <div className="text-center text-muted-foreground py-8 border border-dashed border-border rounded-xl text-sm">
      {msg}
    </div>
  )
}

function KitchenCard({
  order,
  currentUserName,
  isAdmin,
  highlightDrink,
  busy,
  onAction,
}: {
  order: OrderDTO
  currentUserName?: string
  isAdmin?: boolean
  highlightDrink?: string | null
  busy?: boolean
  onAction: (act: 'start' | 'finish' | 'quickFinish' | 'cancel', id: string) => void
}) {
  const mins = minsAgo(order.createdAt)
  const isWaiting = order.status === 'new' || order.status === 'notified'
  const isRed = mins >= 8
  const isAmber = !isRed && mins >= 5
  const isNotified = order.status === 'notified'
  const isMine = !!order.assignedTo && order.assignedTo === currentUserName

  const urgencyClass = isRed
    ? 'border-2 border-red-500 bg-red-50/40 dark:bg-red-950/20'
    : isAmber
    ? 'border-2 border-amber-500 bg-amber-50/40 dark:bg-amber-950/20'
    : order.status === 'making'
    ? 'border-primary'
    : isNotified
    ? 'border-border bg-amber-50/30 dark:bg-amber-950/10'
    : 'border-border'

  return (
    <motion.div
      layout
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, scale: 0.95 }}
      className={`ticket-cut bg-card border rounded-2xl p-3 shadow-sm relative ${urgencyClass}`}
    >
      <div className="flex items-center gap-2 text-xs text-muted-foreground flex-wrap">
        <b className="bg-primary text-primary-foreground px-2 py-0.5 rounded-md text-sm" style={{ fontFamily: 'var(--font-oswald)' }}>{order.code}</b>
        <span className="px-2 py-0.5 rounded-full bg-secondary text-secondary-foreground font-semibold text-xs">
          {order.type === 'take' ? '🥡 Mang đi' : '🏠 Tại chỗ'}
        </span>
        {order.tableCode && <Badge variant="outline" className="text-xs">{order.tableCode}</Badge>}
        {order.assignedTo && (
          <Badge
            variant={isMine ? 'default' : 'secondary'}
            className={`text-xs flex items-center gap-1 ${isMine ? 'bg-emerald-600 hover:bg-emerald-600 text-white' : ''}`}
          >
            <User className="size-3" /> {isMine ? 'Của bạn' : order.assignedTo}
          </Badge>
        )}
        <span className={`ml-auto font-mono flex items-center gap-1 ${isRed ? 'text-red-600 font-bold' : isAmber ? 'text-amber-600 font-bold' : ''}`}>
          <Clock className="size-3" /> {fmtTime(order.createdAt)}
          {mins > 0 && <span>({mins}p)</span>}
        </span>
      </div>

      <div className="font-bold mt-1.5 mb-1 text-sm">
        {order.customer}
        {order.by && <span className="text-muted-foreground font-normal"> · gọi bởi {order.by}</span>}
      </div>

      <ul className="text-base leading-relaxed list-disc pl-5 mb-2 space-y-0.5">
        {order.items.map((it, i) => {
          const matched = !!highlightDrink && it.name === highlightDrink
          return (
            <li
              key={i}
              className={matched ? 'bg-amber-100/80 dark:bg-amber-900/40 rounded px-1.5 -mx-1 font-semibold' : ''}
            >
              <b>{it.qty}×</b> {it.icon} {it.name}
              {it.notes && <span className="text-primary font-semibold"> — {it.notes}</span>}
            </li>
          )
        })}
      </ul>

      <div className="text-primary font-bold text-base mb-1" style={{ fontFamily: 'var(--font-oswald)' }}>
        {fmtVND(order.total)}
      </div>

      <div className="border-t border-dashed border-border pt-2 mt-1 flex gap-2">
        {isWaiting ? (
          <>
            <Button
              size="sm"
              className="btn-push flex-1 h-10 text-sm font-semibold"
              disabled={busy}
              onClick={() => onAction('start', order.id)}
            >
              <Play className="size-4 mr-1" /> Nhận pha
            </Button>
            <Button
              size="sm"
              className="bg-emerald-600 hover:bg-emerald-700 text-white btn-push flex-1 h-10 text-sm font-semibold"
              disabled={busy}
              onClick={() => onAction('quickFinish', order.id)}
            >
              <Check className="size-4 mr-1" /> Xong ngay
            </Button>
          </>
        ) : (
          <Button
            size="sm"
            variant="default"
            className="bg-emerald-600 hover:bg-emerald-700 flex-1 h-10 text-sm font-semibold"
            disabled={busy}
            onClick={() => {
              if (order.assignedTo && order.assignedTo !== currentUserName && !isAdmin) {
                if (!confirm(`Đơn ${order.code} do ${order.assignedTo} đang pha. Đánh dấu xong giúp?`)) return
              }
              onAction('finish', order.id)
            }}
          >
            <Check className="size-4 mr-1" /> Xong món
          </Button>
        )}
        <Button
          size="sm"
          variant="outline"
          className="text-primary border-primary h-10 w-10 p-0 shrink-0"
          disabled={busy}
          aria-label={`Hủy đơn ${order.code}`}
          onClick={() => {
            if (confirm(`Hủy ${order.code}?`)) onAction('cancel', order.id)
          }}
        >
          <X className="size-4" />
        </Button>
      </div>
    </motion.div>
  )
}

function tryBeep() {
  try {
    const ctx = new (window.AudioContext || (window as any).webkitAudioContext)()
    const t = ctx.currentTime
    ;[0, 0.18].forEach((off) => {
      const o = ctx.createOscillator()
      const g = ctx.createGain()
      o.type = 'sine'
      o.frequency.value = 900
      g.gain.setValueAtTime(0.0001, t + off)
      g.gain.exponentialRampToValueAtTime(0.35, t + off + 0.02)
      g.gain.exponentialRampToValueAtTime(0.0001, t + off + 0.16)
      o.connect(g)
      g.connect(ctx.destination)
      o.start(t + off)
      o.stop(t + off + 0.2)
    })
  } catch {}
}
