import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import type { IncomingMessage } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { req, res } from './accounts/fakes'
import { AiGate } from './aiProxy'
import { Voices, wavSamples } from './speakers'
import { Transcriber } from './transcribe'
import { BIN_DAYS, HELD_DAYS, VoiceBook, type VoiceFile } from './voiceBook'
import { CLIP_SECONDS, type Sound, clipOf, sampleFolder, sampleMemory } from './voiceSamples'

/** Voices on a flat plane: how alike two are is plain to see. */
const at = (x: number, y: number) => Float32Array.from([x, y, 0, 0])
const DAY = 86_400_000

/** A steady note, `loud` at its loudest: which phrase a sample was cut from shows in its pitch. */
const tone = (seconds: number, hz: number, loud = 0.3, rate = 16_000): Sound => ({ samples: Float32Array.from({ length: Math.round(seconds * rate) }, (_, k) => Math.sin((2 * Math.PI * hz * k) / rate) * loud), rate })

/** The pitch of a sample (to the nearest ten), and how long it is. */
function heardIn(wav: Buffer | null) {
  const s = wavSamples(wav ?? Buffer.alloc(0))
  if (!s) return null
  let ups = 0
  for (let k = 1; k < s.samples.length; k++) if (s.samples[k - 1] < 0 && s.samples[k] >= 0) ups++
  const seconds = s.samples.length / s.rate
  return { hz: Math.round(ups / seconds / 10) * 10, seconds: Math.round(seconds * 10) / 10 }
}

const dirs: string[] = []
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true })
})

describe('a sample cut from a phrase', () => {
  it('is the phrase itself when that’s short, as a sound file the app can play', () => {
    const wav = clipOf(tone(2, 440))!
    expect(heardIn(wav)).toEqual({ hz: 440, seconds: 2 })
    expect(wav.toString('ascii', 0, 4)).toBe('RIFF')
    expect(wav.readUInt16LE(22)).toBe(1)
    expect(wav.readUInt32LE(24)).toBe(16_000)
  })

  it('is at most six seconds: the ones with the most sound in them', () => {
    // Four quiet seconds, then eight of speech.
    const quiet = tone(4, 200, 0.01)
    const loud = tone(8, 600, 0.3)
    const both = new Float32Array(quiet.samples.length + loud.samples.length)
    both.set(quiet.samples)
    both.set(loud.samples, quiet.samples.length)
    expect(heardIn(clipOf({ samples: both, rate: 16_000 }))).toEqual({ hz: 600, seconds: CLIP_SECONDS })
  })

  it('is made loud enough to hear, though never by more than eight times', () => {
    const peak = (wav: Buffer) => Math.max(...wavSamples(wav)!.samples.map(Math.abs))
    expect(peak(clipOf(tone(2, 300, 0.2))!)).toBeCloseTo(0.89, 2)
    expect(peak(clipOf(tone(2, 300, 0.9))!)).toBeCloseTo(0.89, 2)
    expect(peak(clipOf(tone(2, 300, 0.01))!)).toBeCloseTo(0.08, 2)
  })

  it('eases in and out, so it doesn’t click', () => {
    const s = wavSamples(clipOf(tone(1, 4000, 0.5))!)!.samples
    expect(Math.abs(s[0])).toBeLessThan(0.01)
    expect(Math.abs(s[s.length - 1])).toBeLessThan(0.01)
  })

  it('is thinned to what speech needs when it was recorded finer', () => {
    const wav = clipOf(tone(1, 300, 0.3, 48_000))!
    expect(wav.readUInt32LE(24)).toBe(16_000)
    expect(heardIn(wav)).toEqual({ hz: 300, seconds: 1 })
  })

  it('isn’t made of silence, or of next to nothing', () => {
    expect(clipOf({ samples: new Float32Array(32_000), rate: 16_000 })).toBeNull()
    expect(clipOf(tone(0.1, 300))).toBeNull()
    expect(clipOf({ samples: tone(1, 300).samples, rate: 100 })).toBeNull()
  })
})

describe('where samples are kept', () => {
  it('keeps each as a file under a name nobody could guess, and deletes it when asked', () => {
    const dir = mkdtempSync(join(tmpdir(), 'braincraft-samples-'))
    dirs.push(dir)
    const store = sampleFolder(join(dir, 'voice-samples'))
    const wav = clipOf(tone(1, 300))!
    const id = store.put(wav)!
    expect(id).toMatch(/^[\w-]{16}$/)
    expect(store.put(wav)).not.toBe(id)
    expect(store.get(id)?.equals(wav)).toBe(true)
    expect(readdirSync(join(dir, 'voice-samples'))).toHaveLength(2)
    store.drop(id)
    expect(store.get(id)).toBeNull()
    expect(readdirSync(join(dir, 'voice-samples'))).toHaveLength(1)
    // Nothing outside the folder is ever read or deleted.
    expect(store.get('../voices')).toBeNull()
    store.drop('../voices')
    store.drop(id)
    expect(store.put(Buffer.alloc(0))).toBeNull()
    expect(store.put(Buffer.alloc(2 * 1024 * 1024))).toBeNull()
  })

  it('says so once, and carries on, when the folder can’t be written', () => {
    const dir = mkdtempSync(join(tmpdir(), 'braincraft-samples-'))
    dirs.push(dir)
    // A file where the folder should be.
    writeFileSync(join(dir, 'in-the-way'), 'not a folder')
    const said: string[] = []
    const store = sampleFolder(join(dir, 'in-the-way', 'voice-samples'), (l) => said.push(l))
    expect(store.put(Buffer.from('abc'))).toBeNull()
    expect(store.put(Buffer.from('abc'))).toBeNull()
    expect(store.get('abcdefgh12345678')).toBeNull()
    expect(said).toHaveLength(1)
    expect(said[0]).toContain('without samples')
  })
})

