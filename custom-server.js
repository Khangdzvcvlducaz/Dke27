/**
 * Unified production server — runs Next.js standalone + Socket.io on the SAME port ($PORT).
 *
 * - Uses standard Socket.io path '/socket.io' so it never intercepts Next.js HTTP routes.
 * - Attaches Socket.io on the server's 'listening' event so Next.js registers all request
 *   listeners first, allowing Engine.IO to cleanly wrap them without ERR_HTTP_HEADERS_SENT.
 * - Exposes globalThis.__dkeIo so Next.js API routes broadcast events in-process (<0.1ms)
 *   with zero localhost loopback sockets or reconnect spam.
 */
/* eslint-disable @typescript-eslint/no-require-imports */

const fs = require('fs')
const http = require('http')
const path = require('path')

function loadSocketIO() {
  try {
    return require('socket.io')
  } catch {
    return require(path.join(__dirname, '..', '..', 'node_modules', 'socket.io'))
  }
}

const originalCreateServer = http.createServer
http.createServer = function () {
  const args = Array.prototype.slice.call(arguments)
  const server = originalCreateServer.apply(http, args)

  // Restore immediately so only the primary Next.js HTTP server is intercepted.
  http.createServer = originalCreateServer

  server.once('listening', function () {
    try {
      const SocketIO = loadSocketIO()
      const Server = SocketIO.Server || SocketIO
      const io = new Server(server, {
        path: '/socket.io',
        cors: { origin: '*', methods: ['GET', 'POST'] },
        pingTimeout: 60000,
        pingInterval: 25000,
      })

      globalThis.__dkeIo = io

      io.on('connection', function (socket) {
        socket.on('join', function (room) {
          if (!room) return
          socket.join('cafe:' + room)
          socket.emit('joined', room)
        })

        socket.on('order:new', function (payload) {
          if (!payload || !payload.room) return
          socket.to('cafe:' + payload.room).emit('order:new', payload.order)
        })

        socket.on('order:update', function (payload) {
          if (!payload || !payload.room) return
          socket.to('cafe:' + payload.room).emit('order:update', payload.order)
        })

        socket.on('order:delete', function (payload) {
          if (!payload || !payload.room) return
          socket.to('cafe:' + payload.room).emit('order:delete', { id: payload.id })
        })

        socket.on('settings:update', function (payload) {
          if (!payload || !payload.room) return
          socket.to('cafe:' + payload.room).emit('settings:update', {})
        })

        socket.on('menu:update', function (payload) {
          if (!payload || !payload.room) return
          socket.to('cafe:' + payload.room).emit('menu:update', {})
        })

        socket.on('staff:update', function (payload) {
          if (!payload || !payload.room) return
          socket.to('cafe:' + payload.room).emit('staff:update', {})
        })

        socket.on('ping', function () {
          socket.emit('pong')
        })
      })

      console.log('[socket] Socket.io attached on /socket.io (unified server)')
    } catch (e) {
      console.warn('[socket] Failed to attach Socket.io:', e.message)
    }
  })

  return server
}

const localServer = path.join(__dirname, 'server.js')
const standaloneServer = path.join(__dirname, '.next', 'standalone', 'server.js')
if (fs.existsSync(localServer)) {
  require(localServer)
} else {
  require(standaloneServer)
}
