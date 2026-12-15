/**
 * The voices this server knows by name. Naming a voice in one meeting teaches it here (and so does
 * the assistant working out whose it is), and from then on that voice is recognised in every
 * meeting, on every board, for everyone who uses the server: the voice is who someone is.
 *
 * Because it outlives the meeting it came from, everything about it can be put right later:
 *
 *  - What's remembered of someone is kept apart by the meeting it was heard in, so what one
 *    meeting taught (a voice given the wrong name there) can be taken back without losing the rest.
 *  - Forgetting a voice, joining two, and taking a meeting back all leave what went in a bin for a
 *    while, to be put back as it was.
 *  - Who changed what is written down, a short way back.
 *  - The file it's kept in is never written over when it can't be read, and yesterday's is kept.
 */

import { copyFileSync, existsSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { randomBytes } from 'node:crypto'

/** A person's name as kept: one line, no brackets, at most 40 characters. */
export const cleanName = (name: string) => name.replace(/[[\]\n\r]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 40)

export const cosine = (a: Float32Array, b: Float32Array) => {
  let dot = 0
  let aa = 0
  let bb = 0
  for (let k = 0; k < a.length; k++) {
    dot += a[k] * b[k]
    aa += a[k] * a[k]
    bb += b[k] * b[k]
  }
  return dot / (Math.sqrt(aa * bb) || 1)
}

/** How a name comes by more of its voice: a person named it, the assistant worked it out, or it's more of a voice already known. */
export type Taught = 'hand' | 'guess' | 'more'

/** Where some of a voice was heard: the meeting (a short name for it that says nothing of who or where), and who ran it. */
export interface Heard {
  source: string
  by?: string
}

/** What one meeting taught of a voice. */
interface Part {
  /** The meeting's short name; "earlier" for what was remembered before meetings were kept apart, or folded together since. */
  id: string
  /** The running total of its phrases' voiceprints. */
  sum: Float32Array
  heard: number
  /** When it was first and last heard there. */
  first: number
  at: number
  /** How the voice came by its name there. */
  how: Taught
  /** Who ran the meeting, when the server knows people by account. */
  by?: string
}

interface Person {
  id: string
  name: string
  parts: Part[]
  /** All its parts together (kept in step with them). */
  sum: Float32Array
  heard: number
  created: number
  updated: number
  /** The name was worked out by the assistant, and nobody has checked it. */
  guessed?: boolean
}

/** Something taken out of what's remembered, kept a while so it can be put back. */
interface Binned {
  id: string
  /** A whole voice forgotten; a voice joined into another; or one meeting taken back from a voice. */
  kind: 'forgot' | 'joined' | 'part'
  at: number
  by?: string
  /** For "joined" and "part": the voice it went into, or came out of (its id, and its name then). */
  of?: string
  ofName?: string
  voice: Person
}

/** One change to what's remembered. */
export interface VoiceChange {
  at: number
  by?: string
  did: 'named' | 'worked out' | 'renamed' | 'joined' | 'confirmed' | 'forgot' | 'took back' | 'put back' | 'deleted' | 'brought in'
  name: string
  /** The new name, or the voice it was joined into or taken back from. */
  to?: string
}

/** Meetings kept apart per voice; past that, the two longest ago become one "earlier". */
const PARTS = 16
/** How long what's forgotten can still be put back, and how many such are kept. */
export const BIN_DAYS = 30
const BIN_MOST = 60
const LOG_MOST = 80
const EARLIER = 'earlier'
/** The most numbers a voiceprint can have. */
const DIMS_MOST = 4096

// ---------------------------------------------------------------------------------- the file

interface PartFile {
  id: string
  heard: number
  first: number
  at: number
  how: Taught
  by?: string
  /** The voiceprint total: 32-bit numbers, as base64. */
  sum: string
}

interface PersonFile {
  id: string
  name: string
  created: number
  updated: number
  guessed?: boolean
  parts: PartFile[]
}

export interface VoiceFile {
  version: 2
  /** The speaker model the voiceprints were made with (they mean nothing to another). */
  model?: string
  voices: PersonFile[]
  bin: (Omit<Binned, 'voice'> & { voice: PersonFile })[]
  log: VoiceChange[]
}

const packed = (sum: Float32Array) => Buffer.from(sum.buffer, sum.byteOffset, sum.byteLength).toString('base64')

function unpacked(text: unknown): Float32Array | null {
  if (typeof text !== 'string' || !text || text.length > DIMS_MOST * 6) return null
  const buf = Buffer.from(text, 'base64')
  if (!buf.length || buf.length % 4) return null
  const out = new Float32Array(buf.length / 4)
  for (let k = 0; k < out.length; k++) out[k] = buf.readFloatLE(k * 4)
  return out.every((x) => Number.isFinite(x)) ? out : null
}

const newId = () => randomBytes(6).toString('base64url')
const when = (x: unknown, or: number) => (typeof x === 'number' && Number.isFinite(x) && x >= 0 ? x : or)
const whoBy = (x: unknown) => (typeof x === 'string' && cleanName(x) ? { by: cleanName(x) } : {})
const HOWS: readonly Taught[] = ['hand', 'guess', 'more']
const DIDS: readonly VoiceChange['did'][] = ['named', 'worked out', 'renamed', 'joined', 'confirmed', 'forgot', 'took back', 'put back', 'deleted', 'brought in']

/** A remembered voice out of saved data, in either form it has been saved in; null when it makes no sense. */
function personFrom(x: unknown, now: number): Person | null {
  if (!x || typeof x !== 'object') return null
  const v = x as Partial<PersonFile> & { sum?: unknown; heard?: unknown }
  const name = typeof v.name === 'string' ? cleanName(v.name) : ''
  if (!name) return null
  const updated = when(v.updated, 0)
  const parts: Part[] = []
  if (Array.isArray(v.parts)) {
    for (const p of v.parts.slice(0, PARTS * 4) as Partial<PartFile>[]) {
      const sum = unpacked(p?.sum)
      const heard = Math.floor(Number(p?.heard))
      if (!sum || !(heard >= 1) || typeof p.id !== 'string' || !/^[\w-]{1,24}$/.test(p.id)) continue
      if (parts.length && parts[0].sum.length !== sum.length) continue
      if (parts.some((q) => q.id === p.id)) continue
      const at = when(p.at, updated)
      parts.push({ id: p.id, sum, heard, first: Math.min(when(p.first, at), at), at, how: HOWS.includes(p.how as Taught) ? (p.how as Taught) : 'more', ...whoBy(p.by) })
    }
  } else if (Array.isArray(v.sum) && v.sum.length && v.sum.length <= DIMS_MOST && v.sum.every((n) => typeof n === 'number' && Number.isFinite(n))) {
    // As it was first kept: one total for all that was ever heard of them.
    parts.push({ id: EARLIER, sum: Float32Array.from(v.sum as number[]), heard: Math.max(1, Math.floor(Number(v.heard) || 1)), first: updated, at: updated, how: v.guessed === true ? 'guess' : 'hand' })
  }
  if (!parts.length) return null
  const person: Person = { id: typeof v.id === 'string' && /^[\w-]{4,24}$/.test(v.id) ? v.id : newId(), name, parts, sum: new Float32Array(parts[0].sum.length), heard: 0, created: when(v.created, updated || now), updated, ...(v.guessed === true ? { guessed: true } : {}) }
  total(person)
  return person
}

const personFile = (p: Person): PersonFile => ({
  id: p.id,
  name: p.name,
  created: p.created,
  updated: p.updated,
  ...(p.guessed ? { guessed: true } : {}),
  parts: p.parts.map((q) => ({ id: q.id, heard: q.heard, first: q.first, at: q.at, how: q.how, ...(q.by ? { by: q.by } : {}), sum: packed(q.sum) })),
})

/** Works a voice's total out again from its parts. */
function total(p: Person) {
  p.sum.fill(0)
  p.heard = 0
  for (const q of p.parts) {
    for (let i = 0; i < p.sum.length; i++) p.sum[i] += q.sum[i]
    p.heard += q.heard
  }
}

/** Keeps a voice to PARTS meetings: the two heard longest ago become one. */
function fold(p: Person) {
  while (p.parts.length > PARTS) {
    const old = [...p.parts].sort((a, b) => a.at - b.at)
    const into = old.find((q) => q.id === EARLIER) ?? old[0]
    const from = old.find((q) => q !== into)!
    for (let i = 0; i < into.sum.length; i++) into.sum[i] += from.sum[i]
    into.heard += from.heard
    into.first = Math.min(into.first, from.first)
    into.at = Math.max(into.at, from.at)
    // Named by a person anywhere in it: named by a person.
    into.how = into.how === 'hand' || from.how === 'hand' ? 'hand' : into.how === 'guess' || from.how === 'guess' ? 'guess' : 'more'
    into.id = EARLIER
    into.by = undefined
    p.parts.splice(p.parts.indexOf(from), 1)
  }
}

const copyOf = (p: Person): Person => ({ ...p, sum: Float32Array.from(p.sum), parts: p.parts.map((q) => ({ ...q, sum: Float32Array.from(q.sum) })) })

// ---------------------------------------------------------------------------------- what the app is told

export interface KnownVoice {
  id: string
  name: string
  /** Phrases heard of them, in all. */
  heard: number
  created: number
  updated: number
  guessed?: boolean
  /**
   * The meetings they were heard in, the latest first. `fits`: how alike what was heard there is
   * to the rest of what's remembered of them; `odd` when that's so little it was likely someone
   * else, given their name there.
   */
  meetings: { id: string; heard: number; first: number; at: number; how: Taught; by?: string; fits?: number; odd?: true }[]
  /** Other remembered voices this one sounds like: maybe one person under two names, or two who'll be mixed up. */
  alike?: { name: string; score: number; same: boolean }[]
}

export interface BinnedVoice {
  id: string
  kind: Binned['kind']
  at: number
  by?: string
  name: string
  heard: number
  /** The voice it was joined into, or the meeting was taken back from. */
  of?: string
  /** When it's gone for good. */
  until: number
}

export interface BookOptions {
  load?: () => unknown
  save?: (file: VoiceFile) => void
  now?: () => number
  saveAfterMs?: number
  /** The speaker model in use (a name for it): voiceprints made by another mean nothing here. */
  model?: string
}

export class VoiceBook {
  private people = new Map<string, Person>()
  private bin: Binned[] = []
  private log: VoiceChange[] = []
  /** Names voices went by until they were renamed or joined (since the server started): what a meeting still going knows them as. */
  private was = new Map<string, string>()
  private timer: ReturnType<typeof setTimeout> | null = null

  private o: BookOptions

  constructor(o: BookOptions = {}) {
    this.o = o
    let got: unknown = []
    try {
      got = o.load?.() ?? []
    } catch {
      got = []
    }
    const now = this.now()
    const file = (Array.isArray(got) ? { voices: got } : got && typeof got === 'object' ? got : {}) as Partial<VoiceFile>
    for (const v of Array.isArray(file.voices) ? file.voices : []) {
      const p = personFrom(v, now)
      if (p && !this.people.has(p.name.toLowerCase())) this.people.set(p.name.toLowerCase(), p)
    }
    for (const b of Array.isArray(file.bin) ? file.bin.slice(-BIN_MOST) : []) {
      const voice = personFrom(b?.voice, now)
      if (!voice || typeof b.id !== 'string' || !/^[\w-]{4,24}$/.test(b.id) || !['forgot', 'joined', 'part'].includes(b.kind)) continue
      this.bin.push({ id: b.id, kind: b.kind, at: when(b.at, now), ...whoBy(b.by), ...(typeof b.of === 'string' ? { of: b.of } : {}), ...(typeof b.ofName === 'string' && cleanName(b.ofName) ? { ofName: cleanName(b.ofName) } : {}), voice })
    }
    for (const c of Array.isArray(file.log) ? file.log.slice(-LOG_MOST) : []) {
      const name = typeof c?.name === 'string' ? cleanName(c.name) : ''
      if (!name || !DIDS.includes(c.did)) continue
      this.log.push({ at: when(c.at, now), did: c.did, name, ...whoBy(c.by), ...(typeof c.to === 'string' && cleanName(c.to) ? { to: cleanName(c.to) } : {}) })
    }
    this.expire()
  }

  private now() {
    return (this.o.now ?? Date.now)()
  }

  /** The voice a name means: the one called that, or (for a meeting still going) the one that was until it was renamed. */
  private find(name: string, earlier = false): Person | undefined {
    const key = cleanName(name).toLowerCase()
    const p = this.people.get(key)
    if (p || !earlier) return p
    const id = this.was.get(key)
    return id ? [...this.people.values()].find((x) => x.id === id) : undefined
  }

  private wrote(did: VoiceChange['did'], name: string, by?: string, to?: string) {
    this.log.push({ at: this.now(), did, name, ...(by ? { by } : {}), ...(to ? { to } : {}) })
    if (this.log.length > LOG_MOST) this.log.splice(0, this.log.length - LOG_MOST)
  }

  private binned(kind: Binned['kind'], voice: Person, by?: string, of?: Person): Binned {
    const b: Binned = { id: newId(), kind, at: this.now(), ...(by ? { by } : {}), ...(of ? { of: of.id, ofName: of.name } : {}), voice }
    this.bin.push(b)
    this.expire()
    return b
  }

  /** What's been in the bin too long goes for good. */
  private expire() {
    const now = this.now()
    this.bin = this.bin.filter((b) => now - b.at < BIN_DAYS * 86_400_000).slice(-BIN_MOST)
  }

  /** What a name is called now: itself, or what the voice that went by it has been renamed to. */
  nameNow(name: string): string {
    return this.find(name, true)?.name ?? name
  }

  /** How alike a voiceprint (or a total of them) is to the voice remembered by a name; null when there's none. */
  alike(name: string, print: Float32Array): number | null {
    const p = this.find(name)
    return p && p.sum.length === print.length ? cosine(p.sum, print) : null
  }

  /** The name is remembered, but only as worked out by the assistant: nobody has checked it. */
  unchecked(name: string): boolean {
    return !!this.find(name)?.guessed
  }

  /** A person says the name is right. False when there's no such voice. */
  check(name: string, by?: string): boolean {
    const p = this.find(name)
    if (!p) return false
    if (p.guessed) {
      p.guessed = undefined
      for (const q of p.parts) if (q.how === 'guess') q.how = 'hand'
      this.wrote('confirmed', p.name, by)
      this.changed()
    }
    return true
  }

  /** The remembered voice a voiceprint (or a total of them) is most like, and how alike (cosine). */
  best(print: Float32Array): { name: string; score: number } | null {
    let out: { name: string; score: number } | null = null
    for (const p of this.people.values()) {
      if (p.sum.length !== print.length) continue
      const score = cosine(p.sum, print)
      if (!out || score > out.score) out = { name: p.name, score }
    }
    return out
  }

  /**
   * Adds what a voice sounds like to a name (a total of `heard` unit voiceprints). `how`: named by
   * a person (the name is then checked), worked out by the assistant (a new name is unchecked; one
   * already remembered stays as it was), or more of a voice already known (as it was). `from`: the
   * meeting it was heard in, so that much can be taken back later.
   *
   * More of a voice never brings back one that's been forgotten since: that's what forgetting is for.
   */
  learn(name: string, sum: Float32Array, heard: number, how: Taught = 'hand', from?: Heard) {
    const clean = cleanName(name)
    if (!clean || heard <= 0 || !sum.length || sum.length > DIMS_MOST) return
    const key = clean.toLowerCase()
    let p = this.find(clean, how === 'more')
    if (p && p.sum.length !== sum.length) return
    const now = this.now()
    if (!p) {
      if (how === 'more') return
      p = { id: newId(), name: clean, parts: [], sum: new Float32Array(sum.length), heard: 0, created: now, updated: now, ...(how === 'guess' ? { guessed: true } : {}) }
      this.people.set(key, p)
      // Someone new by this name: it's no longer what another voice used to be called.
      this.was.delete(key)
      this.wrote(how === 'guess' ? 'worked out' : 'named', clean, from?.by)
    } else if (how === 'hand' && p.guessed) {
      p.guessed = undefined
      for (const q of p.parts) if (q.how === 'guess') q.how = 'hand'
      this.wrote('confirmed', p.name, from?.by)
    }
    const id = from?.source && /^[\w-]{1,24}$/.test(from.source) ? from.source : EARLIER
    let part = p.parts.find((q) => q.id === id)
    if (!part) {
      part = { id, sum: new Float32Array(sum.length), heard: 0, first: now, at: now, how, ...(from?.by ? { by: from.by } : {}) }
      p.parts.push(part)
    } else if (how === 'hand' || (how === 'guess' && part.how === 'more')) part.how = how
    for (let i = 0; i < sum.length; i++) {
      part.sum[i] += sum[i]
      p.sum[i] += sum[i]
    }
    part.heard += heard
    part.at = now
    p.heard += heard
    p.updated = now
    fold(p)
    this.changed()
  }

  /** Takes back what was taught to a name by mistake (a voice that turned out to be someone else), from the meeting it was taught in. */
  unlearn(name: string, sum: Float32Array, heard: number, from?: Heard) {
    const p = this.find(name, true)
    if (!p || p.sum.length !== sum.length || heard <= 0) return
    if (p.heard - heard <= 0) {
      this.people.delete(p.name.toLowerCase())
      this.changed()
      return
    }
    // From the meeting it came from; folded away since, from what's left of the earlier ones.
    const part = p.parts.find((q) => q.id === from?.source) ?? p.parts.find((q) => q.id === EARLIER) ?? p.parts.find((q) => q.heard >= heard) ?? p.parts[0]
    for (let i = 0; i < sum.length; i++) part.sum[i] -= sum[i]
    part.heard -= heard
    if (part.heard <= 0) {
      // More was taken than this meeting gave: what's over comes out of the rest, so the total is right.
      const over = part
      p.parts.splice(p.parts.indexOf(over), 1)
      const rest = p.parts[0]
      if (rest) {
        for (let i = 0; i < sum.length; i++) rest.sum[i] += over.sum[i]
        rest.heard = Math.max(1, rest.heard + over.heard)
      }
    }
    total(p)
    this.changed()
  }

  /** Forgets a voice (it can be put back for a while); false when there's none by that name. */
  forget(name: string, by?: string): boolean {
    const p = this.find(name)
    if (!p) return false
    this.people.delete(p.name.toLowerCase())
    this.binned('forgot', p, by)
    this.wrote('forgot', p.name, by)
    this.changed()
    return true
  }

  /**
   * A remembered voice called by another name (a name corrected after a meeting); a name another
   * remembered voice has makes them one, and the one that went can be put back for a while.
   * False when there's none by the old name.
   */
  rename(from: string, to: string, by?: string): boolean {
    const name = cleanName(to)
    const p = this.find(from)
    if (!p || !name) return false
    const key = p.name.toLowerCase()
    const into = this.people.get(name.toLowerCase())
    const now = this.now()
    if (into && into !== p) {
      if (into.sum.length !== p.sum.length) return false
      this.people.delete(key)
      this.binned('joined', copyOf(p), by, into)
      for (const q of p.parts) {
        const mine = into.parts.find((x) => x.id === q.id)
        if (!mine) into.parts.push(q)
        else {
          for (let i = 0; i < mine.sum.length; i++) mine.sum[i] += q.sum[i]
          mine.heard += q.heard
          mine.first = Math.min(mine.first, q.first)
          mine.at = Math.max(mine.at, q.at)
          if (q.how === 'hand') mine.how = 'hand'
        }
      }
      total(into)
      fold(into)
      into.updated = now
      // A person put the name right: it's checked.
      into.guessed = undefined
      this.was.set(key, into.id)
      for (const [k, id] of this.was) if (id === p.id) this.was.set(k, into.id)
      this.wrote('joined', p.name, by, into.name)
    } else {
      // The name it has: saying so is saying it's right.
      if (p.name === name) return this.check(name, by)
      const old = p.name
      this.people.delete(key)
      p.name = name
      p.updated = now
      p.guessed = undefined
      this.people.set(name.toLowerCase(), p)
      this.was.delete(name.toLowerCase())
      if (key !== name.toLowerCase()) this.was.set(key, p.id)
      this.wrote('renamed', old, by, name)
    }
    this.changed()
    return true
  }

  /**
   * Takes back what one meeting taught of a voice (it was given the wrong name there, say); it can
   * be put back for a while. The only meeting it was heard in: the voice is forgotten. False when
   * there's no such voice or meeting.
   */
  takeBack(name: string, meeting: string, by?: string): boolean {
    const p = this.find(name)
    const part = p?.parts.find((q) => q.id === meeting)
    if (!p || !part) return false
    if (p.parts.length === 1) return this.forget(name, by)
    p.parts.splice(p.parts.indexOf(part), 1)
    total(p)
    const went: Person = { id: newId(), name: p.name, parts: [part], sum: Float32Array.from(part.sum), heard: part.heard, created: part.first, updated: part.at }
    this.binned('part', went, by, p)
    this.wrote('took back', p.name, by)
    this.changed()
    return true
  }

  /**
   * Puts back something forgotten, joined or taken back, as it was. A name someone else has by now
   * isn't taken from them: the voice comes back as "Sam (put back)", to be renamed or joined by
   * hand. Returns the name it has now, or null when it's no longer in the bin.
   */
  restore(id: string, by?: string): string | null {
    const b = this.bin.find((x) => x.id === id)
    if (!b) return null
    this.bin.splice(this.bin.indexOf(b), 1)
    const from = b.of ? [...this.people.values()].find((p) => p.id === b.of) : undefined
    const v = b.voice
    if (b.kind === 'part' && from && from.sum.length === v.sum.length) {
      // Back into the voice it was taken from.
      for (const q of v.parts) {
        const mine = from.parts.find((x) => x.id === q.id)
        if (!mine) from.parts.push(q)
        else {
          for (let i = 0; i < mine.sum.length; i++) mine.sum[i] += q.sum[i]
          mine.heard += q.heard
        }
      }
      total(from)
      fold(from)
      this.wrote('put back', from.name, by)
      this.changed()
      return from.name
    }
    if (b.kind === 'joined' && from && from.sum.length === v.sum.length) {
      // Out of the voice it was joined into, as far as that's still there.
      for (const q of v.parts) {
        const mine = from.parts.find((x) => x.id === q.id) ?? from.parts.find((x) => x.id === EARLIER)
        if (!mine) continue
        if (mine.heard - q.heard <= 0) from.parts.splice(from.parts.indexOf(mine), 1)
        else {
          for (let i = 0; i < mine.sum.length; i++) mine.sum[i] -= q.sum[i]
          mine.heard -= q.heard
        }
      }
      if (from.parts.length) total(from)
      else this.people.delete(from.name.toLowerCase())
    }
    let name = v.name
    for (let k = 1; this.people.has(name.toLowerCase()); k++) name = cleanName(`${v.name.slice(0, 26)} (put back${k > 1 ? ` ${k}` : ''})`)
    v.name = name
    this.people.set(name.toLowerCase(), v)
    this.was.delete(name.toLowerCase())
    this.wrote('put back', name, by)
    this.changed()
    return name
  }

  /** Deletes something from the bin for good. False when it's not there. */
  purge(id: string, by?: string): boolean {
    const b = this.bin.find((x) => x.id === id)
    if (!b) return false
    this.bin.splice(this.bin.indexOf(b), 1)
    this.wrote('deleted', b.voice.name, by)
    this.changed()
    return true
  }

  /**
   * The remembered voices, by name. `bars`: how alike a phrase is to a voice to be that voice, two
   * voices are when they're one person, and a voice is to a remembered one to be recognised as them.
   * With them, each voice says which others it sounds like, and which of its meetings doesn't
   * sound like the rest of it.
   */
  list(bars?: { threshold?: number; same: number; recall: number }): KnownVoice[] {
    const all = [...this.people.values()]
    return all
      .map((p) => {
        // How alike each meeting's part is to all the others together.
        const scores = new Map<Part, number>()
        if (bars && p.parts.length > 1)
          for (const q of p.parts) {
            const rest = Float32Array.from(p.sum, (x, i) => x - q.sum[i])
            scores.set(q, Math.round(cosine(q.sum, rest) * 100) / 100)
          }
        // The odd one out is the one least like the rest, when that's too little to be the same
        // voice. Only the one: with someone else in it, the rest is unlike every meeting a little.
        // (Of two, either could be it: the one heard less, then the later.)
        const least = [...scores].sort((a, b) => a[1] - b[1] || a[0].heard - b[0].heard || b[0].at - a[0].at)[0]
        const odd = least && bars?.threshold !== undefined && least[1] < bars.threshold ? least[0] : null
        const fits = (q: Part) => (scores.has(q) ? { fits: scores.get(q)!, ...(q === odd ? { odd: true as const } : {}) } : {})
        const alike = bars
          ? all
              .filter((q) => q !== p && q.sum.length === p.sum.length)
              .map((q) => ({ name: q.name, score: Math.round(cosine(p.sum, q.sum) * 100) / 100 }))
              // Near enough that one could be taken for the other in a meeting.
              .filter((x) => x.score >= Math.min(bars.same, bars.recall) - 0.07)
              .sort((a, b) => b.score - a.score)
              .slice(0, 3)
              .map((x) => ({ ...x, same: x.score >= bars.same }))
          : []
        return {
          id: p.id,
          name: p.name,
          heard: p.heard,
          created: p.created,
          updated: p.updated,
          ...(p.guessed ? { guessed: true } : {}),
          meetings: [...p.parts].sort((a, b) => b.at - a.at).map((q) => ({ id: q.id, heard: q.heard, first: q.first, at: q.at, how: q.how, ...(q.by ? { by: q.by } : {}), ...fits(q) })),
          ...(alike.length ? { alike } : {}),
        }
      })
      .sort((a, b) => a.name.localeCompare(b.name))
  }

  /** What can still be put back, the latest first. */
  binList(): BinnedVoice[] {
    this.expire()
    return [...this.bin]
      .reverse()
      .map((b) => ({ id: b.id, kind: b.kind, at: b.at, ...(b.by ? { by: b.by } : {}), name: b.voice.name, heard: b.voice.heard, ...(b.ofName ? { of: [...this.people.values()].find((p) => p.id === b.of)?.name ?? b.ofName } : {}), until: b.at + BIN_DAYS * 86_400_000 }))
  }

  /** What's changed, the latest first. */
  changes(): VoiceChange[] {
    return [...this.log].reverse()
  }

  /** The voices as a file to keep, or to take to another server that tells voices apart with the same model. */
  exported(): { braincraft: 'voices'; version: 2; model?: string; dims: number | null; voices: PersonFile[] } {
    const all = [...this.people.values()]
    return { braincraft: 'voices', version: 2, ...(this.o.model ? { model: this.o.model } : {}), dims: all[0]?.sum.length ?? null, voices: all.map(personFile) }
  }

  /**
   * Brings in voices from such a file. A name already remembered here is left as it is, and a
   * voice made by another model (its voiceprints are another length) means nothing here.
   * `dims`: the length this server's voiceprints have, when nothing is remembered yet to tell by.
   */
  bringIn(data: unknown, by?: string, dims?: number | null): { added: string[]; known: string[]; unfit: string[] } | null {
    const file = data as { braincraft?: unknown; voices?: unknown; model?: unknown } | null
    if (!file || typeof file !== 'object' || file.braincraft !== 'voices' || !Array.isArray(file.voices)) return null
    const out = { added: [] as string[], known: [] as string[], unfit: [] as string[] }
    const otherModel = typeof file.model === 'string' && !!this.o.model && file.model !== this.o.model
    const want = [...this.people.values()][0]?.sum.length ?? dims ?? null
    const now = this.now()
    for (const raw of file.voices.slice(0, 2000)) {
      const p = personFrom(raw, now)
      if (!p) continue
      if (this.people.has(p.name.toLowerCase())) out.known.push(p.name)
      else if (otherModel || (want !== null && p.sum.length !== want)) out.unfit.push(p.name)
      else {
        // Its own voice here, whatever it was called where it came from.
        p.id = newId()
        fold(p)
        this.people.set(p.name.toLowerCase(), p)
        out.added.push(p.name)
        this.wrote('brought in', p.name, by)
      }
    }
    if (out.added.length) this.changed()
    return out
  }

  /** Writes it all down now (and stops waiting to). */
  flush() {
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    this.expire()
    this.o.save?.({ version: 2, ...(this.o.model ? { model: this.o.model } : {}), voices: [...this.people.values()].map(personFile), bin: this.bin.map((b) => ({ ...b, voice: personFile(b.voice) })), log: this.log })
  }

  private changed() {
    if (!this.o.save || this.timer) return
    this.timer = setTimeout(() => this.flush(), this.o.saveAfterMs ?? 3000)
    ;(this.timer as { unref?: () => void }).unref?.()
  }
}

// ---------------------------------------------------------------------------------- keeping the file safe

/**
 * Reading and writing the voices' file so that nothing remembered is lost to a bad day:
 *
 *  - A file that can't be read (cut short, or not ours) is set aside under another name, never
 *    written over, and the server says so.
 *  - It's written whole to a second file and swapped in, so a crash mid-write leaves the old one.
 *  - Once a day, before writing, the file as it was is copied beside it (`…backup.json`).
 *  - Voices made with another speaker model (`model` names the one in use) mean nothing to this
 *    one, so their file is set aside too, to come back if the model does.
 *  - A file from before meetings were kept apart is copied beside it once (`…before-meetings.json`),
 *    as it's written anew in a form the server it came from can't read.
 */
export function voiceFile(path: string, log: (line: string) => void = () => {}, now: () => number = Date.now, model?: string): Required<Pick<BookOptions, 'load' | 'save'>> {
  const stem = path.replace(/\.json$/i, '')
  const backup = `${stem}.backup.json`
  return {
    load: () => {
      if (!existsSync(path)) return []
      try {
        const got = JSON.parse(readFileSync(path, 'utf8')) as unknown
        if (Array.isArray(got)) {
          const before = `${stem}.before-meetings.json`
          try {
            if (got.length && !existsSync(before)) copyFileSync(path, before)
          } catch {
            // No copy: the voices are still read.
          }
          return got
        }
        if (!got || typeof got !== 'object' || !Array.isArray((got as { voices?: unknown }).voices)) throw new Error('it isn’t a list of voices')
        const made = (got as { model?: unknown }).model
        if (model && typeof made === 'string' && made && made !== model) {
          const aside = `${stem}.${made.replace(/[^\w.-]+/g, '_').slice(0, 60)}.json`
          renameSync(path, aside)
          log(`voices: the remembered voices were made with another speaker model (${made}), and mean nothing to this one (${model}). They've been set aside as ${aside}; voices are remembered afresh.`)
          return []
        }
        return got
      } catch (err) {
        const aside = `${stem}.unreadable-${new Date(now()).toISOString().replace(/[:.]/g, '-')}.json`
        try {
          renameSync(path, aside)
          log(`voices: couldn't read ${path} (${(err as Error).message}). It's been set aside as ${aside}, and no voices are remembered until it's put right${existsSync(backup) ? `; ${backup} is the last day's copy` : ''}.`)
        } catch {
          log(`voices: couldn't read ${path} (${(err as Error).message}), nor set it aside.`)
        }
        return []
      }
    },
    save: (file) => {
      try {
        if (existsSync(path) && (!existsSync(backup) || now() - statSync(backup).mtimeMs > 86_400_000)) copyFileSync(path, backup)
      } catch {
        // No copy today: the file itself is still written.
      }
      const tmp = `${path}.tmp`
      writeFileSync(tmp, JSON.stringify(file))
      renameSync(tmp, path)
    },
  }
}
