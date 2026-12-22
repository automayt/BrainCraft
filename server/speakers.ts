/**
 * Who said it: in a meeting, each phrase sent to be turned into words is also matched to a voice
 * heard earlier in the same conversation ("Voice 2"), so the assistant knows who said what. The app
 * lets people name the voices, and the assistant works names out from what's said; either way the
 * voice is remembered by its name, and known in the meetings after (see VoiceBook).
 *
 * A speaker-recognition model turns a phrase into a voiceprint (a list of numbers that's close for
 * the same voice and far apart for different ones); Voices groups them. The model runs here, on the
 * processor, through the sherpa-onnx library, so there's nothing else to run. It's optional: set
 * BRAINCRAFT_SPEAKER_MODEL to the model file (see docs/AI.md) and install the library
 * (`npm install sherpa-onnx-node`, which the app's package.json lists as optional).
 */

import { createHash } from 'node:crypto'
import { type VoiceBook, cleanName, cosine } from './voiceBook'
import { CLIP_SECONDS, type SampleStore, type Sound, clipOf } from './voiceSamples'

export { VoiceBook, cleanName, voiceFile } from './voiceBook'
export type { KnownVoice, Taught } from './voiceBook'

/** Turns some sound into a voiceprint; null when there's too little to tell. */
export interface Embedder {
  embed(samples: Float32Array, rate: number): Float32Array | null
}

/** Loads the speaker-recognition model. Throws, saying why, when it can't. */
export async function loadEmbedder(model: string, threads = 1): Promise<Embedder> {
  // Optional, and native: loaded only when wanted, and never bundled.
  const name = 'sherpa-onnx-node'
  const mod = (await import(/* @vite-ignore */ name)) as { default?: SherpaModule } & SherpaModule
  const sherpa = mod.SpeakerEmbeddingExtractor ? mod : mod.default!
  const extractor = new sherpa.SpeakerEmbeddingExtractor({ model, numThreads: threads, debug: 0 })
  return {
    embed(samples, rate) {
      const stream = extractor.createStream()
      stream.acceptWaveform({ samples, sampleRate: rate })
      stream.inputFinished()
      return extractor.isReady(stream) ? Float32Array.from(extractor.compute(stream, false)) : null
    },
  }
}

interface SherpaModule {
  SpeakerEmbeddingExtractor: new (config: { model: string; numThreads: number; debug: number }) => {
    createStream(): { acceptWaveform(w: { samples: Float32Array; sampleRate: number }): void; inputFinished(): void }
    isReady(s: unknown): boolean
    compute(s: unknown, external?: boolean): Float32Array
  }
}

/** The sound in a WAV file the app sends (16-bit, mono or more), as samples from -1 to 1; null when it isn't one. */
export function wavSamples(buf: Buffer): { samples: Float32Array; rate: number } | null {
  if (buf.length < 44 || buf.toString('ascii', 0, 4) !== 'RIFF' || buf.toString('ascii', 8, 12) !== 'WAVE') return null
  let at = 12
  let rate = 0
  let channels = 0
  let bits = 0
  while (at + 8 <= buf.length) {
    const id = buf.toString('ascii', at, at + 4)
    const size = buf.readUInt32LE(at + 4)
    const body = at + 8
    if (id === 'fmt ' && body + 16 <= buf.length) {
      if (buf.readUInt16LE(body) !== 1) return null
      channels = buf.readUInt16LE(body + 2)
      rate = buf.readUInt32LE(body + 4)
      bits = buf.readUInt16LE(body + 14)
    } else if (id === 'data') {
      if (bits !== 16 || !channels || !rate) return null
      const end = Math.min(buf.length, body + size)
      const frames = Math.floor((end - body) / (2 * channels))
      const samples = new Float32Array(frames)
      // The first channel is enough to know a voice.
      for (let k = 0; k < frames; k++) samples[k] = buf.readInt16LE(body + k * 2 * channels) / 32768
      return { samples, rate }
    }
    at = body + size + (size % 2)
  }
  return null
}

