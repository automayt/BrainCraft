import { useEffect, useState } from 'react'
import { isWiki } from '../../model/wiki'
import { type BoardAccessInfo, call, type GuestLinkRow } from '../../store/account'
import { timeAgo } from '../Boards'
import { Copy } from '../Live'
import { useWorkspace } from '../useWorkspace'

const lasts = (days: number) => (days === 1 ? 'For a day' : `For ${days} days`)

/** "until 27 Dec 2026, 09:00", or until it's turned off. */
const untilWords = (g: { expires?: number }) =>
  g.expires ? `until ${new Date(g.expires).toLocaleString(undefined, { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })}` : 'until it’s turned off'

const opened = (g: { opens?: number; last?: number }) => (g.opens ? `opened ${g.opens === 1 ? 'once' : `${g.opens} times`}${g.last ? `, last ${timeAgo(g.last)}` : ''}` : 'not opened yet')

/** The server's reasons start with a capital ("It has run out"): here they follow a colon. */
const why = (stopped: string) => (stopped.startsWith('It ') ? `it ${stopped.slice(3)}` : stopped)

/**
 * The guest link of the open board or wiki, in its Access dialog: for someone without an account,
 * a link that views it and nothing more. Those who manage it (and may make guest links) turn it
 * on, say how long it lasts, replace it and turn it off; everyone else with access is told it's there.
 */
export function GuestLinkSection({ info, path, onInfo, onError }: { info: BoardAccessInfo; path: string; onInfo: (r: BoardAccessInfo) => void; onError: (message: string | null) => void }) {
  const ws = useWorkspace()
  const [days, setDays] = useState('7')
  const [busy, setBusy] = useState(false)
  const g = info.guest ?? null
  const wiki = isWiki(ws.editor.board)
  const what = wiki ? 'wiki' : 'board'
  const choices = info.guestDays ?? [1, 7, 30, 90]
  const put = async (guest: unknown, done: string) => {
    setBusy(true)
    onError(null)
    try {
      onInfo(await call<BoardAccessInfo>(ws.server!, path, 'PUT', { guest }))
      ws.editor.setStatus(done)
      void ws.loadServerBoards()
    } catch (err) {
      onError((err as Error).message)
    } finally {
      setBusy(false)
    }
  }

  if (!g) {
    if (info.level !== 'manage') return null
    if (!info.canGuest) return <p className="muted access-guest-note">A guest link lets someone without an account view this {what}. Making one needs “Make guest links”: ask an admin.</p>
    return (
      <section className="access-guest" aria-label="Guest link">
        <h3>Guest link</h3>
        <p className="muted">
          For someone without an account: anyone with the link can view this {what}, and only view it. Each opening goes in the activity log.
        </p>
        <div className="access-guest-row">
          <select aria-label="How long the guest link lasts" value={days} onChange={(e) => setDays(e.target.value)}>
            {choices.map((d) => (
              <option key={d} value={d}>
                {lasts(d)}
              </option>
            ))}
            <option value="">Until it’s turned off</option>
          </select>
          <button disabled={busy} onClick={() => void put({ on: true, days: days ? Number(days) : null }, 'Guest link made: copy it from here to send it')}>
            Make a guest link
          </button>
        </div>
      </section>
    )
  }

  // Someone who doesn't manage it: that it's there, never the link.
  if (!g.key) {
    return (
      <p className="muted access-guest-note">
        {g.stopped ? `This ${what} has a guest link, which isn’t working now: ${why(g.stopped)}.` : `Anyone with this ${what}’s guest link can view it without an account, ${untilWords(g)}.`}
      </p>
    )
  }

  const link = ws.guestUrl(g.key)
  const page = wiki && ws.editor.page ? ws.guestUrl(g.key, { page: ws.editor.page }) : null
  return (
    <section className="access-guest" aria-label="Guest link">
      <h3>Guest link</h3>
      {g.stopped ? (
        <p className="signin-error" role="status">
          This link isn’t working: {why(g.stopped)}. {info.canGuest ? 'Choose how long it should last to turn it back on.' : 'Someone who may make guest links can turn it back on.'}
        </p>
      ) : (
        <p className="muted">
          Anyone with this link can view this {what} without an account, {untilWords(g)}. They can’t change anything.
        </p>
      )}
      {link && (
        <label className="link-label">
          Guest link
          <Copy text={link} label="Guest link" />
        </label>
      )}
      {page && (
        <label className="link-label">
          Guest link that opens on this page
          <Copy text={page} label="Guest link that opens on this page" />
        </label>
      )}
      <small className="muted">
        Turned on by {g.by} {timeAgo(g.made)} · {opened(g)}
      </small>
      <div className="access-guest-row">
        {info.canGuest && (
          <select
            aria-label="Change how long the guest link lasts"
            value=""
            disabled={busy}
            onChange={(e) => {
              const v = e.target.value
              if (v) void put({ on: true, days: v === 'none' ? null : Number(v) }, 'The guest link lasts that long now')
            }}
          >
            <option value="">Change how long it lasts…</option>
            {choices.map((d) => (
              <option key={d} value={d}>
                {lasts(d)} from now
              </option>
            ))}
            <option value="none">Until it’s turned off</option>
          </select>
        )}
        {info.canGuest && (
          <button
            disabled={busy}
            onClick={() => {
              if (window.confirm('Make a new guest link? The one you’ve handed out stops working for everyone who has it.')) void put({ on: true, renew: true }, 'New guest link made; the old one no longer works')
            }}
          >
            Make a new link
          </button>
        )}
        <button className="danger-quiet" disabled={busy} onClick={() => void put({ on: false }, 'Guest link turned off: it no longer opens anything')}>
          Turn it off
        </button>
      </div>
    </section>
  )
}