/** A book with a clock that's moved by hand, what it last wrote down, and samples kept in memory. */
function book(load?: unknown) {
  const clock = { now: 1_000_000 }
  const kept: { file: VoiceFile | null } = { file: null }
  const samples = sampleMemory()
  const b = new VoiceBook({ now: () => clock.now, save: (f) => (kept.file = f), samples, ...(load !== undefined ? { load: () => load } : {}) })
  const clip = (hz = 300) => samples.put(clipOf(tone(1, hz))!)!
  return { b, clock, kept, samples, clip, left: () => [...samples.all.keys()] }
}

describe('a remembered voice’s samples', () => {
  it('has one for each meeting it was heard in, and its latest for the voice', () => {
    const { b, clock, clip } = book()
    const [monday, tuesday] = [clip(), clip()]
    b.learn('Sam', at(2, 0), 2, 'hand', { source: 'monday', by: 'Jo', byId: 'jo1' }, { clip: monday })
    clock.now += DAY
    b.learn('Sam', at(2, 0), 2, 'more', { source: 'tuesday' }, { clip: tuesday })
    b.learn('Lee', at(0, 2), 2, 'hand', { source: 'tuesday' })
    const [lee, sam] = b.list()
    expect(sam.sample).toBe(tuesday)
    expect(sam.meetings.map((m) => m.sample)).toEqual([tuesday, monday])
    expect(lee.sample).toBeUndefined()
    expect(lee.meetings[0]).not.toHaveProperty('sample')
  })

  it('lets only those it’s for hear a sample: the list leaves out the rest', () => {
    const { b, clock, clip } = book()
    const [mine, theirs] = [clip(), clip()]
    b.learn('Sam', at(2, 0), 2, 'hand', { source: 'monday', byId: 'jo1' }, { clip: mine })
    clock.now += DAY
    b.learn('Sam', at(2, 0), 2, 'more', { source: 'tuesday', byId: 'priya1' }, { clip: theirs })
    const jo = b.list(undefined, (o) => o.byId === 'jo1')[0]
    expect(jo.sample).toBe(mine)
    expect(jo.meetings.map((m) => m.sample ?? null)).toEqual([null, mine])
    expect(b.list(undefined, () => false)[0]).not.toHaveProperty('sample')
    expect(b.sampleOwner(mine)).toEqual({ byId: 'jo1' })
    expect(b.sampleOwner('sample-999')).toBeNull()
  })

  it('takes a better one in place of the one it had, and deletes that once it’s written down', () => {
    const { b, clip, left } = book()
    const [first, better] = [clip(), clip()]
    b.learn('Sam', at(2, 0), 2, 'hand', { source: 'monday' }, { clip: first })
    b.sample('Sam', 'monday', better)
    // Nothing is deleted before what's written down has stopped naming it.
    expect(left()).toEqual([first, better])
    b.flush()
    expect(left()).toEqual([better])
    expect(b.list()[0].sample).toBe(better)
    // A meeting they weren't heard in, or a name that isn't one: nothing changes.
    b.sample('Sam', 'friday', first)
    b.sample('Nobody', 'monday', first)
    b.sample('Sam', 'monday', '../x')
    expect(b.list()[0].meetings.map((m) => m.sample)).toEqual([better])
  })

  it('goes to the bin with a meeting taken back, comes back with it, and goes for good with it', () => {
    const { b, clock, clip, left } = book()
    const [monday, tuesday] = [clip(), clip()]
    b.learn('Sam', at(2, 0), 2, 'hand', { source: 'monday' }, { clip: monday })
    clock.now += DAY
    b.learn('Sam', at(0, 2), 2, 'more', { source: 'tuesday' }, { clip: tuesday })
    b.takeBack('Sam', 'tuesday')
    b.flush()
    expect(left()).toEqual([monday, tuesday])
    expect(b.binList()[0]).toMatchObject({ kind: 'part', sample: tuesday })
    expect(b.binList(() => false)[0]).not.toHaveProperty('sample')
    b.restore(b.binList()[0].id)
    expect(b.list()[0].meetings.map((m) => m.sample)).toEqual([tuesday, monday])
    b.takeBack('Sam', 'tuesday')
    b.purge(b.binList()[0].id)
    b.flush()
    expect(left()).toEqual([monday])
  })

  it('is deleted when a forgotten voice has been in the bin for a month', () => {
    const { b, clock, clip, left } = book()
    b.learn('Sam', at(2, 0), 2, 'hand', { source: 'monday' }, { clip: clip() })
    b.forget('Sam')
    b.flush()
    expect(left()).toHaveLength(1)
    clock.now += (BIN_DAYS + 1) * DAY
    b.flush()
    expect(left()).toEqual([])
  })

  it('stays with both when two voices are joined, and with each when they’re taken apart again', () => {
    const { b, clip, left } = book()
    const [sam, sammy, shared] = [clip(), clip(), clip()]
    b.learn('Sam', at(2, 0), 2, 'hand', { source: 'monday' }, { clip: sam })
    b.learn('Sammy', at(2, 0.1), 2, 'hand', { source: 'tuesday' }, { clip: sammy })
    b.learn('Sammy', at(2, 0.1), 2, 'hand', { source: 'monday' }, { clip: shared })
    b.rename('Sammy', 'Sam')
    b.flush()
    // The meeting both were heard in keeps the sample of the one that stays.
    expect(b.list()[0].meetings.map((m) => [m.id, m.sample])).toEqual(expect.arrayContaining([['monday', sam], ['tuesday', sammy]]))
    expect(left()).toEqual([sam, sammy, shared])
    b.restore(b.binList()[0].id)
    b.flush()
    const [one, two] = b.list()
    expect(one.meetings.map((m) => m.sample)).toEqual([sam])
    expect(two.meetings.map((m) => m.sample).sort()).toEqual([sammy, shared].sort())
    expect(left()).toEqual([sam, sammy, shared])
  })

  it('is the later one’s when meetings long ago are folded together', () => {
    const { b, clock, clip, left } = book()
    const clips: string[] = []
    for (let k = 0; k < 18; k++) {
      clips.push(clip())
      b.learn('Sam', at(1, 0), 1, k ? 'more' : 'hand', { source: `m${k}` }, { clip: clips[k] })
      clock.now += DAY
    }
    b.flush()
    const sam = b.list()[0]
    expect(sam.meetings).toHaveLength(16)
    // The three longest ago became one, with the sample of the latest of them.
    expect(sam.meetings.at(-1)).toMatchObject({ id: 'earlier', heard: 3, sample: clips[2] })
    expect(left()).toEqual(clips.slice(2))
  })

  it('goes when the voice is taken back from a name it was given by mistake', () => {
    const { b, clip, left } = book()
    const [right, wrong] = [clip(), clip()]
    b.learn('Sam', at(4, 0), 4, 'hand', { source: 'monday' }, { clip: right })
    b.learn('Sam', at(0, 2), 2, 'guess', { source: 'tuesday' }, { clip: wrong })
    b.unlearn('Sam', at(0, 2), 2, { source: 'tuesday' }, wrong)
    b.flush()
    expect(b.list()[0].meetings.map((m) => m.sample)).toEqual([right])
    expect(left()).toEqual([right])
    // And with the last of a voice, all its samples.
    b.unlearn('Sam', at(4, 0), 4, { source: 'monday' }, right)
    b.flush()
    expect(left()).toEqual([])
  })

  it('is written down with the voice, read back, and left out of a copy for another server', () => {
    const { b, kept, clip } = book()
    const id = clip()
    b.learn('Sam', at(2, 0), 2, 'hand', { source: 'monday', by: 'Jo', byId: 'jo1' }, { clip: id })
    b.flush()
    expect(kept.file!.voices[0].parts[0]).toMatchObject({ clip: id, byId: 'jo1', by: 'Jo' })
    const again = book(JSON.parse(JSON.stringify(kept.file)))
    expect(again.b.list()[0].sample).toBe(id)
    expect(again.b.sampleOwner(id)).toEqual({ byId: 'jo1' })
    // A sample is this server's, and so is whose account a meeting was.
    const away = b.exported().voices[0].parts[0]
    expect(away).not.toHaveProperty('clip')
    expect(away).not.toHaveProperty('byId')
    expect(away.by).toBe('Jo')
    // A file that names a sample oddly, or brings its own, has none here.
    const odd = book({ version: 2, voices: [{ ...kept.file!.voices[0], parts: [{ ...kept.file!.voices[0].parts[0], clip: '../../etc/passwd', byId: 'a b' }] }], bin: [], log: [] })
    expect(odd.b.list()[0]).not.toHaveProperty('sample')
    const other = book()
    other.b.bringIn({ braincraft: 'voices', version: 2, voices: kept.file!.voices })
    expect(other.b.list()[0]).not.toHaveProperty('sample')
    expect(other.b.list(undefined, (o) => !o.byId)[0].name).toBe('Sam')
  })
})