/** The length (seconds) of each end of a phrase compared to see how alike a voice is to itself. */
const SELF_SECONDS = 3

/**
 * How alike a phrase is to itself: its first three seconds against its last three. Null when
 * it's too short to say. One person nearly always says the whole of a phrase, so over a
 * conversation this shows how alike one voice is to itself in that conversation's sound (see
 * `Voices`, which fits how alike is alike to it).
 */
export function selfAlike(embedder: Embedder, samples: Float32Array, rate: number): number | null {
  const piece = Math.round(SELF_SECONDS * rate)
  if (samples.length < piece * 2 + rate / 2) return null
  const a = embedder.embed(samples.subarray(0, piece), rate)
  const b = embedder.embed(samples.subarray(samples.length - piece), rate)
  return a && b && a.length === b.length ? cosine(a, b) : null
}

/*
 * How alike is alike: a speaker model's voiceprints all lean the same way, so two different people
 * are far from unlike. Measured with the model docs/AI.md suggests, on recordings of 26 people,
 * as they were and through a call's sound: one phrase against another is about 0.5 for different
 * people and 0.78 for the same person; a voice of a few phrases against another is about 0.6 for
 * different people (never above 0.9) and 0.95 for the same person. The defaults below sit between
 * (nearer the same person for two voices: put together wrongly, they can't be taken apart).
 *
 * How far they lean depends on the sound. Everyone heard through one microphone, one room or one
 * call's sound shares that too, and is more alike for it: in an hour's panel streamed as one
 * mix, six different people were 0.60 to 0.87 alike, most of them above the defaults, and nearly
 * all of it was heard as one voice. What stays put is the proportion: how unlike different people
 * are, against how unlike one voice is from itself. So the settings are for sound in which a voice's
 * own first and last three seconds of a phrase are SELF_USUAL alike, and each conversation's are
 * fitted to how alike its own are (`fit`): where voices are all more alike, they have to be more
 * alike to be one.
 */

/** How alike a phrase's two ends are in the sound the settings are for. */
const SELF_USUAL = 0.52
/** Phrases' ends looked at before a conversation is fitted to its own, and how many it goes by. */
const SELF_LEAST = 3
const SELVES = 120
/** How far the fit goes either way: a conversation's bars are never slacker or stricter than this allows. */
const FIT_MIN = 0.3
const FIT_MAX = 1.2
/** Before a conversation's own sound is known (and none before it was): strict, since two people heard as one can't be taken apart again, and one heard as two can be put together. */
const FIT_FIRST = 0.55
/** The length of phrase (seconds) the bars are for, and how far a shorter or longer one moves a phrase's. */
const LENGTH_USUAL = 6
const LENGTH_LEAST = 0.8
const LENGTH_MOST = 1.5

/** What an admin can change in the app (Admin → Meetings): how alike is alike. */
export interface VoiceSettings {
  /** A phrase is a voice's when it's at least this alike. */
  threshold: number
  /** Two voices are one person when they're at least this alike. */
  same: number
  /** A voice is someone remembered from another meeting when it's at least this alike to them. */
  recall: number
}

export const VOICE_KEYS = ['threshold', 'same', 'recall'] as const
/** The range an admin can set each in: below it, everyone is one person; above it, no one is anyone. */
export const VOICE_MIN = 0.3
export const VOICE_MAX = 0.99

/** The settings in some saved or sent data that make sense (numbers in range), rounded to hundredths. */
export function cleanVoiceSettings(x: unknown): Partial<VoiceSettings> {
  const o = (x && typeof x === 'object' ? x : {}) as Record<string, unknown>
  const out: Partial<VoiceSettings> = {}
  for (const k of VOICE_KEYS) {
    const v = o[k]
    if (typeof v === 'number' && Number.isFinite(v) && v >= VOICE_MIN && v <= VOICE_MAX) out[k] = Math.round(v * 100) / 100
  }
  return out
}