/** Admins: every board and wiki on the server that anyone with a link can view, and turning one off. */
export function GuestLinksAdmin() {
  const ws = useWorkspace()
  const [links, setLinks] = useState<GuestLinkRow[] | null>(null)
  const [msg, setMsg] = useState<string | null>(null)
  const load = () =>
    void call<{ links: GuestLinkRow[] }>(ws.server!, 'api/admin/guest-links').then(
      (r) => setLinks(r.links),
      (e: Error) => setMsg(e.message),
    )
  useEffect(load, [ws.server])
  const off = async (l: GuestLinkRow) => {
    setMsg(null)
    try {
      await call(ws.server!, `api/boards/${l.id}/access`, 'PUT', { guest: { on: false } })
      ws.editor.setStatus(`The guest link to “${l.title || 'Untitled'}” is off`)
      load()
    } catch (err) {
      setMsg((err as Error).message)
    }
  }
  return (
    <div className="guest-links">
      <p className="muted">
        Boards and wikis that anyone with a link can view without an account, and only view. People in a group with “Make guest links” can turn one on for what they manage; a link stops working when
        whoever turned it on can no longer make one. Each opening is in the activity log, with where it came from.
      </p>
      {msg && <p className="signin-error">{msg}</p>}
      {!links ? (
        <p className="muted">Loading…</p>
      ) : !links.length ? (
        <p className="muted">No board or wiki has a guest link.</p>
      ) : (
        <ul className="access-list">
          {links.map((l) => (
            <li key={l.id}>
              <span>
                <strong>{l.title || 'Untitled'}</strong>
                <small className="muted">
                  {' '}
                  {l.kind === 'wiki' ? 'wiki · ' : ''}
                  {l.owner ? `${l.owner}’s` : 'no owner'} · turned on by {l.by} {timeAgo(l.made)}
                </small>
                <br />
                <small className={l.stopped ? 'guest-stopped' : 'muted'}>
                  {l.stopped ? `Not working: ${why(l.stopped)}` : `Works ${untilWords(l)}`} · {opened(l)}
                </small>
              </span>
              <button className="danger-quiet" aria-label={`Turn off the guest link to “${l.title || 'Untitled'}”`} onClick={() => void off(l)}>
                Turn off
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
