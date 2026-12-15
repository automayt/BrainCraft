/**
 * MeetingNotes from a recording: a meeting's audio (or a video of it) is read in the browser,
 * cut into phrases at its pauses, and each phrase goes to the server's speech to text like a
 * phrase heard through the microphone, voices and all. It goes only as fast as the notes keep up.
 */

import { type Ear, type Heard, type Hearing } from './speech'
import { RATE, wav } from './phrases'
import { framed, type Framed } from './soundFile'

/** A stretch of speech in a recording, in samples. */
export interface Span {
  start: number
  end: number
}

export interface SplitOptions {
  /** A pause this long (seconds) ends a phrase. */
  pause?: number
  /** Phrases shorter than this (seconds of speech) are noise. */
  shortest?: number
  /** A phrase longer than this (seconds) is cut at its quietest moment. */
  longest?: number
}

/** How loud a recording is, moment by moment (30 ms each), gathered as it's read. */
export class Levels {
  /** Samples in a moment. */
  readonly frame: number
  private level: Float32Array
  private n = 0
  private sum = 0
  private got = 0

  constructor(samples: number, rate = RATE) {
    this.frame = Math.round(rate * 0.03)
    this.level = new Float32Array(Math.floor(samples / this.frame))
  }

  push(samples: Float32Array) {
    for (let k = 0; k < samples.length && this.n < this.level.length; k++) {
      this.sum += samples[k] * samples[k]
      if (++this.got === this.frame) {
        this.level[this.n++] = Math.sqrt(this.sum / this.frame)
        this.sum = 0
        this.got = 0
      }
    }
  }

  done(): Float32Array {
    return this.level.subarray(0, this.n)
  }
}

/**
 * Where the speech is in a recording: stretches louder than the room, split at pauses, each with
 * a little lead-in and tail so no word is clipped.
 */
export function splitPhrases(samples: Float32Array, rate = RATE, o: SplitOptions = {}): Span[] {
  const levels = new Levels(samples.length, rate)
  levels.push(samples)
  return splitLevels(levels.done(), samples.length, rate, o)
}

/** The same, from how loud each moment of it is (`length`: its samples in all). */
export function splitLevels(level: Float32Array, length: number, rate = RATE, o: SplitOptions = {}): Span[] {
  const frame = Math.round(rate * 0.03)
  const frames = level.length
  if (!frames) return []
  // The room's own noise, and how loud speech gets: speech is well above the one, by the other.
  const sorted = Float32Array.from(level).sort()
  const floor = sorted[Math.floor(frames * 0.15)]
  const loud = sorted[Math.floor(frames * 0.95)]
  const gate = Math.max(0.004, floor + (loud - floor) * 0.12, floor * 2)
  // A breath mid-sentence isn't the end of it: phrases cut too short lose their sense (and names).
  const pauseFrames = Math.round((o.pause ?? 0.8) / 0.03)
  const shortest = Math.round((o.shortest ?? 0.3) / 0.03)
  const longest = Math.round((o.longest ?? 25) / 0.03)
  const pad = Math.round(0.25 / 0.03)
  const spans: [number, number][] = []
  let start = -1
  let quiet = 0
  let voiced = 0
  for (let f = 0; f <= frames; f++) {
    const on = f < frames && level[f] >= gate
    if (on) {
      if (start < 0) {
        start = f
        voiced = 0
      }
      voiced++
      quiet = 0
    } else if (start >= 0 && (++quiet >= pauseFrames || f === frames)) {
      const end = f - quiet + 1
      if (voiced >= shortest) spans.push([start, end])
      start = -1
    }
  }
  // Long ones cut where it's quietest, past their first two thirds of the longest.
  const out: Span[] = []
  for (let [a, b] of spans) {
    while (b - a > longest) {
      let cut = a + Math.round(longest * 0.66)
      for (let f = cut; f < a + longest; f++) if (level[f] < level[cut]) cut = f
      out.push({ start: a, end: cut })
      a = cut
    }
    out.push({ start: a, end: b })
  }
  return out.map((s) => ({ start: Math.max(0, (s.start - pad) * frame), end: Math.min(length, (s.end + pad) * frame) }))
}

/** A recording's sound, one channel at 16 kHz, read a stretch at a time. */
export interface Sound {
  /** Samples in all. */
  length: number
  /** The samples from `start` to `end`. */
  read(start: number, end: number): Promise<Float32Array>
  /** Lets go of what it holds. */
  close(): void
}

