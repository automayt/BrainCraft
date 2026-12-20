import { Fragment, type FormEvent, useEffect, useState } from 'react'
import { type AccountUser, type AdminData, type AuditEntry, type AuditKind, call, type Group, type Permission, type ServerBoard } from '../../store/account'
import { Dialog, timeAgo } from '../Boards'
import { copyText } from '../copyText'
import { useWorkspace } from '../useWorkspace'
import { appName } from '../../store/brand'
import { UsagePanel } from './UsagePanel'
import { VoicesPanel } from '../voices/VoicesDialog'
import { GuestLinksAdmin } from './GuestLinks'
import { type VoiceKey, VOICE_TIPS, voiceStep } from './voiceTips'
import { type BackupStatus, backupNow, backupStatus, sizeLabel } from '../../store/serverBackups'

type Tab = 'people' | 'groups' | 'boards' | 'guests' | 'usage' | 'activity' | 'backups' | 'notice' | 'voices' | 'meetings' | 'signin' | 'branding'

/**
 * Admins: people (add, role, groups, turn off, password links), groups (what their members may
 * do, who's in them, which sign-in provider groups map to them), boards waiting for an owner, the
 * activity log, backups, how voices are told apart in meetings, how this server signs people in,
 * and what the app is called here.
 */
export function AdminDialog({ onClose }: { onClose: () => void }) {
  const ws = useWorkspace()
  const [data, setData] = useState<AdminData | null>(null)
  const [tab, setTab] = useState<Tab>('people')
  const [msg, setMsg] = useState<string | null>(null)
  const [link, setLink] = useState<{ who: string; url: string } | null>(null)

  const run = async (f: () => Promise<AdminData | null | void>) => {
    setMsg(null)
    try {
      const r = await f()
      if (r) setData(r)
    } catch (err) {
      setMsg((err as Error).message)
    }
  }
  const api = (path: string, method = 'GET', body?: unknown) => call<AdminData>(ws.server!, path, method, body)
  useEffect(() => void run(() => api('api/admin/users')), [])

  const tabs: [Tab, string][] = [
    ['people', 'People'],
    ['groups', 'Groups'],
    ['boards', 'Boards without an owner'],
    ['guests', 'Guest links'],
    ['usage', 'Usage'],
    ['activity', 'Activity'],
    ['backups', 'Backups'],
    ['notice', 'Announcement'],
    ['voices', 'Voices'],
    ['meetings', 'Meetings'],
    ['signin', 'Sign-in'],
    ['branding', 'Branding'],
  ]
  return (
    <Dialog label="Admin" onClose={onClose} className="admin">
      <header>
        <h2>Admin</h2>
        <button className="icon-close" aria-label="Close" onClick={onClose}>
          ×
        </button>
      </header>
      <div className="admin-tabs" role="tablist">
        {tabs.map(([t, label]) => (
          <button key={t} role="tab" aria-selected={tab === t} className={tab === t ? 'on' : ''} onClick={() => setTab(t)}>
            {label}
          </button>
        ))}
      </div>
      {msg && (
        <p className="signin-error" role="alert">
          {msg}
        </p>
      )}
      {link && (
        <div className="token-fresh">
          <p>Send {link.who} this link to choose a password (it works once, for a week):</p>
          <code>{link.url}</code>
          <button onClick={() => void copyText(link.url).then(() => ws.editor.setStatus('Link copied'))}>Copy</button>
        </div>
      )}
      <div className="admin-body">
        {!data ? (
          <p className="muted">Loading…</p>
        ) : tab === 'people' ? (
          <People data={data} run={run} api={api} onLink={setLink} />
        ) : tab === 'groups' ? (
          <Groups data={data} run={run} api={api} />
        ) : tab === 'boards' ? (
          <Unowned data={data} />
        ) : tab === 'guests' ? (
          <GuestLinksAdmin />
        ) : tab === 'usage' ? (
          <UsagePanel />
        ) : tab === 'activity' ? (
          <Activity />
        ) : tab === 'backups' ? (
          <Backups />
        ) : tab === 'notice' ? (
          <Announcement />
        ) : tab === 'branding' ? (
          <Branding />
        ) : tab === 'voices' ? (
          <VoicesPanel
            more={
              <p className="muted voices-intro">
                One person keeps turning into two, or two into one?{' '}
                <button type="button" className="link" onClick={() => setTab('meetings')}>
                  Change how voices are told apart
                </button>
              </p>
            }
          />
        ) : tab === 'meetings' ? (
          <MeetingVoices onVoices={() => setTab('voices')} />
        ) : (
          <SignInInfo />
        )}
      </div>
    </Dialog>
  )
}

