/**
 * Who was in a meeting, and their voices: each person (or voice) heard, something they said, a
 * sample of how they sounded, and what the server knows of them. One correction changes the name
 * everywhere in the meeting's frame, in its record, and in the voices the server remembers; a voice
 * nobody named in the meeting ("Voice 4") is remembered from the moment it's named here. Two of
 * them that were one person (heard as two voices) are put together here too.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { loadSettings } from '../ai/settings'
import type { MeetingRecord } from '../model/meetingReplay'
import type { Id } from '../model/types'
import { type MeetingPerson, peopleIn, recordOf, renamePerson } from './meetingFiles'
import { useDialog } from './useDialog'
import { useEditor } from './useEditor'
import { useEscape } from './useEscape'
import { useUi } from './uiContext'
import { useWorkspace } from './useWorkspace'
import { PlaySample, useSamples } from './voices/samples'
import { type PersonVoice, type VoicesState, numbered, personLine, voiceOfPerson, voicesApi } from './voices/voicesApi'

export function MeetingPeopleDialog({ frame, onClose }: { frame: Id; onClose: () => void }) {
  useEscape(onClose)
  const ref = useRef<HTMLDivElement>(null)
  useDialog(ref)
  const editor = useEditor()
  const ws = useWorkspace()
  const ui = useUi()
  const [record, setRecord] = useState<MeetingRecord | string | null>(null)
  const [names, setNames] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)
  /** What the server remembers, when there's one that tells voices apart (and the person may ask it). */
  const [voices, setVoices] = useState<VoicesState | null>(null)
  const api = useMemo(() => (ws.server ? voicesApi(ws.server, loadSettings().password) : null), [ws.server])
  const samples = useSamples(api)
  const load = useCallback(async () => {
    setRecord(await recordOf(ws, editor, frame))
    // No server, one that doesn't tell voices apart, or not allowed: the names are still to correct.
    setVoices(api ? await api.list().catch(() => null) : null)
  }, [ws, editor, frame, api])
  useEffect(() => void load(), [load])

  const people: MeetingPerson[] | null = record && typeof record !== 'string' ? peopleIn(record) : null
  const heard = record && typeof record !== 'string' ? (record.heard ?? []) : []
  const voiceOf = (p: string): PersonVoice => (voices ? voiceOfPerson(voices, heard, p) : {})

  /** One person called something else, everywhere: on the board, in the record, and to the server. */
  const change = async (from: string, as?: string) => {
    const to = (as ?? names[from] ?? '').trim()
    if (!to || to === from || busy) return
    setBusy(true)
    const v = voiceOf(from)
    // Named already where the server keeps voices: only this meeting's notes are to catch up.
    const local = numbered(from) && !v.unnamed && v.known?.name.toLowerCase() === to.toLowerCase()
    await renamePerson(ws, editor, frame, from, to, { password: loadSettings().password, unnamed: v.unnamed?.id, local })
    setNames((n) => ({ ...n, [from]: '' }))
    await load()
    setBusy(false)
  }
  /** Two of them are one person: the one with a name keeps it. */
  const same = (p: string, other: string) => (numbered(other) && !numbered(p) ? change(other, p) : change(p, other))
  /** The server is told a name is right: one the assistant worked out, or one it hadn't taken this voice for. */
  const confirm = async (p: string, v: PersonVoice) => {
    if (!api || busy) return
    setBusy(true)
    await (v.unnamed ? api.nameUnnamed(v.unnamed.id, p) : api.check(p)).then(
      () => editor.setStatus(`The server knows this voice as ${p}, in every meeting from now on`),
      (err: Error) => editor.setStatus(`Couldn’t tell the server: ${err.message}`),
    )
    await load()
    setBusy(false)
  }
  const title = editor.board.items.find((i) => i.id === frame)?.text || 'this meeting'
  const locked = editor.readOnly || busy

  return (
    <div className="modal-backdrop no-canvas" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div ref={ref} className="modal meeting-people" role="dialog" aria-modal="true" aria-label="People and voices in the meeting">
        <header>
          <h2>People in {title}</h2>
          <button className="icon-btn" aria-label="Close" onClick={onClose}>
            ×
          </button>
        </header>
        <div className="meeting-people-body">
          <p className="muted">
            A name changed here changes everywhere in the meeting: its notes, its transcript and its timeline. The server knows the voice by that name from then on, in every meeting. When one person was heard as two
            voices, pick who they are under <strong>Same person as</strong>, and everything either said is theirs.
          </p>
          {samples.problem && (
            <p className="meeting-people-problem" role="alert">
              {samples.problem}
            </p>
          )}
          {record === null ? (
            <p className="muted">Reading the meeting’s record…</p>
          ) : typeof record === 'string' ? (
            <p>{record}</p>
          ) : !people?.length ? (
            <p>Nobody in this meeting was told apart by voice.</p>
          ) : (
            <ul>
              {people.map((p) => {
                const v = voiceOf(p.name)
                const line = personLine(p.name, v, { kept: heard.length > 0 })
                // A name to say yes to in one press: the one the meeting has, when the server hasn't taken it; or who an unnamed voice sounds like.
                const unsure = v.unnamed ? !numbered(p.name) : !!v.known?.guessed && !!v.here
                const sounds = !numbered(p.name) ? '' : (v.known?.name ?? (v.unnamed?.like?.same ? v.unnamed.like.name : ''))
                return (
                  <li key={p.name}>
                    <div className="meeting-person-top">
                      {v.sample && <PlaySample samples={samples} id={v.sample} who={p.name} />}
                      <div className="meeting-person-who">
                        <div className="voice-title">
                          <span className="meeting-person">{p.name}</span>
                          {v.unnamed && numbered(p.name) && <span className="voice-flag">not named yet</span>}
                          {!v.unnamed && v.known && numbered(p.name) && <span className="voice-flag">named {v.known.name} since</span>}
                          {unsure && (
                            <span className="voice-flag guess" title="The assistant worked this name out from what was said, and nobody has checked it">
                              worked out, not checked
                            </span>
                          )}
                          {v.sample && v.elsewhere && (
                            <span className="voice-flag" title="This meeting has no sample of them: the one to listen to is from another meeting">
                              sample from another meeting
                            </span>
                          )}
                        </div>
                        <p className="muted meeting-person-said">
                          {p.lines ? `Said ${p.lines === 1 ? 'one thing' : `${p.lines.toLocaleString('en')} things`}` : 'Named in the notes'}
                          {p.said ? <>: “{p.said}”</> : '.'}
                        </p>
                        {line && <p className="muted meeting-person-server">{line}</p>}
                      </div>
                    </div>
                    <form
                      onSubmit={(e) => {
                        e.preventDefault()
                        void change(p.name)
                      }}
                    >
                      {unsure && (
                        <button type="button" disabled={locked} onClick={() => void confirm(p.name, v)} aria-label={`${p.name} is the right name`}>
                          It’s right
                        </button>
                      )}
                      {sounds && (
                        <button type="button" disabled={locked} onClick={() => void change(p.name, sounds)} aria-label={`${p.name} is ${sounds}`}>
                          It’s {sounds}
                        </button>
                      )}
                      <label>
                        <input value={names[p.name] ?? ''} placeholder={numbered(p.name) ? 'Their name' : 'Another name'} aria-label={`New name for ${p.name}`} maxLength={40} disabled={locked} onChange={(e) => setNames({ ...names, [p.name]: e.target.value })} />
                      </label>
                      <button type="submit" disabled={locked || !(names[p.name] ?? '').trim()}>
                        {numbered(p.name) ? 'Name' : 'Rename'}
                      </button>
                      {people.length > 1 && (
                        <select aria-label={`${p.name} is the same person as`} value="" disabled={locked} onChange={(e) => e.target.value && void same(p.name, e.target.value)}>
                          <option value="">Same person as…</option>
                          {people
                            .filter((o) => o.name !== p.name)
                            .map((o) => (
                              <option key={o.name} value={o.name}>
                                {o.name}
                              </option>
                            ))}
                        </select>
                      )}
                    </form>
                  </li>
                )
              })}
            </ul>
          )}
          {ui.openVoices && (
            <p className="muted meeting-people-voices">
              {voices && !heard.length && people?.length
                ? 'This meeting was heard before the server kept samples, so there are none of it to listen to here. '
                : voices
                  ? 'A sample is a few seconds of the meeting, for whoever ran it (and admins) to listen to. '
                  : ''}
              Named voices are known in every meeting after this one.{' '}
              <button
                type="button"
                className="link"
                onClick={() => {
                  onClose()
                  ui.openVoices?.(heard)
                }}
              >
                Remembered voices…
              </button>
            </p>
          )}
        </div>
      </div>
    </div>
  )
}