/** Decoded sound as one channel. */
function mono(audio: AudioBuffer): Float32Array {
  if (audio.numberOfChannels === 1) return audio.getChannelData(0)
  const out = new Float32Array(audio.length)
  for (let c = 0; c < audio.numberOfChannels; c++) {
    const ch = audio.getChannelData(c)
    for (let k = 0; k < out.length; k++) out[k] += ch[k] / audio.numberOfChannels
  }
  return out
}

/** Turns a sound file's bytes into samples (the browser's own decoder, straight to 16 kHz). */
export type Decode = (bytes: ArrayBuffer) => Promise<Float32Array>

const browserDecode = (): Decode => {
  const ctx = new OfflineAudioContext(1, 1, RATE)
  return async (bytes) => mono(await ctx.decodeAudioData(bytes))
}

/** Longer than this (seconds), a recording is read a stretch at a time when its kind of file allows. */
const LONG = 20 * 60
/** How much is decoded at once (seconds). */
const STRETCH = 5 * 60

/**
 * A recording read a stretch at a time: each stretch is decoded when it's asked for, with a few
 * frames before it that are then dropped (so its own first ones are right), and only the last few
 * stretches are kept.
 */
export function stretches(f: Framed, decode: Decode, seconds = STRETCH): Sound {
  const each = Math.max(1, Math.round(seconds / f.frame))
  const at = (frame: number) => Math.round(frame * f.frame * RATE)
  const length = at(f.frames)
  const count = Math.ceil(f.frames / each)
  const kept = new Map<number, Promise<Float32Array>>()
  const decoded = (k: number) => {
    let got = kept.get(k)
    if (!got) {
      const a = k * each
      const z = Math.min(f.frames, a + each)
      const from = Math.max(0, a - f.lead)
      got = f
        .bytes(from, z)
        .then(decode)
        .then((all) => {
          // Exactly as long as its frames say, whatever the decoder made of its edges.
          const out = new Float32Array(at(z) - at(a))
          out.set(all.subarray(at(a) - at(from), at(a) - at(from) + out.length))
          return out
        })
      kept.set(k, got)
      got.catch(() => kept.delete(k))
    }
    return got
  }
  // It's read from start to end: the two stretches after the one asked for are begun with it, and
  // those behind it are let go.
  const stretch = (k: number) => {
    const got = decoded(k)
    for (let next = k + 1; next <= k + 2 && next < count; next++) decoded(next)
    for (const old of kept.keys()) if (old < k - 1 || old > k + 2) kept.delete(old)
    return got
  }
  return {
    length,
    async read(start, end) {
      const out = new Float32Array(Math.max(0, end - start))
      // The stretch `start` is in: their edges are whole samples, so not quite evenly apart, and
      // it's looked for from one before where an even spacing would put it.
      let k = Math.max(0, Math.floor(start / (each * f.frame * RATE)) - 1)
      while (at((k + 1) * each) <= start && (k + 1) * each < f.frames) k++
      for (; at(k * each) < end && k * each < f.frames; k++) {
        const s = await stretch(k)
        const base = at(k * each)
        const a = Math.max(start, base)
        const z = Math.min(end, base + s.length)
        if (z > a) out.set(s.subarray(a - base, z - base), a - start)
      }
      return out
    },
    close: () => kept.clear(),
  }
}

/** A recording too long to read in one piece, whose sound can't be read a stretch at a time. */
export class TooLongError extends Error {
  constructor() {
    super('it’s too long for this browser to read in one piece, and its sound isn’t of a kind that’s read a stretch at a time (AAC in an m4a or mp4, mp3 and wav are)')
    this.name = 'TooLongError'
  }
}

/** Opens a recording's sound: a long one a stretch at a time, a short one whole. Throws when the browser can't read it. */
export async function openRecording(file: Blob, decode: Decode = browserDecode()): Promise<Sound> {
  const f = await framed(file).catch(() => null)
  const long = f ? f.frames * f.frame > LONG : file.size > 100 * 2 ** 20
  if (f && long) {
    const sound = stretches(f, decode)
    // Believed once its first stretch decodes: otherwise it's read whole, as before.
    const first = await sound.read(0, Math.min(sound.length, RATE)).catch(() => null)
    if (first) return sound
  }
  let samples: Float32Array | null
  try {
    // More than this in memory at once is refused outright, or ends the tab.
    if (file.size > 1.5 * 2 ** 30) throw new TooLongError()
    samples = (await decode(await file.arrayBuffer())).slice()
  } catch (err) {
    throw long ? new TooLongError() : err
  }
  return {
    length: samples.length,
    read: async (start, end) => samples!.subarray(start, end),
    close: () => (samples = null),
  }
}

