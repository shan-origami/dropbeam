import type { IncomingRequest } from '../lib/beam'
import { formatBytes, Icon } from '../ui'

interface Props {
  request: IncomingRequest
  total: number
  onAccept: () => void
  onDecline: () => void
}

export function IncomingSheet({ request, total, onAccept, onDecline }: Props) {
  const size = request.files.reduce((sum, file) => sum + file.size, 0)
  const preview = request.files.slice(0, 3)
  const more = request.files.length - preview.length

  return (
    <div className="sheet-backdrop" role="dialog" aria-modal="true" aria-labelledby="incoming-title">
      <div className="sheet">
        <div className="sheet-grabber" />
        <div className="sheet-icon">
          <Icon name="download" size={24} />
        </div>
        <h2 id="incoming-title">
          {request.peerName} wants to send you {request.files.length === 1 ? 'a file' : `${request.files.length} files`}
        </h2>
        <p className="muted">
          {formatBytes(size)} · encrypted end-to-end{total > 1 ? ` · ${total} requests waiting` : ''}
        </p>

        <ul className="sheet-files">
          {preview.map((file) => (
            <li key={file.tid}>
              <Icon name="file" size={15} />
              <span title={file.name}>{file.name}</span>
              <em>{formatBytes(file.size)}</em>
            </li>
          ))}
          {more > 0 && <li className="muted">+{more} more</li>}
        </ul>

        <div className="sheet-actions">
          <button type="button" className="btn ghost block" onClick={onDecline}>
            Decline
          </button>
          <button type="button" className="btn primary block" onClick={onAccept}>
            Accept
          </button>
        </div>
      </div>
    </div>
  )
}
