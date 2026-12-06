import { useMemo, useState } from 'react'
import type { Beam, BeamState } from '../lib/beam'
import type { ToastFn } from '../App'
import { EmptyState, formatBytes, Icon, timeAgo } from '../ui'

interface Props {
  beam: Beam
  state: BeamState
  toast: ToastFn
}

export function InboxScreen({ beam, state, toast }: Props) {
  const [busy, setBusy] = useState<string | null>(null)
  const total = useMemo(() => state.inbox.reduce((sum, item) => sum + item.size, 0), [state.inbox])

  const download = async (id: string, name: string) => {
    setBusy(id)
    try {
      await beam.download(id)
      toast(`Saved ${name}`)
    } catch (error) {
      toast((error as Error).message, 'err')
    } finally {
      setBusy(null)
    }
  }

  const share = async (id: string) => {
    try {
      const shared = await beam.share(id)
      if (!shared) toast('Sharing is not available here — use Download', 'err')
    } catch {
      toast('Sharing was canceled', 'err')
    }
  }

  const remove = async (id: string, name: string) => {
    try {
      await beam.deleteReceived(id)
      toast(`Removed ${name}`)
    } catch {
      toast('Could not remove that file', 'err')
    }
  }

  return (
    <div className="stack">
      <section className="card inbox-summary">
        <div>
          <p className="eyebrow">Received files</p>
          <h2 className="big-number">{state.inbox.length}</h2>
        </div>
        <div className="summary-right">
          <span className="muted small">Stored on this device</span>
          <strong>{formatBytes(total)}</strong>
        </div>
      </section>

      {state.inbox.length === 0 ? (
        <EmptyState
          icon="inbox"
          title="Your inbox is empty"
          body="Files you accept land here, decrypted and ready to download whenever you need them."
        />
      ) : (
        <ul className="inbox-list">
          {state.inbox.map((item) => (
            <li key={item.id} className="inbox-row">
              <div className="transfer-head">
                <span className="file-icon large">
                  <Icon name="file" size={19} />
                </span>
                <div className="file-meta">
                  <strong title={item.name}>{item.name}</strong>
                  <span className="muted small">
                    {formatBytes(item.size)} · from {item.peerName} · {timeAgo(item.createdAt)}
                  </span>
                </div>
              </div>
              <div className="inbox-actions">
                <button
                  type="button"
                  className="btn ghost"
                  onClick={() => download(item.id, item.name)}
                  disabled={busy === item.id}
                >
                  <Icon name="download" size={16} />
                  {busy === item.id ? 'Saving…' : 'Download'}
                </button>
                <button
                  type="button"
                  className="icon-btn"
                  onClick={() => share(item.id)}
                  aria-label={`Share ${item.name}`}
                >
                  <Icon name="share" size={17} />
                </button>
                <button
                  type="button"
                  className="icon-btn danger"
                  onClick={() => remove(item.id, item.name)}
                  aria-label={`Delete ${item.name}`}
                >
                  <Icon name="trash" size={17} />
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
