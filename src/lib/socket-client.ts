'use client'

import { io, Socket } from 'socket.io-client'

let socket: Socket | null = null

// Detect Socket.io endpoint & path:
// - Legacy Caddy proxy (port 81) forwards ?XTransformPort=3030 to mini-service on path '/'.
// - Unified standalone server (Render/Railway/Fly/localhost/custom domain) mounts Socket.io
//   on the same origin at standard path '/socket.io'.
function detectSocketConfig(): { url: string; path: string } {
  if (typeof window === 'undefined') {
    return { url: '/', path: '/socket.io' }
  }
  const port = window.location.port || ''
  if (port === '81') {
    return { url: '/?XTransformPort=3030', path: '/' }
  }
  return { url: '/', path: '/socket.io' }
}

export function getSocket(room: string): Socket {
  if (socket && socket.connected) {
    if (room) socket.emit('join', room)
    return socket
  }
  if (!socket) {
    const { url, path } = detectSocketConfig()
    socket = io(url, {
      path,
      transports: ['websocket', 'polling'],
      reconnection: true,
      reconnectionAttempts: Infinity,
      reconnectionDelay: 2000,
      reconnectionDelayMax: 10000,
    })
    socket.on('connect', () => {
      console.log('[socket] connected', socket?.id)
    })
    socket.on('disconnect', (reason) => {
      console.log('[socket] disconnected:', reason)
    })
    socket.on('connect_error', (err) => {
      console.warn('[socket] connect_error:', err.message)
    })
  }
  if (room) {
    socket.emit('join', room)
  }
  return socket
}

export function disconnectSocket() {
  if (socket) {
    socket.disconnect()
    socket = null
  }
}

export function broadcastOrderNew(room: string, order: any) {
  getSocket(room).emit('order:new', { room, order })
}

export function broadcastOrderUpdate(room: string, order: any) {
  getSocket(room).emit('order:update', { room, order })
}

export function broadcastOrderDelete(room: string, id: string) {
  getSocket(room).emit('order:delete', { room, id })
}

export function broadcastSettingsUpdate(room: string) {
  getSocket(room).emit('settings:update', { room })
}

export function broadcastMenuUpdate(room: string) {
  getSocket(room).emit('menu:update', { room })
}

export function broadcastStaffUpdate(room: string) {
  getSocket(room).emit('staff:update', { room })
}