export interface VoicesOptions {
  /** How alike a phrase must be to a voice to be that voice (cosine similarity, 0–1). */
  threshold?: number
  /**
   * Fit how alike is alike to each conversation's own sound (see `selfAlike`): `threshold` and
   * `same` are then for ordinary sound, and are moved for a conversation whose voices are all
   * more alike than that, or less.
   */
  fit?: boolean
  /** How alike two voices must become to be taken for one person, and put together. */
  same?: number
  /** Voices one conversation can have; past that, a phrase goes to its nearest. */
  most?: number
  /** A phrase shorter than this (seconds) goes with the nearest voice already heard, but never starts one. */
  shortest?: number
  /** A new voice counts once it's been heard this many times, so one odd phrase doesn't make one. */
  heardTimes?: number
  /** Conversations remembered at once, and for how long after their last phrase. */
  conversations?: number
  forgetMs?: number
  now?: () => number
  /** The voices known by name across meetings, and how alike a voice must be to one to be recognised as them. */
  book?: VoiceBook | null
  recall?: number
  /**
   * Whose voices are remembered: "all" (the default) for those named by hand and those the
   * assistant worked out; "named" for only those someone named.
   */
  remember?: 'all' | 'named'
  /**
   * Where a sample of each voice is kept, to listen to (see voiceSamples.ts); without it (or
   * without `book`, which says whose each sample is) none are kept.
   */
  samples?: SampleStore | null
}

interface Voice {
  /** Its number (1, 2…), or 0 while it's only a maybe: heard once, and not yet again. */
  n: number
  /** The running total of its phrases' voiceprints, each made unit length. */
  sum: Float32Array
  heard: number
  at: number
  /** Who it is, when named or recognised. */
  name?: string
  /** The name was worked out from what was said in this conversation: nobody has checked it. */
  guessed?: boolean
  /** The name is the voice's own from another meeting (it was recognised). */
  recalled?: boolean
  /** What of it was taught to that name, to take back if the name turns out wrong. */
  taught?: { sum: Float32Array; heard: number }
  /** While it's only a maybe: the phrases heard as it so far, by the names the app gave them. */
  phrases?: string[]
  /**
   * Said by a person to be the same person as this other voice (their number): what's heard as
   * this one is theirs. It keeps its own sound, so that person is still known by either of the
   * two ways they were heard (another microphone, a cold, the far end of the room). Putting the
   * two sounds together would make one that's like neither, and they'd be heard as someone new again.
   */
  as?: number
  /**
   * A sample of it to listen to: a few seconds of the phrase most typical of it so far (`worth`:
   * how typical, and how long). The sound itself until the voice counts; from then on it's kept
   * with what's remembered, by `id`. `told`: what's remembered of its name has been told of it.
   */
  clip?: { worth: number; wav?: Buffer; id?: string; told?: boolean }
  /** Kept as one of the meeting's voices that nobody has named (see `VoiceBook.hold`). */
  held?: boolean
}

interface Talk {
  /** A short name for the conversation that says nothing of who's in it or where: what a remembered voice keeps of it by. */
  source: string
  /** Who's running it, when the server knows people by account: their name, and their account. */
  by?: string
  byId?: string
  at: number
  voices: Voice[]
  next: number
  /** How many people the app says are in it, when it knows. */
  people: number | null
  /** Voices found to be one person since the app last asked: [the later one, the one it went into]. */
  merged: [number, number][]
  /** Earlier phrases whose voice has become known since the app last asked: [the phrase, its voice]. */
  placed: [string, number][]
  /** How alike its phrases have been to themselves, the latest of them (see `selfAlike`). */
  selves: number[]
}

/** Maybes kept per conversation, and how long one waits to be heard again. */
const MAYBES = 8
const MAYBE_MS = 10 * 60_000

/** A phrase as it was just heard: how alike it is to the voice it went to, how long it is, and its sound. */
interface Heard {
  score: number
  seconds: number
  sound?: Sound
}

const unit = (v: Float32Array) => {
  let s = 0
  for (const x of v) s += x * x
  const len = Math.sqrt(s) || 1
  return v.map((x) => x / len)
}