describe('the voices nobody named in a meeting', () => {
  it('are kept with a sample, by the meeting and their number in it', () => {
    const { b, clock, clip } = book()
    const id = clip()
    b.hold({ source: 'monday', by: 'Jo', byId: 'jo1' }, 3, at(2, 0), 2, undefined, id)
    clock.now += 1000
    b.hold({ source: 'monday', by: 'Jo', byId: 'jo1' }, 4, at(0, 2), 2, 'Sam')
    expect(b.heldList()).toEqual([
      { id: expect.any(String), meeting: 'monday', n: 4, called: 'Sam', heard: 2, first: 1_001_000, at: 1_001_000, by: 'Jo', until: 1_001_000 + HELD_DAYS * DAY },
      { id: expect.any(String), meeting: 'monday', n: 3, called: 'Voice 3', heard: 2, first: 1_000_000, at: 1_000_000, by: 'Jo', sample: id, until: 1_000_000 + HELD_DAYS * DAY },
    ])
    // More of one: all of it so far, in place of what was kept.
    clock.now += 1000
    b.hold({ source: 'monday' }, 3, at(5, 0), 5)
    expect(b.heldList()[0]).toMatchObject({ n: 3, heard: 5, first: 1_000_000, at: 1_002_000, by: 'Jo', sample: id })
    expect(b.heldList()).toHaveLength(2)
    // Nothing is kept of what isn't a voice in a meeting.
    b.hold({ source: 'bad source!' }, 1, at(1, 0), 1)
    b.hold({ source: 'monday' }, 0, at(1, 0), 1)
    b.hold({ source: 'monday' }, 5, at(1, 0), 0)
    expect(b.heldList()).toHaveLength(2)
  })

  it('are remembered by their number once named, so a board that still says “Voice 4” can be told who it was', () => {
    const { b, kept } = book()
    b.hold({ source: 'monday', byId: 'jo1' }, 4, at(2, 0), 2)
    b.hold({ source: 'monday', byId: 'jo1' }, 6, at(2, 0.1), 3)
    b.hold({ source: 'tuesday', byId: 'jo1' }, 4, at(2, 0), 2)
    const id = (meeting: string, n: number) => b.heldList().find((h) => h.meeting === meeting && h.n === n)!.id
    b.nameHeld(id('monday', 4), 'Sam')
    b.nameHeld(id('monday', 6), 'sam')
    b.nameHeld(id('tuesday', 4), 'Sam')
    const parts = () => Object.fromEntries(b.list()[0].meetings.map((m) => [m.id, m.voices]))
    expect(parts()).toEqual({ monday: [4, 6], tuesday: [4] })
    // Taken back from one of them (named again as someone else while the meeting went on): no longer theirs.
    b.unlearn('Sam', at(2, 0.1), 3, { source: 'monday' }, undefined, 6)
    expect(parts()).toEqual({ monday: [4], tuesday: [4] })
    // It's kept with the voices, and left out of a copy for another server (the numbers mean nothing there).
    b.flush()
    const file = kept.file!
    expect(file.voices[0].parts.map((q) => q.ns)).toEqual([[4], [4]])
    expect(b.exported().voices[0].parts.some((q) => 'ns' in q)).toBe(false)
    // Read back, taking only what are voice numbers.
    const odd = { ...file, voices: [{ ...file.voices[0], parts: file.voices[0].parts.map((q, k) => ({ ...q, ns: k ? [4, 4, 0, 'x', 2.5, 7] : 'four' })) }] }
    expect(book(odd).b.list()[0].meetings.map((m) => m.voices).sort()).toEqual([[4, 7], undefined])
  })

  it('say which remembered voice each sounds like', () => {
    const { b } = book()
    b.learn('Sam', at(4, 0), 4)
    b.hold({ source: 'monday' }, 1, at(1, 0.1), 2)
    b.hold({ source: 'monday' }, 2, at(0.85, 0.53), 2)
    b.hold({ source: 'monday' }, 3, at(0, 1), 2)
    const bars = { same: 0.87, recall: 0.9 }
    expect(b.heldList(bars).map((h) => [h.n, h.like ?? null])).toEqual([
      [1, { name: 'Sam', score: 1, same: true }],
      [2, { name: 'Sam', score: 0.85, same: false }],
      [3, null],
    ])
    expect(b.heldList()[0]).not.toHaveProperty('like')
  })

  it('are listed, with their samples, only to those they’re for', () => {
    const { b, clip } = book()
    b.hold({ source: 'monday', byId: 'jo1' }, 1, at(1, 0), 2, undefined, clip())
    b.hold({ source: 'tuesday', byId: 'priya1' }, 1, at(0, 1), 2, undefined, clip())
    const jo = (o: { byId?: string }) => o.byId === 'jo1'
    expect(b.heldList(undefined, jo).map((h) => [h.meeting, !!h.sample])).toEqual(expect.arrayContaining([['monday', true], ['tuesday', false]]))
    expect(b.heldList(undefined, jo, true).map((h) => h.meeting)).toEqual(['monday'])
  })

  it('become someone’s once named: what was heard is theirs, from that meeting, with its sample', () => {
    const { b, clip, left } = book()
    const id = clip()
    b.hold({ source: 'monday', by: 'Jo', byId: 'jo1' }, 3, at(2, 0), 2, undefined, id)
    const held = b.heldList()[0].id
    expect(b.heldBy(held)).toEqual({ meeting: 'monday', n: 3, byId: 'jo1' })
    expect(b.nameHeld(held, '  Sam ', 'Priya')).toBe('Sam')
    expect(b.heldList()).toEqual([])
    expect(b.heldBy(held)).toBeNull()
    expect(b.list()[0]).toMatchObject({ name: 'Sam', heard: 2, sample: id, meetings: [{ id: 'monday', heard: 2, how: 'hand', by: 'Jo', sample: id }] })
    expect(b.sampleOwner(id)).toEqual({ byId: 'jo1' })
    // Whoever named them is who's written down, not whoever ran the meeting.
    expect(b.changes()[0]).toMatchObject({ did: 'named', name: 'Sam', by: 'Priya' })
    b.flush()
    expect(left()).toEqual([id])
    // It can be taken back like anything a meeting taught.
    expect(b.nameHeld(held, 'Sam')).toBeNull()
    expect(b.nameHeld('nope', 'Sam')).toBeNull()
  })

  it('are more of a voice already remembered, when given their name', () => {
    const { b, clock, clip } = book()
    const [was, now] = [clip(), clip()]
    b.learn('Sam', at(4, 0), 4, 'guess', { source: 'monday' }, { clip: was })
    clock.now += DAY
    b.hold({ source: 'tuesday' }, 2, at(3, 0.2), 3, undefined, now)
    expect(b.nameHeld(b.heldList()[0].id, 'sam', 'Jo')).toBe('Sam')
    const sam = b.list()[0]
    expect(sam).toMatchObject({ heard: 7, sample: now })
    expect(sam.meetings.map((m) => m.id)).toEqual(['tuesday', 'monday'])
    // A person said who it is: the name is a checked one now.
    expect(sam.guessed).toBeUndefined()
    expect(b.changes().slice(0, 2).map((c) => `${c.by} ${c.did} ${c.name}`)).toEqual(['Jo named Sam', 'Jo confirmed Sam'])
    b.takeBack('Sam', 'tuesday')
    expect(b.list()[0]).toMatchObject({ heard: 4, sample: was })
  })

  it('can’t be given the name of a voice made with another speaker model, or no name', () => {
    const { b } = book()
    b.learn('Sam', Float32Array.from([1, 0, 0, 0, 0, 0]), 2)
    b.hold({ source: 'monday' }, 1, at(1, 0), 2)
    const id = b.heldList()[0].id
    expect(b.nameHeld(id, 'Sam')).toBeNull()
    expect(b.nameHeld(id, ' [] ')).toBeNull()
    expect(b.heldList()).toHaveLength(1)
  })

  it('stop being kept when they turn out to be nobody, and their sample goes', () => {
    const { b, clip, left } = book()
    b.hold({ source: 'monday' }, 1, at(1, 0), 2, undefined, clip())
    b.hold({ source: 'monday' }, 2, at(0, 1), 2, undefined, clip())
    expect(b.dropHeld(b.heldList().find((h) => h.n === 1)!.id)).toBe(true)
    expect(b.dropHeld('nope')).toBe(false)
    b.release('monday', 7)
    b.flush()
    expect(b.heldList().map((h) => h.n)).toEqual([2])
    expect(left()).toHaveLength(1)
    b.release('monday', 2)
    b.flush()
    expect(left()).toEqual([])
  })

  it('are kept for a month after they were last heard', () => {
    const { b, clock, clip, left } = book()
    b.hold({ source: 'monday' }, 1, at(1, 0), 2, undefined, clip())
    clock.now += 20 * DAY
    b.hold({ source: 'later' }, 1, at(0, 1), 2, undefined, clip())
    clock.now += 11 * DAY
    expect(b.heldList().map((h) => h.meeting)).toEqual(['later'])
    b.flush()
    expect(left()).toHaveLength(1)
  })

  it('are no more than three hundred: the ones kept longest go first', () => {
    const { b, clock } = book()
    for (let k = 1; k <= 305; k++) {
      b.hold({ source: `m${k}` }, 1, at(1, 0), 1)
      clock.now += 1000
    }
    const all = b.heldList()
    expect(all).toHaveLength(300)
    expect(all.at(-1)!.meeting).toBe('m6')
  })

  it('are written down and read back, leaving out what makes no sense', () => {
    const { b, kept, clip } = book()
    const id = clip()
    b.hold({ source: 'monday', by: 'Jo', byId: 'jo1' }, 3, at(2, 0), 2, 'Sam', id)
    b.flush()
    const file = JSON.parse(JSON.stringify(kept.file)) as VoiceFile
    expect(file.held).toHaveLength(1)
    const again = book({ ...file, held: [...file.held!, { ...file.held![0], id: 'twice1' }, { ...file.held![0], id: 'other1', n: 0 }, { id: 'x' }, 7, { ...file.held![0], id: 'other2', n: 4, sum: 'nonsense!' }] })
    expect(again.b.heldList()).toMatchObject([{ meeting: 'monday', n: 3, called: 'Sam', heard: 2, by: 'Jo', sample: id }])
    expect(again.b.heldBy(file.held![0].id)).toEqual({ meeting: 'monday', n: 3, byId: 'jo1' })
    // Nothing kept: nothing written of them.
    const none = book()
    none.b.learn('Sam', at(1, 0), 1)
    none.b.flush()
    expect(none.kept.file).not.toHaveProperty('held')
  })
})

