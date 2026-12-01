/**
 * In a meeting: the voices heard so far, each named with a click ("Voice 2" → "Sam"), or said to
 * be the same person as another (one person heard as two).
 */

import { useRef, useState } from 'react'
import { unnamedVoice } from '../model/meeting'
import type { HeardVoice } from './useTalk'
import { personColor } from './TimeTracking'

export function VoiceNames({ voices, onName, onSame }: { voices: readonly HeardVoice[]; onName: (n: number, name: string) => void; onSame?: (from: number, into: number) => void }) {
  const [naming, setNaming] = useState<number | null>(null)
  /** Another voice was picked instead: what's typed in the box isn't a name. */
  const picked = useRef(false)
  // One voice is just you: nothing to tell apart yet.
  if (voices.length < 2) return null
  return (
    <div className="voice-names" role="group" aria-label="Who’s talking">
      <span className="voice-names-label" title="Click a voice to name it, or to say it’s the same person as another">
        Voices
      </span>
      {voices.map((v) =>
        naming === v.n ? (
          <span
            key={v.n}
            className="voice-naming"
            // Leaving the box and the voices beside it: what's typed is the name.
            onBlur={(e) => {
              if (e.currentTarget.contains(e.relatedTarget as Node | null)) return
              const typed = e.currentTarget.querySelector('input')?.value ?? ''
              setNaming(null)
              if (picked.current) picked.current = false
              else onName(v.n, typed)
            }}
          >
            <input
              autoFocus
              className="voice-name-input"
              aria-label={`Name ${v.name}`}
              defaultValue={unnamedVoice(v.name) ? '' : v.name}
              placeholder={`Who is ${v.name}?`}
              maxLength={40}
              onKeyDown={(e) => {
                // Space mutes in Flowstate, but not while a name is typed.
                e.stopPropagation()
                if (e.key === 'Enter') (e.target as HTMLInputElement).blur()
                if (e.key === 'Escape') {
                  ;(e.target as HTMLInputElement).value = ''
                  ;(e.target as HTMLInputElement).blur()
                }
              }}
            />
            {onSame && (
              <span className="voice-same" role="group" aria-label={`${v.name} is the same person as`}>
                <span className="voice-same-label" aria-hidden="true">
                  or the same person as
                </span>
                {voices
                  .filter((o) => o.n !== v.n)
                  .map((o) => (
                    <button
                      key={o.n}
                      type="button"
                      className="voice-name"
                      title={`${v.name} and ${o.name} are one person: everything ${v.name} said is ${o.name}’s`}
                      aria-label={`${v.name} is the same person as ${o.name}`}
                      // The box keeps the focus until the click, so the choices are still there to be clicked.
                      onMouseDown={(e) => e.preventDefault()}
                      onKeyDown={(e) => e.stopPropagation()}
                      onClick={() => {
                        picked.current = true
                        setNaming(null)
                        onSame(v.n, o.n)
                      }}
                    >
                      <i style={{ background: personColor(o.name) }} aria-hidden="true" />
                      {o.name}
                    </button>
                  ))}
              </span>
            )}
          </span>
        ) : (
          <button
            key={v.n}
            type="button"
            className={`voice-name${v.guessed ? ' guessed' : ''}`}
            title={v.guessed ? `${v.name} was worked out from what was said. Click to put it right, or to say it is right (Enter).` : `Name ${v.name}, or say it’s the same person as another voice`}
            aria-label={v.guessed ? `${v.name}, worked out from what was said: name this voice` : `Name ${v.name}`}
            onClick={() => {
              picked.current = false
              setNaming(v.n)
            }}
          >
            <i style={{ background: personColor(v.name) }} aria-hidden="true" />
            {v.name}
            {v.guessed && <span className="voice-guess" aria-hidden="true">?</span>}
          </button>
        ),
      )}
    </div>
  )
}