/** Settings given as undefined (an unset environment variable) keep their defaults. */
const given = <T extends object>(o: T): Partial<T> => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined && !(typeof v === 'number' && !Number.isFinite(v)))) as Partial<T>

/**
 * The voices heard in each conversation, so each phrase can be put to one. A phrase joins the
 * voice it's most like when it's like enough; otherwise it may be someone new, but it only becomes
 * a voice once a second phrase sounds like it (until then it's said to be no one known). Voices
 * that grow alike are found to be one person and put together, and when the app says how many
 * people there are, there are never more voices than that.
 */
export class Voices {
  private o: Required<VoicesOptions>
  private talks = new Map<string, Talk>()

  /** The settings it started with (its defaults, or the server's environment), to go back to. */
  private base: VoiceSettings

  /** How the last conversation with enough to go by was fitted: where the next one starts. */
  private lastFit: number | null = null

  constructor(o: VoicesOptions = {}) {
    this.o = { threshold: 0.72, same: 0.87, fit: false, most: 12, shortest: 1.2, heardTimes: 2, conversations: 500, forgetMs: 8 * 60 * 60_000, now: Date.now, book: null, recall: 0.9, remember: 'all', samples: null, ...given(o) }
    this.base = this.settings()
  }

  /** How alike is alike now. */
  settings(): VoiceSettings {
    return { threshold: this.o.threshold, same: this.o.same, recall: this.o.recall }
  }

  /** What it started with. */
  defaults(): VoiceSettings {
    return { ...this.base }
  }

  /** An admin's settings, from the next phrase on; any left out are as it started. */
  use(s: Partial<VoiceSettings>) {
    this.o = { ...this.o, ...this.base, ...cleanVoiceSettings(s) }
  }

  /**
   * How much nearer to "the same" a conversation's bars are than the settings: under 1 where its
   * voices are all more alike than usual (so they must be more alike to be one), over 1 where less.
   */
  private fit(talk: Talk): number {
    if (!this.o.fit) return 1
    if (talk.selves.length < SELF_LEAST) return this.lastFit ?? FIT_FIRST
    const sorted = [...talk.selves].sort((a, b) => a - b)
    const middle = sorted[sorted.length >> 1]
    const fit = Math.min(FIT_MAX, Math.max(FIT_MIN, (1 - middle) / (1 - SELF_USUAL)))
    if (talk.selves.length >= SELF_LEAST * 3) this.lastFit = fit
    return fit
  }

  /** How alike is alike in a conversation: the settings, fitted to its sound. */
  barsOf(conversation: string): { threshold: number; same: number } | null {
    const talk = this.talks.get(conversation)
    return talk ? this.bars(talk) : null
  }

  /** What the settings came to in the last conversation with enough to go by; null when there's been none, or nothing is fitted. */
  fitted(): { threshold: number; same: number } | null {
    if (!this.o.fit || this.lastFit === null) return null
    const round = (x: number) => Math.round(x * 100) / 100
    return { threshold: round(1 - (1 - this.o.threshold) * this.lastFit), same: round(1 - (1 - this.o.same) * this.lastFit) }
  }

  private bars(talk: Talk, seconds?: number): { threshold: number; same: number } {
    const fit = this.fit(talk)
    return { threshold: 1 - (1 - this.o.threshold) * fit * this.length(seconds), same: 1 - (1 - this.o.same) * fit }
  }

  /**
   * How much further from alike a phrase of this length may be than one of ordinary length
   * (LENGTH_USUAL seconds): a short phrase gives the model less to go on, so the same voice comes
   * out less alike, and a long one more (by about the square root of how much shorter or longer:
   * what's left of a voice in its print grows with how long it was heard). In the hour's panel
   * this halved the phrases left as nobody's, with still nothing of one person given to another.
   */
  private length(seconds?: number): number {
    if (!this.o.fit || !seconds) return 1
    return Math.min(LENGTH_MOST, Math.max(LENGTH_LEAST, Math.sqrt(LENGTH_USUAL / seconds)))
  }