describe('a meeting’s voices, as they’re heard', () => {
  const setup = (o: { remember?: 'all' | 'named' } = {}) => {
    const clock = { now: 1_000_000 }
    const samples = sampleMemory()
    const b = new VoiceBook({ now: () => clock.now, samples })
    const v = new Voices({ book: b, samples, now: () => clock.now, ...o })
    /** A phrase heard in a meeting Jo runs: its voiceprint, how long it is, and its pitch. */
    const say = (talk: string, print: Float32Array, seconds: number, hz: number) => v.place(talk, print, seconds, null, undefined, null, 'Jo', { byId: 'jo1', sound: tone(seconds, hz) })
    const pitch = (id?: string) => heardIn(id ? samples.get(id) : null)?.hz ?? null
    return { b, v, samples, clock, say, pitch, left: () => (b.flush(), [...samples.all.keys()]) }
  }

  it('keeps a voice nobody has named, with a sample of it, once it counts', () => {
    const { b, v, say, pitch, left } = setup()
    expect(say('m', at(1, 0), 3, 200)).toBeNull()
    // Heard once: it may be nobody, and nothing is kept of it.
    expect(b.heldList()).toEqual([])
    expect(left()).toEqual([])
    expect(say('m', at(1, 0.05), 6, 300)).toBe(1)
    const [held] = b.heldList()
    expect(held).toMatchObject({ meeting: v.sourceOf('m'), n: 1, called: 'Voice 1', heard: 2, by: 'Jo' })
    // The longer of its two phrases is the one to know it by.
    expect(pitch(held.sample)).toBe(300)
    expect(b.sampleOwner(held.sample!)).toEqual({ byId: 'jo1' })
    expect(left()).toEqual([held.sample])
  })

  it('says which of the meeting’s voices a person was, however they came by the name', () => {
    const { b, v, say } = setup()
    say('m', at(1, 0), 3, 200)
    say('m', at(1, 0), 3, 200)
    say('m', at(0, 1), 3, 300)
    say('m', at(0, 1), 3, 300)
    v.name('m', 2, 'Sam')
    expect(b.list()[0].meetings).toMatchObject([{ id: v.sourceOf('m'), voices: [2] }])
    // Named again as someone else: Sam was never voice 2 after all.
    v.name('m', 2, 'Priya')
    expect(b.list().map((p) => [p.name, p.meetings[0].voices])).toEqual([['Priya', [2]]])
    // Known from before, in the next meeting: whichever voice they are there.
    say('n', at(1, 0), 3, 200)
    say('n', at(1, 0), 3, 200)
    say('n', at(0, 1), 3, 300)
    say('n', at(0, 1), 3, 300)
    expect(b.list()[0].meetings.find((m) => m.id === v.sourceOf('n'))).toMatchObject({ how: 'more', voices: [2] })
  })

  it('keeps the sample it has until a phrase is clearly a better one', () => {
    const { b, say, pitch, left } = setup()
    say('m', at(1, 0), 2, 200)
    say('m', at(1, 0), 4, 300)
    const first = b.heldList()[0].sample!
    expect(pitch(first)).toBe(300)
    // As long, and no more typical: the one kept stays.
    say('m', at(1, 0), 4, 400)
    // Shorter: stays.
    say('m', at(1, 0), 1.5, 500)
    expect(b.heldList()[0].sample).toBe(first)
    // Half as long again: that's the one now, and the other is deleted.
    say('m', at(1, 0), 6, 600)
    const better = b.heldList()[0].sample!
    expect(pitch(better)).toBe(600)
    expect(b.heldList()[0].heard).toBe(5)
    expect(left()).toEqual([better])
  })

  it('gives the voice’s sample to its name, when it’s named in the meeting', () => {
    const { b, v, say, pitch, left } = setup()
    say('m', at(1, 0), 5, 300)
    say('m', at(1, 0), 5, 300)
    const sample = b.heldList()[0].sample!
    expect(v.name('m', 1, 'Sam')).toBe(true)
    expect(b.heldList()).toEqual([])
    expect(b.list()[0]).toMatchObject({ name: 'Sam', heard: 2, sample, meetings: [{ id: v.sourceOf('m'), by: 'Jo', sample }] })
    // What's heard of them after is theirs too, and a better phrase is their sample from then on.
    say('m', at(1, 0), 6, 700)
    expect(b.heldList()).toEqual([])
    expect(pitch(b.list()[0].sample)).toBe(700)
    expect(left()).toEqual([b.list()[0].sample])
  })

  it('gives someone known from another meeting a sample from this one too', () => {
    const { b, v, say, pitch, clock } = setup()
    say('monday', at(1, 0), 5, 300)
    say('monday', at(1, 0), 5, 300)
    v.name('monday', 1, 'Sam')
    const monday = v.sourceOf('monday')
    clock.now += DAY
    say('tuesday', at(1, 0.02), 5, 800)
    expect(say('tuesday', at(1, 0.02), 5, 800)).toBe(1)
    expect(v.nameOf('tuesday', 1)).toBe('Sam')
    expect(b.heldList()).toEqual([])
    const sam = b.list()[0]
    expect(sam.meetings.map((m) => [m.id, pitch(m.sample)])).toEqual([
      [v.sourceOf('tuesday'), 800],
      [monday, 300],
    ])
    expect(pitch(sam.sample)).toBe(800)
  })

  it('keeps a voice whose name the server didn’t take for the remembered one, by what the meeting calls it', () => {
    const { b, v, say } = setup()
    b.learn('Sam', at(4, 0), 4)
    say('m', at(0.6, 0.8), 5, 300)
    say('m', at(0.6, 0.8), 5, 300)
    // The assistant worked out "Sam", but this voice is nothing like the Sam that's remembered.
    v.name('m', 1, 'Sam', true)
    expect(b.list()[0].heard).toBe(4)
    expect(b.heldList({ same: 0.87, recall: 0.9 })).toMatchObject([{ n: 1, called: 'Sam', heard: 2 }])
    // A person says it's them after all: taken at their word, and no longer waiting for a name.
    v.name('m', 1, 'Sam')
    expect(b.heldList()).toEqual([])
    expect(b.list()[0].heard).toBe(6)
  })

  it('keeps voices the assistant named, where only voices people name are remembered', () => {
    const { b, v, say } = setup({ remember: 'named' })
    say('m', at(1, 0), 5, 300)
    say('m', at(1, 0), 5, 300)
    v.name('m', 1, 'Sam', true)
    expect(b.list()).toEqual([])
    expect(b.heldList()).toMatchObject([{ called: 'Sam', sample: expect.any(String) }])
    v.name('m', 1, 'Sam')
    expect(b.heldList()).toEqual([])
    expect(b.list()).toMatchObject([{ name: 'Sam', sample: expect.any(String) }])
  })

  it('takes the sample back from a name the voice turns out not to have, and gives it to the right one', () => {
    const { b, v, say, left } = setup()
    say('m', at(1, 0), 5, 300)
    say('m', at(1, 0), 5, 300)
    v.name('m', 1, 'Sam')
    const sample = b.list()[0].sample!
    v.name('m', 1, 'Priya')
    expect(b.list()).toMatchObject([{ name: 'Priya', sample }])
    expect(left()).toEqual([sample])
  })

  it('keeps one voice, with the better sample, when two turn out to be one person', () => {
    const { b, v, say, pitch, left } = setup()
    v.use({ threshold: 0.9, same: 0.75 })
    say('m', at(1, 0), 3, 200)
    for (let k = 0; k < 4; k++) say('m', at(1, 0), 3, 200)
    say('m', at(0.7, 0.71), 6, 900)
    for (let k = 0; k < 4; k++) say('m', at(0.7, 0.71), 6, 900)
    expect(b.heldList().map((h) => h.n).sort()).toEqual([1, 2])
    let merged: [number, number][] = []
    for (let k = 0; k < 6 && !merged.length; k++) {
      say('m', at(0.92, 0.38), 3, 400)
      merged = v.merged('m')
    }
    expect(merged).toEqual([[2, 1]])
    const held = b.heldList()
    expect(held.map((h) => h.n)).toEqual([1])
    // The second voice's phrases were the longer: its sample is the one person's.
    expect(pitch(held[0].sample)).toBe(900)
    expect(left()).toEqual([held[0].sample])
  })

  it('stops keeping a voice that a person says is another of the meeting’s', () => {
    const { b, v, say, left } = setup()
    for (let k = 0; k < 2; k++) say('m', at(1, 0), 5, 300)
    for (let k = 0; k < 2; k++) say('m', at(0, 1), 5, 600)
    expect(b.heldList()).toHaveLength(2)
    v.combine('m', 2, 1)
    expect(b.heldList().map((h) => h.n)).toEqual([1])
    // What's heard in the second sound is the first voice's, and is never kept as one nobody named.
    say('m', at(0, 1), 5, 600)
    expect(b.heldList().map((h) => h.n)).toEqual([1])
    expect(left()).toHaveLength(1)
  })

  it('names a voice by the meeting’s short name, while the meeting is still known', () => {
    const { b, v, say } = setup()
    for (let k = 0; k < 2; k++) say('m', at(1, 0), 5, 300)
    const source = v.sourceOf('m')!
    expect(v.sourceOf('never')).toBeNull()
    expect(v.nameIn('nope', 1, 'Sam')).toBe(false)
    expect(v.nameIn(source, 9, 'Sam')).toBe(false)
    expect(v.nameIn(source, 1, 'Sam')).toBe(true)
    expect(v.nameOf('m', 1)).toBe('Sam')
    expect(b.heldList()).toEqual([])
    // What's heard next is Sam's: nothing is kept again as nobody's.
    say('m', at(1, 0), 5, 300)
    expect(b.heldList()).toEqual([])
    expect(b.list()[0].heard).toBe(3)
  })

  it('keeps no sound of a voice heard once and never again', () => {
    const { v, say, left, clock } = setup()
    say('m', at(1, 0), 5, 300)
    clock.now += 11 * 60_000
    // Another conversation moves the clock on for everyone.
    say('other', at(0, 1), 5, 300)
    expect(left()).toEqual([])
    const talks = (v as unknown as { talks: Map<string, { voices: { clip?: unknown }[] }> }).talks
    expect(talks.get('m')!.voices[0].clip).toBeUndefined()
  })

  it('keeps no samples without somewhere to keep them, and no voices without a book', () => {
    const b = new VoiceBook()
    const v = new Voices({ book: b })
    for (let k = 0; k < 2; k++) v.place('m', at(1, 0), 5, null, undefined, null, 'Jo', { sound: tone(5, 300) })
    expect(b.heldList()).toMatchObject([{ n: 1, called: 'Voice 1' }])
    expect(b.heldList()[0]).not.toHaveProperty('sample')
    const alone = new Voices({ samples: sampleMemory() })
    for (let k = 0; k < 2; k++) expect(alone.place('m', at(1, 0), 5, null, undefined, null, 'Jo', { sound: tone(5, 300) })).toBe(k ? 1 : null)
  })
})

