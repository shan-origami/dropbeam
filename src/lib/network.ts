/**
 * Transport layer.
 *
 * Every device joins a room over WebSocket. Peers exchange ECDH public keys
 * through that channel and then attempt a direct WebRTC data channel. Frames
 * that cannot go peer-to-peer are sent through the room relay, still encrypted.
 */

import { createKeyPair, deriveBaseKey } from './crypto'
import { DC_HIGH_WATER, WS_HIGH_WATER } from './protocol'

export type NetStatus = 'idle' | 'connecting' | 'online' | 'offline'

export interface PeerInfo {
  id: string
  name: string
  platform: string
}

/** A chat line as it arrives from the room. */
export interface IncomingChat {
  id: string
  name: string
  text: string
  at: number
}

export interface NetworkHandlers {
  status: (status: NetStatus, error?: string) => void
  /** custom is true when the room uses the code this device asked for. */
  room: (code: string | null, custom?: boolean) => void
  peers: (peers: PeerInfo[]) => void
  frame: (from: string, frame: ArrayBuffer) => void
  chat: (message: IncomingChat) => void
}

interface KeyEntry {
  promise: Promise<CryptoKey>
  resolve: (key: CryptoKey) => void
  settled: boolean
}

interface RtcPeer {
  pc: RTCPeerConnection
  dc: RTCDataChannel | null
  pending: RTCIceCandidateInit[]
  hasRemote: boolean
  timer: ReturnType<typeof setTimeout> | null
}

const RTC_BOOT_TIMEOUT = 12000
const ROOM_KEY = 'dropbeam.room.code'
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

/** The pairing this device was last in, so a reload does not lose the code. */
function savedRoom(): string {
  try {
    return String(localStorage.getItem(ROOM_KEY) ?? '')
      .toUpperCase()
      .replace(/[^A-Z0-9]/g, '')
      .slice(0, 6)
  } catch {
    return ''
  }
}

function rememberRoom(code: string | null): void {
  try {
    if (code) localStorage.setItem(ROOM_KEY, code)
    else localStorage.removeItem(ROOM_KEY)
  } catch {
    /* private mode */
  }
}

function ascii16(id: string): Uint8Array {
  const out = new Uint8Array(16)
  const bytes = new TextEncoder().encode(id)
  out.set(bytes.subarray(0, 16))
  return out
}

export class Network {
  private ws: WebSocket | null = null
  private id = ''
  private code: string | null = null
  /** The room this device is in (or last was in), used to rejoin after a drop. */
  private roomCode: string | null = null
  /** The code this device wanted, for one retry when two devices cold-start together. */
  private wantedCode = ''
  private wantedRetried = false
  private joinRetry: ReturnType<typeof setTimeout> | null = null
  private peers = new Map<string, PeerInfo>()
  private keys = new Map<string, KeyEntry>()
  private rtcPeers = new Map<string, RtcPeer>()
  private keyPair: Awaited<ReturnType<typeof createKeyPair>> | null = null
  private mode: { create: true } | { join: string } = { create: true }
  private disposed = false
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null
  private pingTimer: ReturnType<typeof setInterval> | null = null
  private started = false

  constructor(
    private handlers: NetworkHandlers,
    private name: string,
    private platform: string,
    private preferredCode = '',
  ) {
    // Pick the pairing back up where this device left it (a reload, a reopened
    // app or a server restart must not orphan the other device).
    this.roomCode = savedRoom() || null
    this.wantedCode = this.roomCode ?? ''
  }

  /** Rename this device and tell the room it is already in. */
  setName(name: string): void {
    if (!name || name === this.name) return
    this.name = name
    if (this.started) this.sendJson({ t: 'rename', name })
  }

  /** Change the code this device asks for the next time it hosts a pairing. */
  setPreferredCode(code: string): void {
    if (code === this.preferredCode) return
    this.preferredCode = code
    // Re-open the room only while it is empty; with devices already paired the
    // new code applies the next time this device starts a pairing.
    if (this.started && !('join' in this.mode) && this.peers.size === 0) {
      this.roomCode = null
      this.wantedCode = code
      this.wantedRetried = false
      this.sendJson(this.roomMessage())
    }
  }

  /** Send a chat line to everyone in the room. */
  sendChat(text: string): void {
    this.sendJson({ t: 'chat', text })
  }

  get peerId(): string {
    return this.id
  }

  get connected(): boolean {
    return this.ws?.readyState === WebSocket.OPEN
  }

