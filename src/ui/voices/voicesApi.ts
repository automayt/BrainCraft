/**
 * The voices a server remembers by name, as the app sees them: what the server says of each, how
 * to ask it to change them, and how each is put into words in the Voices window.
 */

export interface VoiceMeeting {
  /** The server's short name for the meeting; "earlier" for meetings from before they were kept apart, or folded together since. */
  id: string
  heard: number
  first: number
  at: number
  /** How the voice came by its name there: a person named it, the assistant worked it out, or it was known from before. */
  how: 'hand' | 'guess' | 'more'
  /** Who ran the meeting, on a server with accounts. */
  by?: string
  /** How alike what was heard there is to the rest of what's remembered of the voice (0 to 1), when there's a rest. */
  fits?: number
  /** So unlike the rest that it was likely someone else, given this name there. */
  odd?: boolean
}

export interface KnownVoice {
  id: string
  name: string
  /** Phrases heard of them, in all. */
  heard: number
  created: number
  updated: number
  /** Worked out by the assistant; nobody has checked it. */
  guessed?: boolean
  meetings: VoiceMeeting[]
  /** Other remembered voices this one sounds like. */
  alike?: { name: string; score: number; same: boolean }[]
}

export interface BinnedVoice {
  id: string
  kind: 'forgot' | 'joined' | 'part'
  at: number
  by?: string
  name: string
  heard: number
  of?: string
  until: number
}

export interface VoiceChange {
  at: number
  by?: string
  did: string
  name: string
  to?: string
}

export interface VoicesState {
  voices: KnownVoice[]
  bin: BinnedVoice[]
  changes: VoiceChange[]
  binDays: number
  can: { files: boolean; remove: boolean }
}

const num = (x: unknown, or = 0) => (typeof x === 'number' && Number.isFinite(x) ? x : or)
const text = (x: unknown) => (typeof x === 'string' ? x : '')
const list = (x: unknown): Record<string, unknown>[] => (Array.isArray(x) ? x.filter((y): y is Record<string, unknown> => !!y && typeof y === 'object') : [])

/** What a server answered, made safe to show: anything missing or odd is left out. */
export function stateFrom(raw: unknown): VoicesState {
  const o = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const can = (o.can && typeof o.can === 'object' ? o.can : {}) as Record<string, unknown>
  const alikeOf = (x: unknown) =>
    list(x)
      .filter((a) => text(a.name))
      .map((a) => ({ name: text(a.name), score: num(a.score), same: a.same === true }))
  return {
    voices: list(o.voices)
      .filter((v) => text(v.name))
      .map((v) => ({
        id: text(v.id) || text(v.name),
        name: text(v.name),
        heard: num(v.heard),
        created: num(v.created, num(v.updated)),
        updated: num(v.updated),
        ...(v.guessed === true ? { guessed: true } : {}),
        meetings: list(v.meetings)
          .filter((m) => text(m.id))
          .map((m) => ({
            id: text(m.id),
            heard: num(m.heard),
            first: num(m.first, num(m.at)),
            at: num(m.at),
            how: m.how === 'hand' || m.how === 'guess' ? m.how : ('more' as const),
            ...(text(m.by) ? { by: text(m.by) } : {}),
            ...(typeof m.fits === 'number' && Number.isFinite(m.fits) ? { fits: m.fits } : {}),
            ...(m.odd === true ? { odd: true } : {}),
          })),
        ...(alikeOf(v.alike).length ? { alike: alikeOf(v.alike) } : {}),
      })),
    bin: list(o.bin)
      .filter((b) => text(b.id) && text(b.name))
      .map((b) => ({ id: text(b.id), kind: b.kind === 'joined' || b.kind === 'part' ? b.kind : ('forgot' as const), at: num(b.at), ...(text(b.by) ? { by: text(b.by) } : {}), name: text(b.name), heard: num(b.heard), ...(text(b.of) ? { of: text(b.of) } : {}), until: num(b.until) })),
    changes: list(o.changes)
      .filter((c) => text(c.name) && text(c.did))
      .map((c) => ({ at: num(c.at), ...(text(c.by) ? { by: text(c.by) } : {}), did: text(c.did), name: text(c.name), ...(text(c.to) ? { to: text(c.to) } : {}) })),
    binDays: num(o.binDays, 30),
    can: { files: can.files === true, remove: can.remove === true },
  }
}

