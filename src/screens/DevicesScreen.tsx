import { useState } from 'react'
import type { Beam, BeamState } from '../lib/beam'
import type { ToastFn } from '../App'
import { EmptyState, Icon } from '../ui'

interface Props {
  beam: Beam
  state: BeamState
  toast: ToastFn
  onSendFiles: () => void
}

export function DevicesScreen({ beam, state, toast, onSendFiles }: Props) {
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [localError, setLocalError] = useState<string | null>(null)

  const copyCode = async () => {
    if (!state.code) return
    try {
      await navigator.clipboard.writeText(state.code)
      toast('Pairing code copied')
    } catch {
      toast('Could not copy the code', 'err')
    }
  }

  const shareCode = async () => {
    if (!state.code) return
    const nav = navigator as Navigator & { share?: (data: ShareData) => Promise<void> }
    if (nav.share) {
      try {
        await nav.share({
          title: 'DropBeam pairing code',
          text: `Join me on DropBeam with code ${state.code}`,
          url: location.href,
        })
        return
      } catch {
        /* user dismissed */
      }
    }
    await copyCode()
  }

  const join = async (event: React.FormEvent) => {
    event.preventDefault()
    const clean = code.toUpperCase().replace(/[^A-Z0-9]/g, '')
    if (clean.length < 4) {
      setLocalError('Enter the 6-character code shown on the other device')
      return
    }
    setBusy(true)
    setLocalError(null)
    try {
      await beam.joinRoom(clean)
      setCode('')
      toast('Joining pairing…')
    } catch (error) {
      setLocalError((error as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="stack">
      <section className="card code-card">
        <div className="code-head">
          <div>
            <p className="eyebrow">Your pairing code</p>
            <div className="code-value" aria-label={`Pairing code ${state.code ?? 'loading'}`}>
              {state.code ?? '••••••'}
            </div>
          </div>
          <div className="code-actions">
            <button type="button" className="icon-btn" onClick={copyCode} aria-label="Copy pairing code">
              <Icon name="copy" size={18} />
            </button>
            <button type="button" className="icon-btn" onClick={shareCode} aria-label="Share pairing code">
              <Icon name="share" size={18} />
            </button>
          </div>
        </div>
        <p className="muted small">
          Enter this code on another device running DropBeam to open a private, encrypted channel.
        </p>
      </section>

      <section className="card">
        <p className="eyebrow">Join a device</p>
        <form className="join-row" onSubmit={join}>
          <input
            className="input code-input"
            value={code}
            onChange={(event) => {
              setCode(event.target.value.toUpperCase().slice(0, 6))
              setLocalError(null)
            }}
            placeholder="ABC123"
            inputMode="text"
            autoCapitalize="characters"
            autoComplete="off"
            spellCheck={false}
            aria-label="Pairing code from the other device"
          />
          <button type="submit" className="btn primary" disabled={busy || code.trim().length < 4}>
            {busy ? 'Joining…' : 'Join'}
          </button>
        </form>
        {localError && <p className="error small">{localError}</p>}
      </section>

      <section>
        <div className="section-head">
          <h2>Connected devices</h2>
          <span className="count-pill">{state.peers.length}</span>
        </div>

        {state.peers.length === 0 ? (
          <EmptyState
            icon="devices"
            title="No devices yet"
            body="Share your code, or enter a code from another device to pair them."
          />
        ) : (
          <ul className="device-list">
            {state.peers.map((peer) => (
              <li key={peer.id} className="device-row">
                <span className="avatar">{peer.name.slice(0, 1)}</span>
                <div className="device-meta">
                  <strong>{peer.name}</strong>
                  <span className="muted small">
                    {peer.platform} · Ready to receive
                  </span>
                </div>
                <button type="button" className="btn ghost" onClick={onSendFiles}>
                  Send
                  <Icon name="arrow" size={16} />
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      <div className="security-note">
        <Icon name="lock" size={16} />
        <p>
          Every transfer is sealed with AES-256-GCM using keys derived on this device. Files
          never pass through the server unencrypted, and nothing is stored remotely.
        </p>
      </div>
    </div>
  )
}