  async start(joinCode?: string): Promise<void> {
    if (!this.keyPair) this.keyPair = await createKeyPair()
    const target = joinCode ? joinCode.toUpperCase() : null
    const sameTarget =
      target === null ? !('join' in this.mode) : 'join' in this.mode && this.mode.join === target
    this.mode = target ? { join: target } : { create: true }
    // A different pairing means a different room: stop resuming the old one.
    // Starting fresh instead resumes the pairing this device was last in, so a
    // reload or a reopened app keeps the same code.
    if (!sameTarget) {
      this.roomCode = target ? target : savedRoom() || null
      this.wantedCode = this.roomCode ?? ''
      this.wantedRetried = false
    }
    if (this.started) {
      this.sendJson(this.roomMessage())
      return
    }
    this.started = true
    this.connect()
  }

  private connect(): void {
    if (this.disposed || !this.keyPair) return
    this.handlers.status('connecting')
    const protocol = location.protocol === 'https:' ? 'wss' : 'ws'
    const ws = new WebSocket(`${protocol}://${location.host}/ws`)
    ws.binaryType = 'arraybuffer'
    this.ws = ws

    ws.onopen = () => {
      this.handlers.status('online')
      if (this.joinRetry) {
        clearTimeout(this.joinRetry)
        this.joinRetry = null
      }
      // Coming back from a dropped socket: slip back into the same room instead
      // of minting a new pairing code the other device does not know.
      this.sendJson(this.resumeMessage())
      if (this.pingTimer) clearInterval(this.pingTimer)
      this.pingTimer = setInterval(() => this.sendJson({ t: 'ping' }), 25000)
    }

    ws.onmessage = (event) => {
      if (typeof event.data === 'string') this.handleJson(event.data)
      else if (event.data instanceof ArrayBuffer) this.handleRelay(event.data)
    }

    ws.onclose = () => {
      this.ws = null
      if (this.pingTimer) clearInterval(this.pingTimer)
      this.pingTimer = null
      this.resetPeers()
      if (this.disposed) return
      this.handlers.status('offline')
      if (this.reconnectTimer) clearTimeout(this.reconnectTimer)
      this.reconnectTimer = setTimeout(() => this.connect(), 1500)
    }

    ws.onerror = () => {
      /* close event follows */
    }
  }

  /** Create/join payload — always carries this device's identity. */
  private roomMessage(): Record<string, unknown> {
    const identity = { name: this.name, platform: this.platform }
    return 'join' in this.mode
      ? { t: 'join', code: this.mode.join, ...identity }
      : { t: 'create', ...identity, code: this.roomCode ?? (this.preferredCode || undefined) }
  }

  /** First message on a socket: rejoin the old room when there is one. */
  private resumeMessage(): Record<string, unknown> {
    if (!this.roomCode) return this.roomMessage()
    return { t: 'join', code: this.roomCode, name: this.name, platform: this.platform }
  }

