import type { IncomingMessage } from 'node:http'
import { describe, expect, it } from 'vitest'
import { AiGate } from './aiProxy'
import { req, res } from './accounts/fakes'
import { type Embedder, VoiceBook, Voices, selfAlike, wavSamples } from './speakers'
import { Transcriber } from './transcribe'

/** An answer without which meeting the phrase was heard in (that's looked at in voiceSamples.test.ts). */
function heardAs<T extends object>(body: T): T {
  delete (body as { meeting?: unknown }).meeting
  return body
}

/** A 16-bit WAV of `seconds` of sound, as the app sends, with `channels` channels. */
function wav(seconds: number, rate = 16000, channels = 1, value = 0.25): Buffer {
  const frames = Math.round(seconds * rate)
  const data = Buffer.alloc(frames * 2 * channels)
  for (let k = 0; k < frames * channels; k++) data.writeInt16LE(Math.round(value * 32767), k * 2)
  const head = Buffer.alloc(44)
  head.write('RIFF', 0, 'ascii')
  head.writeUInt32LE(36 + data.length, 4)
  head.write('WAVE', 8, 'ascii')
  head.write('fmt ', 12, 'ascii')
  head.writeUInt32LE(16, 16)
  head.writeUInt16LE(1, 20)
  head.writeUInt16LE(channels, 22)
  head.writeUInt32LE(rate, 24)
  head.writeUInt32LE(rate * 2 * channels, 28)
  head.writeUInt16LE(2 * channels, 32)
  head.writeUInt16LE(16, 34)
  head.write('data', 36, 'ascii')
  head.writeUInt32LE(data.length, 40)
  return Buffer.concat([head, data])
}

/** A voiceprint near one of a few made-up voices: `who` picks the direction, `wobble` a little noise. */
function print(who: number, wobble = 0.1, dim = 32): Float32Array {
  const v = new Float32Array(dim)
  v[who] = 1
  for (let k = 0; k < dim; k++) v[k] += Math.sin(k * 7.3 + who * 3.1 + wobble * 50) * wobble
  return v
}

/** Two directions on a flat plane, for voices that are made to grow alike. */
const at = (x: number, y: number) => Float32Array.from([x, y, 0, 0])

function random(seed: number) {
  let s = seed >>> 0 || 1
  return () => {
    s ^= s << 13
    s ^= s >>> 17
    s ^= s << 5
    return ((s >>> 0) % 1_000_000) / 1_000_000
  }
}

function gauss(r: () => number) {
  return Math.sqrt(-2 * Math.log(r() || 1e-9)) * Math.cos(2 * Math.PI * r())
}

/** A made-up person: a direction of their own in voiceprint space. */
function person(seed: number, dim = 64): Float32Array {
  const r = random(seed * 7919)
  return Float32Array.from({ length: dim }, () => gauss(r))
}

/**
 * What every voiceprint from a real speaker model leans towards. Measured on recordings of 26
 * people, as they were and through a call's sound: two different people's phrases are about 0.5
 * alike, and two of the same person's about 0.78. These made-up phrases are the same: half the
 * lean, a little over a quarter the person, the rest noise.
 */
const LEAN = person(999)

/** One phrase of theirs, as a real speaker model hears it. */
function phrase(of: Float32Array, r: () => number): Float32Array {
  const u = (v: Float32Array) => v.map((x) => x / Math.hypot(...v))
  const [lean, me] = [u(LEAN), u(of)]
  const noise = u(Float32Array.from(of, () => gauss(r)))
  return lean.map((x, k) => Math.sqrt(0.5) * x + Math.sqrt(0.28) * me[k] + Math.sqrt(0.22) * noise[k])
}

/**
 * A meeting played through: who said each phrase, which voice each was put to, and voices found to
 * be one person. `people`: how many the app says there are.
 */
function meeting(v: Voices, talk: string, voices: Float32Array[], phrases: number, r: () => number, people?: number) {
  const heard: (number | null)[] = []
  const said: number[] = []
  const merged: [number, number][] = []
  // Taking turns of one to three phrases, each a few seconds long.
  for (let turn = 0, last = -1; heard.length < phrases; turn++) {
    let who = Math.floor(r() * voices.length)
    if (who === last) who = (who + 1) % voices.length
    last = who
    for (let k = 1 + Math.floor(r() * 3); k > 0; k--) {
      said.push(who)
      heard.push(v.place(talk, phrase(voices[who], r), 1.5 + r() * 4.5, people))
      merged.push(...v.merged(talk))
    }
  }
  return tally(heard, said, merged)
}

/** How a meeting came out: voices, people told apart, phrases put to the right one and phrases put to anyone. */
function tally(heard: (number | null)[], said: number[], merged: [number, number][]) {
  const into = new Map(merged)
  const final = (x: number): number => (into.has(x) ? final(into.get(x)!) : x)
  const by = new Map<number, Map<number, number>>()
  heard.forEach((v, k) => {
    if (v === null) return
    const c = by.get(final(v)) ?? new Map<number, number>()
    c.set(said[k], (c.get(said[k]) ?? 0) + 1)
    by.set(final(v), c)
  })
  // Each voice is whoever said most of it.
  const owner = new Map([...by].map(([n, c]) => [n, [...c].sort((a, b) => b[1] - a[1])[0][0]]))
  const placed = heard.filter((v) => v !== null).length
  const right = heard.filter((v, k) => v !== null && owner.get(final(v)) === said[k]).length
  return { voices: by.size, people: new Set(owner.values()).size, right: right / Math.max(1, placed), placed: placed / heard.length }
}

describe('reading the app’s recordings', () => {
  it('takes the samples and their rate', () => {
    const s = wavSamples(wav(0.5))!
    expect(s.rate).toBe(16000)
    expect(s.samples).toHaveLength(8000)
    expect(s.samples[0]).toBeCloseTo(0.25, 3)
  })

  it('takes the first channel of a stereo one', () => {
    expect(wavSamples(wav(0.25, 8000, 2))!.samples).toHaveLength(2000)
  })

  it('says no to what isn’t a 16-bit WAV', () => {
    expect(wavSamples(Buffer.from('not a recording at all, just some words here and more'))).toBeNull()
    const eight = wav(0.1)
    eight.writeUInt16LE(8, 34)
    expect(wavSamples(eight)).toBeNull()
    expect(wavSamples(wav(0.1).subarray(0, 20))).toBeNull()
  })

  it('stops at the end of the file, whatever the header claims', () => {
    const cut = wav(1).subarray(0, 44 + 1000)
    expect(wavSamples(cut)!.samples).toHaveLength(500)
  })
})