describe('samples and unnamed voices, from the app', () => {
  /** A 16-bit recording of a note, as the app sends a phrase. */
  const recording = (seconds: number, hz: number) => clipOf(tone(seconds, hz, 0.3), 60)!
  const setup = () => {
    const samples = sampleMemory()
    const b = new VoiceBook({ samples })
    const voices = new Voices({ book: b, samples })
    let me: { name?: string; id?: string; admin: boolean } = { name: 'Jo', id: 'jo1', admin: false }
    let next: Float32Array = at(1, 0)
    const gate = new AiGate({ password: '', equal: (x, y) => x === y, visitor: () => '1.2.3.4', limit: 1000 })
    const t = new Transcriber({
      baseUrl: 'http://whisper.test/v1',
      model: 'whisper-1',
      gate,
      fetch: (async () => new Response(JSON.stringify({ text: 'hi' }), { status: 200 })) as typeof fetch,
      voices: { embedder: { embed: () => next }, voices, who: () => me.id ?? 'someone', book: b, samples, person: () => me },
    })
    const ask = async (method: string, path: string, body?: unknown, type = 'application/json') => {
      const r = res()
      const chunk = body === undefined ? Buffer.alloc(0) : Buffer.isBuffer(body) ? body : Buffer.from(JSON.stringify(body))
      const request = Object.assign(req(method, { 'content-type': type, 'x-braincraft': '1' }), {
        on(event: string, fn: (x?: unknown) => void) {
          if (event === 'data' && chunk.length) fn(chunk)
          if (event === 'end') fn()
          return this
        },
      }) as unknown as IncomingMessage
      const url = new URL(`http://localhost${path}`)
      if (url.pathname.endsWith('/transcribe')) await t.handle(request, r, url)
      else await t.voicesRoute(request, r, url)
      const out = await r.reply
      return { status: out.status, headers: out.headers, body: out.body }
    }
    /** A phrase said in a meeting, by whoever is signed in. */
    const say = (talk: string, print: Float32Array, hz = 300) => {
      next = print
      return ask('POST', `/api/ai/transcribe?voices=${talk}&phrase=1`, recording(5, hz), 'audio/wav')
    }
    return { b, voices, samples, ask, say, as: (who: typeof me) => (me = who) }
  }
  const JO = { name: 'Jo', id: 'jo1', admin: false }
  const PRIYA = { name: 'Priya', id: 'priya1', admin: false }
  const ADMIN = { name: 'Ann', id: 'ann1', admin: true }

  it('says which meeting a phrase was heard in, by the short name its voices are kept under', async () => {
    const { say, voices, b } = setup()
    const first = await say('meeting1', at(1, 0))
    expect(first.body).toMatchObject({ text: 'hi', meeting: voices.sourceOf('jo1 meeting1') })
    expect(first.body.meeting).toMatch(/^[\w-]{10}$/)
    expect((await say('meeting1', at(1, 0))).body).toMatchObject({ voice: 1, meeting: first.body.meeting })
    expect(b.heldList()).toMatchObject([{ meeting: first.body.meeting, n: 1, by: 'Jo' }])
  })

  it('lists the voices nobody named to whoever ran their meeting, and plays them a sample', async () => {
    const { say, ask, as } = setup()
    await say('meeting1', at(1, 0), 500)
    await say('meeting1', at(1, 0), 500)
    const list = await ask('GET', '/api/ai/voices')
    expect(list.body).toMatchObject({ unnamedDays: HELD_DAYS, unnamed: [{ n: 1, called: 'Voice 1', heard: 2, by: 'Jo', sample: expect.any(String) }] })
    const sample = (list.body.unnamed as { sample: string }[])[0].sample
    const played = await ask('GET', `/api/ai/voices?clip=${sample}`)
    expect(played.status).toBe(200)
    expect(played.headers).toMatchObject({ 'content-type': 'audio/wav', 'cache-control': 'private, no-store' })
    expect(heardIn(played.body.text as unknown as Buffer)).toEqual({ hz: 500, seconds: 5 })
    // Someone else sees none of it, and can't play it even with its name.
    as(PRIYA)
    expect((await ask('GET', '/api/ai/voices')).body.unnamed).toEqual([])
    expect((await ask('GET', `/api/ai/voices?clip=${sample}`)).status).toBe(403)
    // An admin can.
    as(ADMIN)
    expect((await ask('GET', '/api/ai/voices')).body.unnamed).toHaveLength(1)
    expect((await ask('GET', `/api/ai/voices?clip=${sample}`)).status).toBe(200)
    expect((await ask('GET', '/api/ai/voices?clip=sample-999')).status).toBe(404)
    expect((await ask('GET', '/api/ai/voices?clip=..%2Fvoices')).status).toBe(404)
  })

  it('plays a remembered voice’s sample to whoever ran the meeting it’s from, and to admins', async () => {
    const { say, ask, as, b } = setup()
    await say('meeting1', at(1, 0))
    await say('meeting1', at(1, 0))
    await ask('POST', '/api/ai/voices?voices=meeting1', { voice: 1, name: 'Sam' })
    as(PRIYA)
    await say('meeting2', at(1, 0.02))
    await say('meeting2', at(1, 0.02))
    expect(b.list()[0].meetings).toHaveLength(2)
    const seen = async () => ((await ask('GET', '/api/ai/voices')).body.voices as { sample?: string; meetings: { sample?: string }[] }[])[0]
    const priya = await seen()
    expect(priya.meetings.map((m) => !!m.sample)).toEqual([true, false])
    expect(priya.sample).toBe(priya.meetings[0].sample)
    as(JO)
    const jo = await seen()
    expect(jo.meetings.map((m) => !!m.sample)).toEqual([false, true])
    expect((await ask('GET', `/api/ai/voices?clip=${priya.sample}`)).status).toBe(403)
    expect((await ask('GET', `/api/ai/voices?clip=${jo.sample}`)).status).toBe(200)
    as(ADMIN)
    expect((await seen()).meetings.map((m) => !!m.sample)).toEqual([true, true])
  })

  it('names one of them while its meeting is still going, and the meeting knows', async () => {
    const { say, ask, b } = setup()
    await say('meeting1', at(1, 0))
    await say('meeting1', at(1, 0))
    const id = b.heldList()[0].id
    expect(await ask('POST', `/api/ai/voices?unnamed=${id}`, { name: 'Sam' })).toEqual(expect.objectContaining({ status: 200, body: { named: 'Sam' } }))
    expect((await say('meeting1', at(1, 0))).body).toMatchObject({ voice: 1, name: 'Sam' })
    expect(b.heldList()).toEqual([])
    expect(b.list()[0]).toMatchObject({ name: 'Sam', heard: 3 })
  })

  it('names one of them long after its meeting, from what was kept', async () => {
    const { ask, b, as } = setup()
    b.hold({ source: 'lastweek', by: 'Jo', byId: 'jo1' }, 4, at(2, 0), 2)
    const id = b.heldList()[0].id
    // Not by someone it isn't for; not without a name, or with a voice's number for one.
    as(PRIYA)
    expect((await ask('POST', `/api/ai/voices?unnamed=${id}`, { name: 'Sam' })).status).toBe(403)
    expect((await ask('DELETE', `/api/ai/voices?unnamed=${id}`)).status).toBe(403)
    as(JO)
    expect((await ask('POST', `/api/ai/voices?unnamed=${id}`, {})).status).toBe(400)
    expect((await ask('POST', `/api/ai/voices?unnamed=${id}`, { name: 'Voice 4' })).status).toBe(400)
    expect((await ask('POST', `/api/ai/voices?unnamed=${id}`, { name: 'Sam' })).body).toEqual({ named: 'Sam' })
    expect(b.list()[0]).toMatchObject({ name: 'Sam', meetings: [{ id: 'lastweek', how: 'hand' }] })
    expect(b.changes()[0]).toMatchObject({ did: 'named', by: 'Jo' })
    expect((await ask('POST', `/api/ai/voices?unnamed=${id}`, { name: 'Sam' })).status).toBe(404)
  })

  it('stops keeping one that’s nobody', async () => {
    const { ask, b } = setup()
    b.hold({ source: 'lastweek', byId: 'jo1' }, 4, at(2, 0), 2)
    const id = b.heldList()[0].id
    expect(await ask('DELETE', `/api/ai/voices?unnamed=${id}`)).toMatchObject({ status: 200, body: { dropped: id } })
    expect(b.heldList()).toEqual([])
    expect((await ask('DELETE', `/api/ai/voices?unnamed=${id}`)).status).toBe(404)
  })
})
