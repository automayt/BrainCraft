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
  /** A few seconds of the voice as it sounded there, to listen to: what to ask the server for it by. */
  sample?: string
  /** The numbers of the meeting's voices that were this person there ("Voice 4" is 4). */
  voices?: number[]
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
  /** Its latest sample, to listen to. */
  sample?: string
}

/** A voice heard in a meeting that nobody has named: kept a while, to be listened to and named. */
export interface UnnamedVoice {
  id: string
  /** The server's short name for the meeting, and the voice's number in it. */
  meeting: string
  n: number
  /** What the meeting called it: "Voice 4", or a name the server didn't take for anyone it remembers. */
  called: string
  heard: number
  first: number
  at: number
  by?: string
  sample?: string
  /** The remembered voice it sounds most like; `same`: alike enough to be them. */
  like?: { name: string; score: number; same: boolean }
  /** When it's no longer kept. */
  until: number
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
  sample?: string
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
  /** Voices heard in meetings that nobody named, the latest first (those the one asking may listen to). */
  unnamed: UnnamedVoice[]
  binDays: number
  /** How long a voice nobody named is kept. */
  unnamedDays: number
  can: { files: boolean; remove: boolean }
}

const num = (x: unknown, or = 0) => (typeof x === 'number' && Number.isFinite(x) ? x : or)
const text = (x: unknown) => (typeof x === 'string' ? x : '')
const list = (x: unknown): Record<string, unknown>[] => (Array.isArray(x) ? x.filter((y): y is Record<string, unknown> => !!y && typeof y === 'object') : [])
/** A sample's name, when it is one. */
const sampleOf = (x: unknown) => (typeof x === 'string' && /^[\w-]{8,32}$/.test(x) ? { sample: x } : {})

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
            ...sampleOf(m.sample),
            ...(Array.isArray(m.voices) && m.voices.some((n) => Number.isInteger(n) && n > 0) ? { voices: m.voices.filter((n): n is number => Number.isInteger(n) && n > 0) } : {}),
          })),
        ...(alikeOf(v.alike).length ? { alike: alikeOf(v.alike) } : {}),
        ...sampleOf(v.sample),
      })),
    bin: list(o.bin)
      .filter((b) => text(b.id) && text(b.name))
      .map((b) => ({ id: text(b.id), kind: b.kind === 'joined' || b.kind === 'part' ? b.kind : ('forgot' as const), at: num(b.at), ...(text(b.by) ? { by: text(b.by) } : {}), name: text(b.name), heard: num(b.heard), ...(text(b.of) ? { of: text(b.of) } : {}), until: num(b.until), ...sampleOf(b.sample) })),
    changes: list(o.changes)
      .filter((c) => text(c.name) && text(c.did))
      .map((c) => ({ at: num(c.at), ...(text(c.by) ? { by: text(c.by) } : {}), did: text(c.did), name: text(c.name), ...(text(c.to) ? { to: text(c.to) } : {}) })),
    unnamed: list(o.unnamed)
      .filter((u) => text(u.id) && text(u.meeting) && Number.isInteger(u.n) && (u.n as number) > 0)
      .map((u) => {
        const like = (u.like && typeof u.like === 'object' ? u.like : {}) as Record<string, unknown>
        return {
          id: text(u.id),
          meeting: text(u.meeting),
          n: u.n as number,
          called: text(u.called) || `Voice ${u.n as number}`,
          heard: num(u.heard),
          first: num(u.first, num(u.at)),
          at: num(u.at),
          ...(text(u.by) ? { by: text(u.by) } : {}),
          ...sampleOf(u.sample),
          ...(text(like.name) ? { like: { name: text(like.name), score: num(like.score), same: like.same === true } } : {}),
          until: num(u.until),
        }
      }),
    binDays: num(o.binDays, 30),
    unnamedDays: num(o.unnamedDays, 30),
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
  /** A sample of a voice, as sound to play. */
  sample(id: string): Promise<Blob>
  /** Names a voice nobody named in its meeting; the name it has now. */
  nameUnnamed(id: string, name: string): Promise<string>
  /** Stops keeping one. */
  dropUnnamed(id: string): Promise<void>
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
    sample: async (id) => {
      const r = await ask('GET', `?clip=${q(id)}`)
      if (!r.ok) throw new Error(text(((await r.json().catch(() => ({}))) as Record<string, unknown>).error) || `The server answered ${r.status}`)
      return r.blob()
    },
    nameUnnamed: async (id, name) => text((await json('POST', `?unnamed=${q(id)}`, { name })).named) || name,
    dropUnnamed: async (id) => void (await json('DELETE', `?unnamed=${q(id)}`)),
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

