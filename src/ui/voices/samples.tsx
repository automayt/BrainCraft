/**
 * Listening to a voice: a button that plays a few seconds of what it sounded like, so a name is
 * easy to put to it. One sample plays at a time, and a second press stops it.
 */

import { useCallback, useEffect, useRef, useState } from 'react'
import { PlaySoundIcon, StopSoundIcon } from '../icons'
import type { VoicesApi } from './voicesApi'

export interface Samples {
  /** The sample playing (or being fetched) now. */
  playing: string | null
  /** Plays a sample, or stops it when it's the one playing. */
  toggle: (id: string) => void
  /** Why the last one couldn't be played. */
  problem: string | null
}

/** Plays samples fetched through `api`; whatever is playing stops when the window that asked goes. */
export function useSamples(api: Pick<VoicesApi, 'sample'> | null): Samples {
  const [playing, setPlaying] = useState<string | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const now = useRef<{ id: string; audio?: HTMLAudioElement } | null>(null)
  /** Each sample fetched once, for as long as the window is open. */
  const fetched = useRef(new Map<string, string>())
  const stop = useCallback(() => {
    now.current?.audio?.pause()
    now.current = null
    setPlaying(null)
  }, [])
  useEffect(() => {
    const urls = fetched.current
    return () => {
      now.current?.audio?.pause()
      now.current = null
      for (const url of urls.values()) URL.revokeObjectURL(url)
      urls.clear()
    }
  }, [])
  const toggle = useCallback(
    (id: string) => {
      const was = now.current
      stop()
      if (!api || was?.id === id) return
      const mine: { id: string; audio?: HTMLAudioElement } = { id }
      now.current = mine
      setPlaying(id)
      setProblem(null)
      void (async () => {
        try {
          let url = fetched.current.get(id)
          if (!url) {
            url = URL.createObjectURL(await api.sample(id))
            fetched.current.set(id, url)
          }
          // Another was asked for meanwhile, or this one was stopped.
          if (now.current !== mine) return
          const audio = new Audio(url)
          mine.audio = audio
          audio.onended = () => now.current === mine && stop()
          await audio.play()
        } catch (err) {
          if (now.current !== mine) return
          stop()
          setProblem(`Couldn’t play that sample: ${(err as Error).message}`)
        }
      })()
    },
    [api, stop],
  )
  return { playing, toggle, problem }
}

/** A button that plays (or stops) one voice's sample. `who`: whose it is, for the button's name. */
export function PlaySample({ samples, id, who, label }: { samples: Samples; id: string; who: string; label?: string }) {
  const on = samples.playing === id
  return (
    <button type="button" className={`voice-play${on ? ' on' : ''}${label ? ' worded' : ''}`} aria-pressed={on} aria-label={on ? `Stop playing ${who}` : `Hear ${who}`} title={on ? 'Stop' : `Hear a few seconds of ${who}`} onClick={() => samples.toggle(id)}>
      {on ? <StopSoundIcon size={14} /> : <PlaySoundIcon size={14} />}
      {label && <span>{on ? 'Stop' : label}</span>}
    </button>
  )
}