/** Where the backups are, how they stand, backing up now, and the whole server as one download. */
function Backups() {
  const ws = useWorkspace()
  const [status, setStatus] = useState<BackupStatus | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [said, setSaid] = useState<string | null>(null)
  useEffect(() => void backupStatus(ws.server!).then(setStatus, (e: Error) => setError(e.message)), [ws.server])
  if (error) return <p className="signin-error">{error}</p>
  if (!status) return <p className="muted">Loading…</p>
  const download = new URL('api/admin/backup', ws.server ?? location.href).href
  const minutes = Math.round(status.every / 60_000)
  return (
    <div className="admin-backups">
      <p>
        These are for taking back a mistake. Every board and wiki that changes gets a saved version at most every{' '}
        {minutes >= 60 && minutes % 60 === 0 ? (minutes === 60 ? 'hour' : `${minutes / 60} hours`) : `${minutes} minutes`}, and always just before it’s
        deleted or put back to an earlier version. The newest {status.keep} of each are kept. Deleted boards can be put back for 90 days. People, groups and
        settings are copied once a day, for a week.
      </p>
      <dl className="backup-facts">
        <dt>Kept in</dt>
        <dd>
          <code>{status.dir}</code>
        </dd>
        <dt>Boards and wikis</dt>
        <dd>
          {status.boards} with {status.versions} version{status.versions === 1 ? '' : 's'}
          {status.deleted ? `, and ${status.deleted} deleted that can be put back` : ''}
        </dd>
        <dt>Daily copies of people and settings</dt>
        <dd>{status.serverCopies}</dd>
        <dt>Space used</dt>
        <dd>{sizeLabel(status.bytes)}</dd>
        <dt>Last checked</dt>
        <dd>{status.lastPass ? timeAgo(status.lastPass) : 'not yet (the first round runs half a minute after the server starts)'}</dd>
        {status.lastError && (
          <>
            <dt>Last problem</dt>
            <dd className="signin-error">{status.lastError}</dd>
          </>
        )}
      </dl>
      <div className="account-actions">
        <button
          className="primary"
          disabled={busy}
          onClick={async () => {
            setBusy(true)
            try {
              const r = await backupNow(ws.server!)
              setStatus(r)
              setSaid(r.saved ? `Saved a version of ${r.saved} board${r.saved === 1 ? '' : 's'}.` : 'Every board was already backed up as it is.')
            } catch (err) {
              setError((err as Error).message)
            } finally {
              setBusy(false)
            }
          }}
        >
          {busy ? 'Backing up…' : 'Back up every board now'}
        </button>
        <a className="button" href={download} download>
          Download everything (.tar.gz)
        </a>
        {said && <span className="muted">{said}</span>}
      </div>
      <h3>Putting things back</h3>
      <ul className="backup-help">
        <li>One board or wiki: open it, then Version history (Ctrl+K “version”) → On the server.</li>
        <li>A deleted board: Your boards → Recently deleted, for 90 days. Its owner can do this too.</li>
        <li>
          The whole server, on this machine or a new one: stop it, unpack the download into its data folder (<code>tar -xzf braincraft-backup-….tar.gz -C braincraft-data</code>),
          and start it again.
        </li>
      </ul>
    </div>
  )
}

/** A line every signed-in person sees at the top of the app, until they close it. */
function Announcement() {
  const ws = useWorkspace()
  const [saved, setSaved] = useState<string | null>(null)
  const [text, setText] = useState('')
  const [msg, setMsg] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    void call<{ notice: string }>(ws.server!, 'api/admin/settings').then(
      (r) => {
        setSaved(r.notice)
        setText(r.notice)
      },
      (e: Error) => setMsg(e.message),
    )
  }, [ws.server])
  const save = async (e?: FormEvent, value = text) => {
    e?.preventDefault()
    setBusy(true)
    setMsg(null)
    try {
      const r = await call<{ notice: string }>(ws.server!, 'api/admin/settings', 'PUT', { notice: value })
      setSaved(r.notice)
      setText(r.notice)
      ws.setNotice(r.notice)
      ws.editor.setStatus(r.notice ? 'Announcement shown to everyone' : 'Announcement taken down')
    } catch (err) {
      setMsg((err as Error).message)
    } finally {
      setBusy(false)
    }
  }
  if (saved === null) return msg ? <p className="signin-error">{msg}</p> : <p className="muted">Loading…</p>
  return (
    <form className="admin-branding" onSubmit={save}>
      <p className="muted">One line at the top of the app for everyone signed in: planned maintenance, a new feature, a deadline. Each person sees it until they close it; a changed announcement shows again.</p>
      <label>
        Announcement
        <textarea rows={2} maxLength={300} value={text} placeholder="The server restarts at 6pm on Friday for an update." onChange={(e) => setText(e.target.value)} />
      </label>
      {msg && <p className="signin-error">{msg}</p>}
      <div className="account-actions">
        {saved && (
          <button type="button" disabled={busy} onClick={() => void save(undefined, '')}>
            Take it down
          </button>
        )}
        <span className="spacer" />
        <button className="primary" disabled={busy || text.trim() === saved}>
          {busy ? 'Saving…' : saved ? 'Change it' : 'Show it'}
        </button>
      </div>
    </form>
  )
}