describe('telling voices apart', () => {
  it('numbers voices in the order they’re first heard, once each is heard twice, and knows them again', () => {
    const v = new Voices()
    expect(v.place('m', print(0, 0.05), 3)).toBeNull()
    expect(v.place('m', print(0, 0.08), 3)).toBe(1)
    expect(v.place('m', print(1, 0.05), 3)).toBeNull()
    expect(v.place('m', print(1, 0.07), 3)).toBe(2)
    expect(v.place('m', print(0, 0.12), 2)).toBe(1)
    expect(v.place('m', print(2, 0.05), 2)).toBeNull()
    expect(v.place('m', print(1, 0.15), 4)).toBe(2)
    expect(v.place('m', print(2, 0.06), 2)).toBe(3)
  })

  it('says, once someone new counts as a voice, which earlier phrases were theirs', () => {
    const v = new Voices()
    // Two people taking turns: each one's first phrase is no one yet.
    expect(v.place('m', print(0, 0.05), 3, null, 'p1')).toBeNull()
    expect(v.place('m', print(1, 0.05), 3, null, 'p2')).toBeNull()
    expect(v.placed('m')).toEqual([])
    expect(v.place('m', print(0, 0.08), 3, null, 'p3')).toBe(1)
    expect(v.placed('m')).toEqual([['p1', 1]])
    // Said once.
    expect(v.placed('m')).toEqual([])
    expect(v.place('m', print(1, 0.07), 3, null, 'p4')).toBe(2)
    expect(v.placed('m')).toEqual([['p2', 2]])
    // Someone already a voice: nothing more to say.
    expect(v.place('m', print(0, 0.1), 3, null, 'p5')).toBe(1)
    expect(v.placed('m')).toEqual([])
    // Phrases the app gave no name to can't be pointed back at; nor another conversation's.
    expect(v.place('m', print(2, 0.05), 3)).toBeNull()
    expect(v.place('m', print(2, 0.06), 3, null, 'p7')).toBe(3)
    expect(v.placed('m')).toEqual([])
    expect(v.placed('elsewhere')).toEqual([])
  })

  it('names every phrase heard of them before they counted, when that takes more than two', () => {
    const v = new Voices({ heardTimes: 3 })
    expect(v.place('m', print(0, 0.05), 3, null, 'a')).toBeNull()
    expect(v.place('m', print(0, 0.06), 3, null, 'b')).toBeNull()
    expect(v.placed('m')).toEqual([])
    expect(v.place('m', print(0, 0.07), 3, null, 'c')).toBe(1)
    expect(v.placed('m')).toEqual([
      ['a', 1],
      ['b', 1],
    ])
  })

  it('keeps its settings when they’re given as nothing (an unset environment variable)', () => {
    // An undefined threshold once meant nothing was ever like enough: every phrase a new voice.
    const v = new Voices({ threshold: undefined, same: Number('not a number') })
    for (let k = 0; k < 6; k++) v.place('m', print(0, 0.05 + k * 0.01), 3)
    expect(v.place('m', print(0, 0.11), 3)).toBe(1)
  })

  it('hears two people as two voices, however much each phrase wobbles', () => {
    const t = meeting(new Voices(), 'm', [person(1), person(2)], 120, random(7))
    expect(t).toMatchObject({ voices: 2, people: 2 })
    // Most phrases are put to someone, and nearly all to the right one.
    expect(t.placed).toBeGreaterThan(0.85)
    expect(t.right).toBeGreaterThan(0.95)
  })

  it('tells the people on a call apart, though every voiceprint leans the same way', () => {
    // Two different people's phrases are about 0.5 alike. When half as alike was enough, the first
    // voice heard took everyone: the whole call was one person.
    const r = random(11)
    let apart = 0
    for (let m = 0; m < 10; m++) {
      const people = Array.from({ length: 2 + (m % 4) }, (_, k) => person(20 + m * 5 + k))
      const t = meeting(new Voices(), `call${m}`, people, 90, r)
      if (t.people === people.length) apart++
      expect(t.people).toBeGreaterThan(1)
      expect(t.voices).toBeLessThanOrEqual(people.length + 1)
      expect(t.right).toBeGreaterThan(0.85)
    }
    expect(apart).toBeGreaterThanOrEqual(8)
  })

  it('keeps one person one voice, call after call', () => {
    const v = new Voices()
    const r = random(5)
    const them = [person(40)]
    for (let m = 0; m < 4; m++) expect(meeting(v, `one${m}`, them, 40, r)).toMatchObject({ voices: 1, people: 1 })
  })

  it('won’t make a voice of one odd phrase', () => {
    const v = new Voices()
    v.place('m', print(0), 3)
    v.place('m', print(0, 0.12), 3)
    // A cough, or two people at once: heard once, never again.
    expect(v.place('m', print(9), 3)).toBeNull()
    for (let k = 0; k < 5; k++) expect(v.place('m', print(0, 0.05 + k * 0.02), 3)).toBe(1)
    v.place('m', print(1), 3)
    expect(v.place('m', print(1, 0.12), 3)).toBe(2)
  })

  it('puts a phrase too short to be sure of with the nearest voice, without starting one', () => {
    const v = new Voices()
    expect(v.place('m', print(0), 0.6)).toBeNull()
    expect(v.place('m', print(0), 2)).toBeNull()
    expect(v.place('m', print(0, 0.12), 2)).toBe(1)
    expect(v.place('m', print(0, 0.12), 0.6)).toBe(1)
    expect(v.place('m', print(3), 0.6)).toBe(1)
  })

  it('gives a phrase to whichever voice or maybe it’s most like', () => {
    const v = new Voices({ threshold: 0.6, same: 0.95 })
    for (let k = 0; k < 4; k++) v.place('m', at(1, 0), 3)
    // Someone new, heard once: a maybe.
    expect(v.place('m', at(0.5, 0.866), 3)).toBeNull()
    // Like enough to voice 1, but more like the maybe: theirs, and now a voice of its own.
    expect(v.place('m', at(0.6, 0.8), 3)).toBe(2)
  })

  it('puts together voices that turn out to be one person, and says so once, as [the later, the one it went into]', () => {
    const v = new Voices({ threshold: 0.9, same: 0.75 })
    // Each heard enough to be settled, and not alike enough to be one.
    v.place('m', at(1, 0), 3)
    for (let k = 0; k < 4; k++) expect(v.place('m', at(1, 0), 3)).toBe(1)
    v.place('m', at(0.7, 0.71), 3)
    for (let k = 0; k < 4; k++) expect(v.place('m', at(0.7, 0.71), 3)).toBe(2)
    expect(v.merged('m')).toEqual([])
    // Somewhere between the two, heard often: voice 2 was voice 1 all along.
    let merged: [number, number][] = []
    let last: number | null = null
    for (let k = 0; k < 6 && !merged.length; k++) {
      last = v.place('m', at(0.92, 0.38), 3)
      merged = v.merged('m')
    }
    expect(merged).toEqual([[2, 1]])
    expect(last).toBe(1)
    expect(v.place('m', at(0.7, 0.71), 3)).toBe(1)
    expect(v.merged('m')).toEqual([])
  })

  it('never has more voices than the people the app says are there', () => {
    const v = new Voices()
    for (const who of [0, 0, 1, 1]) v.place('m', print(who), 3, 2)
    // A third-sounding phrase, long and heard twice: still one of the two.
    expect([1, 2]).toContain(v.place('m', print(5), 3, 2))
    expect([1, 2]).toContain(v.place('m', print(5, 0.12), 3, 2))
    // Without that, it would have been a third voice.
    const free = new Voices()
    for (const who of [0, 0, 1, 1]) free.place('m', print(who), 3)
    free.place('m', print(5), 3)
    expect(free.place('m', print(5, 0.12), 3)).toBe(3)
  })

  it('keeps each conversation’s voices apart', () => {
    const v = new Voices()
    v.place('a', print(0), 3)
    v.place('a', print(0), 3)
    v.place('b', print(5), 3)
    expect(v.place('b', print(5), 3)).toBe(1)
    v.place('a', print(5), 3)
    expect(v.place('a', print(5), 3)).toBe(2)
  })

  it('stops making voices past the most, giving each phrase its nearest', () => {
    const v = new Voices({ most: 2 })
    for (const who of [0, 0, 1, 1]) v.place('m', print(who), 3)
    expect([1, 2]).toContain(v.place('m', print(2), 3))
    expect([1, 2]).toContain(v.place('m', print(3), 3))
  })

  it('forgets a conversation that’s gone quiet', () => {
    let now = 0
    const v = new Voices({ now: () => now, forgetMs: 1000 })
    v.place('m', print(0), 3)
    v.place('m', print(0), 3)
    now = 5000
    v.place('m', print(4), 3)
    expect(v.place('m', print(4), 3)).toBe(1)
  })

  it('keeps no more conversations than it should', () => {
    let now = 0
    const v = new Voices({ conversations: 3, now: () => now++ })
    for (const c of ['a', 'b', 'c', 'd']) {
      v.place(c, print(0), 3)
      v.place(c, print(0), 3)
    }
    // "a" was the quietest, so it went: its first voice now is a new one.
    v.place('a', print(7), 3)
    expect(v.place('a', print(7), 3)).toBe(1)
  })
})

