import { useEffect, useRef, useState } from 'react'
import type { Beam, BeamState } from '../lib/beam'
import type { ToastFn } from '../App'
import { EmptyState, Icon } from '../ui'

interface Props {
  beam: Beam
  state: BeamState
  toast: ToastFn
}

function clock(at: number): string {
  return new Date(at).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })
}

export function ChatScreen({ beam, state, toast }: Props) {
  const [draft, setDraft] = useState('')
  const endRef = useRef<HTMLDivElement>(null)
  const online = state.net === 'online'
  const canSend = state.peers.length > 0 && online

  useEffect(() => {
    endRef.current?.scrollIntoView({ block: 'end' })
  }, [state.chat.length])

  const send = (event: React.FormEvent) => {
    event.preventDefault()
    const text = draft.trim()
    if (!text) return
    try {
      beam.sendChat(text)
      setDraft('')
    } catch (error) {
      toast((error as Error).message, 'err')
    }
  }

  return (
    <div className="stack chat-stack">
      <section className="card chat-card">
        <div className="chat-head">
          <div>
            <p className="eyebrow">Pairing chat</p>
            <strong>
              {state.peers.length === 0
                ? 'No device paired'
                : state.peers.map((peer) => peer.name).join(', ')}
            </strong>
          </div>
          <span className={`chip ${online && state.peers.length > 0 ? 'chip-complete' : 'chip-offered'}`}>
            {online ? (state.peers.length > 0 ? 'Live' : 'Waiting') : 'Reconnecting'}
          </span>
        </div>

        {state.chat.length === 0 ? (
          <EmptyState
            icon="chat"
            title="No messages yet"
            body={
              state.peers.length === 0
                ? 'Pair a device first, then you can send quick notes alongside your files.'
                : 'Say hello — messages reach every device in this pairing.'
            }
          />
        ) : (
          <ul className="chat-list">
            {state.chat.map((line) => (
              <li key={line.id} className={`chat-msg ${line.self ? 'is-self' : ''}`}>
                {!line.self && <span className="chat-name">{line.name}</span>}
                <p className="chat-bubble">{line.text}</p>
                <span className="chat-meta">{clock(line.at)}</span>
              </li>
            ))}
            <div ref={endRef} />
          </ul>
        )}

        <form className="chat-form" onSubmit={send}>
          <input
            className="input"
            value={draft}
            onChange={(event) => setDraft(event.target.value.slice(0, 1000))}
            placeholder={canSend ? 'Message this pairing…' : 'Pair a device to chat'}
            maxLength={1000}
            disabled={!canSend}
            aria-label="Chat message"
            autoComplete="off"
          />
          <button type="submit" className="btn primary" disabled={!canSend || draft.trim().length === 0}>
            <Icon name="send" size={16} />
            Send
          </button>
        </form>
        <p className="muted small chat-note">
          <Icon name="lock" size={13} /> Messages stay inside this pairing and are not stored on the
          server.
        </p>
      </section>
    </div>
  )
}