type VoiceSettings = Record<VoiceKey, number>
interface VoicesShown extends VoiceSettings {
  on: boolean
  /** What the first two came to in the last meeting, fitted to its sound. */
  fitted?: { threshold: number; same: number } | null
  defaults: VoiceSettings
  min: number
  max: number
}

const VOICE_CONTROLS: { key: VoiceKey; label: string; hint: string }[] = [
  { key: 'threshold', label: 'A phrase is someone’s at', hint: 'Raise it if different people are heard as one person; lower it if one person keeps turning into several.' },
  { key: 'same', label: 'Two voices are one person at', hint: 'Voices that grow this alike are put together. Lower it if one person still ends up as two.' },
  { key: 'recall', label: 'A remembered name is given at', hint: 'A voice named in an earlier meeting is known again from this. Raise it if someone new is given a known person’s name.' },
]

/** How alike voices must sound in MeetingNotes to be one person, or someone remembered. */
function MeetingVoices({ onVoices }: { onVoices: () => void }) {
  const ws = useWorkspace()
  const [saved, setSaved] = useState<VoicesShown | null | undefined>(undefined)
  const [draft, setDraft] = useState<VoiceSettings | null>(null)
  const [msg, setMsg] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const take = (v: VoicesShown | null) => {
    setSaved(v)
    setDraft(v && { threshold: v.threshold, same: v.same, recall: v.recall })
  }
  useEffect(() => {
    void call<{ voices: VoicesShown | null }>(ws.server!, 'api/admin/settings').then(
      (r) => take(r.voices ?? null),
      (e: Error) => setMsg(e.message),
    )
  }, [ws.server])
  const save = async (e: FormEvent | undefined, value: Partial<Record<VoiceKey, number | null>>, said: string) => {
    e?.preventDefault()
    setBusy(true)
    setMsg(null)
    try {
      const r = await call<{ voices: VoicesShown | null }>(ws.server!, 'api/admin/settings', 'PUT', { voices: value })
      take(r.voices ?? null)
      ws.editor.setStatus(said)
    } catch (err) {
      setMsg((err as Error).message)
    } finally {
      setBusy(false)
    }
  }
  if (saved === undefined) return msg ? <p className="signin-error">{msg}</p> : <p className="muted">Loading…</p>
  if (!saved || !draft) return <p className="muted">This server doesn’t tell voices apart.</p>
  const keys = VOICE_CONTROLS.map((c) => c.key)
  const changed = keys.some((k) => draft[k] !== saved[k])
  const own = keys.every((k) => saved[k] === saved.defaults[k])
  return (
    <form className="admin-branding admin-voices" onSubmit={(e) => void save(e, draft, 'Voices are told apart with the new settings from the next phrase')}>
      <p className="muted">
        In MeetingNotes, the server puts each phrase to a voice, so the notes know who said what. These say how alike two phrases must sound to be the same
        person. Different people usually come out about 0.5 to 0.6 alike, and the same person about 0.8 to 0.95. Changes apply from the next phrase heard.
      </p>
      <p className="muted">
        A voice with the wrong name, or one person under two names?{' '}
        <button type="button" className="link" onClick={onVoices}>
          Look after the remembered voices
        </button>
      </p>
      <p className="muted">
        The first two are for ordinary sound. People heard through one microphone, one room or one call all sound more alike, so in each meeting the server
        fits them to how alike voices are in that meeting’s sound; they seldom need changing.
        {saved.fitted && ` In the last meeting they came to ${saved.fitted.threshold.toFixed(2)} and ${saved.fitted.same.toFixed(2)}.`}
      </p>
      {!saved.on && <p className="admin-voices-off">This server isn’t telling voices apart yet: it needs a speaker model as well as speech to text (see the server guide). What you set here applies once it does.</p>}
      {VOICE_CONTROLS.map((c) => (
        <div className="admin-voice" key={c.key}>
          <label htmlFor={`voice-${c.key}`}>{c.label}</label>
          <input
            id={`voice-${c.key}`}
            type="range"
            min={saved.min}
            max={saved.max}
            step={0.01}
            value={draft[c.key]}
            aria-describedby={`voice-${c.key}-hint`}
            onChange={(e) => setDraft({ ...draft, [c.key]: Number(e.target.value) })}
          />
          <output htmlFor={`voice-${c.key}`}>{draft[c.key].toFixed(2)}</output>
          <p className="muted small" id={`voice-${c.key}-hint`}>
            {c.hint} The server’s own: {saved.defaults[c.key].toFixed(2)}.
          </p>
        </div>
      ))}
      <div className="admin-voice-tips">
        <p className="muted">Which to change, by what you see in a meeting. Move one a little, save, and try a meeting before moving it again.</p>
        <ul>
          {VOICE_TIPS.map((t) => {
            const control = VOICE_CONTROLS.find((c) => c.key === t.key)!
            const now = draft[t.key]
            const to = voiceStep(now, t.by, saved.min, saved.max)
            return (
              <li key={t.see}>
                <span>
                  <strong>{t.see}:</strong> {t.by > 0 ? 'raise' : 'lower'} “{control.label}”, for example from {now.toFixed(2)} to {to.toFixed(2)}.
                </span>
                <button type="button" disabled={busy || to === now} aria-label={`Set “${control.label}” to ${to.toFixed(2)}`} onClick={() => setDraft({ ...draft, [t.key]: to })}>
                  Try {to.toFixed(2)}
                </button>
              </li>
            )
          })}
        </ul>
      </div>
      {msg && <p className="signin-error">{msg}</p>}
      <div className="account-actions">
        {!own && (
          <button type="button" disabled={busy} onClick={() => void save(undefined, { threshold: null, same: null, recall: null }, 'Voices are told apart with the server’s own settings')}>
            Use the server’s own
          </button>
        )}
        <span className="spacer" />
        {changed && (
          <button type="button" disabled={busy} onClick={() => take(saved)}>
            Undo changes
          </button>
        )}
        <button className="primary" disabled={busy || !changed}>
          {busy ? 'Saving…' : 'Save'}
        </button>
      </div>
    </form>
  )
}