  /** Who a voice in a conversation is, when it's been named or recognised. */
  nameOf(conversation: string, n: number): string | null {
    const talk = this.talks.get(conversation)
    const v = talk?.voices.find((x) => x.n === n)
    const name = v && talk ? this.person(talk, v).name : undefined
    // (What a remembered voice has been renamed to since, in the Voices window.)
    return name ? (this.o.book?.nameNow(name) ?? name) : null
  }

  /** The voice a voice is counted as: itself, or the one a person said it's the same as. */
  private person(talk: Talk, v: Voice): Voice {
    return (v.as ? talk.voices.find((x) => x.n === v.as) : undefined) ?? v
  }

  /** The short name a conversation's voices are remembered by (it says nothing of who's in it or where); null before anything was heard in it. */
  sourceOf(conversation: string): string | null {
    return this.talks.get(conversation)?.source ?? null
  }

  /**
   * Names a voice in the conversation remembered by a short name (see `sourceOf`), while that
   * conversation is still going or not long over. False when it isn't, or has no such voice: what's
   * kept of the voice is then all there is to name (see `VoiceBook.nameHeld`).
   */
  nameIn(source: string, n: number, name: string): boolean {
    for (const [conversation, talk] of this.talks) if (talk.source === source) return this.name(conversation, n, name)
    return false
  }

  /**
   * Where a voice that counts stands with what's remembered: its sample is kept; and while it has
   * no name the server took it for, the voice itself is kept as one of the meeting's that nobody
   * has named, to be listened to and named later.
   */
  private settle(talk: Talk, v: Voice) {
    const book = this.o.book
    if (!book || !v.n) return
    const unheld = () => {
      if (v.held) book.release(talk.source, v.n)
      v.held = undefined
    }
    // Another of the meeting's voices, by hand: that one is who it is, and its sample is the one to know them by.
    if (v.as) {
      unheld()
      v.clip = undefined
      return
    }
    if (v.clip?.wav) {
      const id = this.o.samples?.put(v.clip.wav)
      v.clip = id ? { worth: v.clip.worth, id } : undefined
    }
    if (v.name && v.taught) {
      unheld()
      if (v.clip?.id && !v.clip.told) {
        book.sample(v.name, talk.source, v.clip.id)
        v.clip.told = true
      }
    } else {
      book.hold(this.heardIn(talk), v.n, v.sum, v.heard, v.name, v.clip?.id)
      v.held = true
    }
  }

  /** A phrase just heard as a voice: a better sample of it than the one kept, when it's more typical of the voice, or longer. */
  private sampled(v: Voice, now: Heard | undefined) {
    if (!now?.sound || !this.o.samples || !this.o.book || v.as) return
    const worth = now.score * Math.min(1, now.seconds / CLIP_SECONDS)
    // Only one clearly better: each one kept is a file written.
    if (v.clip && worth < v.clip.worth * 1.1) return
    const wav = clipOf(now.sound)
    if (wav) v.clip = { worth, wav }
  }

  /**
   * Two voices in a conversation are one person, said by hand: `from` is `into` from now on, and
   * so is everything heard in either of their sounds. `into` keeps its name; without one it takes
   * `from`'s. False when either isn't a voice in the conversation.
   */
  combine(conversation: string, from: number, into: number): boolean {
    const talk = this.talks.get(conversation)
    const a = talk?.voices.find((v) => v.n === from && v.n > 0)
    const b = talk?.voices.find((v) => v.n === into && v.n > 0)
    if (!talk || !a || !b) return false
    const keep = this.person(talk, b)
    const drop = this.person(talk, a)
    if (keep === drop) return true
    if (drop.name && !keep.name) {
      keep.name = drop.name
      keep.taught = drop.taught
      keep.guessed = drop.guessed
      keep.recalled = drop.recalled
    } else this.untaught(talk, drop)
    drop.name = undefined
    drop.taught = undefined
    drop.guessed = undefined
    drop.recalled = undefined
    // Whatever was the same as the one that went is the same as the one that stays.
    for (const v of talk.voices) if (v === drop || v.as === drop.n) v.as = keep.n
    talk.at = this.o.now()
    this.settle(talk, drop)
    this.settle(talk, keep)
    return true
  }

