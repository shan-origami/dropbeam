/** Local-only storage for received files. Nothing is ever uploaded in plaintext. */

const DB_NAME = 'dropbeam'
const DB_VERSION = 1

export interface StoredFileMeta {
  id: string
  name: string
  size: number
  mime: string
  createdAt: number
  peerName: string
}

let dbPromise: Promise<IDBDatabase> | null = null

function openDb(): Promise<IDBDatabase> {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const request = indexedDB.open(DB_NAME, DB_VERSION)
      request.onupgradeneeded = () => {
        const db = request.result
        if (!db.objectStoreNames.contains('files')) db.createObjectStore('files', { keyPath: 'id' })
        if (!db.objectStoreNames.contains('blobs')) db.createObjectStore('blobs')
        if (!db.objectStoreNames.contains('parts')) db.createObjectStore('parts')
      }
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error ?? new Error('IndexedDB unavailable'))
    })
  }
  return dbPromise
}

function run<T>(
  store: string,
  mode: IDBTransactionMode,
  action: (store: IDBObjectStore) => IDBRequest,
): Promise<T> {
  return openDb().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const tx = db.transaction(store, mode)
        const request = action(tx.objectStore(store))
        request.onsuccess = () => resolve(request.result as T)
        request.onerror = () => reject(request.error)
      }),
  )
}

const partKey = (tid: string, seq: number) => `${tid}:${String(seq).padStart(10, '0')}`

export async function putPart(tid: string, seq: number, data: Uint8Array): Promise<void> {
  await run('parts', 'readwrite', (store) => store.put(data, partKey(tid, seq)))
}

export async function getParts(tid: string): Promise<BlobPart[]> {
  const range = IDBKeyRange.bound(`${tid}:`, `${tid}:\uffff`)
  const parts = await run<Uint8Array[]>(
    'parts',
    'readonly',
    (store) => store.getAll(range) as IDBRequest<Uint8Array[]>,
  )
  return parts.map((part) => new Uint8Array(part))
}

export async function dropParts(tid: string): Promise<void> {
  const range = IDBKeyRange.bound(`${tid}:`, `${tid}:\uffff`)
  await run('parts', 'readwrite', (store) => store.delete(range))
}

export async function saveBlob(id: string, blob: Blob): Promise<void> {
  await run('blobs', 'readwrite', (store) => store.put(blob, id))
}

export async function getBlob(id: string): Promise<Blob | undefined> {
  return run<Blob | undefined>('blobs', 'readonly', (store) => store.get(id))
}

export async function saveMeta(meta: StoredFileMeta): Promise<void> {
  await run('files', 'readwrite', (store) => store.put(meta))
}

export async function listMeta(): Promise<StoredFileMeta[]> {
  const rows = await run<StoredFileMeta[]>('files', 'readonly', (store) => store.getAll())
  return rows.sort((a, b) => b.createdAt - a.createdAt)
}

export async function removeFile(id: string): Promise<void> {
  await run('files', 'readwrite', (store) => store.delete(id))
  await run('blobs', 'readwrite', (store) => store.delete(id))
}