/** What the app is called on this server: the tab, the top of the app, the sign-in screen. */
function Branding() {
  const ws = useWorkspace()
  const [saved, setSaved] = useState<{ appName: string; defaultName: string } | null>(null)
  const [name, setName] = useState('')
  const [msg, setMsg] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    void call<{ appName: string; defaultName: string }>(ws.server!, 'api/admin/settings').then(
      (r) => {
        setSaved(r)
        setName(r.appName)
      },
      (e: Error) => setMsg(e.message),
    )
  }, [ws.server])
  const save = async (e?: FormEvent, value = name) => {
    e?.preventDefault()
    setBusy(true)
    setMsg(null)
    try {
      const r = await call<{ appName: string; defaultName: string }>(ws.server!, 'api/admin/settings', 'PUT', { appName: value })
      setSaved(r)
      setName(r.appName)
      // This browser shows it at once; everyone else on their next visit.
      ws.setAppName(r.appName || r.defaultName)
      ws.editor.setStatus(`The app is called ${r.appName || r.defaultName} now`)
    } catch (err) {
      setMsg((err as Error).message)
    } finally {
      setBusy(false)
    }
  }
  if (!saved) return msg ? <p className="signin-error">{msg}</p> : <p className="muted">Loading…</p>
  const shown = name.trim() || saved.defaultName
  const changed = name.trim() !== saved.appName
  return (
    <form className="admin-branding" onSubmit={save}>
      <p className="muted">What the app is called on this server: in the browser tab, at the top of the app, on the sign-in screen, and wherever it talks about itself. Everyone sees it the next time they open the app.</p>
      <label>
        App name
        <input value={name} maxLength={40} placeholder={saved.defaultName} onChange={(e) => setName(e.target.value)} aria-describedby="brand-preview" />
      </label>
      <div className="brand-preview" id="brand-preview" aria-label="How it looks">
        <span className="brand-preview-tab">
          <span aria-hidden="true">📋</span> Trip plan · {shown}
        </span>
        <span className="brand-preview-word">{shown}</span>
      </div>
      {msg && <p className="signin-error">{msg}</p>}
      <div className="account-actions">
        {saved.appName && (
          <button type="button" disabled={busy} onClick={() => void save(undefined, '')}>
            Use “{saved.defaultName}” again
          </button>
        )}
        <span className="spacer" />
        <button className="primary" disabled={busy || !changed}>
          {busy ? 'Saving…' : 'Save'}
        </button>
      </div>
      <p className="muted small">Now: {appName()}. Without a name here, it’s {saved.defaultName}{saved.defaultName === 'BrainCraft' ? '' : ' (from BRAINCRAFT_APP_NAME)'}.</p>
    </form>
  )
}