// ---------------------------------------------------------------------------------- asking the server

export interface VoicesApi {
  list(): Promise<VoicesState>
  forget(name: string): Promise<{ binned?: string }>
  takeBack(name: string, meeting: string): Promise<{ binned?: string }>
  /** A name another voice has joins the two (`joined`, and what to put back to take them apart). */
  rename(name: string, to: string): Promise<{ name: string; joined?: boolean; binned?: string }>
  check(name: string): Promise<void>
  /** Puts back something forgotten, joined or taken back; the name it has now. */
  back(id: string): Promise<string>
  purge(id: string): Promise<void>
  /** The voices as a file. */
  file(): Promise<Blob>
  bringIn(file: Blob): Promise<{ added: string[]; known: string[]; unfit: string[] }>
}

export function voicesApi(server: string, password?: string, fetcher: typeof fetch = (...a) => fetch(...a)): VoicesApi {
  const at = (query: string) => new URL(`api/ai/voices${query}`, server.endsWith('/') ? server : `${server}/`)
  const headers = { 'x-braincraft': '1', ...(password ? { 'x-braincraft-ai-password': password } : {}) }
  const ask = async (method: string, query = '', body?: BodyInit) => {
    const r = await fetcher(at(query), { method, credentials: 'include', headers: { ...headers, ...(body !== undefined ? { 'content-type': 'application/json' } : {}) }, ...(body !== undefined ? { body } : {}) })
    return r
  }
  const json = async (method: string, query = '', body?: unknown): Promise<Record<string, unknown>> => {
    const r = await ask(method, query, body === undefined ? undefined : JSON.stringify(body))
    const out = (await r.json().catch(() => ({}))) as Record<string, unknown>
    if (!r.ok) throw new Error(text(out.error) || `The server answered ${r.status}`)
    return out
  }
  const q = encodeURIComponent
  return {
    list: async () => stateFrom(await json('GET')),
    forget: async (name) => ({ binned: text((await json('DELETE', `?name=${q(name)}`)).binned) || undefined }),
    takeBack: async (name, meeting) => ({ binned: text((await json('DELETE', `?name=${q(name)}&meeting=${q(meeting)}`)).binned) || undefined }),
    rename: async (name, to) => {
      const out = await json('PATCH', `?name=${q(name)}`, { name: to })
      return { name: text(out.name) || to, ...(out.joined === true ? { joined: true } : {}), ...(text(out.binned) ? { binned: text(out.binned) } : {}) }
    },
    check: async (name) => void (await json('PATCH', `?name=${q(name)}`, { checked: true })),
    back: async (id) => text((await json('POST', `?back=${q(id)}`)).back),
    purge: async (id) => void (await json('DELETE', `?binned=${q(id)}`)),
    file: async () => {
      const r = await ask('GET', '?file=1')
      if (!r.ok) throw new Error(text(((await r.json().catch(() => ({}))) as Record<string, unknown>).error) || `The server answered ${r.status}`)
      return r.blob()
    },
    bringIn: async (file) => {
      const r = await ask('POST', '?file=1', file)
      const out = (await r.json().catch(() => ({}))) as Record<string, unknown>
      if (!r.ok) throw new Error(text(out.error) || `The server answered ${r.status}`)
      const names = (x: unknown) => (Array.isArray(x) ? x.filter((n): n is string => typeof n === 'string') : [])
      return { added: names(out.added), known: names(out.known), unfit: names(out.unfit) }
    },
  }
}