describe('how alike is alike, fitted to a conversation’s sound', () => {
  /** Two people who sound `alike` to the speaker model (as everyone does through one microphone), each always the same. */
  const pair = (alike: number) => [Float32Array.from([1, 0, 0]), Float32Array.from([alike, Math.sqrt(1 - alike * alike), 0])]
  const close = (x: number, to: number) => expect(Math.abs(x - to)).toBeLessThan(0.006)

  it('measures a phrase against itself: its first three seconds and its last', () => {
    const heard: number[] = []
    // A model that hears the first half of a recording one way and the rest another.
    const embedder = (turn: number): Embedder => ({
      embed: (s) => {
        heard.push(s.length)
        return s[0] > 0 ? Float32Array.from([1, 0]) : Float32Array.from([Math.cos(turn), Math.sin(turn)])
      },
    })
    const phrase = (seconds: number) => Float32Array.from({ length: seconds * 16000 }, (_, k) => (k < seconds * 8000 ? 0.5 : -0.5))
    close(selfAlike(embedder(0.5), phrase(8), 16000)!, Math.cos(0.5))
    // Three seconds from each end, whatever the phrase's length.
    expect(heard).toEqual([48000, 48000])
    close(selfAlike(embedder(0), phrase(20), 16000)!, 1)
    // Too short to have two ends: nothing to say.
    expect(selfAlike(embedder(0.5), phrase(6), 16000)).toBeNull()
    expect(selfAlike(embedder(0.5), new Float32Array(1000), 16000)).toBeNull()
    // Nor when the model can't make anything of an end.
    expect(selfAlike({ embed: () => null }, phrase(8), 16000)).toBeNull()
  })

  it('tells apart people the settings alone would take for one, where everyone sounds alike', () => {
    const [a, b] = pair(0.8)
    // As it was: 0.8 alike is over the 0.72 a phrase needs, so the second person is the first.
    const plain = new Voices()
    plain.place('m', a, 8)
    expect(plain.place('m', a, 8)).toBe(1)
    expect(plain.place('m', b, 8)).toBe(1)
    expect(plain.barsOf('m')).toEqual({ threshold: 0.72, same: 0.87 })
    expect(plain.fitted()).toBeNull()
    // Fitted: a voice here is 0.76 alike to itself, so different people at 0.8 are far from one.
    const v = new Voices({ fit: true })
    v.place('m', a, 8, null, 'p1', 0.76)
    expect(v.place('m', a, 8, null, 'p2', 0.76)).toBe(1)
    expect(v.place('m', b, 8, null, 'p3', 0.76)).toBeNull()
    expect(v.place('m', b, 8, null, 'p4', 0.76)).toBe(2)
    expect(v.place('m', a, 8, null, 'p5', 0.76)).toBe(1)
    expect(v.placed('m')).toEqual([['p1', 1], ['p3', 2]])
    // (1 - 0.76) against the usual (1 - 0.52): the bars are half as far from 1.
    const bars = v.barsOf('m')!
    close(bars.threshold, 0.86)
    close(bars.same, 0.935)
    expect(v.merged('m')).toEqual([])
  })

  it('starts strict, before a conversation has shown what it sounds like', () => {
    const [a, b] = pair(0.8)
    const v = new Voices({ fit: true })
    // Nothing long enough to measure yet: two people at 0.8 still aren't one.
    v.place('m', a, 4)
    expect(v.place('m', a, 4)).toBe(1)
    expect(v.place('m', b, 4)).toBeNull()
    expect(v.place('m', b, 4)).toBe(2)
    close(v.barsOf('m')!.threshold, 1 - 0.28 * 0.55)
    // One or two measures aren't gone by yet either.
    v.place('m', a, 8, null, 'p', 0.3)
    v.place('m', a, 8, null, 'q', 0.3)
    close(v.barsOf('m')!.threshold, 1 - 0.28 * 0.55)
    v.place('m', a, 8, null, 'r', 0.3)
    expect(v.barsOf('m')!.threshold).toBeLessThan(0.7)
  })

  it('goes by the middle of what it has measured, so a phrase two people shared doesn’t move it', () => {
    const v = new Voices({ fit: true })
    const [a] = pair(0.8)
    // (Nor one of somebody holding a note.)
    for (const self of [0.76, 0.99, 0.1, 0.76, 0.05, 0.76, 0.97]) v.place('m', a, 8, null, undefined, self)
    close(v.barsOf('m')!.threshold, 0.86)
    // What isn't a number isn't a measure.
    v.place('m', a, 8, null, undefined, null)
    v.place('m', a, 8, null, undefined, Number.NaN)
    close(v.barsOf('m')!.threshold, 0.86)
    for (let k = 0; k < 3; k++) v.place('n', a, 8, null, undefined, Number.NaN)
    close(v.barsOf('n')!.threshold, 1 - 0.28 * 0.55)
  })

  it('goes no further than a little slacker than the settings, or a good deal stricter', () => {
    const [a] = pair(0.8)
    const noisy = new Voices({ fit: true })
    for (let k = 0; k < 5; k++) noisy.place('m', a, 8, null, undefined, 0.1)
    // (1 - 0.1) / (1 - 0.52) would be 1.9: held to 1.2.
    close(noisy.barsOf('m')!.threshold, 1 - 0.28 * 1.2)
    close(noisy.barsOf('m')!.same, 1 - 0.13 * 1.2)
    const clean = new Voices({ fit: true })
    for (let k = 0; k < 5; k++) clean.place('m', a, 8, null, undefined, 0.99)
    close(clean.barsOf('m')!.threshold, 1 - 0.28 * 0.3)
  })

  it('fits how alike two voices must grow to be one person, too', () => {
    const turn = (degrees: number) => Float32Array.from([Math.cos((degrees * Math.PI) / 180), Math.sin((degrees * Math.PI) / 180), 0])
    // Two people 0.8 alike, then the second heard once sounding nearer the first: the two voices are 0.854 alike.
    const hear = (v: Voices, self?: number) => {
      v.place('m', turn(0), 8, null, undefined, self)
      v.place('m', turn(0), 8, null, undefined, self)
      v.place('m', turn(36.87), 8, null, undefined, self)
      v.place('m', turn(36.87), 8, null, undefined, self)
      return v.place('m', turn(20), 8, null, undefined, self)
    }
    // With these bars as they stand, that's over 0.85: one person.
    const plain = new Voices({ threshold: 0.86, same: 0.85 })
    expect(hear(plain)).toBe(1)
    expect(plain.merged('m')).toEqual([[2, 1]])
    // Fitted to sound in which a voice is 0.76 alike to itself, the same setting asks for 0.925: still two people.
    const fitted = new Voices({ fit: true, same: 0.85 })
    expect(hear(fitted, 0.76)).toBe(2)
    expect(fitted.merged('m')).toEqual([])
  })

  it('asks less of a short phrase than of a long one, which gives the model more to go on', () => {
    // Someone `alike` to the first voice, and unlike the others tried here.
    const near = (k: number, alike: number) => {
      const v = new Float32Array(8)
      v[0] = alike
      v[k] = Math.sqrt(1 - alike * alike)
      return v
    }
    const one = near(1, 1)
    const heard = () => {
      const v = new Voices({ fit: true })
      // A voice 0.76 alike to itself: a phrase of ordinary length, six seconds, must be 0.86 alike.
      for (let k = 0; k < 3; k++) v.place('m', one, 6, null, undefined, 0.76)
      return v
    }
    // 0.83 alike: someone else over six seconds or twenty, the same voice over three.
    expect(heard().place('m', near(2, 0.83), 6)).toBeNull()
    expect(heard().place('m', near(2, 0.83), 20)).toBeNull()
    expect(heard().place('m', near(2, 0.83), 3)).toBe(1)
    // 0.875 alike: the same voice over six seconds, not over twenty.
    expect(heard().place('m', near(2, 0.875), 6)).toBe(1)
    expect(heard().place('m', near(2, 0.875), 20)).toBeNull()
    // Only so far either way: the shortest phrases still have to be 0.79 alike, and the longest 0.89.
    expect(heard().place('m', near(2, 0.78), 1.3)).toBeNull()
    expect(heard().place('m', near(2, 0.895), 60)).toBe(1)
    // Where nothing is fitted, a phrase's length changes nothing.
    const plain = new Voices({ threshold: 0.86 })
    plain.place('m', one, 6)
    plain.place('m', one, 6)
    expect(plain.place('m', near(2, 0.83), 3)).toBeNull()
    expect(plain.place('m', near(3, 0.875), 20)).toBe(1)
  })

  it('moves with what an admin sets', () => {
    const [a] = pair(0.8)
    const v = new Voices({ fit: true })
    for (let k = 0; k < 4; k++) v.place('m', a, 8, null, undefined, 0.76)
    v.use({ threshold: 0.8, same: 0.9 })
    close(v.barsOf('m')!.threshold, 0.9)
    close(v.barsOf('m')!.same, 0.95)
    // What an admin sees is what they set: the fitting is the conversation's.
    expect(v.settings()).toEqual({ threshold: 0.8, same: 0.9, recall: 0.9 })
  })

  it('starts the next conversation from how the last one sounded, and says what the settings came to', () => {
    const [a, b] = pair(0.8)
    const v = new Voices({ fit: true })
    expect(v.fitted()).toBeNull()
    // A few measures aren't enough to go by for the next conversation.
    for (let k = 0; k < 8; k++) v.place('one', a, 8, null, undefined, 0.808)
    expect(v.fitted()).toBeNull()
    v.place('one', a, 8, null, undefined, 0.808)
    expect(v.fitted()).toEqual({ threshold: 0.89, same: 0.95 })
    // The next conversation, before anything in it is long enough to measure.
    v.place('two', a, 4)
    close(v.barsOf('two')!.threshold, 0.888)
    // And its own sound once it has shown it: here, two people at 0.8 are told apart either way.
    for (let k = 0; k < 3; k++) v.place('two', a, 8, null, undefined, 0.76)
    close(v.barsOf('two')!.threshold, 0.86)
    expect(v.place('two', b, 8, null, undefined, 0.76)).toBeNull()
    expect(v.barsOf('nowhere')).toBeNull()
  })
})

