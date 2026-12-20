/**
 * The voices the server remembers by name, and everything that can be done about them. A voice
 * with a name is known in every meeting on the server, on every board, for everyone who uses it,
 * so this is where a wrong one is put right: a name corrected or said to be right, two voices that
 * are one person joined, one meeting's mistake taken back, a voice forgotten. Whatever goes can be
 * put back for a month.
 *
 * It is a window of its own (Ctrl K, the assistant's settings, a meeting's People), and the same
 * thing is a tab of the Admin window, beside the settings for how voices are told apart.
 */

import { type FormEvent, type KeyboardEvent, type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { loadSettings } from '../../ai/settings'
import { useDialog } from '../useDialog'
import { useEscape } from '../useEscape'
import { useWorkspace } from '../useWorkspace'
import { type BinnedVoice, type KnownVoice, type VoiceSort, type VoicesState, binLine, broughtInLine, changeLine, heardLine, lookLine, looksOf, meetingLine, moment, shown, voicesApi } from './voicesApi'

type Act = { id: string; what: 'rename'; draft: string } | { id: string; what: 'join'; into: string } | { id: string; what: 'meetings' }

export function VoicesDialog({ onClose }: { onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null)
  useDialog(ref)
  return (
    <div className="modal-backdrop no-canvas" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div ref={ref} className="modal voices-dialog" role="dialog" aria-modal="true" aria-label="Remembered voices">
        <header>
          <h2>Remembered voices</h2>
          <button className="icon-btn" aria-label="Close" onClick={onClose}>
            ×
          </button>
        </header>
        <VoicesPanel onClose={onClose} />
      </div>
    </div>
  )
}

/**
 * The voices and what can be done about them: the window's whole body. With `onClose` it is a
 * window's (Escape leaves what's being typed first, and the window after); without, it sits in
 * another window, which Escape closes only when nothing here is being typed. `more` goes under
 * the opening words.
 */
export function VoicesPanel({ onClose, more }: { onClose?: () => void; more?: ReactNode }) {
  const ws = useWorkspace()
  const api = useMemo(() => (ws.server ? voicesApi(ws.server, loadSettings().password) : null), [ws.server])
  const [state, setState] = useState<VoicesState | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [note, setNote] = useState<{ text: string; undo?: string; bad?: boolean } | null>(null)
  const [busy, setBusy] = useState(false)
  const [find, setFind] = useState('')
  const [sort, setSort] = useState<VoiceSort>('name')
  const [onlyLook, setOnlyLook] = useState(false)
  const [act, setAct] = useState<Act | null>(null)
  /** Something in the bin about to be deleted for good: asked twice. */
  const [sure, setSure] = useState<string | null>(null)
  const filePick = useRef<HTMLInputElement>(null)
  // Escape leaves what's being typed first, and the window after.
  const typing = !!act && act.what !== 'meetings'
  useEscape(() => (typing ? setAct(null) : onClose?.()), !!onClose)
  /** In another window, which has its own Escape: the key stops here while something is being typed. */
  const keepEscape = (e: KeyboardEvent) => {
    if (onClose || e.key !== 'Escape' || !typing) return
    e.stopPropagation()
    setAct(null)
  }

  const load = useCallback(async () => {
    if (!api) return
    try {
      setState(await api.list())
      setProblem(null)
    } catch (err) {
      setProblem((err as Error).message)
    }
  }, [api])
  useEffect(() => void load(), [load])

  /** Does something on the server, says how it went, and shows what's remembered now. */
  const run = async (what: () => Promise<{ text: string; undo?: string }>) => {
    if (busy) return
    setBusy(true)
    setSure(null)
    try {
      setNote(await what())
      setAct(null)
    } catch (err) {
      setNote({ text: (err as Error).message, bad: true })
    }
    await load()
    setBusy(false)
  }

  const voices = state?.voices ?? []
  const rows = shown(voices, { find, sort, onlyLook })
  const look = lookLine(voices)
  const others = (v: KnownVoice) => {
    // Those it sounds like first: they're who it most likely is.
    const near = new Map((v.alike ?? []).map((a) => [a.name, a.score]))
    return voices.filter((o) => o.id !== v.id).sort((a, b) => (near.get(b.name) ?? 0) - (near.get(a.name) ?? 0) || a.name.localeCompare(b.name))
  }

  const rename = (v: KnownVoice, e: FormEvent) => {
    e.preventDefault()
    if (act?.what !== 'rename' || !api) return
    const to = act.draft.trim()
    if (!to || to === v.name) return setAct(null)
    // A name someone else has would make the two one: that's asked, never done by a slip.
    const taken = voices.find((o) => o.id !== v.id && o.name.toLowerCase() === to.toLowerCase())
    if (taken) return setAct({ id: v.id, what: 'join', into: taken.name })
    void run(async () => ({ text: `${v.name} is ${(await api.rename(v.name, to)).name} from now on, in every meeting.` }))
  }
  const join = (v: KnownVoice, into: string) =>
    api &&
    void run(async () => {
      const r = await api.rename(v.name, into)
      return { text: `${v.name} and ${r.name} are one voice now, called ${r.name}.`, undo: r.binned }
    })
  const forget = (v: KnownVoice) =>
    api && void run(async () => ({ text: `Forgot ${v.name}. They’re a new voice again in the next meeting.`, undo: (await api.forget(v.name)).binned }))
  const putBack = (id: string, was?: string) =>
    api &&
    void run(async () => {
      const name = await api.back(id)
      return { text: was && name !== was ? `Back as “${name}”, because someone else is called ${was} by now. Rename it, or join the two.` : `${name} is back, as before.` }
    })
  const saveCopy = () =>
    api &&
    void run(async () => {
      const url = URL.createObjectURL(await api.file())
      const a = document.createElement('a')
      a.href = url
      a.download = 'braincraft-voices.json'
      a.click()
      setTimeout(() => URL.revokeObjectURL(url), 10_000)
      return { text: 'Saved a copy of the voices. It holds what people sound like, so keep it somewhere safe.' }
    })

  const row = (v: KnownVoice) => {
    const looks = looksOf(v)
    const mine = act?.id === v.id ? act : null
    const same = v.alike?.find((a) => a.same)
    return (
      <li key={v.id} className="voice-row">
        <div className="voice-top">
          <div className="voice-who">
            <div className="voice-title">
              <strong>{v.name}</strong>
              {v.guessed && (
                <span className="voice-flag guess" title="The assistant worked this name out from what was said, and nobody has checked it">
                  worked out, not checked
                </span>
              )}
              {looks.includes('little') && (
                <span className="voice-flag" title="Heard only a few times: they may not be known again until they’ve been heard more">
                  heard little
                </span>
              )}
            </div>
            <p className="muted voice-meta">{heardLine(v)}</p>
          </div>
          <div className="voice-actions">
            {v.guessed && (
              <button type="button" disabled={busy} onClick={() => api && void run(async () => (await api.check(v.name), { text: `${v.name} is the right name: it’s a checked one now.` }))} aria-label={`${v.name} is the right name`}>
                It’s right
              </button>
            )}
            <button type="button" disabled={busy} aria-expanded={mine?.what === 'rename'} onClick={() => setAct(mine?.what === 'rename' ? null : { id: v.id, what: 'rename', draft: v.name })} aria-label={`Rename ${v.name}`}>
              Rename
            </button>
            {voices.length > 1 && (
              <button type="button" disabled={busy} aria-expanded={mine?.what === 'join'} onClick={() => setAct(mine?.what === 'join' ? null : { id: v.id, what: 'join', into: same?.name ?? '' })} aria-label={`${v.name} is the same person as another voice`}>
                Same person as…
              </button>
            )}
            <button type="button" disabled={busy} aria-expanded={mine?.what === 'meetings'} onClick={() => setAct(mine?.what === 'meetings' ? null : { id: v.id, what: 'meetings' })} aria-label={`The meetings ${v.name} was heard in`}>
              Meetings
            </button>
            <button type="button" className="danger" disabled={busy} onClick={() => forget(v)} aria-label={`Forget ${v.name}`}>
              Forget
            </button>
          </div>
        </div>
        {looks.includes('mixed') && mine?.what !== 'meetings' && (
          <p className="voice-alike">
            One of the meetings they were heard in sounds like someone else: maybe another person was given this name there.{' '}
            <button type="button" className="link" disabled={busy} onClick={() => setAct({ id: v.id, what: 'meetings' })}>
              See the meetings
            </button>
          </p>
        )}
        {v.alike && !mine && (
          <p className="voice-alike">
            {same ? (
              <>
                Sounds like <strong>{same.name}</strong>: likely one person under two names.{' '}
                <button type="button" className="link" disabled={busy} onClick={() => setAct({ id: v.id, what: 'join', into: same.name })}>
                  Join them
                </button>
              </>
            ) : (
              <span className="muted">Sounds a little like {v.alike.map((a) => a.name).join(' and ')}: one may be taken for the other now and then.</span>
            )}
          </p>
        )}
        {mine?.what === 'rename' && (
          <form className="voice-form" onSubmit={(e) => rename(v, e)}>
            <label>
              <span>New name</span>
              <input autoFocus value={mine.draft} maxLength={40} onChange={(e) => setAct({ ...mine, draft: e.target.value })} onFocus={(e) => e.target.select()} />
            </label>
            <button type="submit" className="primary" disabled={busy || !mine.draft.trim() || mine.draft.trim() === v.name}>
              Rename
            </button>
            <button type="button" onClick={() => setAct(null)}>
              Cancel
            </button>
          </form>
        )}
        {mine?.what === 'join' && (
          <form
            className="voice-form"
            onSubmit={(e) => {
              e.preventDefault()
              if (mine.into) join(v, mine.into)
            }}
          >
            <label>
              <span>{v.name} is the same person as</span>
              <select value={mine.into} onChange={(e) => setAct({ ...mine, into: e.target.value })}>
                <option value="">Pick who…</option>
                {others(v).map((o) => (
                  <option key={o.id} value={o.name}>
                    {o.name}
                  </option>
                ))}
              </select>
            </label>
            <button type="submit" className="primary" disabled={busy || !mine.into}>
              Join them
            </button>
            <button type="button" onClick={() => setAct(null)}>
              Cancel
            </button>
            <p className="muted">{mine.into ? `Everything remembered of ${v.name} becomes ${mine.into}’s, and they’re called ${mine.into}. It can be undone for ${state?.binDays ?? 30} days.` : 'Everything remembered of the two becomes one voice, under the name you pick.'}</p>
          </form>
        )}
        {mine?.what === 'meetings' && (
          <div className="voice-meetings">
            <p className="muted">
              {v.meetings.length > 1
                ? 'If the voice was given the wrong name in one of these, take that meeting back: the rest of what’s remembered stays.'
                : 'Heard in one meeting so far. Once there are more, one that went wrong can be taken back on its own.'}
            </p>
            <ul>
              {v.meetings.map((m) => (
                <li key={m.id}>
                  <span>
                    {meetingLine(m)}
                    {m.odd && <strong className="voice-odd"> It sounds unlike the rest: likely someone else.</strong>}
                  </span>
                  {v.meetings.length > 1 && (
                    <button
                      type="button"
                      className="link"
                      disabled={busy}
                      onClick={() => api && void run(async () => ({ text: `Took that meeting back from ${v.name}. The rest of what’s remembered of them is as it was.`, undo: (await api.takeBack(v.name, m.id)).binned }))}
                    >
                      Take back
                    </button>
                  )}
                </li>
              ))}
            </ul>
          </div>
        )}
      </li>
    )
  }

  const binRow = (b: BinnedVoice) => (
    <li key={b.id}>
      <div>
        <strong>{b.name}</strong>
        <p className="muted">{binLine(b)}</p>
      </div>
      <div className="voice-actions">
        <button type="button" disabled={busy} onClick={() => putBack(b.id, b.kind === 'part' ? undefined : b.name)} aria-label={`Put ${b.name} back`}>
          Put back
        </button>
        {state?.can.remove &&
          (sure === b.id ? (
            <button type="button" className="danger" disabled={busy} onClick={() => api && void run(async () => (await api.purge(b.id), { text: `Deleted what was kept of ${b.name}. It can’t be put back.` }))}>
              Yes, delete for good
            </button>
          ) : (
            <button type="button" className="danger" disabled={busy} onClick={() => setSure(b.id)} aria-label={`Delete ${b.name} for good`}>
              Delete for good
            </button>
          ))}
      </div>
    </li>
  )

  return (
    <div className={`voices-body${onClose ? '' : ' voices-within'}`} onKeyDown={keepEscape}>
      <p className="muted voices-intro">
        A voice with a name is known in every meeting on this server: on every board, for everyone who uses it. What you change here counts from the next thing said, and whatever you forget, join or take back can be put back for{' '}
        {state?.binDays ?? 30} days.
      </p>
      {more}
      {note && (
        <p className={`voices-note${note.bad ? ' bad' : ''}`} role={note.bad ? 'alert' : 'status'}>
          <span>{note.text}</span>
          {note.undo && (
            <button type="button" className="link" disabled={busy} onClick={() => putBack(note.undo!)}>
              Undo
            </button>
          )}
          <button type="button" className="icon-btn" aria-label="Dismiss" onClick={() => setNote(null)}>
            ×
          </button>
        </p>
      )}
      {!api ? (
        <p>Voices are remembered by a BrainCraft server, and this board isn’t on one.</p>
      ) : problem ? (
        <p role="alert">Couldn’t list the voices: {problem}</p>
      ) : !state ? (
        <p className="muted">Looking…</p>
      ) : (
        <>
          {!voices.length ? (
            <p className="voices-none">No voices are remembered yet. Once a voice in a meeting has a name (you give it one, or the assistant works it out), it’s known in every meeting after, and it’s listed here.</p>
          ) : (
            <>
              <div className="voices-tools">
                <input type="search" value={find} placeholder={`Find among ${voices.length === 1 ? 'the one voice' : `${voices.length} voices`}`} aria-label="Find a voice by name" onChange={(e) => setFind(e.target.value)} />
                <label>
                  <span className="muted">Order</span>
                  <select value={sort} onChange={(e) => setSort(e.target.value as VoiceSort)}>
                    <option value="name">By name</option>
                    <option value="recent">Last heard first</option>
                    <option value="heard">Most heard first</option>
                  </select>
                </label>
              </div>
              {look && (
                <p className="voices-look">
                  <span>{look}</span>
                  <button type="button" className="link" aria-pressed={onlyLook} onClick={() => setOnlyLook(!onlyLook)}>
                    {onlyLook ? 'Show all' : 'Show only these'}
                  </button>
                </p>
              )}
              {rows.length ? <ul className="voices-list">{rows.map(row)}</ul> : <p className="muted voices-none">No voice {onlyLook ? 'that wants looking at ' : ''}matches “{find.trim()}”.</p>}
            </>
          )}
          {!!state.bin.length && (
            <section className="voices-bin" aria-label="Forgotten, joined or taken back">
              <h3>Forgotten, joined or taken back</h3>
              <ul>{state.bin.map(binRow)}</ul>
            </section>
          )}
          {!!state.changes.length && (
            <details className="voices-changes">
              <summary>What’s changed lately</summary>
              <ul>
                {state.changes.map((c, k) => (
                  <li key={k}>
                    <time dateTime={new Date(c.at).toISOString()} className="muted">
                      {moment(c.at)}
                    </time>
                    <span>{changeLine(c)}</span>
                  </li>
                ))}
              </ul>
            </details>
          )}
          {state.can.files && (
            <div className="voices-files">
              <button type="button" disabled={busy || !voices.length} onClick={saveCopy}>
                Save a copy
              </button>
              <button type="button" disabled={busy} onClick={() => filePick.current?.click()}>
                Bring in a copy
              </button>
              <input
                ref={filePick}
                type="file"
                accept=".json,application/json"
                hidden
                onChange={(e) => {
                  const file = e.target.files?.[0]
                  e.target.value = ''
                  if (file && api) void run(async () => ({ text: broughtInLine(await api.bringIn(file)) }))
                }}
              />
              <p className="muted">A copy is for safe keeping, or for another BrainCraft server that tells voices apart with the same speaker model. Bringing one in adds the voices this server doesn’t know, and leaves the rest as they are.</p>
            </div>
          )}
        </>
      )}
    </div>
  )
}