interface Props {
  data: AdminData
  run: (f: () => Promise<AdminData | null | void>) => Promise<void>
  api: (path: string, method?: string, body?: unknown) => Promise<AdminData>
}

function People({ data, run, api, onLink }: Props & { onLink: (l: { who: string; url: string } | null) => void }) {
  const ws = useWorkspace()
  const [email, setEmail] = useState('')
  const [name, setName] = useState('')
  const [groups, setGroups] = useState<string[]>([])
  const [admin, setAdmin] = useState(false)
  const chosen = data.groups.filter((g) => !g.everyone)
  const add = (e: FormEvent) => {
    e.preventDefault()
    void run(async () => {
      const r = await api('api/admin/users', 'POST', { email, name, groups, role: admin ? 'admin' : 'user' })
      if (r.link) onLink({ who: name || email, url: r.link })
      setEmail('')
      setName('')
      setGroups([])
      setAdmin(false)
      return r
    })
  }
  const me = ws.account?.user?.id
  // Setting someone's password here: whose, and what's typed so far.
  const [setting, setSetting] = useState<string | null>(null)
  const [password, setPassword] = useState('')
  const [shown, setShown] = useState(false)
  const setFor = (id: string | null) => {
    setSetting(id)
    setPassword('')
    setShown(false)
  }
  return (
    <>
      <form className="admin-add" onSubmit={add}>
        <input type="email" required aria-label="Email" placeholder="Email" value={email} onChange={(e) => setEmail(e.target.value)} />
        <input aria-label="Name" placeholder="Name" value={name} onChange={(e) => setName(e.target.value)} />
        <GroupPicker groups={chosen} value={groups} onChange={setGroups} />
        <label className="ai-check">
          <input type="checkbox" checked={admin} onChange={(e) => setAdmin(e.target.checked)} /> Admin
        </label>
        <button className="primary">Add</button>
      </form>
      <p className="muted admin-hint">New people get a link to choose a password; Set password gives them one yourself. With single sign-on they can just sign in: their account is made then, and joins the groups their provider says.</p>
      <table className="admin-table">
        <thead>
          <tr>
            <th>Person</th>
            <th>Groups</th>
            <th>Role</th>
            <th>Signs in with</th>
            <th>Last here</th>
            <th aria-label="Actions" />
          </tr>
        </thead>
        <tbody>
          {data.users.map((u: AccountUser) => (
            <Fragment key={u.id}>
            <tr className={u.disabled ? 'off' : ''}>
              <td>
                <strong>{u.name}</strong>
                <br />
                <small className="muted">{u.email}</small>
              </td>
              <td>
                <GroupPicker groups={chosen} value={u.groups} onChange={(gs) => void run(() => api(`api/admin/users/${u.id}`, 'PATCH', { groups: gs }))} />
              </td>
              <td>
                <select
                  aria-label={`${u.name}’s role`}
                  value={u.role}
                  disabled={data.envAdmins.includes(u.email)}
                  title={data.envAdmins.includes(u.email) ? 'An admin because of BRAINCRAFT_ADMINS' : undefined}
                  onChange={(e) => void run(() => api(`api/admin/users/${u.id}`, 'PATCH', { role: e.target.value }))}
                >
                  <option value="user">User</option>
                  <option value="admin">Admin</option>
                </select>
              </td>
              <td>
                <small>{[u.password && 'Password', u.sso && 'Single sign-on'].filter(Boolean).join(', ') || 'Not yet'}</small>
              </td>
              <td>
                <small className="muted">{u.disabled ? 'Turned off' : u.lastSeen ? timeAgo(u.lastSeen) : 'Never'}</small>
              </td>
              <td className="admin-row-actions">
                <button
                  className="link"
                  onClick={() =>
                    void run(async () => {
                      const r = (await call<{ link: string }>(ws.server!, `api/admin/users/${u.id}/reset`, 'POST')) as unknown as { link: string }
                      onLink({ who: u.name, url: r.link })
                    })
                  }
                >
                  Password link
                </button>
                <button className="link" aria-expanded={setting === u.id} onClick={() => setFor(setting === u.id ? null : u.id)}>
                  Set password
                </button>
                {u.id !== me && (
                  <button className="link" onClick={() => void run(() => api(`api/admin/users/${u.id}`, 'PATCH', { disabled: !u.disabled }))}>
                    {u.disabled ? 'Turn on' : 'Turn off'}
                  </button>
                )}
                {u.id !== me && (
                  <button
                    className="link danger-quiet"
                    onClick={() => window.confirm(`Remove ${u.name}? Boards they own go to admins.`) && void run(() => api(`api/admin/users/${u.id}`, 'DELETE'))}
                  >
                    Remove
                  </button>
                )}
              </td>
            </tr>
            {setting === u.id && (
              <tr className="admin-setpw">
                <td colSpan={6}>
                  <form
                    className="admin-add"
                    onSubmit={(e) => {
                      e.preventDefault()
                      void run(async () => {
                        const r = await api(`api/admin/users/${u.id}/password`, 'POST', { password })
                        setFor(null)
                        ws.editor.setStatus(`Password set for ${u.name}`)
                        return r
                      })
                    }}
                  >
                    <input
                      type={shown ? 'text' : 'password'}
                      aria-label={`New password for ${u.name}`}
                      placeholder={`New password for ${u.name}`}
                      autoComplete="new-password"
                      required
                      minLength={10}
                      maxLength={200}
                      autoFocus
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                    />
                    <label className="ai-check">
                      <input type="checkbox" checked={shown} onChange={(e) => setShown(e.target.checked)} /> Show
                    </label>
                    <button className="primary">Set password</button>
                    <button type="button" onClick={() => setFor(null)}>
                      Cancel
                    </button>
                    <small className="muted">
                      At least 10 characters. {u.id === me ? 'Any' : `${u.name} is signed out everywhere, and any`} password link made for {u.id === me ? 'you' : 'them'} stops working. It isn’t sent
                      {u.id === me ? ' anywhere.' : ' to them: tell them yourself.'}
                    </small>
                  </form>
                </td>
              </tr>
            )}
            </Fragment>
          ))}
        </tbody>
      </table>
    </>
  )
}

