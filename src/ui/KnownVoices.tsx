/**
 * In the assistant's settings: how many voices this server knows by name, how many want looking
 * at, and the way to the window that looks after them (see voices/VoicesDialog).
 */

import { useEffect, useMemo, useState } from 'react'
import { useUi } from './uiContext'
import { type KnownVoice, lookLine, voicesApi } from './voices/voicesApi'

export function KnownVoices({ server, password }: { server: string; password?: string }) {
  const ui = useUi()
  const api = useMemo(() => voicesApi(server, password), [server, password])
  const [voices, setVoices] = useState<KnownVoice[] | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  useEffect(() => {
    let stale = false
    api
      .list()
      .then((s) => !stale && (setVoices(s.voices), setProblem(null)))
      .catch((err: Error) => !stale && setProblem(`Couldn’t list the voices: ${err.message}`))
    return () => {
      stale = true
    }
  }, [api])
  const look = voices ? lookLine(voices) : ''
  return (
    <div className="ai-voices">
      <h4>Voices this server knows</h4>
      {problem ? (
        <p className="muted">{problem}</p>
      ) : !voices ? (
        <p className="muted">Looking…</p>
      ) : !voices.length ? (
        <p className="muted">None yet. Once a voice in a meeting has a name (you give it one, or the assistant works it out), it’s known in every meeting after.</p>
      ) : (
        <p className="muted">
          {voices.length === 1 ? `${voices[0].name} is` : `${voices.length} people are`} known by voice, in every meeting on this server.{look ? ` ${look}` : ''}
        </p>
      )}
      {ui.openVoices && !problem && (
        <button type="button" onClick={() => ui.openVoices?.()}>
          Remembered voices…
        </button>
      )}
    </div>
  )
}
