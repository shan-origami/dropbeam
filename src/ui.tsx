import type { ReactNode } from 'react'

export type IconName =
  | 'devices'
  | 'send'
  | 'chat'
  | 'smile'
  | 'inbox'
  | 'activity'
  | 'upload'
  | 'download'
  | 'file'
  | 'check'
  | 'close'
  | 'lock'
  | 'copy'
  | 'share'
  | 'trash'
  | 'plus'
  | 'arrow'
  | 'bolt'

const paths: Record<IconName, ReactNode> = {
  devices: (
    <>
      <rect x="2" y="4" width="13" height="10" rx="2.2" />
      <path d="M5.5 18h6" />
      <rect x="17" y="8" width="5" height="12" rx="1.8" />
    </>
  ),
  send: (
    <>
      <path d="M21.5 2.5 11 13" />
      <path d="M21.5 2.5 14.8 21.5l-3.8-8.5-8.5-3.8 19-6.7Z" />
    </>
  ),
  chat: (
    <>
      <path d="M20.5 12.4a7.9 7.9 0 0 1-8.5 7.6 9 9 0 0 1-2.6-.5L4 21l1.2-4a7.4 7.4 0 0 1-.7-3.3 7.9 7.9 0 0 1 8-7.7 7.9 7.9 0 0 1 8 6.4Z" />
      <path d="M8.7 12.2h.01M12.2 12.2h.01M15.7 12.2h.01" />
    </>
  ),
  smile: (
    <>
      <circle cx="12" cy="12" r="9.2" />
      <path d="M8.4 14.2a4.3 4.3 0 0 0 7.2 0" />
      <path d="M9 9.4h.01M15 9.4h.01" />
    </>
  ),
  inbox: (
    <>
      <rect x="3" y="4" width="18" height="16" rx="3" />
      <path d="M3.5 13h4l1.7 2.6h5.6L16.5 13h4" />
    </>
  ),
  activity: <path d="M2.5 12h4.2l2.8 7.5L13.8 4l2.6 8h5.1" />,
  upload: (
    <>
      <path d="M12 16.5V4.5" />
      <path d="m6.5 10 5.5-5.5L17.5 10" />
      <path d="M4.5 19.5h15" />
    </>
  ),
  download: (
    <>
      <path d="M12 4.5v12" />
      <path d="m6.5 11 5.5 5.5L17.5 11" />
      <path d="M4.5 19.5h15" />
    </>
  ),
  file: (
    <>
      <path d="M14 3H8a2.4 2.4 0 0 0-2.4 2.4v13.2A2.4 2.4 0 0 0 8 21h8a2.4 2.4 0 0 0 2.4-2.4V9.3L14 3Z" />
      <path d="M13.8 3.2v6h5.9" />
    </>
  ),
  check: <path d="m4.5 12.5 5 5L20 6.5" />,
  close: <path d="M6 6l12 12M18 6 6 18" />,
  lock: (
    <>
      <rect x="4" y="10" width="16" height="10.5" rx="2.4" />
      <path d="M8 10V7.2a4 4 0 0 1 8 0V10" />
    </>
  ),
  copy: (
    <>
      <rect x="9" y="9" width="11.5" height="11.5" rx="2.4" />
      <path d="M5.5 15V5.6a2 2 0 0 1 2-2h9.2" />
    </>
  ),
  share: (
    <>
      <circle cx="18" cy="5.2" r="2.6" />
      <circle cx="6" cy="12" r="2.6" />
      <circle cx="18" cy="18.8" r="2.6" />
      <path d="m8.3 10.7 7.4-4.2M8.3 13.3l7.4 4.2" />
    </>
  ),
  trash: (
    <>
      <path d="M4 7h16" />
      <path d="M9.5 7V4.8h5V7" />
      <path d="m6.5 7 1 13h9l1-13" />
    </>
  ),
  plus: <path d="M12 5v14M5 12h14" />,
  arrow: <path d="m9.5 6 6 6-6 6" />,
  bolt: <path d="M13 2.5 4.5 14h6l-1 7.5L18.5 10h-6l.5-7.5Z" />,
}

export function Icon({ name, size = 20 }: { name: IconName; size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.7}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {paths[name]}
    </svg>
  )
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B'
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  const index = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)))
  const value = bytes / 1024 ** index
  const digits = index === 0 || value >= 10 ? 0 : 1
  return `${value.toFixed(digits)} ${units[index]}`
}

export function formatSpeed(bytes: number, startedAt?: number): string {
  if (!startedAt) return ''
  const seconds = Math.max(0.25, (Date.now() - startedAt) / 1000)
  return `${formatBytes(bytes / seconds)}/s`
}

export function formatEta(done: number, total: number, startedAt?: number): string {
  if (!startedAt || done <= 0 || total <= done) return ''
  const rate = done / Math.max(0.25, (Date.now() - startedAt) / 1000)
  if (rate <= 0) return ''
  const remaining = Math.round((total - done) / rate)
  if (remaining < 1) return 'almost done'
  if (remaining < 60) return `${remaining}s left`
  return `${Math.round(remaining / 60)}m left`
}

export function timeAgo(timestamp: number): string {
  const diff = Date.now() - timestamp
  if (diff < 45000) return 'just now'
  const minutes = Math.round(diff / 60000)
  if (minutes < 60) return `${minutes}m ago`
  const hours = Math.round(minutes / 60)
  if (hours < 24) return `${hours}h ago`
  const days = Math.round(hours / 24)
  if (days < 7) return `${days}d ago`
  return new Date(timestamp).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
}

export function Progress({
  value,
  max,
  tone = 'accent',
}: {
  value: number
  max: number
  tone?: 'accent' | 'good' | 'bad' | 'muted'
}) {
  const ratio = max > 0 ? Math.min(1, value / max) : 0
  return (
    <div className={`progress tone-${tone}`} role="progressbar" aria-valuenow={Math.round(ratio * 100)} aria-valuemin={0} aria-valuemax={100}>
      <span style={{ width: `${ratio * 100}%` }} />
    </div>
  )
}

export function StatusChip({
  status,
  direction,
}: {
  status: string
  direction?: 'in' | 'out'
}) {
  const outgoing = direction === 'out'
  const label: Record<string, string> = {
    offered: 'Waiting',
    active: outgoing ? 'Sending' : 'Receiving',
    complete: outgoing ? 'Sent' : 'Received',
    declined: 'Declined',
    failed: 'Failed',
    canceled: 'Canceled',
  }
  return <span className={`chip chip-${status}`}>{label[status] ?? status}</span>
}

export function EmptyState({
  icon,
  title,
  body,
}: {
  icon: IconName
  title: string
  body: string
}) {
  return (
    <div className="empty">
      <div className="empty-art">
        <span className="empty-ring" />
        <Icon name={icon} size={26} />
      </div>
      <h3>{title}</h3>
      <p>{body}</p>
    </div>
  )
}