/** Choosing groups: each as a toggle chip. */
export function GroupPicker({ groups, value, onChange }: { groups: { id: string; name: string }[]; value: string[]; onChange: (v: string[]) => void }) {
  if (!groups.length) return <small className="muted">No groups yet</small>
  return (
    <span className="group-chips" role="group" aria-label="Groups">
      {groups.map((g) => {
        const on = value.includes(g.id)
        return (
          <button type="button" key={g.id} className={on ? 'on' : ''} aria-pressed={on} onClick={() => onChange(on ? value.filter((x) => x !== g.id) : [...value, g.id])}>
            {g.name}
          </button>
        )
      })}
    </span>
  )
}

function Groups({ data, run, api }: Props) {
  const [name, setName] = useState('')
  const add = (e: FormEvent) => {
    e.preventDefault()
    void run(async () => {
      const r = await api('api/admin/groups', 'POST', { name, permissions: [] })
      setName('')
      return r
    })
  }
  return (
    <>
      <form className="admin-add" onSubmit={add}>
        <input required aria-label="New group’s name" placeholder="New group (e.g. Planners)" value={name} onChange={(e) => setName(e.target.value)} />
        <button className="primary">Add group</button>
      </form>
      <p className="muted admin-hint">
        A group says what its members may do; put people in groups and they get it. Everyone is in “Everyone”. Admins may do everything. A group’s group admins add people to it and
        look after them, without seeing other groups or the rest of this screen.
      </p>
      <ul className="group-list">
        {data.groups.map((g) => (
          <GroupRow key={g.id} group={g} data={data} run={run} api={api} />
        ))}
      </ul>
    </>
  )
}

