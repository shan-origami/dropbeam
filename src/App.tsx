import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { Beam, useBeamState } from './lib/beam'
import { formatBytes, Icon, type IconName } from './ui'
import { DevicesScreen } from './screens/DevicesScreen'
import { SendScreen } from './screens/SendScreen'
import { ChatScreen } from './screens/ChatScreen'
import { InboxScreen } from './screens/InboxScreen'
import { ActivityScreen } from './screens/ActivityScreen'
import { IncomingSheet } from './screens/IncomingSheet'

export type Tab = 'devices' | 'send' | 'chat' | 'inbox' | 'activity'
export type ToastFn = (text: string, tone?: 'ok' | 'err') => void

interface Toast {
  id: number
  text: string
  tone: 'ok' | 'err'
}

const TABS: { id: Tab; label: string; icon: IconName }[] = [
  { id: 'devices', label: 'Devices', icon: 'devices' },
  { id: 'send', label: 'Send', icon: 'send' },
  { id: 'chat', label: 'Chat', icon: 'chat' },
  { id: 'inbox', label: 'Inbox', icon: 'inbox' },
  { id: 'activity', label: 'Activity', icon: 'activity' },
]

export default function App() {
  const beam = useMemo(() => new Beam(), [])
  const state = useBeamState(beam)
  const [tab, setTab] = useState<Tab>('devices')
  const [toasts, setToasts] = useState<Toast[]>([])
  const [unreadChat, setUnreadChat] = useState(0)
  const seenChat = useRef(0)

  const toast: ToastFn = (text, tone = 'ok') => {
    const id = Date.now() + Math.random()
    setToasts((current) => [...current.slice(-2), { id, text, tone }])
    setTimeout(() => setToasts((current) => current.filter((item) => item.id !== id)), 4200)
  }

  useEffect(() => {
    void beam.start()
    return () => beam.dispose()
  }, [beam])

  useEffect(() => {
    if (!state.error) return
    toast(state.error, 'err')
    beam.dismissError()
  }, [state.error])

  const activeIncoming = state.incoming[0]
  const pendingCount = state.incoming.length
  const inboxCount = state.inbox.length
  const peerChatCount = useMemo(
    () => state.chat.reduce((total, line) => (line.self ? total : total + 1), 0),
    [state.chat],
  )

  // Chat lines from the other device bump a badge until the Chat tab is opened.
  useEffect(() => {
    if (tab === 'chat') {
      seenChat.current = peerChatCount
      setUnreadChat(0)
      return
    }
    seenChat.current = Math.min(seenChat.current, peerChatCount)
    setUnreadChat(peerChatCount - seenChat.current)
  }, [tab, peerChatCount])

  return (
    <div className="app">
      <div className="shell">
        <header className="topbar">
          <div className="brand">
            <span className="brand-mark">
              <Icon name="bolt" size={18} />
            </span>
            <div>
              <strong>DropBeam</strong>
              <span className="brand-sub">Device to device</span>
            </div>
          </div>
          <div className={`conn conn-${state.net}`}>
            <span className="conn-dot" />
            {state.net === 'online' ? 'Online' : state.net === 'connecting' ? 'Linking' : 'Offline'}
          </div>
        </header>

        <main className="content" key={tab}>
          {tab === 'devices' && (
            <DevicesScreen beam={beam} state={state} toast={toast} onSendFiles={() => setTab('send')} />
          )}
          {tab === 'send' && <SendScreen beam={beam} state={state} toast={toast} />}
          {tab === 'chat' && <ChatScreen beam={beam} state={state} toast={toast} />}
          {tab === 'inbox' && <InboxScreen beam={beam} state={state} toast={toast} />}
          {tab === 'activity' && <ActivityScreen state={state} />}
        </main>

        <nav
          className="tabbar"
          aria-label="Primary"
          style={
            {
              '--tab-index': Math.max(
                0,
                TABS.findIndex((item) => item.id === tab),
              ),
            } as CSSProperties
          }
        >
          <span className="tab-indicator" aria-hidden="true" />
          {TABS.map((item) => (
            <button
              key={item.id}
              type="button"
              className={`tab ${tab === item.id ? 'is-active' : ''}`}
              onClick={() => setTab(item.id)}
              aria-current={tab === item.id ? 'page' : undefined}
            >
              <span className="tab-icon">
                <Icon name={item.icon} size={21} />
                {item.id === 'inbox' && inboxCount > 0 && <i className="badge">{inboxCount > 9 ? '9+' : inboxCount}</i>}
                {item.id === 'chat' && unreadChat > 0 && <i className="badge">{unreadChat > 9 ? '9+' : unreadChat}</i>}
                {item.id === 'devices' && pendingCount > 0 && <i className="badge badge-accent">{pendingCount}</i>}
              </span>
              <span>{item.label}</span>
            </button>
          ))}
        </nav>

        {activeIncoming && (
          <IncomingSheet
            key={activeIncoming.requestId}
            request={activeIncoming}
            total={pendingCount}
            onAccept={() => {
              beam.acceptRequest(activeIncoming.requestId)
              toast(`Receiving from ${activeIncoming.peerName}`)
              setTab('activity')
            }}
            onDecline={() => {
              beam.declineRequest(activeIncoming.requestId)
              toast('Transfer declined')
            }}
          />
        )}

        <div className="toasts" aria-live="polite">
          {toasts.map((item) => (
            <div key={item.id} className={`toast toast-${item.tone}`}>
              <Icon name={item.tone === 'err' ? 'close' : 'check'} size={16} />
              <span>{item.text}</span>
            </div>
          ))}
        </div>
      </div>
      <span className="sr-only">
        {state.me.name} · {state.me.platform} · {formatBytes(
          state.inbox.reduce((total, item) => total + item.size, 0),
        )} stored
      </span>
    </div>
  )
}