/** How loud a recording is all the way through, read a minute at a time. */
export async function levelsOf(sound: Sound, o: { reading?(part: number): void; stopped?(): boolean } = {}): Promise<Float32Array> {
  const levels = new Levels(sound.length)
  for (let at = 0; at < sound.length && !o.stopped?.(); at += RATE * 60) {
    levels.push(await sound.read(at, Math.min(sound.length, at + RATE * 60)))
    o.reading?.(Math.min(1, (at + RATE * 60) / sound.length))
  }
  return levels.done()
}

export interface FileEarOptions {
  transcribe(audio: Blob): Promise<Heard>
  /** How far through it is, in ms of the recording. */
  progress?(done: number, length: number): void
  /** How much of it has been looked through for where the speech is (0 to 1), before any is heard. */
  reading?(part: number): void
  /** True once nobody wants it any more, while it's still being looked through. */
  stopped?(): boolean
  /** Stands in for the browser's decoder (tests have none). */
  decode?: Decode
  /** True while more is waiting for the assistant than it should take at once: reading waits. */
  backlog?(): boolean
  /** It's all been heard. */
  ended?(): void
}

const sleep = (ms: number) => new Promise<void>((ok) => setTimeout(ok, ms))

/**
 * Asks, and asks again when that fails (twice more, a little longer apart each time): a
 * recording is long, and one answer that didn't come shouldn't end the reading of it. Throws the
 * last failure. `stopped`: nobody's waiting any more, so it isn't asked again.
 */
export async function askAgain<T>(ask: () => Promise<T>, o: { tries?: number; waitMs?: number; stopped?: () => boolean; sleep?: (ms: number) => Promise<void> } = {}): Promise<T> {
  const tries = o.tries ?? 3
  for (let k = 1; ; k++) {
    try {
      return await ask()
    } catch (err) {
      if (k >= tries || o.stopped?.()) throw err
      await (o.sleep ?? sleep)((o.waitMs ?? 1500) * k)
      if (o.stopped?.()) throw err
    }
  }
}

/** Hears a recording, phrase by phrase, as if it were being said now (each line with when it was said in it). */
export async function fileEar(file: Blob, o: FileEarOptions, on: Hearing): Promise<Ear> {
  on.state?.('transcribing')
  const sound = await openRecording(file, o.decode)
  const spans = splitLevels(await levelsOf(sound, o), sound.length)
  // Stopped while it was being looked through: nothing is begun, and nothing more is said of it.
  if (o.stopped?.()) {
    sound.close()
    return { kind: 'file', stop: async () => {}, mute() {} }
  }
  const length = Math.round((sound.length / RATE) * 1000)
  let stopped = false
  let paused = false
  // What's said holds the turn until a stretch has gathered (or the reading waits for the notes).
  on.holding?.(true)
  o.progress?.(0, length)
  const run = (async () => {
    // Two phrases are with the server at a time; they're heard in order.
    const ahead: Promise<Heard | null>[] = []
    const ask = (s: Span) =>
      sound
        .read(s.start, s.end)
        .then((samples) => {
          const phrase = wav(samples)
          return askAgain(() => o.transcribe(phrase), { stopped: () => stopped })
        })
        .catch((err: Error) => {
          if (!stopped) on.error(err.message)
          stopped = true
          return null
        })
    let next = 0
    for (let k = 0; k < spans.length && !stopped; k++) {
      while (next < spans.length && next < k + 2) ahead.push(ask(spans[next++]))
      const heard = await ahead.shift()!
      if (stopped || !heard) break
      if (heard.merged?.length) on.merged?.(heard.merged)
      if (heard.voice !== undefined && heard.name) on.named?.(heard.voice, heard.name)
      if (heard.was?.length) on.placed?.(heard.was)
      if (/[\p{L}\p{N}]/u.test(heard.text)) on.final(heard.text.trim(), heard.voice, Math.round((spans[k].start / RATE) * 1000), heard.unclear, undefined, undefined, heard.phrase)
      o.progress?.(Math.round((spans[k].end / RATE) * 1000), length)
      while (!stopped && (paused || o.backlog?.())) await sleep(300)
    }
    sound.close()
    on.holding?.(false)
    on.state?.('listening')
    if (!stopped) {
      o.progress?.(length, length)
      o.ended?.()
    }
  })()
  return {
    kind: 'file',
    stop() {
      stopped = true
      return run
    },
    mute(quiet) {
      paused = quiet
    },
  }
}