function GroupRow({ group: g, data, run, api }: Props & { group: Group }) {
  const ws = useWorkspace()
  const [sso, setSso] = useState((g.ssoGroups ?? []).join(', '))
  const members = data.users.filter((u) => u.groups.includes(g.id))
  const patch = (body: object) => void run(() => api(`api/admin/groups/${g.id}`, 'PATCH', body))
  const toggle = (p: Permission) => patch({ permissions: g.permissions.includes(p) ? g.permissions.filter((x) => x !== p) : [...g.permissions, p] })
  return (
    <li className="group-card">
      <div className="group-head">
        <strong>
          {g.name}
          {g.createdBy && <small className="muted"> · made by {data.users.find((u) => u.id === g.createdBy)?.name ?? 'someone since removed'}</small>}
        </strong>
        {g.everyone ? (
          <small className="muted">every signed-in person</small>
        ) : (
          <button className="link danger-quiet" onClick={() => window.confirm(`Remove the group “${g.name}”? Its members keep their accounts.`) && void run(() => api(`api/admin/groups/${g.id}`, 'DELETE'))}>
            Remove
          </button>
        )}
      </div>
      <div className="group-perms" role="group" aria-label={`What ${g.name} may do`}>
        {data.permissions.map((p) => (
          <label key={p.id} className="ai-check" title={p.hint}>
            <input type="checkbox" checked={g.permissions.includes(p.id)} onChange={() => toggle(p.id)} /> {p.label}
          </label>
        ))}
      </div>
      {!g.everyone && (
        <>
          <div className="group-members">
            <small className="muted">Members:</small>{' '}
            {data.users.map((u) => {
              const on = u.groups.includes(g.id)
              return (
                <button
                  key={u.id}
                  type="button"
                  className={`chip${on ? ' on' : ''}`}
                  aria-pressed={on}
                  onClick={() => patch({ members: on ? members.filter((m) => m.id !== u.id).map((m) => m.id) : [...members.map((m) => m.id), u.id] })}
                >
                  {u.name}
                </button>
              )
            })}
          </div>
          <div className="group-members">
            <small className="muted">Group admins:</small>{' '}
            {data.users
              .filter((u) => u.role !== 'admin')
              .map((u) => {
                const on = !!g.admins?.includes(u.id)
                return (
                  <button
                    key={u.id}
                    type="button"
                    className={`chip${on ? ' on' : ''}`}
                    aria-pressed={on}
                    title={on ? `${u.name} adds people to ${g.name} and looks after them` : `Let ${u.name} add people to ${g.name} and look after them`}
                    onClick={() => patch({ admins: on ? (g.admins ?? []).filter((x) => x !== u.id) : [...(g.admins ?? []), u.id] })}
                  >
                    {u.name}
                  </button>
                )
              })}
          </div>
          {/* Only with single sign-on: it's the sign-in provider that says who's in its groups. */}
          {(ws.account?.sso || !!g.ssoGroups?.length) && (
            <label className="group-sso">
              <span>Add people from single sign-on</span>
              <small className="muted">Group names from your sign-in provider, separated by commas. Whoever is in one of them there is in “{g.name}” too, checked each time they sign in.</small>
              <input
                placeholder="e.g. Engineering, Design"
                value={sso}
                onChange={(e) => setSso(e.target.value)}
                onBlur={() => sso !== (g.ssoGroups ?? []).join(', ') && patch({ ssoGroups: sso.split(',').map((s) => s.trim()).filter(Boolean) })}
              />
            </label>
          )}
        </>
      )}
    </li>
  )
}

/** Boards from before accounts (or whose owner was removed): admins give them an owner. */
function Unowned({ data }: { data: AdminData }) {
  const ws = useWorkspace()
  const [boards, setBoards] = useState<ServerBoard[] | null>(null)
  const load = () => void call<{ boards: ServerBoard[] }>(ws.server!, 'api/boards').then((r) => setBoards(r.boards.filter((b) => !b.owner)))
  useEffect(load, [ws.server])
  if (!boards) return <p className="muted">Loading…</p>
  if (!boards.length) return <p className="muted">Every board has an owner.</p>
  return (
    <ul className="access-list">
      {boards.map((b) => (
        <li key={b.id}>
          <span>
            <strong>{b.title || 'Untitled'}</strong>
            <small className="muted"> {b.kind === 'wiki' ? 'wiki · ' : ''}changed {timeAgo(b.updated)}</small>
          </span>
          <select
            aria-label={`Give “${b.title}” to`}
            defaultValue=""
            onChange={async (e) => {
              if (!e.target.value) return
              await call(ws.server!, `api/boards/${b.id}/access`, 'PUT', { owner: e.target.value })
              load()
            }}
          >
            <option value="">Give it to…</option>
            {data.users.map((u) => (
              <option key={u.id} value={u.id}>
                {u.name}
              </option>
            ))}
          </select>
        </li>
      ))}
    </ul>
  )
}

const KINDS: [AuditKind | '', string][] = [
  ['', 'All activity'],
  ['people', 'People and groups'],
  ['signin', 'Sign-ins'],
  ['boards', 'Board access'],
  ['security', 'Passwords and API tokens'],
  ['settings', 'Settings'],
]

/** Actions worth a second look: failed sign-ins, admins opening boards nobody shared with them. */
const NOTABLE = new Set(['signin.failed', 'board.open-as-admin', 'user.remove', 'group.remove', 'board.delete', 'board.guest-link'])

