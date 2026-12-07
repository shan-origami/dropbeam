/**
 * Beam — the transfer engine and app state store.
 *
 * Sender: offers a batch of files, streams encrypted chunks on accept.
 * Receiver: accepts, decrypts chunks into IndexedDB, assembles the final blob.
 */

import { useSyncExternalStore } from 'react'
import { Network, type IncomingChat, type NetStatus, type PeerInfo } from './network'
import {
  CHUNK_SIZE,
  MAX_FILE_BYTES,
  chunksFor,
  controlMessage,
  decodeFrame,
  encodeFrame,
  readControl,
  uid,
  type FileMeta,
} from './protocol'
import { decryptChunk, deriveTransferKey, encryptChunk } from './crypto'
import {
  dropParts,
  getBlob,
  getParts,
  listMeta,
  putPart,
  removeFile,
  saveBlob,
  saveMeta,
  type StoredFileMeta,
} from './db'

export type TransferStatus =
  | 'offered'
  | 'active'
  | 'complete'
  | 'declined'
  | 'failed'
  | 'canceled'

export interface Transfer {
  id: string
  name: string
  size: number
  mime: string
  direction: 'in' | 'out'
  peerId: string
  peerName: string
  status: TransferStatus
  bytes: number
  createdAt: number
  startedAt?: number
  error?: string
}

export interface IncomingRequest {
  requestId: string
  peerId: string
  peerName: string
  files: FileMeta[]
  createdAt: number
}

/** One line in the paired-device chat. */
export interface ChatEntry {
  id: string
  from: string
  name: string
  text: string
  at: number
  self: boolean
}

export interface BeamState {
  net: NetStatus
  code: string | null
  /** True when the room runs on the custom code this device saved. */
  codeCustom: boolean
  preferredCode: string
  peers: PeerInfo[]
  me: { id: string; name: string; platform: string }
  transfers: Transfer[]
  incoming: IncomingRequest[]
  inbox: StoredFileMeta[]
  chat: ChatEntry[]
  error: string | null
}

/** Key agreement must not leave a transfer spinning forever. */
function withKeyTimeout(promise: Promise<CryptoKey>): Promise<CryptoKey> {
  return Promise.race([
    promise,
    new Promise<CryptoKey>((_, reject) => {
      setTimeout(
        () => reject(new Error('Could not establish an encrypted channel with that device')),
        15000,
      )
    }),
  ])
}

interface OutRequest {
  requestId: string
  peerId: string
  metas: FileMeta[]
  files: File[]
}

interface OutFile {
  tid: string
  peerId: string
  file: File
  canceled: boolean
}

