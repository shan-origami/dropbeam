import { useEffect, useRef, useState } from 'react'
import type { Beam, BeamState } from '../lib/beam'
import type { ToastFn } from '../App'
import { EmptyState, Icon } from '../ui'

interface Props {
  beam: Beam
  state: BeamState
  toast: ToastFn
}

const EMOJI = [
  '😀', '😄', '😁', '😊', '😍', '🥰', '😘', '😎',
  '🤩', '🥳', '😂', '🤣', '😅', '🙃', '😇', '🤔',
  '😴', '😢', '😭', '😡', '😬', '🤗', '🤝', '🙏',
  '👍', '👎', '👌', '👏', '🙌', '💪', '🫡', '👋',
  '❤️', '🔥', '✨', '🎉', '⚡', '✅', '❌', '💯',
  '🚀', '📦', '📁', '📱', '💬', '⏰', '☕', '🌙',
]

function clock(at: number): string {
  return new Date(at).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })
}

export function ChatScreen({ beam, state, toast }: Props) {
  const [draft, setDraft] = useState('')
  const [emojiOpen, setEmojiOpen] = useState(false)
  const endRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const emojiWrapRef = useRef<HTMLDivElement>(null)
  const online = state.net === 'online'
  const canSend = state.peers.length > 0 && online

  useEffect(() => {
    endRef.current?.scrollIntoView({ block: 'end' })
  }, [state.chat.length])

  useEffect(() => {
    if (!emojiOpen) return
    const close = (event: PointerEvent) => {
      if (!emojiWrapRef.current?.contains(event.target as Node)) setEmojiOpen(false)
    }
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setEmojiOpen(false)
    }
    document.addEventListener('pointerdown', close)
    document.addEventListener('keydown', escape)
    return () => {
      document.removeEventListener('pointerdown', close)
      document.removeEventListener('keydown', escape)
    }
  }, [emojiOpen])

  /** Drop the emoji in at the caret, then put the caret right after it. */
  const addEmoji = (emoji: string) => {
    const input = inputRef.current
    const start = input?.selectionStart ?? draft.length
    const end = input?.selectionEnd ?? start
    const next = (draft.slice(0, start) + emoji + draft.slice(end)).slice(0, 1000)
    setDraft(next)
    const caret = Math.min(start + emoji.length, next.length)
    requestAnimationFrame(() => {
      input?.focus()
      input?.setSelectionRange(caret, caret)
    })
  }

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
          <div className="emoji-wrap" ref={emojiWrapRef}>
            <button
              type="button"
              className={`btn ghost emoji-toggle ${emojiOpen ? 'is-open' : ''}`}
              onClick={() => setEmojiOpen((open) => !open)}
              disabled={!canSend}
              aria-label="Insert emoji"
              aria-expanded={emojiOpen}
            >
              <Icon name="smile" size={18} />
            </button>
            {emojiOpen && (
              <div className="emoji-panel" role="group" aria-label="Emoji">
                {EMOJI.map((emoji) => (
                  <button
                    key={emoji}
                    type="button"
                    className="emoji-btn"
                    onClick={() => addEmoji(emoji)}
                    aria-label={`Insert ${emoji}`}
                  >
                    {emoji}
                  </button>
                ))}
              </div>
            )}
          </div>
          <input
            ref={inputRef}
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
