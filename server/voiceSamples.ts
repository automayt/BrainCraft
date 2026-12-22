/**
 * What a voice sounded like, to listen to: a few seconds of one phrase, kept for each voice from
 * each meeting it was heard in. A name is easy to put to a voice once it's been heard again, and
 * "Voice 4" on its own says nothing of who that was.
 *
 * A sample is cut from the phrase most typical of the voice (see `Voices`), and kept as a small
 * sound file in a folder beside the remembered voices. What's remembered points at its samples by
 * their names (see voiceBook.ts), and deletes each one once nothing points at it any more.
 */

import { mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs'
import { randomBytes } from 'node:crypto'
import { join } from 'node:path'

/** How long a sample is, at most (seconds): enough to know a voice by, and little of what was said. */
export const CLIP_SECONDS = 6
/** Sound kept at more than this many samples a second is thinned to it: speech needs no more. */
const CLIP_RATE = 16_000
/** The name a sample is kept by. */
export const CLIP_ID = /^[\w-]{8,32}$/

/** Some sound: samples from -1 to 1, and how many there are to a second. */
export interface Sound {
  samples: Float32Array
  rate: number
}

/**
 * A sample of a phrase, as a sound file (WAV: 16-bit, one channel): its `seconds` with the most
 * speech in them, made loud enough to hear, with the ends eased so it doesn't click. Null when
 * there's no sound to speak of.
 */
export function clipOf(sound: Sound, seconds = CLIP_SECONDS): Buffer | null {
  let { samples, rate } = sound
  if (!(rate >= 4000 && rate <= 192_000) || samples.length < rate / 4) return null
  // Thinned to what speech needs: each kept sample is the middle of those it stands for.
  const step = Math.floor(rate / CLIP_RATE)
  if (step > 1) {
    const thin = new Float32Array(Math.floor(samples.length / step))
    for (let k = 0; k < thin.length; k++) {
      let s = 0
      for (let j = 0; j < step; j++) s += samples[k * step + j]
      thin[k] = s / step
    }
    samples = thin
    rate = rate / step
  }
  const want = Math.round(seconds * rate)
  let from = 0
  if (samples.length > want) {
    // The stretch with the most sound in it: more of the voice, less of its pauses.
    const hop = Math.max(1, Math.round(rate / 4))
    let sum = 0
    for (let k = 0; k < want; k++) sum += samples[k] * samples[k]
    let best = sum
    for (let at = hop; at + want <= samples.length; at += hop) {
      for (let k = at - hop; k < at; k++) sum -= samples[k] * samples[k]
      for (let k = at + want - hop; k < at + want; k++) sum += samples[k] * samples[k]
      if (sum > best * 1.02) {
        best = sum
        from = at
      }
    }
  }
  const part = samples.subarray(from, Math.min(samples.length, from + want))
  let peak = 0
  for (const x of part) if (Math.abs(x) > peak) peak = Math.abs(x)
  if (!(peak > 0.001)) return null
  // Loud enough to hear, but a quiet room's hiss isn't made into a roar.
  const gain = Math.min(8, 0.89 / peak)
  const ease = Math.min(part.length >> 1, Math.round(rate * 0.02))
  const out = Buffer.alloc(44 + part.length * 2)
  out.write('RIFF', 0, 'ascii')
  out.writeUInt32LE(36 + part.length * 2, 4)
  out.write('WAVE', 8, 'ascii')
  out.write('fmt ', 12, 'ascii')
  out.writeUInt32LE(16, 16)
  out.writeUInt16LE(1, 20)
  out.writeUInt16LE(1, 22)
  out.writeUInt32LE(Math.round(rate), 24)
  out.writeUInt32LE(Math.round(rate) * 2, 28)
  out.writeUInt16LE(2, 32)
  out.writeUInt16LE(16, 34)
  out.write('data', 36, 'ascii')
  out.writeUInt32LE(part.length * 2, 40)
  for (let k = 0; k < part.length; k++) {
    const edge = Math.min(1, k / ease, (part.length - 1 - k) / ease)
    const x = Math.max(-1, Math.min(1, part[k] * gain * (ease ? edge : 1)))
    out.writeInt16LE(Math.round(x * 32767), 44 + k * 2)
  }
  return out
}

/** Where samples are kept. */
export interface SampleStore {
  /** Keeps a sample, and says the name it's kept by; null when it couldn't be kept. */
  put(wav: Buffer): string | null
  get(id: string): Buffer | null
  /** Deletes one. */
  drop(id: string): void
}

/** The biggest sample kept (bytes): six seconds are under a fifth of this. */
const CLIP_MOST = 1024 * 1024

/** Samples kept as files in a folder, each named by a name nobody could guess. */
export function sampleFolder(dir: string, log: (line: string) => void = () => {}): SampleStore {
  let said = false
  const fail = (what: string, err: unknown) => {
    // Said once: a folder that can't be written would otherwise say so at every phrase.
    if (!said) log(`voices: couldn't ${what} in ${dir} (${(err as Error).message}); voices are remembered without samples to listen to until it can.`)
    said = true
  }
  return {
    put(wav) {
      if (!wav.length || wav.length > CLIP_MOST) return null
      const id = randomBytes(12).toString('base64url')
      try {
        mkdirSync(dir, { recursive: true })
        writeFileSync(join(dir, `${id}.wav`), wav)
        return id
      } catch (err) {
        fail('keep a voice sample', err)
        return null
      }
    },
    get(id) {
      if (!CLIP_ID.test(id)) return null
      try {
        return readFileSync(join(dir, `${id}.wav`))
      } catch {
        return null
      }
    },
    drop(id) {
      if (!CLIP_ID.test(id)) return
      try {
        unlinkSync(join(dir, `${id}.wav`))
      } catch {
        // Gone already.
      }
    },
  }
}

/** Samples kept only while the server runs (for trying things out). */
export function sampleMemory(): SampleStore & { all: Map<string, Buffer> } {
  const all = new Map<string, Buffer>()
  let n = 0
  return {
    all,
    put(wav) {
      if (!wav.length) return null
      const id = `sample-${String(++n).padStart(3, '0')}`
      all.set(id, wav)
      return id
    },
    get: (id) => all.get(id) ?? null,
    drop: (id) => void all.delete(id),
  }
}