describe('transcribing with voices', () => {
  const gate = new AiGate({ password: '', equal: (a, b) => a === b, visitor: () => '1.2.3.4', limit: 100 })
  const transcriber = (embed: Embedder['embed'], voices = new Voices()) => {
    const sent: string[] = []
    const t = new Transcriber({
      baseUrl: 'http://whisper.test/v1',
      model: 'whisper-1',
      gate,
      fetch: (async () => new Response(JSON.stringify({ text: ' hello ' }), { status: 200 })) as typeof fetch,
      voices: {
        embedder: {
          embed: (s, r) => {
            sent.push(`${s.length}@${r}`)
            return embed(s, r)
          },
        },
        voices,
        who: () => 'me',
      },
    })
    return { t, sent }
  }
  const post = async (t: Transcriber, path: string, body: Buffer) => {
    const r = res()
    const request = Object.assign(req('POST', { 'content-type': 'audio/wav', 'x-braincraft': '1' }), {
      [Symbol.asyncIterator]: async function* () {
        yield body
      },
      on(event: string, fn: (x?: unknown) => void) {
        if (event === 'data') fn(body)
        if (event === 'end') fn()
        return this
      },
    }) as unknown as IncomingMessage
    await t.handle(request, r, new URL(`http://localhost${path}`))
    return heardAs((await r.reply).body as { text?: string; voice?: number; merged?: [number, number][]; was?: [string, number][] })
  }

  it('says whose an earlier phrase was, by the name the app gave it', async () => {
    let who = 0
    const { t } = transcriber(() => print(who, 0.05))
    const say = (person: number, phrase: string) => {
      who = person
      return post(t, `/api/ai/transcribe?lang=en&voices=meeting7&phrase=${phrase}`, wav(2))
    }
    expect(await say(0, '1')).toEqual({ text: 'hello' })
    expect(await say(1, '2')).toEqual({ text: 'hello' })
    expect(await say(0, '3')).toEqual({ text: 'hello', voice: 1, was: [['1', 1]] })
    expect(await say(1, '4')).toEqual({ text: 'hello', voice: 2, was: [['2', 2]] })
    expect(await say(0, '5')).toEqual({ text: 'hello', voice: 1 })
    // A name that isn't one is no name: the phrase is still placed, and never pointed back at.
    expect(await say(2, 'not a name!')).toEqual({ text: 'hello' })
    expect(await say(2, '7')).toEqual({ text: 'hello', voice: 3 })
  })

  it('measures each phrase long enough against itself, and fits the conversation to it', async () => {
    const voices = new Voices({ fit: true })
    // A model for which a phrase's two ends are 0.76 alike (told apart here by their loudness).
    const { t, sent } = transcriber((s) => (s.length === 48000 ? (s[0] > 0.2 ? Float32Array.from([1, 0, 0]) : Float32Array.from([0.76, Math.sqrt(1 - 0.76 * 0.76), 0])) : print(0, 0.05)), voices)
    const phrase = (seconds: number) => {
      const w = wav(seconds)
      // Its second half quieter than its first.
      for (let k = Math.floor((seconds * 16000) / 2); k < seconds * 16000; k++) w.writeInt16LE(3000, 44 + k * 2)
      return w
    }
    await post(t, '/api/ai/transcribe?lang=en&voices=meeting9', phrase(3))
    // Too short to have two ends: only the phrase itself goes to the model.
    expect(sent).toEqual(['48000@16000'])
    expect(voices.barsOf('me meeting9')!.threshold).toBeCloseTo(1 - 0.28 * 0.55, 3)
    sent.length = 0
    for (let k = 0; k < 3; k++) await post(t, '/api/ai/transcribe?lang=en&voices=meeting9', phrase(8))
    // The phrase, then its first three seconds and its last.
    expect(sent).toEqual(Array.from({ length: 3 }, () => ['128000@16000', '48000@16000', '48000@16000']).flat())
    // (1 - 0.76) against the usual (1 - 0.52): the bars are half as far from 1.
    expect(voices.barsOf('me meeting9')!.threshold).toBeCloseTo(0.86, 2)
    expect(voices.barsOf('me meeting9')!.same).toBeCloseTo(0.935, 2)
  })

  it('says which voice, when the app asks', async () => {
    const { t, sent } = transcriber(() => print(0))
    // The first phrase is no one yet; heard again, it's a voice.
    expect(await post(t, '/api/ai/transcribe?lang=en&voices=meeting1', wav(2))).toEqual({ text: 'hello' })
    expect(await post(t, '/api/ai/transcribe?lang=en&voices=meeting1', wav(2))).toEqual({ text: 'hello', voice: 1 })
    expect(sent).toEqual(['32000@16000', '32000@16000'])
  })

  it('keeps to the number of people the app says are there', async () => {
    let who = 0
    const { t } = transcriber(() => print(who))
    const say = async (w: number) => {
      who = w
      return post(t, '/api/ai/transcribe?voices=meeting1&people=1', wav(2))
    }
    await say(0)
    expect((await say(0)).voice).toBe(1)
    expect((await say(4)).voice).toBe(1)
  })

  it('says when two voices were one person', async () => {
    let next: Float32Array = at(1, 0)
    const { t } = transcriber(() => next, new Voices({ threshold: 0.9, same: 0.75 }))
    const say = (p: Float32Array) => {
      next = p
      return post(t, '/api/ai/transcribe?voices=meeting1', wav(2))
    }
    for (let k = 0; k < 5; k++) await say(at(1, 0))
    for (let k = 0; k < 4; k++) await say(at(0.7, 0.71))
    expect((await say(at(0.7, 0.71))).voice).toBe(2)
    let reply: { voice?: number; merged?: [number, number][] } = {}
    for (let k = 0; k < 6 && !reply.merged; k++) reply = await say(at(0.92, 0.38))
    expect(reply).toEqual({ text: 'hello', voice: 1, merged: [[2, 1]] })
  })

  it('leaves voices out when the app doesn’t ask (talking alone, or a preview)', async () => {
    const { t, sent } = transcriber(() => print(0))
    expect(await post(t, '/api/ai/transcribe?lang=en', wav(2))).toEqual({ text: 'hello' })
    expect(sent).toEqual([])
  })

  it('still gives the words when the voice can’t be told', async () => {
    const { t } = transcriber(() => {
      throw new Error('model broke')
    })
    expect(await post(t, '/api/ai/transcribe?voices=meeting1', wav(2))).toEqual({ text: 'hello' })
  })

  it('ignores a conversation name that isn’t one', async () => {
    const { t, sent } = transcriber(() => print(0))
    await post(t, '/api/ai/transcribe?voices=../../x', wav(2))
    expect(sent).toEqual([])
  })
})