// ---------------------------------------------------------------------------------- putting it into words

/** A voice heard fewer times than this is too little to know someone by with any certainty. */
export const HEARD_LITTLE = 6

export type Look = 'mixed' | 'unchecked' | 'same' | 'near' | 'little'

/** Why a remembered voice wants looking at, the most pressing first; none when it's fine. */
export function looksOf(v: KnownVoice): Look[] {
  const out: Look[] = []
  if (v.meetings.some((m) => m.odd)) out.push('mixed')
  if (v.alike?.some((a) => a.same)) out.push('same')
  if (v.guessed) out.push('unchecked')
  if (v.alike?.length && !v.alike.some((a) => a.same)) out.push('near')
  if (v.heard < HEARD_LITTLE) out.push('little')
  return out
}

export type VoiceSort = 'name' | 'recent' | 'heard'

/** The voices to show: those matching what's typed (in their name), in the order asked for, or only those that want looking at. */
export function shown(voices: readonly KnownVoice[], o: { find?: string; sort?: VoiceSort; onlyLook?: boolean } = {}): KnownVoice[] {
  const find = (o.find ?? '').trim().toLowerCase()
  const out = voices.filter((v) => (!find || v.name.toLowerCase().includes(find)) && (!o.onlyLook || looksOf(v).length > 0))
  const byName = (a: KnownVoice, b: KnownVoice) => a.name.localeCompare(b.name)
  if (o.sort === 'recent') return out.sort((a, b) => b.updated - a.updated || byName(a, b))
  if (o.sort === 'heard') return out.sort((a, b) => b.heard - a.heard || byName(a, b))
  return out.sort(byName)
}

/** What wants looking at among them, in a sentence; empty when nothing does. */
export function lookLine(voices: readonly KnownVoice[]): string {
  const unchecked = voices.filter((v) => v.guessed).length
  // Each pair is said by both of its voices.
  const pairs = new Set(voices.flatMap((v) => (v.alike ?? []).filter((a) => a.same).map((a) => [v.name, a.name].sort().join('\n')))).size
  const mixed = voices.filter((v) => v.meetings.some((m) => m.odd)).length
  const parts = [
    mixed ? `${count(mixed, 'voice')} with a meeting that sounds like someone else` : '',
    pairs ? `${count(pairs, 'pair')} that ${pairs === 1 ? 'sounds' : 'sound'} like one person` : '',
    unchecked ? `${count(unchecked, 'name')} the assistant worked out that nobody has checked` : '',
  ].filter(Boolean)
  return parts.length ? `To look at: ${parts.length > 2 ? `${parts.slice(0, -1).join(', ')}, and ${parts.at(-1)}` : parts.join(', and ')}.` : ''
}

