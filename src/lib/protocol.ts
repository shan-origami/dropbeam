/**
 * Wire format shared by both transports (WebRTC data channel and WS relay).
 *
 * frame = [1 byte kind][2 bytes header length LE][JSON header][payload bytes]
 *
 * kind 1 -> control message (payload is UTF-8 JSON)
 * kind 2 -> encrypted file chunk (payload is AES-GCM ciphertext)
 */

// 64 KiB keeps every frame inside the RTCDataChannel message limit of every browser.
export const CHUNK_SIZE = 64 * 1024
export const WS_HIGH_WATER = 4 * 1024 * 1024
export const DC_HIGH_WATER = 1024 * 1024
export const MAX_FILE_BYTES = 8 * 1024 * 1024 * 1024

export type FrameKind = 1 | 2

export interface Frame {
  kind: FrameKind
  header: Record<string, unknown>
  payload: Uint8Array
}

const encoder = new TextEncoder()
const decoder = new TextDecoder()

export function encodeFrame(
  kind: FrameKind,
  header: Record<string, unknown>,
  payload?: Uint8Array,
): ArrayBuffer {
  const headerBytes = encoder.encode(JSON.stringify(header))
  const body = payload ?? new Uint8Array(0)
  const out = new Uint8Array(3 + headerBytes.length + body.length)
  out[0] = kind
  new DataView(out.buffer).setUint16(1, headerBytes.length, true)
  out.set(headerBytes, 3)
  out.set(body, 3 + headerBytes.length)
  return out.buffer
}

export function decodeFrame(buffer: ArrayBuffer): Frame | null {
  if (buffer.byteLength < 3) return null
  const view = new DataView(buffer)
  const kind = view.getUint8(0)
  if (kind !== 1 && kind !== 2) return null
  const headerLength = view.getUint16(1, true)
  if (3 + headerLength > buffer.byteLength) return null
  let header: Record<string, unknown>
  try {
    header = JSON.parse(decoder.decode(new Uint8Array(buffer, 3, headerLength)))
  } catch {
    return null
  }
  return {
    kind,
    header,
    payload: new Uint8Array(buffer, 3 + headerLength),
  }
}

/** File descriptor exchanged before a transfer starts. */
export interface FileMeta {
  tid: string
  name: string
  size: number
  type: string
}

export type ControlMessage =
  | { t: 'file-offer'; requestId: string; files: FileMeta[] }
  | { t: 'file-accept'; requestId: string }
  | { t: 'file-decline'; requestId: string }
  | { t: 'file-done'; tid: string }
  | { t: 'file-cancel'; tid: string }

export function controlMessage(message: ControlMessage): ArrayBuffer {
  return encodeFrame(1, {}, encoder.encode(JSON.stringify(message)))
}

export function readControl(frame: Frame): ControlMessage | null {
  try {
    return JSON.parse(decoder.decode(frame.payload)) as ControlMessage
  } catch {
    return null
  }
}

export function chunksFor(size: number): number {
  return Math.ceil(size / CHUNK_SIZE)
}

export function uid(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(8))
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
}