describe('voices remembered by name', () => {
  const gate = new AiGate({ password: '', equal: (a, b) => a === b, visitor: () => '1.2.3.4', limit: 1000 })
  const setup = (book = new VoiceBook()) => {
    let next = print(0)
    const voices = new Voices({ book })
    const t = new Transcriber({
      baseUrl: 'http://whisper.test/v1',
      model: 'whisper-1',
      gate,
      fetch: (async () => new Response(JSON.stringify({ text: 'hi' }), { status: 200 })) as typeof fetch,
      voices: { embedder: { embed: () => next }, voices, who: () => 'me', book },
    })
    const call = async (method: string, path: string, body?: Buffer) => {
      const r = res()
      const chunk = body ?? Buffer.alloc(0)
      const request = Object.assign(req(method, { 'content-type': body && body[0] === 0x52 ? 'audio/wav' : 'application/json', 'x-braincraft': '1' }), {
        on(event: string, fn: (x?: unknown) => void) {
          if (event === 'data' && chunk.length) fn(chunk)
          if (event === 'end') fn()
          return this
        },
      }) as unknown as IncomingMessage
      const url = new URL(`http://localhost${path}`)
      if (url.pathname === '/api/ai/voices') await t.voicesRoute(request, r, url)
      else await t.handle(request, r, url)
      const out = await r.reply
      return { status: out.status, body: out.body as Record<string, unknown> }
    }
    const say = async (meeting: string, who: number) => {
      next = print(who)
      return heardAs((await call('POST', `/api/ai/transcribe?voices=${meeting}`, wav(2))).body)
    }
    const name = (meeting: string, voice: number, as: string) => call('POST', `/api/ai/voices?voices=${meeting}`, Buffer.from(JSON.stringify({ voice, name: as })))
    return { book, voices, call, say, name }
  }

  it('knows a voice named in one meeting in the next', async () => {
    const { say, name, book } = setup()
    await say('meeting1', 3)
    expect((await say('meeting1', 3)).voice).toBe(1)
    expect((await name('meeting1', 1, 'Brian')).status).toBe(200)
    expect(book.list().map((v) => v.name)).toEqual(['Brian'])
    // Another day: once he's been heard enough to count, he's Brian.
    await say('meeting2', 3)
    expect(await say('meeting2', 3)).toEqual({ text: 'hi', voice: 1, name: 'Brian' })
    // Someone else isn't.
    await say('meeting2', 9)
    expect(await say('meeting2', 9)).toEqual({ text: 'hi', voice: 2 })
  })

  it('doesn’t name someone new after a person they only sound rather like', () => {
    // Different people's voices are about 0.6 alike, the same person's about 0.95: once, half as
    // alike was enough, and a stranger was taken for someone known.
    const book = new VoiceBook()
    const r = random(9)
    const brian = person(50)
    const known = new Voices({ book })
    for (let k = 0; k < 6; k++) known.place('before', phrase(brian, r), 3)
    known.name('before', 1, 'Brian')
    const v = new Voices({ book })
    for (let k = 0; k < 8; k++) v.place('now', phrase(person(51), r), 3)
    expect(v.nameOf('now', 1)).toBeNull()
    // Brian himself is.
    for (let k = 0; k < 8; k++) v.place('now', phrase(brian, r), 3)
    expect(v.nameOf('now', 2)).toBe('Brian')
  })

  it('takes a wrong name back when the voice is named again', async () => {
    const { say, name, book } = setup()
    await say('m1-abc', 3)
    await say('m1-abc', 3)
    await name('m1-abc', 1, 'Sam')
    await name('m1-abc', 1, 'Brian')
    expect(book.list().map((v) => v.name)).toEqual(['Brian'])
  })

  it('lists and forgets them', async () => {
    const { say, name, call } = setup()
    await say('meeting1', 3)
    await say('meeting1', 3)
    await name('meeting1', 1, 'Brian')
    expect((await call('GET', '/api/ai/voices')).body.voices).toEqual([expect.objectContaining({ name: 'Brian' })])
    expect((await call('DELETE', '/api/ai/voices?name=Brian')).status).toBe(200)
    expect((await call('GET', '/api/ai/voices')).body.voices).toEqual([])
    expect((await call('DELETE', '/api/ai/voices?name=Brian')).status).toBe(404)
  })

  it('takes a corrected name, and knows the voice by it in the next meeting', async () => {
    const { say, name, call } = setup()
    await say('meeting1', 3)
    await say('meeting1', 3)
    await name('meeting1', 1, 'Brain')
    expect((await call('PATCH', '/api/ai/voices?name=Brain', Buffer.from(JSON.stringify({ name: 'Brian' })))).status).toBe(200)
    expect((await call('GET', '/api/ai/voices')).body.voices).toEqual([expect.objectContaining({ name: 'Brian' })])
    await say('meeting2', 3)
    expect((await say('meeting2', 3)).name).toBe('Brian')
    expect((await call('PATCH', '/api/ai/voices?name=Nobody', Buffer.from(JSON.stringify({ name: 'X' })))).status).toBe(404)
    expect((await call('PATCH', '/api/ai/voices?name=Brian', Buffer.from('{}'))).status).toBe(400)
  })

  it('refuses a name for a voice that isn’t there, or no name', async () => {
    const { name, call } = setup()
    expect((await name('meeting1', 4, 'Sam')).status).toBe(404)
    expect((await call('POST', '/api/ai/voices?voices=meeting1', Buffer.from('{"voice":1}'))).status).toBe(400)
    expect((await call('POST', '/api/ai/voices?voices=../x', Buffer.from('{"voice":1,"name":"Sam"}'))).status).toBe(400)
  })

  it('keeps them in a file, and reads back only what makes sense', () => {
    let saved: unknown = null
    const a = new VoiceBook({ save: (list) => (saved = list) })
    a.learn('Brian', print(3), 4)
    a.flush()
    const file = saved as { voices: unknown[] }
    const b = new VoiceBook({ load: () => ({ ...file, voices: [...file.voices, { name: 'Bad', sum: ['x'] }, { nope: 1 }, { name: '', sum: [1] }, { name: 'Cut', parts: [{ id: 'm', heard: 2, sum: 'abc' }] }] }) })
    expect(b.list().map((v) => v.name)).toEqual(['Brian'])
    expect(b.best(print(3))!.name).toBe('Brian')
    expect(new VoiceBook({ load: () => 'not a list' }).list()).toEqual([])
  })

  it('doesn’t give one name to two voices in a meeting', () => {
    const book = new VoiceBook()
    book.learn('Brian', at(1, 0), 4)
    const v = new Voices({ book, threshold: 0.95, recall: 0.75 })
    v.place('m', at(1, 0), 2)
    expect(v.place('m', at(1, 0), 2)).toBe(1)
    // A second voice that also sounds rather like him (enough to recall him, not to be the same voice here).
    v.place('m', at(0.8, 0.6), 2)
    expect(v.place('m', at(0.8, 0.6), 2)).toBe(2)
    expect(v.nameOf('m', 1)).toBe('Brian')
    expect(v.nameOf('m', 2)).toBeNull()
  })

  /** Someone heard twice in a meeting, so they count as a voice: its number. */
  const heard = (v: Voices, meeting: string, sound: Float32Array) => {
    v.place(meeting, sound, 2)
    return v.place(meeting, sound, 2)!
  }
  const known = (book: VoiceBook) => book.list().map((x) => `${x.name} ${x.heard}${x.guessed ? ' (worked out)' : ''}`)

  it('knows a voice the assistant worked out in the next meeting too, as a name nobody has checked', () => {
    const book = new VoiceBook()
    const v = new Voices({ book })
    expect(v.name('m1', heard(v, 'm1', at(1, 0)), 'Sam', true)).toBe(true)
    expect(v.nameOf('m1', 1)).toBe('Sam')
    expect(known(book)).toEqual(['Sam 2 (worked out)'])
    // Another day: Sam from the start, with nothing to work out.
    expect(v.nameOf('m2', heard(v, 'm2', at(1, 0)))).toBe('Sam')
    // More of the voice is more of what's remembered, but doesn't make the name checked.
    v.place('m2', at(1, 0), 2)
    expect(known(book)).toEqual(['Sam 5 (worked out)'])
    // A person names the voice Sam: now it is.
    expect(v.name('m2', 1, 'Sam')).toBe(true)
    expect(known(book)).toEqual(['Sam 5'])
  })

  it('never puts a worked-out name in place of one a person gave, or the voice’s own from another meeting', () => {
    const book = new VoiceBook()
    const v = new Voices({ book })
    v.name('m1', heard(v, 'm1', at(1, 0)), 'Priya')
    expect(v.name('m1', 1, 'Sam', true)).toBe(true)
    expect(v.nameOf('m1', 1)).toBe('Priya')
    expect(known(book)).toEqual(['Priya 2'])
    // Known from another meeting: hers too.
    heard(v, 'm2', at(1, 0))
    v.name('m2', 1, 'Sam', true)
    expect(v.nameOf('m2', 1)).toBe('Priya')
    expect(known(book)).toEqual(['Priya 4'])
  })

  it('lets a better guess replace an earlier one, taking back what that taught', () => {
    const book = new VoiceBook()
    const v = new Voices({ book })
    v.name('m', heard(v, 'm', at(1, 0)), 'Sam', true)
    v.place('m', at(1, 0), 2)
    expect(known(book)).toEqual(['Sam 3 (worked out)'])
    v.name('m', 1, 'Priya', true)
    expect(v.nameOf('m', 1)).toBe('Priya')
    expect(known(book)).toEqual(['Priya 3 (worked out)'])
    // And a person's word replaces a guess for good.
    v.name('m', 1, 'Brian')
    v.name('m', 1, 'Sam', true)
    expect(v.nameOf('m', 1)).toBe('Brian')
    expect(known(book)).toEqual(['Brian 3'])
  })

  it('doesn’t teach a worked-out name to a remembered voice that sounds like someone else', () => {
    const book = new VoiceBook()
    book.learn('Sam', at(1, 0), 4)
    const v = new Voices({ book })
    // Not like Sam at all (0.6): called Sam for this meeting, but Sam's voice is left as it was.
    const other = heard(v, 'm1', at(0.6, 0.8))
    expect(v.nameOf('m1', other)).toBeNull()
    expect(v.name('m1', other, 'Sam', true)).toBe(true)
    expect(v.nameOf('m1', other)).toBe('Sam')
    v.place('m1', at(0.6, 0.8), 2)
    expect(known(book)).toEqual(['Sam 4'])
    expect(book.alike('Sam', at(1, 0))).toBeCloseTo(1)
    // Like enough to be the same person (0.87: under what recalls a name by itself, over what makes two voices one): taught, and Sam stays checked.
    const same = heard(v, 'm2', at(0.87, 0.493))
    expect(v.nameOf('m2', same)).toBeNull()
    v.name('m2', same, 'Sam', true)
    expect(known(book)).toEqual(['Sam 6'])
    // A person naming them is taken at their word, however unlike.
    v.name('m1', other, 'Sam')
    expect(known(book)).toEqual(['Sam 9'])
  })

  it('moves all that’s remembered under a wrong name nobody checked, once a person names the voice', () => {
    const book = new VoiceBook()
    const v = new Voices({ book })
    // Worked out wrongly in one meeting…
    v.name('m1', heard(v, 'm1', at(1, 0)), 'Sam', true)
    // …so she's "Sam" in the next, until someone says who she is.
    expect(v.nameOf('m2', heard(v, 'm2', at(1, 0)))).toBe('Sam')
    expect(v.name('m2', 1, 'Priya')).toBe(true)
    expect(v.nameOf('m2', 1)).toBe('Priya')
    // Both meetings' worth is hers, and there's no Sam.
    expect(known(book)).toEqual(['Priya 4'])
    v.place('m2', at(1, 0), 2)
    expect(known(book)).toEqual(['Priya 5'])
    expect(v.nameOf('m3', heard(v, 'm3', at(1, 0)))).toBe('Priya')
  })

  it('leaves a name a person gave where it is when the voice is named again', () => {
    const book = new VoiceBook()
    book.learn('Sam', at(1, 0), 4)
    const v = new Voices({ book })
    expect(v.nameOf('m', heard(v, 'm', at(1, 0)))).toBe('Sam')
    v.name('m', 1, 'Priya')
    // What this meeting added to Sam is taken back and is Priya's; what was Sam's before stays his.
    expect(known(book)).toEqual(['Priya 2', 'Sam 4'])
  })

  it('takes a person’s word for a name that was only worked out, whichever voice they say it of', () => {
    const book = new VoiceBook()
    const v = new Voices({ book })
    v.name('m1', heard(v, 'm1', at(1, 0)), 'Sam', true)
    expect(known(book)).toEqual(['Sam 2 (worked out)'])
    // In another meeting someone names a voice Sam by hand (one not recognised as him): Sam is checked.
    v.name('m2', heard(v, 'm2', at(0.87, 0.493)), 'Sam')
    expect(known(book)).toEqual(['Sam 4'])
  })

  it('remembers only voices people named, when that’s what’s wanted', () => {
    const book = new VoiceBook()
    const v = new Voices({ book, remember: 'named' })
    v.name('m', heard(v, 'm', at(1, 0)), 'Sam', true)
    expect(v.nameOf('m', 1)).toBe('Sam')
    v.place('m', at(1, 0), 2)
    expect(known(book)).toEqual([])
    // Said by a person: remembered.
    v.name('m', 1, 'Sam')
    expect(known(book)).toEqual(['Sam 3'])
  })

  it('takes a worked-out name over the wire, and says what the voice is called', async () => {
    const { say, call, book } = setup()
    await say('meeting1', 3)
    await say('meeting1', 3)
    const guess = (name: string) => call('POST', '/api/ai/voices?voices=meeting1', Buffer.from(JSON.stringify({ voice: 1, name, guess: true })))
    expect(await guess('Sam')).toEqual({ status: 200, body: { voice: 1, name: 'Sam' } })
    expect((await call('GET', '/api/ai/voices')).body.voices).toEqual([expect.objectContaining({ name: 'Sam', guessed: true })])
    // Only "true" is a guess: anything else is a person's word.
    await call('POST', '/api/ai/voices?voices=meeting1', Buffer.from(JSON.stringify({ voice: 1, name: 'Brian', guess: 'yes' })))
    expect(book.list()).toEqual([expect.not.objectContaining({ guessed: true })])
    // A guess after that changes nothing, and the reply says who the voice still is.
    expect(await guess('Sam')).toEqual({ status: 200, body: { voice: 1, name: 'Brian' } })
    expect(book.list().map((x) => x.name)).toEqual(['Brian'])
  })

  it('keeps which names nobody has checked in its file, and a corrected name is a checked one', () => {
    let saved: unknown
    const a = new VoiceBook({ save: (list) => (saved = list) })
    a.learn('Sam', at(1, 0), 2, 'guess')
    a.learn('Priya', at(0, 1), 2)
    a.flush()
    const file = saved as { voices: unknown[] }
    const b = new VoiceBook({ load: () => ({ ...file, voices: [...file.voices, { name: 'Odd', sum: [1, 0, 0, 0], heard: 1, guessed: 'yes' }] }) })
    expect(known(b)).toEqual(['Odd 1', 'Priya 2', 'Sam 2 (worked out)'])
    expect([b.unchecked('Sam'), b.unchecked('Priya'), b.unchecked('Nobody')]).toEqual([true, false, false])
    // Its name put right after a meeting: a person did that.
    expect(b.rename('Sam', 'Samira')).toBe(true)
    expect(known(b)).toEqual(['Odd 1', 'Priya 2', 'Samira 2'])
    // Put right to a name already remembered: one voice, and checked.
    const c = new VoiceBook()
    c.learn('Sam', at(1, 0), 2, 'guess')
    c.learn('Samira', at(1, 0), 3, 'guess')
    c.rename('Sam', 'Samira')
    expect(known(c)).toEqual(['Samira 5'])
    // Checking a name that isn't there does nothing.
    expect(c.check('Nobody')).toBe(false)
    expect(c.alike('Nobody', at(1, 0))).toBeNull()
  })
})