/** A voice a meeting gave no name: "Voice 4" (the same test the meeting's own code uses). */
export const numbered = (name: string) => /^Voice \d+$/i.test(name.trim())

/** A voice nobody named: where and when it was heard, in a sentence. */
export function unnamedLine(u: UnnamedVoice, o?: { locale?: string; timeZone?: string }): string {
  const where = u.by ? `${possessive(u.by)} meeting` : 'a meeting'
  return `Heard ${count(u.heard, 'time')} in ${where} on ${moment(u.first, o)}. Kept until ${day(u.until, o)}.`
}

/** Who a voice nobody named sounds like, in a sentence; empty when it's like nobody remembered. */
export function likeLine(u: UnnamedVoice): string {
  if (!u.like) return numbered(u.called) ? '' : `The assistant worked out “${u.called}” from what was said, and nobody has checked it.`
  const called = numbered(u.called) ? '' : u.called.toLowerCase() === u.like.name.toLowerCase() ? '' : ` The assistant worked out “${u.called}” from what was said.`
  if (u.like.same) return `Sounds like ${u.like.name}.${called}`
  return `Sounds a little like ${u.like.name}, but not enough to be taken for them.${called}`
}

/** What the server knows of one person in a meeting, as the board names them. */
export interface PersonVoice {
  /**
   * The remembered voice by their name, when there is one. For a voice the board has only a number
   * for: the voice it has been named since, somewhere other than on this board.
   */
  known?: KnownVoice
  /** That voice as it was heard in this meeting, when it was. */
  here?: VoiceMeeting
  /** One of this meeting's voices that nobody named (or that the server didn't take for the remembered one of that name). */
  unnamed?: UnnamedVoice
  /** What to listen to: how they sounded in this meeting, or else how the remembered voice sounds. */
  sample?: string
  /** The sample is from another meeting: the remembered voice's, not this meeting's. */
  elsewhere?: boolean
}

/**
 * Whose voice a person in a meeting is to the server. `meetings`: the server's short names for the
 * conversations the meeting was heard in (one for each time it was carried on).
 */
export function voiceOfPerson(state: Pick<VoicesState, 'voices' | 'unnamed'>, meetings: readonly string[], person: string): PersonVoice {
  const name = person.trim().toLowerCase()
  const unnamed = state.unnamed.find((u) => meetings.includes(u.meeting) && u.called.toLowerCase() === name)
  // "Voice 4" is nobody's name: it's whoever that numbered voice of this meeting has been named since.
  const n = numbered(person) ? Number(/\d+/.exec(person)![0]) : 0
  const was = (m: VoiceMeeting) => meetings.includes(m.id) && !!m.voices?.includes(n)
  const known = n ? (unnamed ? undefined : state.voices.find((v) => v.meetings.some(was))) : state.voices.find((v) => v.name.toLowerCase() === name)
  const here = n ? known?.meetings.find(was) : known?.meetings.find((m) => meetings.includes(m.id))
  const sample = unnamed?.sample ?? here?.sample ?? known?.sample
  return {
    ...(known ? { known } : {}),
    ...(here ? { here } : {}),
    ...(unnamed ? { unnamed } : {}),
    ...(sample ? { sample } : {}),
    ...(sample && !unnamed?.sample && !here?.sample ? { elsewhere: true } : {}),
  }
}

/**
 * What the server knows of someone in a meeting, in a sentence; empty when it knows nothing worth
 * saying. `kept`: the meeting's record says where the server keeps its voices.
 */
export function personLine(person: string, v: PersonVoice, o: { kept: boolean; locale?: string; timeZone?: string }): string {
  if (v.unnamed) {
    if (numbered(person)) return ['Not known to the server yet: once named here, they’re known in every meeting after.', likeLine(v.unnamed)].filter(Boolean).join(' ')
    const like = v.unnamed.like
    const sounds = !like ? '' : like.same ? ` It sounds like ${like.name}.` : ` It sounds a little like ${like.name}, but not enough to be taken for them.`
    return `The server hasn’t taken this voice for ${v.known ? `the ${v.known.name} it remembers` : person}: the name was worked out from what was said.${sounds}`
  }
  if (v.known && numbered(person)) return `The server knows this voice as ${v.known.name}: it was named in Remembered voices, and this meeting’s notes still say ${person.trim()}.`
  if (v.known && v.here) return `The server knows this voice. ${heardLine(v.known, o)}`
  if (v.known) return `The server remembers a voice called ${v.known.name}${o.kept ? ', though not from this meeting' : ''}.`
  return ''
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