/** The activity log: who changed what, newest first, with a check that nobody edited it by hand. */
function Activity() {
  const ws = useWorkspace()
  const [kind, setKind] = useState<AuditKind | ''>('')
  const [admins, setAdmins] = useState(false)
  const [q, setQ] = useState('')
  const [query, setQuery] = useState('')
  const [entries, setEntries] = useState<AuditEntry[] | null>(null)
  const [more, setMore] = useState(false)
  const [check, setCheck] = useState<{ ok: boolean; count: number; brokenAt?: number } | null>(null)
  const [error, setError] = useState<string | null>(null)

  // Typing settles for a moment before asking the server.
  useEffect(() => {
    const t = setTimeout(() => setQuery(q.trim()), 300)
    return () => clearTimeout(t)
  }, [q])

  const load = async (before?: number) => {
    setError(null)
    const params = new URLSearchParams({ limit: '100', ...(kind ? { kind } : {}), ...(admins ? { admins: '1' } : {}), ...(query ? { q: query } : {}), ...(before ? { before: String(before) } : {}) })
    try {
      const r = await call<{ entries: AuditEntry[]; more: boolean }>(ws.server!, `api/admin/audit?${params}`)
      setEntries((old) => (before && old ? [...old, ...r.entries] : r.entries))
      setMore(r.more)
    } catch (err) {
      setError((err as Error).message)
    }
  }
  useEffect(() => void load(), [kind, admins, query, ws.server])
  useEffect(() => void call<{ ok: boolean; count: number; brokenAt?: number }>(ws.server!, 'api/admin/audit/verify').then(setCheck, () => setCheck(null)), [ws.server])

  const download = new URL('api/admin/audit/download', ws.server ?? location.href).href
  return (
    <div className="audit">
      <div className="audit-filters">
        <input type="search" aria-label="Find in the activity" placeholder="Find a person, board or word" value={q} onChange={(e) => setQ(e.target.value)} />
        <select aria-label="Kind of activity" value={kind} onChange={(e) => setKind(e.target.value as AuditKind | '')}>
          {KINDS.map(([k, label]) => (
            <option key={k} value={k}>
              {label}
            </option>
          ))}
        </select>
        <label className="ai-check">
          <input type="checkbox" checked={admins} onChange={(e) => setAdmins(e.target.checked)} /> Only what admins did
        </label>
        <a className="link" href={download} download>
          Download all
        </a>
      </div>
      {check &&
        (check.ok ? (
          <p className="muted admin-hint">
            {check.count} {check.count === 1 ? 'entry' : 'entries'}, each checked against the one before: nothing has been changed or removed.
          </p>
        ) : (
          <p className="signin-error" role="alert">
            The log doesn’t match what was written from entry {check.brokenAt} on: its file was changed or cut by hand. Entries before that are intact.
          </p>
        ))}
      {error && (
        <p className="signin-error" role="alert">
          {error}
        </p>
      )}
      {!entries ? (
        <p className="muted">Loading…</p>
      ) : !entries.length ? (
        <p className="muted">{query || kind || admins ? 'Nothing matches.' : 'Nothing has happened yet.'}</p>
      ) : (
        <ol className="audit-list">
          {entries.map((e) => (
            <li key={e.n} className={NOTABLE.has(e.action) ? 'notable' : ''}>
              <time dateTime={new Date(e.at).toISOString()} title={new Date(e.at).toLocaleString()}>
                {new Date(e.at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}
              </time>
              <div>
                <span>{e.text}</span>
                <small className="muted">
                  {[e.by ? `${e.by.email}${e.by.admin ? ' (admin)' : ''}` : null, e.ip ? `from ${e.ip}` : null, `#${e.n}`].filter(Boolean).join(' · ')}
                </small>
                {e.changes && (
                  <details>
                    <summary>What changed</summary>
                    <table className="audit-changes">
                      <tbody>
                        {Object.entries(e.changes).map(([field, [before, after]]) => (
                          <tr key={field}>
                            <th scope="row">{field}</th>
                            <td>{before}</td>
                            <td aria-hidden="true">→</td>
                            <td>{after}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </details>
                )}
              </div>
            </li>
          ))}
        </ol>
      )}
      {more && entries && (
        <button className="link" onClick={() => void load(entries[entries.length - 1].n)}>
          Show older
        </button>
      )}
    </div>
  )
}

function SignInInfo() {
  const ws = useWorkspace()
  const sso = ws.account?.sso
  const callback = new URL('api/auth/sso/callback', ws.server ?? location.href).href
  return (
    <div className="admin-signin">
      <p>
        People sign in with <strong>a password</strong>
        {sso ? (
          <>
            {' '}
            or <strong>single sign-on</strong> (“{sso.label}”)
          </>
        ) : null}
        . These settings come from the server’s environment; see docs/ACCOUNTS.md.
      </p>
      {sso ? (
        <p>
          The address to give your sign-in provider as the redirect URI: <code>{callback}</code>
        </p>
      ) : (
        <p className="muted">
          Single sign-on is off. To turn it on, set <code>BRAINCRAFT_OIDC_ISSUER</code>, <code>BRAINCRAFT_OIDC_CLIENT_ID</code> and <code>BRAINCRAFT_OIDC_CLIENT_SECRET</code> (and{' '}
          <code>BRAINCRAFT_PUBLIC_URL</code>) and restart the server. The redirect URI to register: <code>{callback}</code>
        </p>
      )}
    </div>
  )
}
