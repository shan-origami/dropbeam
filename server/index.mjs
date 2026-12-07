/**
 * DropBeam server
 *
 *  - Serves the app (Vite middleware in development, static build in production)
 *  - Room-based signaling for WebRTC negotiation and public key exchange
 *  - Binary relay fallback: forwards opaque encrypted frames between peers
 *
 * The server never sees file contents in plaintext and persists nothing.
 * Rooms live in memory only and disappear when the last device leaves.
 */

import { createServer } from 'node:http'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { randomBytes } from 'node:crypto'
import express from 'express'
import { WebSocketServer } from 'ws'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const PORT = Number(process.env.PORT) || 3000
const DEV = process.env.NODE_ENV !== 'production'
const MAX_PEERS = 8
const MAX_ROOMS = 500
const MAX_PAYLOAD = 1024 * 1024
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
const PREVIEW_HOSTS = (process.env.PREVIEW_HOSTNAME || '')
  .split(',')
  .map((host) => host.trim())
  .filter(Boolean)

/** Rooms: code -> { code, createdAt, peers: Map<id, client> } */
const rooms = new Map()
/** Live sockets -> client, so the heartbeat can drop dead connections. */
const clients = new Map()

function randomId() {
  return randomBytes(8).toString('hex') // 16 ASCII bytes, used as a binary address
}

function normalizeCode(value) {
  return String(value ?? '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, 6)
}

function randomCode() {
  for (;;) {
    const bytes = randomBytes(6)
    let code = ''
    for (let i = 0; i < 6; i += 1) code += CODE_ALPHABET[bytes[i] % CODE_ALPHABET.length]
    if (!rooms.has(code)) return code
  }
}

function cleanName(value, fallback) {
  const text =
    typeof value === 'string' ? value.replace(/[\u0000-\u001f\u007f<>]/g, '').trim() : ''
  return (text || fallback).slice(0, 40)
}

function send(ws, message) {
  if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(message))
}

function peerList(room, excludeId) {
  return [...room.peers.values()]
    .filter((peer) => peer.id !== excludeId)
    .map((peer) => ({ id: peer.id, name: peer.name, platform: peer.platform }))
}

function broadcast(room, message, exceptId) {
  for (const peer of room.peers.values()) {
    if (peer.id !== exceptId) send(peer.ws, message)
  }
}

function leaveRoom(client) {
  if (!client.room) return
  const room = rooms.get(client.room)
  client.room = null
  if (!room) return
  room.peers.delete(client.id)
  if (room.peers.size === 0) rooms.delete(room.code)
  else broadcast(room, { t: 'peer-leave', id: client.id })
}

function handleSignalMessage(client, message) {
  switch (message.t) {
    case 'create': {
      if (rooms.size >= MAX_ROOMS) {
        send(client.ws, { t: 'error', code: 'server-busy', message: 'Server is busy, try again.' })
        return
      }
      leaveRoom(client)
      client.name = cleanName(message.name, 'Device')
      client.platform = cleanName(message.platform, 'Web')
      // A device may ask for its own memorable code. Fall back to a random one
      // when it is malformed or already handed out to another pairing.
      const requested = normalizeCode(message.code)
      const preferred = requested.length >= 4 ? requested : ''
      const code = preferred && !rooms.has(preferred) ? preferred : randomCode()
      const room = { code, createdAt: Date.now(), peers: new Map() }
      rooms.set(room.code, room)
      room.peers.set(client.id, client)
      client.room = room.code
      send(client.ws, {
        t: 'room',
        code: room.code,
        self: client.id,
        peers: peerList(room, client.id),
        preferred,
        custom: Boolean(preferred) && code === preferred,
      })
      break
    }
    case 'join': {
      const code = normalizeCode(message.code)
      const room = rooms.get(code)
      if (!room) {
        // Slow down anyone fishing for pairing codes.
        client.failedJoins = (client.failedJoins ?? 0) + 1
        send(client.ws, {
          t: 'error',
          code: 'room-not-found',
          message: 'No device is online with that code.',
        })
        if (client.failedJoins > 12) client.ws.close()
        return
      }
      client.failedJoins = 0
      if (room.peers.size >= MAX_PEERS) {
        send(client.ws, {
          t: 'error',
          code: 'room-full',
          message: `That pairing already has ${MAX_PEERS} devices.`,
        })
        return
      }
      if (client.room === code) {
        send(client.ws, { t: 'room', code, self: client.id, peers: peerList(room, client.id) })
        return
      }
      leaveRoom(client)
      client.name = cleanName(message.name, 'Device')
      client.platform = cleanName(message.platform, 'Web')
      room.peers.set(client.id, client)
      client.room = code
      send(client.ws, { t: 'room', code, self: client.id, peers: peerList(room, client.id) })
      broadcast(
        room,
        { t: 'peer-join', peer: { id: client.id, name: client.name, platform: client.platform } },
        client.id,
      )
      break
    }
    case 'signal': {
      const room = client.room ? rooms.get(client.room) : null
      if (!room) return
      const target = room.peers.get(String(message.to))
      if (!target) return
      send(target.ws, { t: 'signal', from: client.id, payload: message.payload })
      break
    }
    case 'rename': {
      client.name = cleanName(message.name, client.name)
      const room = client.room ? rooms.get(client.room) : null
      if (room) broadcast(room, { t: 'peer-rename', id: client.id, name: client.name }, client.id)
      break
    }
    case 'chat': {
      const room = client.room ? rooms.get(client.room) : null
      if (!room) return
      const text = String(message.text ?? '')
        .replace(/[\u0000-\u001f\u007f]/g, ' ')
        .trim()
        .slice(0, 1000)
      if (!text) return
      const out = { t: 'chat', id: client.id, name: client.name, text, at: Date.now() }
      // Echo to the sender too, so every device renders the same conversation.
      for (const peer of room.peers.values()) send(peer.ws, out)
      break
    }
    case 'ping':
      send(client.ws, { t: 'pong' })
      break
    default:
      break
  }
}

