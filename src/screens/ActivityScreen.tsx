import type { BeamState } from '../lib/beam'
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

export function ActivityScreen({ state }: { state: BeamState }) {
  const active = state.transfers.filter((t) => t.status === 'active')
  const history = state.transfers.filter((t) => t.status !== 'active')
  const sent = state.transfers.filter((t) => t.direction === 'out' && t.status === 'complete')
  const received = state.transfers.filter((t) => t.direction === 'in' && t.status === 'complete')

  return (
    <div className="stack">
      <section className="stats-row">
        <div className="stat">
          <span className="stat-icon">
            <Icon name="send" size={16} />
          </span>
          <strong>{sent.length}</strong>
          <span className="muted small">Sent</span>
        </div>
        <div className="stat">
          <span className="stat-icon">
            <Icon name="inbox" size={16} />
          </span>
          <strong>{received.length}</strong>
          <span className="muted small">Received</span>
        </div>
        <div className="stat">
          <span className="stat-icon">
            <Icon name="bolt" size={16} />
          </span>
          <strong>
            {formatBytes(
              state.transfers
                .filter((t) => t.status === 'complete')
                .reduce((sum, t) => sum + t.size, 0),
            )}
          </strong>
          <span className="muted small">Moved</span>
        </div>
      </section>

      {active.length > 0 && (
        <section>
          <div className="section-head">
            <h2>In progress</h2>
            <span className="live-dot" />
          </div>
          <ul className="transfer-list">
            {active.map((transfer) => (
              <li key={transfer.id} className="transfer-row is-active">
                <div className="transfer-head">
                  <span className="file-icon">
                    <Icon name={transfer.direction === 'out' ? 'upload' : 'download'} size={16} />
                  </span>
                  <div className="file-meta">
                    <strong title={transfer.name}>{transfer.name}</strong>
                    <span className="muted small">
                      {transfer.direction === 'out' ? 'To' : 'From'} {transfer.peerName} ·{' '}
                      {formatBytes(transfer.size)}
                    </span>
                  </div>
                  <StatusChip status="active" direction={transfer.direction} />
                </div>
                <Progress value={transfer.bytes} max={transfer.size} />
                <div className="transfer-foot">
                  <span className="muted small">
                    {formatBytes(transfer.bytes)} of {formatBytes(transfer.size)} ·{' '}
                    {Math.round((transfer.bytes / Math.max(1, transfer.size)) * 100)}%
                  </span>
                  <span className="muted small">
                    {formatSpeed(transfer.bytes, transfer.startedAt)} ·{' '}
                    {formatEta(transfer.bytes, transfer.size, transfer.startedAt)}
                  </span>
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section>
        <div className="section-head">
          <h2>History</h2>
          <span className="count-pill">{history.length}</span>
        </div>
        {history.length === 0 ? (
          <EmptyState
            icon="activity"
            title="No activity yet"
            body="Every transfer you start or receive shows up here with its status."
          />
        ) : (
          <ul className="transfer-list">
            {history.map((transfer) => (
              <li key={transfer.id} className={`transfer-row is-${transfer.status}`}>
                <div className="transfer-head">
                  <span className="file-icon">
                    <Icon
                      name={
                        transfer.status === 'complete'
                          ? 'check'
                          : transfer.direction === 'out'
                            ? 'upload'
                            : 'download'
                      }
                      size={16}
                    />
                  </span>
                  <div className="file-meta">
                    <strong title={transfer.name}>{transfer.name}</strong>
                    <span className="muted small">
                      {transfer.direction === 'out' ? 'To' : 'From'} {transfer.peerName} ·{' '}
                      {formatBytes(transfer.size)} · {timeAgo(transfer.createdAt)}
                    </span>
                  </div>
                  <StatusChip status={transfer.status} direction={transfer.direction} />
                </div>
                {transfer.error && <p className="error small">{transfer.error}</p>}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  )
}