interface InFile {
  tid: string
  peerId: string
  peerName: string
  meta: FileMeta
  total: number
  received: number
  pending: number
  key: CryptoKey | null
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

// -- device identity --------------------------------------------------------

const ADJECTIVES = [
  'Lunar', 'Swift', 'Nova', 'Cobalt', 'Amber', 'Solar', 'Quartz', 'Onyx',
  'Aurora', 'Vivid', 'Silent', 'Coral', 'Misty', 'Jade', 'Electric', 'Golden',
]
const NOUNS = [
  'Falcon', 'Otter', 'Comet', 'Harbor', 'Willow', 'Lynx', 'Summit', 'Ember',
  'Orbit', 'Cedar', 'Kestrel', 'Delta', 'Marble', 'Pine', 'Pixel', 'Arrow',
]
const NAME_KEY = 'dropbeam.device.name'
const CODE_KEY = 'dropbeam.pairing.code'

function randomName(): string {
  const pick = (list: string[]) => list[Math.floor(Math.random() * list.length)]
  return `${pick(ADJECTIVES)} ${pick(NOUNS)}`
}

/** Names travel to other devices, so keep them printable and short. */
export function cleanDeviceName(value: string, fallback = 'Device'): string {
  const text = typeof value === 'string' ? value.replace(/[\u0000-\u001f\u007f<>]/g, '').trim() : ''
  return (text || fallback).slice(0, 40)
}

/** Pairing codes are 4-6 characters from A-Z and 0-9. */
export function cleanPairingCode(value: string): string {
  return String(value ?? '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, 6)
}

export function deviceName(): string {
  try {
    const stored = localStorage.getItem(NAME_KEY)
    if (stored && stored.length > 0 && stored.length <= 40) return stored
    const name = randomName()
    localStorage.setItem(NAME_KEY, name)
    return name
  } catch {
    return randomName()
  }
}

/** Persist the edited name so every session and every peer sees it. */
export function storeDeviceName(value: string): string {
  const name = cleanDeviceName(value, 'Device')
  try {
    localStorage.setItem(NAME_KEY, name)
  } catch {
    /* private mode: keep it for this session only */
  }
  return name
}

export function preferredCode(): string {
  try {
    return cleanPairingCode(localStorage.getItem(CODE_KEY) ?? '')
  } catch {
    return ''
  }
}

function storePreferredCode(code: string): void {
  try {
    if (code) localStorage.setItem(CODE_KEY, code)
    else localStorage.removeItem(CODE_KEY)
  } catch {
    /* ignore */
  }
}

export function detectPlatform(): string {
  const ua = navigator.userAgent
  if (/iPhone|iPad|iPod/i.test(ua)) return 'iOS'
  if (/Android/i.test(ua)) return 'Android'
  if (/Macintosh|Mac OS X/i.test(ua)) return 'macOS'
  if (/Windows/i.test(ua)) return 'Windows'
  if (/Linux/i.test(ua)) return 'Linux'
  return 'Web'
}

const platform = detectPlatform()
let name = deviceName()
let savedCode = preferredCode()

// -- engine -----------------------------------------------------------------

export class Beam {
  private net: Network
  private state: BeamState
  private listeners = new Set<() => void>()
  private transfers = new Map<string, Transfer>()
  private outRequests = new Map<string, OutRequest>()
  private outFiles = new Map<string, OutFile>()
  private inFiles = new Map<string, InFile>()
  private pending = new Map<string, IncomingRequest>()
  private watchdogs = new Map<string, ReturnType<typeof setTimeout>>()
  private flushTimer: ReturnType<typeof setTimeout> | null = null

  constructor() {
    this.state = {
      net: 'idle',
      code: null,
      codeCustom: false,
      preferredCode: savedCode,
      peers: [],
      me: { id: '', name, platform },
      transfers: [],
      incoming: [],
      inbox: [],
      chat: [],
      error: null,
    }
    this.net = new Network(
      {
        status: (status, error) => {
          this.state = { ...this.state, net: status, error: error ?? (status === 'online' ? null : this.state.error) }
          this.emit(true)
        },
        room: (code, custom = false) => {
          // A new pairing starts a fresh conversation; a reconnect keeps it.
          const changed = code !== this.state.code
          this.state = {
            ...this.state,
            code,
            codeCustom: Boolean(code) && (custom || (!changed && this.state.codeCustom)),
            chat: changed && this.state.code !== null ? [] : this.state.chat,
          }
          this.emit(true)
        },
        peers: (peers) => {
          this.state = { ...this.state, peers }
          this.emit(true)
          this.failOrphanTransfers(peers)
        },
        frame: (from, frame) => {
          void this.handleFrame(from, frame)
        },
        chat: (message) => {
          this.addChat(message)
        },
      },
      name,
      platform,
      savedCode,
    )
  }

  // -- identity ------------------------------------------------------------

  /** Save a new display name and push it to the room immediately. */
  rename(next: string): string {
    const clean = storeDeviceName(next)
    name = clean
    this.state = { ...this.state, me: { ...this.state.me, name: clean } }
    this.net.setName(clean)
    this.emit(true)
    return clean
  }

  /** Remember a custom pairing code (or clear it to go back to random codes). */
  setPreferredCode(value: string | null): string {
    const clean = value ? cleanPairingCode(value) : ''
    if (clean && clean.length < 4) throw new Error('Use 4 to 6 letters or numbers')
    savedCode = clean
    storePreferredCode(clean)
    this.state = { ...this.state, preferredCode: clean }
    this.net.setPreferredCode(clean)
    this.emit(true)
    return clean
  }

  // -- chat ----------------------------------------------------------------

  /** Send a line to every paired device (and show it locally right away). */
  sendChat(text: string): void {
    const clean = String(text ?? '').replace(/\s+/g, ' ').trim().slice(0, 1000)
    if (!clean) return
    if (this.state.peers.length === 0) throw new Error('Pair a device before sending a message')
    if (!this.net.connected) throw new Error('Not connected — trying to reach the room')
    this.net.sendChat(clean)
  }

  private addChat(message: IncomingChat): void {
    const entry: ChatEntry = {
      id: `${message.id}:${message.at}:${Math.random().toString(36).slice(2, 7)}`,
      from: message.id,
      name: message.name,
      text: message.text.slice(0, 1000),
      at: message.at,
      self: message.id === this.net.peerId,
    }
    // Ignore an identical echo of a line we already hold.
    const exists = this.state.chat.some(
      (row) => row.from === entry.from && row.at === entry.at && row.text === entry.text,
    )
    if (exists) return
    const chat = [...this.state.chat, entry].slice(-200)
    this.state = { ...this.state, chat }
    this.emit(true)
  }

  // -- store plumbing ------------------------------------------------------

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  getSnapshot = (): BeamState => this.state

  private emit(immediate = false): void {
    if (immediate) {
      if (this.flushTimer) {
        clearTimeout(this.flushTimer)
        this.flushTimer = null
      }
      this.flush()
      return
    }
    if (this.flushTimer) return
    this.flushTimer = setTimeout(() => {
      this.flushTimer = null
      this.flush()
    }, 100)
  }

  private flush(): void {
    this.state = {
      ...this.state,
      me: { ...this.state.me, id: this.net.peerId },
      transfers: [...this.transfers.values()]
        .sort((a, b) => b.createdAt - a.createdAt)
        .map((transfer) => ({ ...transfer })),
      incoming: [...this.pending.values()].map((request) => ({
        ...request,
        files: request.files.map((file) => ({ ...file })),
      })),
    }
    for (const listener of this.listeners) listener()
  }

  private setTransfer(id: string, patch: Partial<Transfer>): void {
    const current = this.transfers.get(id)
    if (!current) return
    this.transfers.set(id, { ...current, ...patch })
  }

  private addProgress(id: string, bytes: number): void {
    const current = this.transfers.get(id)
    if (!current) return
    current.bytes = Math.min(current.size, current.bytes + bytes)
    this.emit()
  }

  // -- lifecycle -----------------------------------------------------------

  async start(): Promise<void> {
    try {
      this.state = { ...this.state, inbox: await listMeta() }
      this.emit(true)
    } catch {
      /* storage may be unavailable in private mode */
    }
    try {
      await this.net.start()
    } catch (error) {
      this.state = { ...this.state, net: 'offline', error: (error as Error).message }
      this.emit(true)
    }
  }

  async joinRoom(code: string): Promise<void> {
    const clean = code.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6)
    if (clean.length < 4) throw new Error('Enter the 6-character code')
    this.state = { ...this.state, error: null }
    await this.net.start(clean)
  }

  dispose(): void {
    if (this.flushTimer) clearTimeout(this.flushTimer)
    this.net.dispose()
  }

  // -- sending -------------------------------------------------------------

  async sendFiles(peerId: string, files: File[]): Promise<string[]> {
    if (files.length === 0) throw new Error('Choose at least one file')
    const peer = this.state.peers.find((candidate) => candidate.id === peerId)
    if (!peer) throw new Error('That device is no longer connected')
    const accepted = files.filter((file) => file.size <= MAX_FILE_BYTES)
    if (accepted.length === 0) throw new Error('Files must be 8 GB or smaller')
    if (accepted.length < files.length) this.state = { ...this.state, error: 'Some files were skipped (over 8 GB)' }

    const requestId = uid()
    const metas: FileMeta[] = accepted.map((file) => ({
      tid: uid(),
      name: file.name || 'file',
      size: file.size,
      type: file.type || 'application/octet-stream',
    }))
    this.outRequests.set(requestId, { requestId, peerId, metas, files: accepted })

    const now = Date.now()
    metas.forEach((meta, index) => {
      this.transfers.set(meta.tid, {
        id: meta.tid,
        name: meta.name,
        size: meta.size,
        mime: meta.type,
        direction: 'out',
        peerId,
        peerName: peer.name,
        status: 'offered',
        bytes: 0,
        createdAt: now + index,
      })
      this.outFiles.set(meta.tid, {
        tid: meta.tid,
        peerId,
        file: accepted[index],
        canceled: false,
      })
    })
    this.emit(true)

    await this.net.send(
      peerId,
      controlMessage({ t: 'file-offer', requestId, files: metas }),
    )
    return metas.map((meta) => meta.tid)
  }

  cancelTransfer(tid: string): void {
    const transfer = this.transfers.get(tid)
    if (!transfer || transfer.status === 'complete') return
    const outgoing = this.outFiles.get(tid)
    if (outgoing) {
      outgoing.canceled = true
      this.setTransfer(tid, { status: 'canceled' })
      void this.net.send(outgoing.peerId, controlMessage({ t: 'file-cancel', tid }))
      this.emit(true)
      return
    }
    this.inFiles.delete(tid)
    this.setTransfer(tid, { status: 'canceled' })
    this.emit(true)
  }

  private async streamFile(tid: string): Promise<void> {
    const out = this.outFiles.get(tid)
    const transfer = this.transfers.get(tid)
    if (!out || !transfer) return
    try {
      const base = await withKeyTimeout(this.net.baseKey(out.peerId))
      const key = await deriveTransferKey(base, tid)
      const total = chunksFor(out.file.size)
      this.setTransfer(tid, { status: 'active', startedAt: Date.now(), bytes: 0 })
      this.emit(true)

      for (let seq = 0; seq < total; seq += 1) {
        if (out.canceled) return
        const start = seq * CHUNK_SIZE
        const slice = out.file.slice(start, Math.min(out.file.size, start + CHUNK_SIZE))
        const plain = new Uint8Array(await slice.arrayBuffer())
        const cipher = await encryptChunk(key, seq, plain)
        await this.net.send(out.peerId, encodeFrame(2, { tid, seq }, cipher))
        this.addProgress(tid, plain.byteLength)
      }

      await this.net.send(out.peerId, controlMessage({ t: 'file-done', tid }))
      this.setTransfer(tid, { status: 'complete', bytes: out.file.size })
      this.emit(true)
    } catch (error) {
      this.setTransfer(tid, {
        status: out.canceled ? 'canceled' : 'failed',
        error: (error as Error).message,
      })
      this.emit(true)
    }
  }

  // -- receiving -----------------------------------------------------------

  acceptRequest(requestId: string): void {
    const request = this.pending.get(requestId)
    if (!request) return
    this.pending.delete(requestId)

    for (const meta of request.files) {
      const total = chunksFor(meta.size)
      this.inFiles.set(meta.tid, {
        tid: meta.tid,
        peerId: request.peerId,
        peerName: request.peerName,
        meta,
        total,
        received: 0,
        pending: 0,
        key: null,
      })
      this.setTransfer(meta.tid, { status: 'active', startedAt: Date.now(), bytes: 0 })
      if (total === 0) void this.finalize(meta.tid)
    }
    this.emit(true)
    const peerId = request.peerId
    void this.net.send(peerId, controlMessage({ t: 'file-accept', requestId }))
  }

  declineRequest(requestId: string): void {
    const request = this.pending.get(requestId)
    if (!request) return
    this.pending.delete(requestId)
    for (const meta of request.files) {
      this.setTransfer(meta.tid, { status: 'declined' })
    }
    this.emit(true)
    void this.net.send(request.peerId, controlMessage({ t: 'file-decline', requestId }))
  }

  private async handleFrame(from: string, frame: ArrayBuffer): Promise<void> {
    const parsed = decodeFrame(frame)
    if (!parsed) return
    if (parsed.kind === 1) {
      const message = readControl(parsed)
      if (message) await this.handleControl(from, message)
      return
    }
    const tid = String(parsed.header.tid ?? '')
    const seq = Number(parsed.header.seq)
    const incoming = this.inFiles.get(tid)
    if (!incoming || !Number.isFinite(seq)) return
    incoming.pending += 1
    this.armWatchdog(tid)
    try {
      if (!incoming.key) {
        const base = await withKeyTimeout(this.net.baseKey(incoming.peerId))
        incoming.key = await deriveTransferKey(base, tid)
      }
      const plain = await decryptChunk(incoming.key, seq, parsed.payload)
      const current = this.inFiles.get(tid)
      if (!current) return
      await putPart(tid, seq, plain)
      current.received += 1
      current.pending = Math.max(0, current.pending - 1)
      this.addProgress(tid, plain.byteLength)
      if (current.received >= current.total) {
        this.disarmWatchdog(tid)
        await this.finalize(tid)
      }
    } catch {
      this.inFiles.delete(tid)
      this.disarmWatchdog(tid)
      this.setTransfer(tid, { status: 'failed', error: 'Could not decrypt this file' })
      this.emit(true)
    }
  }

  private async handleControl(from: string, message: NonNullable<ReturnType<typeof readControl>>): Promise<void> {
    const peer = this.state.peers.find((candidate) => candidate.id === from)
    const peerName = peer?.name ?? 'Unknown device'

    if (message.t === 'file-offer') {
      const files = (message.files ?? []).filter(
        (file) =>
          typeof file?.tid === 'string' &&
          typeof file?.name === 'string' &&
          typeof file?.size === 'number' &&
          file.size >= 0 &&
          file.size <= MAX_FILE_BYTES,
      )
      if (files.length === 0) return
      const request: IncomingRequest = {
        requestId: String(message.requestId),
        peerId: from,
        peerName,
        files,
        createdAt: Date.now(),
      }
      this.pending.set(request.requestId, request)
      for (const meta of files) {
        this.transfers.set(meta.tid, {
          id: meta.tid,
          name: meta.name,
          size: meta.size,
          mime: meta.type || 'application/octet-stream',
          direction: 'in',
          peerId: from,
          peerName,
          status: 'offered',
          bytes: 0,
          createdAt: Date.now(),
        })
      }
      this.emit(true)
      return
    }

    if (message.t === 'file-accept') {
      const request = this.outRequests.get(String(message.requestId))
      if (!request || request.peerId !== from) return
      this.outRequests.delete(request.requestId)
      for (const meta of request.metas) await this.streamFile(meta.tid)
      return
    }

    if (message.t === 'file-decline') {
      const request = this.outRequests.get(String(message.requestId))
      if (!request || request.peerId !== from) return
      this.outRequests.delete(request.requestId)
      for (const meta of request.metas) {
        this.setTransfer(meta.tid, { status: 'declined' })
        this.outFiles.delete(meta.tid)
      }
      this.emit(true)
      return
    }

    if (message.t === 'file-cancel') {
      const tid = String(message.tid)
      this.inFiles.delete(tid)
      this.setTransfer(tid, { status: 'canceled' })
      this.emit(true)
      return
    }

    if (message.t === 'file-done') {
      await this.settle(String(message.tid))
    }
  }

  /**
   * A completion signal can arrive while the last chunk is still decrypting, so
   * wait for in-flight chunk work to drain before deciding the file is short.
   */
  private async settle(tid: string): Promise<void> {
    if (!this.inFiles.has(tid)) return
    const deadline = Date.now() + 10000
    while (Date.now() < deadline) {
      const current = this.inFiles.get(tid)
      if (!current) return
      if (current.received >= current.total) {
        this.disarmWatchdog(tid)
        await this.finalize(tid)
        return
      }
      if (current.pending === 0) break
      await sleep(40)
    }
    const current = this.inFiles.get(tid)
    if (!current) return
    if (current.received >= current.total) {
      await this.finalize(tid)
      return
    }
    this.inFiles.delete(tid)
    this.disarmWatchdog(tid)
    this.setTransfer(tid, { status: 'failed', error: 'Transfer ended early' })
    this.emit(true)
  }

  /** Give up on a file whose chunks stop arriving. */
  private armWatchdog(tid: string): void {
    this.disarmWatchdog(tid)
    this.watchdogs.set(
      tid,
      setTimeout(() => {
        this.watchdogs.delete(tid)
        if (!this.inFiles.has(tid)) return
        this.inFiles.delete(tid)
        this.setTransfer(tid, { status: 'failed', error: 'Transfer stalled' })
        this.emit(true)
      }, 45000),
    )
  }

  private disarmWatchdog(tid: string): void {
    const timer = this.watchdogs.get(tid)
    if (timer) {
      clearTimeout(timer)
      this.watchdogs.delete(tid)
    }
  }

  private async finalize(tid: string): Promise<void> {
    const incoming = this.inFiles.get(tid)
    if (!incoming) return
    this.disarmWatchdog(tid)
    try {
      const parts = await getParts(tid)
      const blob = new Blob(parts, { type: incoming.meta.type || 'application/octet-stream' })
      await dropParts(tid)
      await saveBlob(tid, blob)
      await saveMeta({
        id: tid,
        name: incoming.meta.name,
        size: blob.size,
        mime: incoming.meta.type || 'application/octet-stream',
        createdAt: Date.now(),
        peerName: incoming.peerName,
      })
      this.inFiles.delete(tid)
      this.setTransfer(tid, { status: 'complete', bytes: blob.size })
      this.state = { ...this.state, inbox: await listMeta() }
      this.emit(true)
      if (navigator.vibrate) navigator.vibrate([12, 40, 12])
    } catch (error) {
      this.setTransfer(tid, { status: 'failed', error: (error as Error).message })
      this.emit(true)
    }
  }

  private failOrphanTransfers(peers: PeerInfo[]): void {
    const online = new Set(peers.map((peer) => peer.id))
    let changed = false
    for (const transfer of this.transfers.values()) {
      if (transfer.status === 'active' && !online.has(transfer.peerId)) {
        transfer.status = 'failed'
        transfer.error = 'Device disconnected'
        changed = true
      }
    }
    if (changed) this.emit(true)
  }

  // -- inbox ---------------------------------------------------------------

  async download(id: string): Promise<void> {
    const blob = await getBlob(id)
    if (!blob) throw new Error('This file is no longer stored on this device')
    const meta = this.state.inbox.find((item) => item.id === id)
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = meta?.name ?? 'download'
    document.body.appendChild(link)
    link.click()
    link.remove()
    setTimeout(() => URL.revokeObjectURL(url), 20000)
  }

  async share(id: string): Promise<boolean> {
    const blob = await getBlob(id)
    const meta = this.state.inbox.find((item) => item.id === id)
    if (!blob || !meta) return false
    const file = new File([blob], meta.name, { type: meta.mime })
    const nav = navigator as Navigator & { canShare?: (data: ShareData) => boolean }
    if (nav.share && nav.canShare?.({ files: [file] })) {
      await nav.share({ files: [file], title: meta.name })
      return true
    }
    return false
  }

  async deleteReceived(id: string): Promise<void> {
    await removeFile(id)
    this.state = { ...this.state, inbox: await listMeta() }
    this.emit(true)
  }

  dismissError(): void {
    this.state = { ...this.state, error: null }
    this.emit(true)
  }
}

export function useBeamState(beam: Beam): BeamState {
  return useSyncExternalStore(beam.subscribe, beam.getSnapshot, beam.getSnapshot)
}
