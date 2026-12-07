import { useEffect, useState } from 'react'
import type { Beam, BeamState } from '../lib/beam'
import { cleanPairingCode } from '../lib/beam'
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

  const [nameDraft, setNameDraft] = useState(state.me.name)
  const [codeDraft, setCodeDraft] = useState(state.preferredCode)

  useEffect(() => {
    setNameDraft(state.me.name)
  }, [state.me.name])

  useEffect(() => {
    setCodeDraft(state.preferredCode)
  }, [state.preferredCode])

  const nameDirty = nameDraft.trim() !== state.me.name && nameDraft.trim().length > 0

  const saveName = (event: React.FormEvent) => {
    event.preventDefault()
    const next = beam.rename(nameDraft)
    setNameDraft(next)
    toast('Name updated — paired devices see it')
  }

  const savePreferred = (event: React.FormEvent) => {
    event.preventDefault()
    const clean = cleanPairingCode(codeDraft)
    if (clean.length > 0 && clean.length < 4) {
      toast('Use 4 to 6 letters or numbers', 'err')
      return
    }
    try {
      beam.setPreferredCode(clean || null)
      const live = clean && state.peers.length === 0
      toast(
        clean
          ? live
            ? `Pairing code set to ${clean}`
            : `Saved ${clean} — it applies to the next pairing`
          : 'Back to random pairing codes',
      )
    } catch (error) {
      toast((error as Error).message, 'err')
    }
  }

  const useRandom = () => {
    setCodeDraft('')
    beam.setPreferredCode(null)
    toast('Back to random pairing codes')
  }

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
    const clean = cleanPairingCode(code)
    if (clean.length < 4) {
      setLocalError('Enter the pairing code shown on the other device')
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
      <section className="card profile-card">
        <div className="profile-head">
          <span className="avatar">{state.me.name.slice(0, 1).toUpperCase()}</span>
          <div className="device-meta">
            <p className="eyebrow">Your name</p>
            <strong>{state.me.name}</strong>
            <span className="muted small">
              {state.me.platform} · this is what paired devices see
            </span>
          </div>
        </div>
        <form className="join-row" onSubmit={saveName}>
          <input
            className="input"
            value={nameDraft}
            onChange={(event) => setNameDraft(event.target.value.slice(0, 40))}
            placeholder="e.g. Shan's phone"
            maxLength={40}
            autoComplete="nickname"
            aria-label="Your display name"
          />
          <button type="submit" className="btn primary" disabled={!nameDirty}>
            Save
          </button>
        </form>
      </section>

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
        {state.code && (
          <span className={`code-tag ${state.codeCustom ? 'is-custom' : ''}`}>
            {state.codeCustom ? 'Custom code' : 'Auto code'}
          </span>
        )}
        {state.preferredCode && state.code && !state.codeCustom && (
          <p className="muted small">
            Your saved code {state.preferredCode} isn’t in use in this pairing — it applies the
            next time this device starts a new pairing.
          </p>
        )}
      </section>

      <section className="card">
        <p className="eyebrow">Default pairing code</p>
        <form className="join-row" onSubmit={savePreferred}>
          <input
            className="input code-input"
            value={codeDraft}
            onChange={(event) => setCodeDraft(cleanPairingCode(event.target.value))}
            placeholder="Custom code"
            inputMode="text"
            autoCapitalize="characters"
            autoComplete="off"
            spellCheck={false}
            aria-label="Your default pairing code"
          />
          <button type="submit" className="btn primary">
            Save
          </button>
        </form>
        <div className="code-help">
          <span className="muted small">4–6 letters or numbers · use the same code on your own devices</span>
          <button type="button" className="btn ghost" onClick={useRandom} disabled={!state.preferredCode}>
            Use random
          </button>
        </div>
      </section>

      <section className="card">
        <p className="eyebrow">Join a device</p>
        <form className="join-row" onSubmit={join}>
          <input
            className="input code-input"
            value={code}
            onChange={(event) => {
              setCode(cleanPairingCode(event.target.value))
              setLocalError(null)
            }}
            placeholder="ABC123"
            inputMode="text"
            autoCapitalize="characters"
            autoComplete="off"
            spellCheck={false}
            aria-label="Pairing code from the other device"
          />
          <button type="submit" className="btn primary" disabled={busy || code.length < 4}>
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
                <span className="avatar">{peer.name.slice(0, 1).toUpperCase()}</span>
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
