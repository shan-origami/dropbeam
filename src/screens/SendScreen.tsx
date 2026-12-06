import { useEffect, useRef, useState } from 'react'
import type { Beam, BeamState } from '../lib/beam'
import type { ToastFn } from '../App'
import {
  EmptyState,
  formatBytes,
  formatEta,
  formatSpeed,
  Icon,
  Progress,
  StatusChip,
  timeAgo,
} from '../ui'

interface Props {
  beam: Beam
  state: BeamState
  toast: ToastFn
}

export function SendScreen({ beam, state, toast }: Props) {
  const [files, setFiles] = useState<File[]>([])
  const [target, setTarget] = useState('')
  const [dragging, setDragging] = useState(false)
  const [sending, setSending] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (!state.peers.some((peer) => peer.id === target)) {
      setTarget(state.peers[0]?.id ?? '')
    }
  }, [state.peers, target])

  const addFiles = (incoming: FileList | File[] | null) => {
    if (!incoming) return
    const list = Array.from(incoming)
    if (list.length === 0) return
    setFiles((current) => {
      const seen = new Set(current.map((file) => `${file.name}:${file.size}`))
      return [...current, ...list.filter((file) => !seen.has(`${file.name}:${file.size}`))]
    })
  }

  const total = files.reduce((sum, file) => sum + file.size, 0)
  const outgoing = state.transfers.filter((transfer) => transfer.direction === 'out').slice(0, 8)

  const send = async () => {
    if (files.length === 0 || !target) return
    setSending(true)
    try {
      await beam.sendFiles(target, files)
      const name = state.peers.find((peer) => peer.id === target)?.name ?? 'device'
      toast(`Offer sent to ${name}`)
      setFiles([])
    } catch (error) {
      toast((error as Error).message, 'err')
    } finally {
      setSending(false)
    }
  }

  return (
    <div className="stack">
      <label
        className={`dropzone ${dragging ? 'is-dragging' : ''}`}
        onDragOver={(event) => {
          event.preventDefault()
          setDragging(true)
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(event) => {
          event.preventDefault()
          setDragging(false)
          addFiles(event.dataTransfer.files)
        }}
      >
        <input
          ref={inputRef}
          type="file"
          multiple
          className="sr-only"
          onChange={(event) => {
            addFiles(event.target.files)
            event.target.value = ''
          }}
        />
        <span className="dropzone-icon">
          <Icon name="upload" size={26} />
        </span>
        <strong>Choose files to beam</strong>
        <span className="muted small">Any type, any size · photos, video, docs, archives</span>
        <span className="dropzone-cta">
          <Icon name="plus" size={15} />
          Browse device
        </span>
      </label>

      {files.length > 0 && (
        <section className="card">
          <div className="section-head inline">
            <h2>
              {files.length} {files.length === 1 ? 'file' : 'files'}
            </h2>
            <span className="muted small">{formatBytes(total)}</span>
          </div>
          <ul className="file-list">
            {files.map((file) => (
              <li key={`${file.name}-${file.size}`} className="file-row">
                <span className="file-icon">
                  <Icon name="file" size={17} />
                </span>
                <div className="file-meta">
                  <strong title={file.name}>{file.name}</strong>
                  <span className="muted small">{formatBytes(file.size)}</span>
                </div>
                <button
                  type="button"
                  className="icon-btn subtle"
                  onClick={() => setFiles((current) => current.filter((item) => item !== file))}
                  aria-label={`Remove ${file.name}`}
                >
                  <Icon name="close" size={16} />
                </button>
              </li>
            ))}
          </ul>

          {state.peers.length > 0 ? (
            <>
              <p className="eyebrow spaced">Send to</p>
              <div className="targets">
                {state.peers.map((peer) => (
                  <button
                    key={peer.id}
                    type="button"
                    className={`target ${target === peer.id ? 'is-selected' : ''}`}
                    onClick={() => setTarget(peer.id)}
                  >
                    <span className="avatar small">{peer.name.slice(0, 1)}</span>
                    <span>
                      <strong>{peer.name}</strong>
                      <span className="muted small">{peer.platform}</span>
                    </span>
                  </button>
                ))}
              </div>
              <button
                type="button"
                className="btn primary block"
                onClick={send}
                disabled={sending || !target}
              >
                <Icon name="send" size={17} />
                {sending ? 'Sending offer…' : `Send ${formatBytes(total)}`}
              </button>
            </>
          ) : (
            <div className="inline-note">
              <Icon name="devices" size={16} />
              Pair a device first — share your code from the Devices tab.
            </div>
          )}
        </section>
      )}

      <section>
        <div className="section-head">
          <h2>Transfers</h2>
          <span className="count-pill">{outgoing.length}</span>
        </div>
        {outgoing.length === 0 ? (
          <EmptyState
            icon="send"
            title="Nothing sent yet"
            body="Pick files above, choose a device, and they stream directly across."
          />
        ) : (
          <ul className="transfer-list">
            {outgoing.map((transfer) => (
              <li key={transfer.id} className={`transfer-row is-${transfer.status}`}>
                <div className="transfer-head">
                  <span className="file-icon">
                    <Icon name={transfer.status === 'complete' ? 'check' : 'file'} size={16} />
                  </span>
                  <div className="file-meta">
                    <strong title={transfer.name}>{transfer.name}</strong>
                    <span className="muted small">
                      {transfer.peerName} · {formatBytes(transfer.size)} · {timeAgo(transfer.createdAt)}
                    </span>
                  </div>
                  <StatusChip status={transfer.status} direction="out" />
                </div>
                {transfer.status === 'active' && (
                  <>
                    <Progress value={transfer.bytes} max={transfer.size} />
                    <div className="transfer-foot">
                      <span className="muted small">
                        {formatBytes(transfer.bytes)} of {formatBytes(transfer.size)}
                      </span>
                      <span className="muted small">
                        {formatSpeed(transfer.bytes, transfer.startedAt)} ·{' '}
                        {formatEta(transfer.bytes, transfer.size, transfer.startedAt)}
                      </span>
                    </div>
                  </>
                )}
                {transfer.status === 'failed' && transfer.error && (
                  <p className="error small">{transfer.error}</p>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  )
}