  private sendJson(message: Record<string, unknown>): void {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(message))
  }

  private handleJson(raw: string): void {
    let message: Record<string, any>
    try {
      message = JSON.parse(raw)
    } catch {
      return
    }
    switch (message.t) {
      case 'room': {
        this.id = message.self
        this.code = message.code
        this.roomCode = message.code
        rememberRoom(message.code)
        // Both devices cold-started at the same moment and the server gave this
        // one a different code: try the pairing we wanted once before settling.
        if (
          this.wantedCode &&
          message.code !== this.wantedCode &&
          !this.wantedRetried &&
          this.peers.size === 0
        ) {
          this.wantedRetried = true
          const wanted = this.wantedCode
          setTimeout(() => {
            if (this.disposed || this.peers.size > 0 || this.code === wanted) return
            this.sendJson({ t: 'join', code: wanted, name: this.name, platform: this.platform })
          }, 1200)
        }
        this.peers.clear()
        for (const peer of message.peers ?? []) {
          if (peer.id !== this.id) this.peers.set(peer.id, peer)
        }
        this.handlers.room(this.code, Boolean(message.custom))
        this.handlers.peers([...this.peers.values()])
        for (const peer of this.peers.values()) this.sendPublicKey(peer.id)
        break
      }
      case 'peer-rename': {
        const peer = this.peers.get(String(message.id))
        if (!peer) break
        peer.name = String(message.name ?? peer.name)
        this.peers.set(peer.id, peer)
        this.handlers.peers([...this.peers.values()])
        break
      }
      case 'peer-join': {
        const peer = message.peer as PeerInfo
        this.peers.set(peer.id, peer)
        this.handlers.peers([...this.peers.values()])
        this.sendPublicKey(peer.id)
        void this.initiateRtc(peer.id)
        break
      }
      case 'peer-leave': {
        const id = String(message.id)
        this.peers.delete(id)
        this.keys.delete(id)
        this.dropRtc(id)
        this.handlers.peers([...this.peers.values()])
        break
      }
      case 'signal':
        void this.handleSignal(String(message.from), message.payload)
        break
      case 'chat': {
        const text = String(message.text ?? '')
        if (!text) break
        this.handlers.chat({
          id: String(message.id ?? ''),
          name: String(message.name ?? 'Device'),
          text,
          at: Number(message.at) || Date.now(),
        })
        break
      }
      case 'error': {
        const reason = String(message.code ?? '')
        if (reason === 'room-not-found') {
          // Our room is gone (server restarted, or the host left).
          if ('join' in this.mode) {
            this.handlers.status('connecting')
            this.retryJoin()
            return
          }
          // Re-open the room under the same code so waiting devices can follow.
          this.sendJson(this.roomMessage())
          return
        }
        this.handlers.status('offline', String(message.message ?? 'Connection failed'))
        break
      }
      default:
        break
    }
  }

  /** Keep trying to reach a room whose host has not come back yet. */
  private retryJoin(): void {
    if (this.joinRetry || this.disposed) return
    this.joinRetry = setTimeout(() => {
      this.joinRetry = null
      if (this.disposed || !this.ws || this.ws.readyState !== WebSocket.OPEN) return
      this.sendJson(this.roomMessage())
    }, 4000)
  }

  private handleRelay(buffer: ArrayBuffer): void {
    if (buffer.byteLength < 17) return
    const from = new TextDecoder().decode(new Uint8Array(buffer, 0, 16)).replace(/\0+$/, '')
    if (!from) return
    this.handlers.frame(from, buffer.slice(16))
  }

  // -- key agreement --------------------------------------------------------

  private sendPublicKey(peerId: string): void {
    if (!this.keyPair) return
    this.sendSignal(peerId, { kind: 'key', key: this.keyPair.publicKey })
  }

  private keyEntry(peerId: string): KeyEntry {
    let entry = this.keys.get(peerId)
    if (!entry) {
      let resolve!: (key: CryptoKey) => void
      const promise = new Promise<CryptoKey>((res) => {
        resolve = res
      })
      entry = { promise, resolve, settled: false }
      this.keys.set(peerId, entry)
    }
    return entry
  }

  baseKey(peerId: string): Promise<CryptoKey> {
    return this.keyEntry(peerId).promise
  }

  private async handleSignal(peerId: string, payload: any): Promise<void> {
    if (!payload || !this.keyPair) return
    if (payload.kind === 'key') {
      const entry = this.keyEntry(peerId)
      if (entry.settled) return
      try {
        const key = await deriveBaseKey(this.keyPair.privateKey, String(payload.key))
        entry.settled = true
        entry.resolve(key)
      } catch {
        /* Retry on the next key exchange. */
      }
      return
    }
    if (payload.kind === 'offer') {
      const rtc = this.rtcPeer(peerId, false)
      await rtc.pc.setRemoteDescription(payload.sdp)
      rtc.hasRemote = true
      await this.flushCandidates(peerId, rtc)
      const answer = await rtc.pc.createAnswer()
      await rtc.pc.setLocalDescription(answer)
      this.sendSignal(peerId, { kind: 'answer', sdp: rtc.pc.localDescription?.toJSON() })
      return
    }
    if (payload.kind === 'answer') {
      const rtc = this.rtcPeers.get(peerId)
      if (!rtc || rtc.pc.signalingState === 'stable') return
      await rtc.pc.setRemoteDescription(payload.sdp)
      rtc.hasRemote = true
      await this.flushCandidates(peerId, rtc)
      return
    }
    if (payload.kind === 'ice' && payload.candidate) {
      const rtc = this.rtcPeers.get(peerId)
      if (!rtc) return
      if (rtc.hasRemote) {
        try {
          await rtc.pc.addIceCandidate(payload.candidate)
        } catch {
          /* candidate may arrive after close */
        }
      } else {
        rtc.pending.push(payload.candidate)
      }
    }
  }

  private async flushCandidates(peerId: string, rtc: RtcPeer): Promise<void> {
    const pending = rtc.pending.splice(0, rtc.pending.length)
    for (const candidate of pending) {
      try {
        await rtc.pc.addIceCandidate(candidate)
      } catch {
        /* ignore stale candidates */
      }
    }
    void peerId
  }

  private sendSignal(to: string, payload: unknown): void {
    this.sendJson({ t: 'signal', to, payload })
  }

  // -- direct channel -------------------------------------------------------

  private rtcPeer(peerId: string, createDataChannel: boolean): RtcPeer {
    const existing = this.rtcPeers.get(peerId)
    if (existing) return existing

    const pc = new RTCPeerConnection({
      iceServers: [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] }],
    })
    const rtc: RtcPeer = { pc, dc: null, pending: [], hasRemote: false, timer: null }
    this.rtcPeers.set(peerId, rtc)

    pc.onicecandidate = (event) => {
      if (event.candidate) this.sendSignal(peerId, { kind: 'ice', candidate: event.candidate.toJSON() })
    }
    pc.ondatachannel = (event) => this.attachChannel(peerId, rtc, event.channel)
    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'failed' || pc.connectionState === 'closed') this.dropRtc(peerId)
    }
    rtc.timer = setTimeout(() => {
      if (rtc.dc?.readyState !== 'open') this.dropRtc(peerId)
    }, RTC_BOOT_TIMEOUT)

    if (createDataChannel) {
      this.attachChannel(peerId, rtc, pc.createDataChannel('beam', { ordered: true }))
    }
    return rtc
  }

  private attachChannel(peerId: string, rtc: RtcPeer, dc: RTCDataChannel): void {
    rtc.dc = dc
    dc.binaryType = 'arraybuffer'
    dc.bufferedAmountLowThreshold = DC_HIGH_WATER / 2
    dc.onopen = () => {
      if (rtc.timer) clearTimeout(rtc.timer)
      rtc.timer = null
    }
    dc.onmessage = (event) => {
      if (event.data instanceof ArrayBuffer) this.handlers.frame(peerId, event.data)
    }
    dc.onclose = () => this.dropRtc(peerId)
  }

  private async initiateRtc(peerId: string): Promise<void> {
    try {
      const rtc = this.rtcPeer(peerId, true)
      const offer = await rtc.pc.createOffer()
      await rtc.pc.setLocalDescription(offer)
      this.sendSignal(peerId, { kind: 'offer', sdp: rtc.pc.localDescription?.toJSON() })
    } catch {
      this.dropRtc(peerId)
    }
  }

  private dropRtc(peerId: string): void {
    const rtc = this.rtcPeers.get(peerId)
    if (!rtc) return
    this.rtcPeers.delete(peerId)
    if (rtc.timer) clearTimeout(rtc.timer)
    try {
      rtc.dc?.close()
      rtc.pc.close()
    } catch {
      /* already closed */
    }
  }

  private resetPeers(): void {
    this.peers.clear()
    this.keys.clear()
    for (const id of [...this.rtcPeers.keys()]) this.dropRtc(id)
    this.handlers.peers([])
    // The room code is kept on purpose: a reconnect slips back into the same
    // room, and the code stays visible on screen while the link is down.
  }

  /** Send a frame, preferring the direct channel and falling back to the relay. */
  async send(peerId: string, frame: ArrayBuffer): Promise<void> {
    const rtc = this.rtcPeers.get(peerId)
    // maxMessageSize is implemented by browsers but missing from lib.dom.
    const dc = rtc?.dc as (RTCDataChannel & { maxMessageSize?: number }) | null | undefined
    const maxMessage = dc?.maxMessageSize ?? 0
    const fitsChannel = maxMessage === 0 || frame.byteLength <= maxMessage
    if (dc && dc.readyState === 'open' && fitsChannel) {
      while (dc.bufferedAmount > DC_HIGH_WATER) await sleep(8)
      try {
        dc.send(frame)
        return
      } catch {
        // Oversized or broken channel: drop it and use the encrypted relay instead.
        this.dropRtc(peerId)
      }
    }
    const ws = this.ws
    if (!ws || ws.readyState !== WebSocket.OPEN) throw new Error('Not connected to the room')
    while (ws.bufferedAmount > WS_HIGH_WATER) await sleep(10)
    const outbound = new Uint8Array(16 + frame.byteLength)
    outbound.set(ascii16(peerId), 0)
    outbound.set(new Uint8Array(frame), 16)
    ws.send(outbound.buffer)
  }

  dispose(): void {
    this.disposed = true
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer)
    if (this.joinRetry) clearTimeout(this.joinRetry)
    if (this.pingTimer) clearInterval(this.pingTimer)
    this.reconnectTimer = null
    this.joinRetry = null
    this.pingTimer = null
    this.resetPeers()
    try {
      this.ws?.close()
    } catch {
      /* ignore */
    }
    this.ws = null
  }
}
