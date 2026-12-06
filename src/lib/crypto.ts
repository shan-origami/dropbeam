/**
 * End-to-end encryption for peer transfers.
 *
 * Each device generates an ephemeral ECDH (P-256) key pair when the app starts.
 * Peers exchange public keys over the signaling channel, derive a shared secret,
 * and use HKDF to derive a unique AES-256-GCM key per transfer. The signaling
 * server only ever sees public keys and ciphertext.
 */

const subtle = globalThis.crypto.subtle
const encoder = new TextEncoder()

export interface KeyPairBundle {
  publicKey: string
  privateKey: CryptoKey
}

export function toBase64(input: Uint8Array | ArrayBuffer): string {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input)
  let binary = ''
  const step = 0x8000
  for (let i = 0; i < bytes.length; i += step) {
    binary += String.fromCharCode(...bytes.subarray(i, i + step))
  }
  return btoa(binary)
}

export function fromBase64(value: string): Uint8Array {
  const binary = atob(value)
  const out = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i += 1) out[i] = binary.charCodeAt(i)
  return out
}

/** WebCrypto in current TS libs wants an ArrayBuffer-backed view; ours always is. */
const asSource = (data: Uint8Array): BufferSource => data as unknown as BufferSource

export async function createKeyPair(): Promise<KeyPairBundle> {
  const pair = await subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, false, [
    'deriveBits',
  ])
  const raw = await subtle.exportKey('raw', pair.publicKey)
  return { publicKey: toBase64(raw), privateKey: pair.privateKey }
}

/** ECDH shared secret, stretched into a per-peer HKDF base key (non-extractable). */
export async function deriveBaseKey(
  privateKey: CryptoKey,
  peerPublicKey: string,
): Promise<CryptoKey> {
  const publicKey = await subtle.importKey(
    'raw',
    asSource(fromBase64(peerPublicKey)),
    { name: 'ECDH', namedCurve: 'P-256' },
    false,
    [],
  )
  const secret = await subtle.deriveBits({ name: 'ECDH', public: publicKey }, privateKey, 256)
  return subtle.importKey('raw', secret, 'HKDF', false, ['deriveKey', 'deriveBits'])
}

/** A distinct AES-GCM key for every transfer id. */
export async function deriveTransferKey(base: CryptoKey, transferId: string): Promise<CryptoKey> {
  return subtle.deriveKey(
    {
      name: 'HKDF',
      hash: 'SHA-256',
      salt: encoder.encode(transferId),
      info: encoder.encode('dropbeam/file/v1'),
    },
    base,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  )
}

/** Deterministic per-chunk IV: 4 zero bytes + big-endian sequence number. */
function ivFor(sequence: number): Uint8Array {
  const iv = new Uint8Array(12)
  new DataView(iv.buffer).setBigUint64(4, BigInt(sequence), false)
  return iv
}

export async function encryptChunk(
  key: CryptoKey,
  sequence: number,
  data: Uint8Array,
): Promise<Uint8Array> {
  const cipher = await subtle.encrypt(
    { name: 'AES-GCM', iv: asSource(ivFor(sequence)) },
    key,
    asSource(data),
  )
  return new Uint8Array(cipher)
}

export async function decryptChunk(
  key: CryptoKey,
  sequence: number,
  data: Uint8Array,
): Promise<Uint8Array> {
  const plain = await subtle.decrypt(
    { name: 'AES-GCM', iv: asSource(ivFor(sequence)) },
    key,
    asSource(data),
  )
  return new Uint8Array(plain)
}