  /**
   * Names a voice in a conversation, and teaches the name what it sounds like, so it's known in
   * later meetings too. A name it was given before is taken back. False when there's no such voice.
   *
   * `guessed`: the name was worked out from what was said, not given by a person. It's remembered
   * as a name nobody has checked; it never replaces a name a person gave or the voice's own from
   * another meeting; and where that name is already someone's remembered voice, it's only taught
   * when the two sound like one person (or a wrong guess would spoil what's remembered of them).
   */
  name(conversation: string, n: number, name: string, guessed = false): boolean {
    const talk = this.talks.get(conversation)
    const found = talk?.voices.find((x) => x.n === n)
    const v = found && talk ? this.person(talk, found) : undefined
    const clean = cleanName(name)
    const book = this.o.book
    if (!talk || !v || !clean) return false
    if (v.name?.toLowerCase() === clean.toLowerCase()) {
      // Said by a person now: it's no longer only worked out.
      if (!guessed && (v.guessed || book?.unchecked(clean))) {
        v.guessed = undefined
        if (v.taught) book?.check(clean, talk.by)
        else this.teach(talk, v)
      }
      // Its own name, said by a person: theirs, even where it was only what the meeting called it.
      else if (!guessed && !v.taught) this.teach(talk, v)
      this.settle(talk, v)
      return true
    }
    if (guessed) {
      if (v.name && !v.guessed) return true
      this.untaught(talk, v)
      v.name = clean
      v.guessed = true
      v.recalled = undefined
      this.teach(talk, v)
      this.settle(talk, v)
      return true
    }
    // Known from another meeting by a name nobody ever checked, and it was wrong: all that's
    // remembered under it is this voice (it was recognised by it), so all of it goes to the right name.
    if (v.recalled && v.name && v.taught && book?.unchecked(v.name) && book.rename(v.name, clean, talk.by)) {
      v.name = clean
      v.recalled = undefined
      return true
    }
    this.untaught(talk, v)
    v.name = clean
    v.guessed = undefined
    v.recalled = undefined
    this.teach(talk, v)
    this.settle(talk, v)
    return true
  }

  /** Where a conversation's voices are heard, for what's remembered of them. */
  private heardIn(talk: Talk) {
    return { source: talk.source, ...(talk.by ? { by: talk.by } : {}), ...(talk.byId ? { byId: talk.byId } : {}) }
  }

  private untaught(talk: Talk, v: Voice) {
    if (v.name && v.taught) this.o.book?.unlearn(v.name, v.taught.sum, v.taught.heard, this.heardIn(talk), v.clip?.id, v.n)
    v.taught = undefined
    if (v.clip) v.clip.told = undefined
  }

  /** All of a named voice so far goes to its name. */
  private teach(talk: Talk, v: Voice) {
    const book = this.o.book
    if (!v.name || !book) return
    if (v.guessed) {
      if (this.o.remember === 'named') return
      // Already someone's remembered voice, and this one doesn't sound like them: the guess isn't taught.
      const alike = book.alike(v.name, v.sum)
      if (alike !== null && alike < this.o.same) return
    }
    const dims = book.alike(v.name, v.sum)
    book.learn(v.name, v.sum, v.heard, v.guessed ? 'guess' : v.recalled ? 'more' : 'hand', this.heardIn(talk), v.n ? { n: v.n, ...(v.clip?.id ? { clip: v.clip.id } : {}) } : undefined)
    // (Not when the name is someone's whose voiceprints are another kind: nothing was learned.)
    if (dims === null && book.alike(v.name, v.sum) === null) return
    v.taught = { sum: Float32Array.from(v.sum), heard: v.heard }
    if (v.clip?.id) v.clip.told = true
    v.held = undefined
  }