const count = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString('en')} ${n === 1 ? one : many}`

/** A day, as it's written everywhere in the window ("12 Dec 2026"). */
export function day(at: number, o: { locale?: string; timeZone?: string } = {}): string {
  if (!at) return 'some time ago'
  return new Date(at).toLocaleDateString(o.locale ?? 'en-GB', { day: 'numeric', month: 'short', year: 'numeric', ...(o.timeZone ? { timeZone: o.timeZone } : {}) })
}

/** A day and the time on it ("12 Dec 2026, 14:05"). */
export function moment(at: number, o: { locale?: string; timeZone?: string } = {}): string {
  if (!at) return 'some time ago'
  return `${day(at, o)}, ${new Date(at).toLocaleTimeString(o.locale ?? 'en-GB', { hour: '2-digit', minute: '2-digit', ...(o.timeZone ? { timeZone: o.timeZone } : {}) })}`
}

/** How much is remembered of a voice, in a sentence. */
export function heardLine(v: KnownVoice, o?: { locale?: string; timeZone?: string }): string {
  const meetings = v.meetings.length
  const where = meetings ? ` in ${v.meetings.some((m) => m.id === 'earlier') && meetings === 1 ? 'earlier meetings' : count(meetings, 'meeting')}` : ''
  return `Heard ${count(v.heard, 'time')}${where}, last on ${day(v.updated, o)}.`
}

/** One of the meetings a voice was heard in, in a sentence. */
export function meetingLine(m: VoiceMeeting, o?: { locale?: string; timeZone?: string }): string {
  const how = m.how === 'hand' ? 'Named there.' : m.how === 'guess' ? 'The assistant worked the name out there.' : 'Known there from before.'
  if (m.id === 'earlier') return `Earlier meetings, up to ${day(m.at, o)}: heard ${count(m.heard, 'time')}.`
  // From when they were first heard there to when they last were, when that's more than a moment.
  const until = m.at - m.first >= 60_000 && day(m.at, o) === day(m.first, o) ? ` to ${moment(m.at, o).split(', ').at(-1)}` : ''
  return `${moment(m.first, o)}${until}${m.by ? `, ${possessive(m.by)} meeting` : ''}: heard ${count(m.heard, 'time')}. ${how}`
}

const possessive = (name: string) => `${name}’${/s$/i.test(name) ? '' : 's'}`

/** What happened to something in the bin, in a sentence. */
export function binLine(b: BinnedVoice, o?: { locale?: string; timeZone?: string }): string {
  const who = b.by ? ` by ${b.by}` : ''
  const what = b.kind === 'joined' ? `Joined into ${b.of ?? 'another voice'}` : b.kind === 'part' ? `One meeting (heard ${count(b.heard, 'time')}) taken back${b.of && b.of !== b.name ? ` from ${b.of}` : ''}` : 'Forgotten'
  return `${what}${who} on ${day(b.at, o)}. Kept until ${day(b.until, o)}.`
}

/** One change to what's remembered, in a sentence: who did it, on a server that knows people by account. */
export function changeLine(c: VoiceChange): string {
  const who = c.by
  const to = c.to ?? 'another'
  switch (c.did) {
    case 'named':
      return who ? `${who} named a voice ${c.name}` : `A voice was named ${c.name}`
    case 'worked out':
      return `The assistant worked out a voice was ${c.name}${who ? `, in ${possessive(who)} meeting` : ''}`
    case 'renamed':
      return who ? `${who} renamed ${c.name} to ${to}` : `${c.name} was renamed to ${to}`
    case 'joined':
      return who ? `${who} joined ${c.name} into ${to}` : `${c.name} was joined into ${to}`
    case 'confirmed':
      return who ? `${who} said ${c.name} is the right name` : `${c.name} was said to be the right name`
    case 'forgot':
      return who ? `${who} forgot ${c.name}` : `${c.name} was forgotten`
    case 'took back':
      return who ? `${who} took a meeting back from ${c.name}` : `A meeting was taken back from ${c.name}`
    case 'put back':
      return who ? `${who} put ${c.name} back` : `${c.name} was put back`
    case 'deleted':
      return who ? `${who} deleted ${c.name} for good` : `${c.name} was deleted for good`
    case 'brought in':
      return who ? `${who} brought ${c.name} in from a file` : `${c.name} was brought in from a file`
    default:
      return who ? `${who} changed ${c.name}` : `${c.name} was changed`
  }
}

/** What bringing a file of voices in came to, in a sentence or two. */
export function broughtInLine(r: { added: string[]; known: string[]; unfit: string[] }): string {
  const names = (l: string[]) => (l.length > 4 ? `${l.slice(0, 3).join(', ')} and ${l.length - 3} more` : l.join(', '))
  const parts = [
    r.added.length ? `Brought in ${names(r.added)}.` : 'Nothing new was brought in.',
    r.known.length ? `Already remembered here, and left as they are: ${names(r.known)}.` : '',
    r.unfit.length ? `Made with another speaker model, so they’d mean nothing here: ${names(r.unfit)}.` : '',
  ]
  return parts.filter(Boolean).join(' ')
}