describe('two voices said to be one person', () => {
  /** Someone heard twice in a meeting, so they count as a voice: its number. */
  const heard = (v: Voices, meeting: string, sound: Float32Array) => {
    v.place(meeting, sound, 2)
    return v.place(meeting, sound, 2)!
  }
  // Two sounds that are nothing alike (as one person on two microphones can be), and a third person.
  const [near, far, other] = [print(1), print(5), print(9)]

  it('takes what’s heard in either sound as that person, from then on', () => {
    const v = new Voices()
    expect([heard(v, 'm', near), heard(v, 'm', far), heard(v, 'm', other)]).toEqual([1, 2, 3])
    expect(v.combine('m', 2, 1)).toBe(true)
    // Both sounds are voice 1 now, however often each is heard; the third person is still theirs.
    for (let k = 0; k < 6; k++) expect([v.place('m', far, 2), v.place('m', near, 2), v.place('m', other, 2)]).toEqual([1, 1, 3])
    // Nothing was reported as found alike: it was said by hand, and the app knows.
    expect(v.merged('m')).toEqual([])
    // Said again, or the other way round: still one, and nothing changes.
    expect(v.combine('m', 2, 1)).toBe(true)
    expect(v.combine('m', 1, 2)).toBe(true)
    expect(v.place('m', far, 2)).toBe(1)
  })

  it('keeps the name of the one that stays, or takes the other’s when it has none', () => {
    const book = new VoiceBook()
    const v = new Voices({ book })
    heard(v, 'm', near)
    heard(v, 'm', far)
    v.name('m', 2, 'Sam')
    expect(book.list().map((x) => x.name)).toEqual(['Sam'])
    // Voice 2 (Sam) is voice 1, which had no name: voice 1 is Sam.
    expect(v.combine('m', 2, 1)).toBe(true)
    expect(v.nameOf('m', 1)).toBe('Sam')
    // Asked by the number that went, it's the same person.
    expect(v.nameOf('m', 2)).toBe('Sam')
    expect(v.place('m', far, 2)).toBe(1)
    expect(book.list().map((x) => x.name)).toEqual(['Sam'])
    // Both named, differently: the one that stays keeps its name, and the other's is no longer remembered from here.
    const b2 = new VoiceBook()
    const w = new Voices({ book: b2 })
    heard(w, 'm', near)
    heard(w, 'm', far)
    w.name('m', 1, 'Brian')
    w.name('m', 2, 'Wrong')
    expect(w.combine('m', 2, 1)).toBe(true)
    expect(w.nameOf('m', 1)).toBe('Brian')
    expect(b2.list().map((x) => x.name)).toEqual(['Brian'])
    // Naming either number after that names the one person.
    w.name('m', 2, 'Bryan')
    expect(w.nameOf('m', 1)).toBe('Bryan')
    expect(b2.list().map((x) => x.name)).toEqual(['Bryan'])
  })

  it('counts them as one of the people there, and follows a voice they’re later found to be', () => {
    const v = new Voices()
    heard(v, 'm', near)
    heard(v, 'm', far)
    v.combine('m', 2, 1)
    // Two people in the meeting: one has been heard (in two sounds), so there's room for the other.
    v.place('m', other, 2, 2)
    expect(v.place('m', other, 2, 2)).toBe(3)
    // Now everyone has: a sound like nobody's goes to whoever it's most like, never to someone new.
    expect(v.place('m', print(14), 2, 2)).not.toBeNull()
    expect(v.place('m', print(14), 2, 2)).not.toBe(4)
    // A chain: 3 is 2, and 2 was already 1.
    const c = new Voices()
    heard(c, 'm', near)
    heard(c, 'm', far)
    heard(c, 'm', other)
    c.combine('m', 2, 1)
    c.combine('m', 3, 2)
    expect([c.place('m', near, 2), c.place('m', far, 2), c.place('m', other, 2)]).toEqual([1, 1, 1])
    // And when the one they went into is itself put with another, they go along.
    const d = new Voices()
    heard(d, 'm', near)
    heard(d, 'm', far)
    heard(d, 'm', other)
    d.combine('m', 3, 2)
    d.combine('m', 2, 1)
    expect([d.place('m', near, 2), d.place('m', far, 2), d.place('m', other, 2)]).toEqual([1, 1, 1])
  })

  it('refuses voices that aren’t there', () => {
    const v = new Voices()
    heard(v, 'm', near)
    expect(v.combine('m', 2, 1)).toBe(false)
    expect(v.combine('m', 1, 7)).toBe(false)
    expect(v.combine('nowhere', 1, 2)).toBe(false)
    expect(v.combine('m', 0, 1)).toBe(false)
  })

  it('is asked for over the wire', async () => {
    const gate = new AiGate({ password: '', equal: (a, b) => a === b, visitor: () => '1.2.3.4', limit: 1000 })
    let next = near
    const book = new VoiceBook()
    const t = new Transcriber({
      baseUrl: 'http://whisper.test/v1',
      model: 'whisper-1',
      gate,
      fetch: (async () => new Response(JSON.stringify({ text: 'hi' }), { status: 200 })) as typeof fetch,
      voices: { embedder: { embed: () => next }, voices: new Voices({ book }), who: () => 'me', book },
    })
    const call = async (method: string, path: string, body?: Buffer) => {
      const r = res()
      const chunk = body ?? Buffer.alloc(0)
      const request = Object.assign(req(method, { 'content-type': body && body[0] === 0x52 ? 'audio/wav' : 'application/json', 'x-braincraft': '1' }), {
        on(event: string, fn: (x?: unknown) => void) {
          if (event === 'data' && chunk.length) fn(chunk)
          if (event === 'end') fn()
          return this
        },
      }) as unknown as IncomingMessage
      const url = new URL(`http://localhost${path}`)
      if (url.pathname === '/api/ai/voices') await t.voicesRoute(request, r, url)
      else await t.handle(request, r, url)
      const out = await r.reply
      return { status: out.status, body: out.body as Record<string, unknown> }
    }
    const say = async (sound: Float32Array) => {
      next = sound
      return heardAs((await call('POST', '/api/ai/transcribe?voices=meeting1', wav(2))).body)
    }
    const same = (voice: unknown, into: unknown) => call('POST', '/api/ai/voices?voices=meeting1', Buffer.from(JSON.stringify({ voice, same: into })))
    for (const s of [near, near, far, far]) await say(s)
    expect((await say(far)).voice).toBe(2)
    await call('POST', '/api/ai/voices?voices=meeting1', Buffer.from(JSON.stringify({ voice: 1, name: 'Sam' })))
    expect(await same(2, 1)).toEqual({ status: 200, body: { voice: 1, was: 2, name: 'Sam' } })
    // What's heard in the other sound is Sam's now, and says so.
    expect(await say(far)).toEqual({ text: 'hi', voice: 1, name: 'Sam' })
    expect((await same(2, 2)).status).toBe(400)
    expect((await same(2, 'one')).status).toBe(400)
    expect((await same(9, 1)).status).toBe(404)
    // Another conversation's voices aren't these.
    expect((await call('POST', '/api/ai/voices?voices=meeting2', Buffer.from(JSON.stringify({ voice: 2, same: 1 })))).status).toBe(404)
  })
})