  /** A voice sure enough to count, and not yet anyone: maybe someone known from another meeting. */
  private recognise(talk: Talk, v: Voice) {
    const book = this.o.book
    // (Not one that's another voice by hand: its name is that voice's.)
    if (!book || v.name || !v.n || v.as) return
    const best = book.best(v.sum)
    if (!best || best.score < this.o.recall) return
    // Two voices in one meeting can't both be them: the likelier one already has the name.
    if (talk.voices.some((w) => w !== v && w.name && book.nameNow(w.name).toLowerCase() === best.name.toLowerCase())) return
    v.name = best.name
    v.recalled = true
    this.teach(talk, v)
  }

  /**
   * Which voice said a phrase (1, 2…), or null when it can't be known yet. `people`: how many
   * are in the conversation, when the app knows. `phrase`: the app's name for this phrase, so that
   * if its voice only becomes known later (someone new, once they're heard again), the app can be
   * told which phrase that was (see `placed`). `self`: how alike the phrase is to itself, when
   * it's long enough to say (see `selfAlike`). `by`: who's running the conversation, when the
   * server knows people by account (kept with what's remembered of its voices). `more`: their
   * account, and the phrase's sound, for a sample of the voice to be cut from.
   */
  place(conversation: string, print: Float32Array, seconds: number, people?: number | null, phrase?: string, self?: number | null, by?: string, more?: { byId?: string; sound?: Sound }): number | null {
    const now = this.o.now()
    this.forget(now)
    let talk = this.talks.get(conversation)
    if (!talk) {
      talk = { source: createHash('sha256').update(conversation).digest('base64url').slice(0, 10), at: now, voices: [], next: 1, people: null, merged: [], placed: [], selves: [] }
      this.talks.set(conversation, talk)
    }
    talk.at = now
    if (by) talk.by = by
    if (more?.byId) talk.byId = more.byId
    const sound = more?.sound
    if (typeof self === 'number' && Number.isFinite(self)) {
      talk.selves.push(self)
      if (talk.selves.length > SELVES) talk.selves.shift()
    }
    const bars = this.bars(talk, seconds)
    if (people !== undefined) talk.people = people && people > 0 ? Math.min(people, this.o.most) : null
    // Maybes not heard again for a while were someone passing, or a noise.
    talk.voices = talk.voices.filter((v) => v.n || now - v.at < MAYBE_MS)
    const p = unit(print)
    const fits = talk.voices.filter((v) => v.sum.length === p.length)
    const known = fits.filter((v) => v.n)
    const nearest = (among: Voice[]) => {
      let best: Voice | null = null
      let score = -Infinity
      for (const v of among) {
        const s = cosine(v.sum, p)
        if (s > score) {
          score = s
          best = v
        }
      }
      return { best, score }
    }
    const most = talk.people ?? this.o.most
    // Everyone's been heard: it's one of them. (Two voices that are one person by hand count once.)
    if (known.filter((v) => !v.as).length >= most) {
      talk.voices = talk.voices.filter((v) => v.n)
      const { best, score } = nearest(known)
      if (!best) return null
      // Only a phrase that sounds like them shapes what they sound like.
      return score >= bars.threshold ? this.join(talk, best, p, now, phrase, bars.same, { score, seconds, sound }) : this.person(talk, best).n
    }
    // Whichever voice, or maybe, it's most like takes it, when it's like enough. (Once, a voice
    // already known came first: someone new who sounded a little like them went to them, and
    // the voice grew to sound like everyone.)
    const { best, score } = nearest(fits)
    if (best && score >= bars.threshold) return this.join(talk, best, p, now, phrase, bars.same, { score, seconds, sound })
    // Too short to be sure it's someone new: the nearest voice already known, left as it was.
    if (seconds < this.o.shortest) {
      const near = nearest(known).best
      return near ? this.person(talk, near).n : null
    }
    // Maybe someone new: a voice once heard again.
    const maybe: Voice = { n: 0, sum: Float32Array.from(p), heard: 1, at: now, phrases: phrase ? [phrase] : [] }
    // (Its first phrase is all there is of it: as typical as a phrase only just alike enough.)
    this.sampled(maybe, { score: bars.threshold, seconds, sound })
    talk.voices.push(maybe)
    const maybes = talk.voices.filter((v) => !v.n)
    if (maybes.length > MAYBES) talk.voices.splice(talk.voices.indexOf(maybes[0]), 1)
    return null
  }