function handleRelay(client, frame) {
  if (!client.room || frame.length < 17) return
  const room = rooms.get(client.room)
  if (!room) return
  const destination = frame.subarray(0, 16).toString('ascii')
  const target = room.peers.get(destination)
  if (!target) return
  const outbound = Buffer.concat([Buffer.from(client.id, 'ascii'), frame.subarray(16)])
  if (target.ws.readyState === target.ws.OPEN) target.ws.send(outbound)
}

// ---------------------------------------------------------------------------

const app = express()
app.disable('x-powered-by')

app.get('/api/health', (_req, res) => {
  let peers = 0
  for (const room of rooms.values()) peers += room.peers.size
  res.setHeader('cache-control', 'no-store')
  res.json({ ok: true, rooms: rooms.size, peers, uptime: Math.round(process.uptime()) })
})

const httpServer = createServer(app)
const wss = new WebSocketServer({ server: httpServer, path: '/ws', maxPayload: MAX_PAYLOAD })

wss.on('connection', (ws) => {
  const client = { id: randomId(), name: 'Device', platform: 'Web', room: null, ws, alive: true }
  clients.set(ws, client)
  ws.on('pong', () => {
    client.alive = true
  })
  ws.on('message', (data, isBinary) => {
    try {
      if (isBinary) {
        handleRelay(client, Buffer.isBuffer(data) ? data : Buffer.from(data))
      } else {
        const message = JSON.parse(data.toString())
        if (message && typeof message.t === 'string') handleSignalMessage(client, message)
      }
    } catch {
      // Malformed frames are dropped; a broken peer cannot break the room.
    }
  })
  ws.on('close', () => {
    clients.delete(ws)
    leaveRoom(client)
  })
  ws.on('error', () => {
    try {
      ws.close()
    } catch {
      /* already closed */
    }
  })
})

// Drop sockets that stopped answering: a phone that lost signal must not stay
// listed as a device another peer keeps trying to send to.
const heartbeat = setInterval(() => {
  for (const ws of wss.clients) {
    if (ws.readyState !== ws.OPEN) continue
    const client = clients.get(ws)
    if (!client) continue
    if (!client.alive) {
      try {
        ws.terminate()
      } catch {
        /* already gone */
      }
      continue
    }
    client.alive = false
    ws.ping()
  }
}, 30000)
heartbeat.unref?.()

if (DEV) {
  const { createServer: createViteServer } = await import('vite')
  const vite = await createViteServer({
    root,
    appType: 'spa',
    server: {
      middlewareMode: true,
      hmr: { server: httpServer },
      allowedHosts: PREVIEW_HOSTS.length ? [...PREVIEW_HOSTS, 'localhost', '127.0.0.1'] : true,
    },
  })
  app.use(vite.middlewares)
} else {
  const dist = path.join(root, 'dist')
  app.use(express.static(dist, { index: false, maxAge: '1h' }))
  app.get('*', (_req, res) => res.sendFile(path.join(dist, 'index.html')))
}

httpServer.listen(PORT, '0.0.0.0', () => {
  console.log(`DropBeam listening on http://0.0.0.0:${PORT} (${DEV ? 'development' : 'production'})`)
})

function shutdown() {
  clearInterval(heartbeat)
  for (const ws of wss.clients) ws.close()
  httpServer.close(() => process.exit(0))
  setTimeout(() => process.exit(0), 3000).unref()
}
process.on('SIGTERM', shutdown)
process.on('SIGINT', shutdown)
