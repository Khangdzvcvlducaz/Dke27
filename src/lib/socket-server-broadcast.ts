import { io as ioc, Socket } from 'socket.io-client'

// Server-side broadcast helper:
// 1. Preferred path (unified standalone server via custom-server.js):
//    Emits directly in-process through globalThis.__dkeIo (<0.1ms, zero loopback,
//    zero reconnect spam, zero memory leak).
// 2. Fallback path (dev / separate mini-service when REALTIME_URL is explicitly set
//    or in non-production): uses a singleton socket.io-client with a capped pending
//    buffer (max 50 events) and throttled error logs.

interface InProcessIo {
  to: (room: string) => { emit: (event: string, data: any) => void }
}

const MAX_PENDING = 50
let _socket: Socket | null = null
let _connecting = false
let _lastErrLogAt = 0
const _pending: Array<{ event: string; data: any }> = []

function getInProcessIo(): InProcessIo | null {
  return ((globalThis as unknown as { __dkeIo?: InProcessIo }).__dkeIo) || null
}

function getFallbackSocket(): Socket | null {
  if (_socket && _socket.connected) return _socket
  if (_connecting) return _socket

  // Only open an external loopback client if REALTIME_URL is explicitly provided
  // or when running in local development alongside mini-services/realtime-sync.
  const url = process.env.REALTIME_URL || (process.env.NODE_ENV !== 'production' ? 'http://localhost:3030' : '')
  if (!url) return null

  const path = url.includes(':3030') ? '/' : '/socket.io'
  _connecting = true
  try {
    _socket = ioc(url, {
      path,
      transports: ['websocket'],
      reconnection: true,
      reconnectionAttempts: Infinity,
      reconnectionDelay: 2000,
      reconnectionDelayMax: 15000,
    })
    _socket.on('connect', () => {
      _connecting = false
      while (_pending.length > 0) {
        const item = _pending.shift()!
        try { _socket?.emit(item.event, item.data) } catch {}
      }
    })
    _socket.on('connect_error', (err: any) => {
      _connecting = false
      const now = Date.now()
      if (now - _lastErrLogAt > 30000) {
        _lastErrLogAt = now
        console.warn('[socket-server] connect error:', err?.message || 'unknown')
      }
    })
  } catch {
    _connecting = false
    return null
  }
  return _socket
}

function enqueuePending(event: string, data: any) {
  _pending.push({ event, data })
  if (_pending.length > MAX_PENDING) {
    _pending.shift()
  }
}

export function broadcastOrderUpdate(room: string, order: any): void {
  const io = getInProcessIo()
  if (io) {
    try { io.to(`cafe:${room}`).emit('order:update', order) } catch {}
    return
  }
  const s = getFallbackSocket()
  if (!s) return
  try {
    if (s.connected) s.emit('order:update', { room, order })
    else enqueuePending('order:update', { room, order })
  } catch {}
}

export function broadcastOrderNew(room: string, order: any): void {
  const io = getInProcessIo()
  if (io) {
    try { io.to(`cafe:${room}`).emit('order:new', order) } catch {}
    return
  }
  const s = getFallbackSocket()
  if (!s) return
  try {
    if (s.connected) s.emit('order:new', { room, order })
    else enqueuePending('order:new', { room, order })
  } catch {}
}