  /** Voices found to be one person since last asked, as [the later one, the one it went into]. */
  merged(conversation: string): [number, number][] {
    const talk = this.talks.get(conversation)
    if (!talk?.merged.length) return []
    const out = talk.merged
    talk.merged = []
    return out
  }

  /**
   * Earlier phrases whose voice has become known since last asked, as [the phrase, its voice]: the
   * first words of someone new, heard before they'd been heard again.
   */
  placed(conversation: string): [string, number][] {
    const talk = this.talks.get(conversation)
    if (!talk?.placed.length) return []
    const out = talk.placed
    talk.placed = []
    return out
  }

  private join(talk: Talk, v: Voice, p: Float32Array, now: number, phrase: string | undefined, same: number, heard?: Heard): number | null {
    for (let i = 0; i < p.length; i++) v.sum[i] += p[i]
    v.heard++
    v.at = now
    this.sampled(v, heard)
    // Someone known: this phrase is more of what they sound like.
    if (v.name && v.taught && this.o.book) {
      this.o.book.learn(v.name, p, 1, 'more', this.heardIn(talk))
      for (let i = 0; i < p.length; i++) v.taught.sum[i] += p[i]
      v.taught.heard++
    }
    if (!v.n) {
      if (v.heard < this.o.heardTimes) {
        if (phrase) v.phrases?.push(phrase)
        return null
      }
      v.n = talk.next++
      // What was heard of them before they counted was theirs too.
      for (const said of v.phrases ?? []) talk.placed.push([said, v.n])
      v.phrases = undefined
    }
    this.recognise(talk, v)
    // Grown like another voice: they were one person all along, and the earlier number stays.
    let into = v
    for (const w of [...talk.voices]) {
      // (One that's another voice by hand stays as it is: it's that person already, in another of their sounds.)
      if (w === into || !w.n || w.as || into.as || !talk.voices.includes(w) || w.sum.length !== into.sum.length || cosine(w.sum, into.sum) < same) continue
      const [keep, drop] = w.n < into.n ? [w, into] : [into, w]
      // One person under two names: the earlier voice's name stays, and what the other taught is taken back.
      if (drop.name && !keep.name) {
        keep.name = drop.name
        keep.taught = drop.taught
        keep.guessed = drop.guessed
        keep.recalled = drop.recalled
      } else this.untaught(talk, drop)
      for (let i = 0; i < keep.sum.length; i++) keep.sum[i] += drop.sum[i]
      keep.heard += drop.heard
      keep.at = now
      // The better sample of the two is the one person's.
      if (drop.clip && (!keep.clip || drop.clip.worth > keep.clip.worth)) keep.clip = { ...drop.clip, told: undefined }
      if (drop.held) this.o.book?.release(talk.source, drop.n)
      talk.voices.splice(talk.voices.indexOf(drop), 1)
      talk.merged.push([drop.n, keep.n])
      for (const x of talk.voices) if (x.as === drop.n) x.as = keep.n
      into = keep
    }
    this.settle(talk, into)
    return this.person(talk, into).n
  }

  private forget(now: number) {
    for (const [k, t] of this.talks) {
      if (now - t.at > this.o.forgetMs) this.talks.delete(k)
      // A maybe that waited too long won't count: its sound needn't be kept in mind.
      else if (now - t.at > MAYBE_MS) for (const v of t.voices) if (!v.n) v.clip = undefined
    }
    // The longest quiet go first.
    while (this.talks.size >= this.o.conversations) {
      let oldest: string | undefined
      let at = Infinity
      for (const [k, t] of this.talks)
        if (t.at < at) {
          at = t.at
          oldest = k
        }
      if (oldest === undefined) break
      this.talks.delete(oldest)
    }
  }
}
