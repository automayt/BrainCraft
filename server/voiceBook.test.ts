import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import type { IncomingMessage } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { req, res } from './accounts/fakes'
import { AiGate } from './aiProxy'
import { Voices } from './speakers'
import { Transcriber } from './transcribe'
import { BIN_DAYS, VoiceBook, type VoiceFile, voiceFile } from './voiceBook'

/** Voices on a flat plane: how alike two are is plain to see. */
const at = (x: number, y: number) => Float32Array.from([x, y, 0, 0])
const DAY = 86_400_000

/** A book with a clock that's moved by hand, and what it last wrote down. */
function book(load?: unknown, model?: string) {
  const clock = { now: 1_000_000 }
  const kept: { file: VoiceFile | null } = { file: null }
  const b = new VoiceBook({ now: () => clock.now, save: (f) => (kept.file = f), ...(load !== undefined ? { load: () => load } : {}), ...(model ? { model } : {}) })
  return { b, clock, kept }
}

const known = (b: VoiceBook) => b.list().map((x) => `${x.name} ${x.heard}${x.guessed ? ' (worked out)' : ''}`)
const near = (x: number | null) => Math.round((x ?? -9) * 1000) / 1000

describe('what’s remembered of a voice, meeting by meeting', () => {
  it('keeps each meeting’s part apart, and takes one back without losing the rest', () => {
    const { b, clock } = book()
    b.learn('Sam', at(4, 0), 4, 'hand', { source: 'monday', by: 'Jo' })
    clock.now += DAY
    // Another day, someone else was given Sam's name.
    b.learn('Sam', at(0, 4), 4, 'more', { source: 'tuesday' })
    const sam = b.list()[0]
    expect(sam).toMatchObject({ name: 'Sam', heard: 8 })
    expect(sam.meetings).toEqual([
      { id: 'tuesday', heard: 4, first: 1_000_000 + DAY, at: 1_000_000 + DAY, how: 'more' },
      { id: 'monday', heard: 4, first: 1_000_000, at: 1_000_000, how: 'hand', by: 'Jo' },
    ])
    // The two together sound like neither.
    expect(near(b.alike('Sam', at(1, 0)))).toBe(0.707)
    expect(b.takeBack('Sam', 'tuesday', 'Priya')).toBe(true)
    expect(known(b)).toEqual(['Sam 4'])
    expect(near(b.alike('Sam', at(1, 0)))).toBe(1)
    // It wasn't thrown away: it can be put back as it was.
    const [binned] = b.binList()
    expect(binned).toMatchObject({ kind: 'part', name: 'Sam', heard: 4, of: 'Sam', by: 'Priya' })
    expect(b.restore(binned.id)).toBe('Sam')
    expect(known(b)).toEqual(['Sam 8'])
    expect(near(b.alike('Sam', at(1, 0)))).toBe(0.707)
    expect(b.binList()).toEqual([])
  })

  it('forgets the voice when the meeting taken back is the only one it was heard in', () => {
    const { b } = book()
    b.learn('Sam', at(2, 0), 2, 'hand', { source: 'monday' })
    expect(b.takeBack('Sam', 'friday')).toBe(false)
    expect(b.takeBack('Nobody', 'monday')).toBe(false)
    expect(b.takeBack('Sam', 'monday')).toBe(true)
    expect(known(b)).toEqual([])
    expect(b.binList()).toMatchObject([{ kind: 'forgot', name: 'Sam' }])
  })

  it('takes a wrong name back from the meeting it was taught in', () => {
    const { b } = book()
    b.learn('Sam', at(3, 0), 3, 'hand', { source: 'monday' })
    b.learn('Sam', at(0, 2), 2, 'hand', { source: 'tuesday' })
    b.unlearn('Sam', at(0, 2), 2, { source: 'tuesday' })
    expect(b.list()[0].meetings.map((m) => `${m.id} ${m.heard}`)).toEqual(['monday 3'])
    expect(near(b.alike('Sam', at(1, 0)))).toBe(1)
    // All that's left taken back: there's no such voice.
    b.unlearn('Sam', at(3, 0), 3, { source: 'monday' })
    expect(known(b)).toEqual([])
    expect(b.binList()).toEqual([])
  })

  it('keeps a voice to sixteen meetings, the longest ago as one, and loses nothing of the total', () => {
    const { b, clock } = book()
    for (let k = 0; k < 40; k++) {
      clock.now += DAY
      b.learn('Sam', at(1, k % 2), 1 + (k % 3), k === 0 ? 'hand' : 'more', { source: `meeting${k}` })
    }
    const sam = b.list()[0]
    expect(sam.meetings).toHaveLength(16)
    expect(sam.meetings.reduce((n, m) => n + m.heard, 0)).toBe(sam.heard)
    expect(sam.heard).toBe(Array.from({ length: 40 }, (_, k) => 1 + (k % 3)).reduce((a, c) => a + c, 0))
    // The latest fifteen are themselves; the rest are "earlier", from the first day to the last of them.
    expect(sam.meetings.slice(0, 15).map((m) => m.id)).toEqual(Array.from({ length: 15 }, (_, k) => `meeting${39 - k}`))
    expect(sam.meetings[15]).toMatchObject({ id: 'earlier', first: 1_000_000 + DAY, at: 1_000_000 + 25 * DAY, how: 'hand' })
    // Twenty of each kind of sound, whatever was folded.
    expect(near(b.alike('Sam', at(2, 1)))).toBe(1)
    // What a meeting folded away taught can still be taken back.
    b.unlearn('Sam', at(1, 0), 1, { source: 'meeting0' })
    expect(b.list()[0].heard).toBe(sam.heard - 1)
  })
})

describe('forgetting, joining and putting back', () => {
  it('puts a forgotten voice back just as it was', () => {
    const { b, clock } = book()
    b.learn('Sam', at(3, 1), 4, 'guess', { source: 'monday' })
    const before = b.list()
    clock.now += DAY
    expect(b.forget('Sam', 'Jo')).toBe(true)
    expect(b.forget('Sam')).toBe(false)
    expect(known(b)).toEqual([])
    expect(b.best(at(3, 1))).toBeNull()
    const [binned] = b.binList()
    expect(binned).toMatchObject({ kind: 'forgot', name: 'Sam', heard: 4, by: 'Jo', until: clock.now + BIN_DAYS * DAY })
    expect(b.restore(binned.id, 'Jo')).toBe('Sam')
    expect(b.list()).toEqual(before)
    expect(b.restore(binned.id)).toBeNull()
  })

  it('never takes a name from someone who has it by now', () => {
    const { b } = book()
    b.learn('Sam', at(1, 0), 2, 'hand', { source: 'monday' })
    b.forget('Sam')
    // Someone else is Sam now.
    b.learn('Sam', at(0, 1), 3, 'hand', { source: 'tuesday' })
    expect(b.restore(b.binList()[0].id)).toBe('Sam (put back)')
    expect(known(b)).toEqual(['Sam 3', 'Sam (put back) 2'])
    expect(near(b.alike('Sam', at(0, 1)))).toBe(1)
    // And again.
    b.forget('Sam (put back)')
    b.learn('Sam (put back)', at(1, 1), 1)
    b.learn('Sam (put back)', at(1, 1), 1)
    expect(b.restore(b.binList()[0].id)).toBe('Sam (put back) (put back)')
  })

  it('joins two voices that are one person, and takes them apart again exactly', () => {
    const { b, clock } = book()
    b.learn('Sam', at(4, 0), 4, 'hand', { source: 'monday', by: 'Jo' })
    b.learn('Sammy', at(3, 1), 3, 'guess', { source: 'monday' })
    b.learn('Sammy', at(2, 0), 2, 'more', { source: 'tuesday' })
    const before = b.list()
    clock.now += DAY
    expect(b.rename('Sammy', 'sam', 'Priya')).toBe(true)
    expect(known(b)).toEqual(['Sam 9'])
    // The same meeting is one part of the one that stays.
    expect(b.list()[0].meetings.map((m) => `${m.id} ${m.heard}`).sort()).toEqual(['monday 7', 'tuesday 2'])
    const [binned] = b.binList()
    expect(binned).toMatchObject({ kind: 'joined', name: 'Sammy', heard: 5, of: 'Sam', by: 'Priya' })
    expect(b.restore(binned.id)).toBe('Sammy')
    const after = b.list()
    expect(after.map((v) => [v.name, v.heard, v.guessed, v.meetings.map((m) => `${m.id} ${m.heard}`)])).toEqual(before.map((v) => [v.name, v.heard, v.guessed, v.meetings.map((m) => `${m.id} ${m.heard}`)]))
    expect(near(b.alike('Sam', at(1, 0)))).toBe(1)
    expect(near(b.alike('Sammy', at(5, 1)))).toBe(1)
  })

  it('says the one a voice was joined into by the name it has now', () => {
    const { b } = book()
    b.learn('Sam', at(4, 0), 4)
    b.learn('Sammy', at(3, 1), 3)
    b.rename('Sammy', 'Sam')
    b.rename('Sam', 'Samira')
    expect(b.binList()[0]).toMatchObject({ name: 'Sammy', of: 'Samira' })
    // Joined into someone who's been forgotten since: it comes back as itself.
    b.forget('Samira')
    const joined = b.binList().find((x) => x.kind === 'joined')!
    expect(b.restore(joined.id)).toBe('Sammy')
    expect(known(b)).toEqual(['Sammy 3'])
  })

  it('lets go of what’s been forgotten for a month, and deletes for good when asked', () => {
    const { b, clock, kept } = book()
    b.learn('Sam', at(1, 0), 2)
    b.learn('Priya', at(0, 1), 2)
    b.forget('Sam')
    clock.now += (BIN_DAYS - 1) * DAY
    b.forget('Priya')
    expect(b.binList().map((x) => x.name)).toEqual(['Priya', 'Sam'])
    clock.now += 2 * DAY
    expect(b.binList().map((x) => x.name)).toEqual(['Priya'])
    b.flush()
    expect(kept.file!.bin.map((x) => x.voice.name)).toEqual(['Priya'])
    expect(b.purge('nothing')).toBe(false)
    expect(b.purge(b.binList()[0].id, 'Jo')).toBe(true)
    expect(b.binList()).toEqual([])
    expect(b.changes()[0]).toMatchObject({ did: 'deleted', name: 'Priya', by: 'Jo' })
  })

  it('writes down who changed what, the latest first', () => {
    const { b } = book()
    b.learn('Sam', at(1, 0), 2, 'guess', { source: 'monday', by: 'Jo' })
    b.learn('Priya', at(0, 1), 2, 'hand', { source: 'monday', by: 'Jo' })
    b.learn('Sam', at(1, 0), 1, 'more', { source: 'monday', by: 'Jo' })
    b.check('Sam', 'Priya')
    b.check('Sam', 'Priya')
    b.rename('Sam', 'Samira', 'Lee')
    b.rename('Samira', 'Priya', 'Lee')
    b.forget('Priya', 'Lee')
    b.restore(b.binList()[0].id, 'Jo')
    expect(b.changes().map((c) => `${c.by}: ${c.did} ${c.name}${c.to ? ` → ${c.to}` : ''}`)).toEqual([
      'Jo: put back Priya',
      'Lee: forgot Priya',
      'Lee: joined Samira → Priya',
      'Lee: renamed Sam → Samira',
      'Priya: confirmed Sam',
      'Jo: named Priya',
      'Jo: worked out Sam',
    ])
    // No more than a short way back.
    for (let k = 0; k < 200; k++) b.rename(k % 2 ? 'Other' : 'Priya', k % 2 ? 'Priya' : 'Other')
    expect(b.changes()).toHaveLength(80)
  })
})

describe('a meeting still going when a remembered voice is changed', () => {
  it('doesn’t bring back a voice that’s been forgotten since', () => {
    const { b } = book()
    b.learn('Sam', at(2, 0), 2, 'hand', { source: 'monday' })
    b.forget('Sam')
    // The meeting goes on hearing them.
    b.learn('Sam', at(1, 0), 1, 'more', { source: 'monday' })
    expect(known(b)).toEqual([])
    b.unlearn('Sam', at(2, 0), 2, { source: 'monday' })
    expect(known(b)).toEqual([])
    // Named again by a person: that's a voice.
    b.learn('Sam', at(1, 0), 1, 'hand', { source: 'monday' })
    expect(known(b)).toEqual(['Sam 1'])
  })

  it('goes on teaching a voice renamed since, by the name it had', () => {
    const { b } = book()
    b.learn('Sam', at(2, 0), 2, 'hand', { source: 'monday' })
    b.rename('Sam', 'Samira')
    expect(b.nameNow('sam')).toBe('Samira')
    b.learn('Sam', at(1, 0), 1, 'more', { source: 'monday' })
    expect(known(b)).toEqual(['Samira 3'])
    b.unlearn('Sam', at(1, 0), 1, { source: 'monday' })
    expect(known(b)).toEqual(['Samira 2'])
    // Joined into another: theirs.
    b.learn('Priya', at(0, 1), 2)
    b.rename('Samira', 'Priya')
    b.learn('Sam', at(1, 0), 1, 'more', { source: 'monday' })
    expect(known(b)).toEqual(['Priya 5'])
    expect(b.nameNow('Sam')).toBe('Priya')
    // Someone new called Sam is their own voice, and the name is theirs from then on.
    b.learn('Sam', at(1, 1), 2, 'hand', { source: 'tuesday' })
    b.learn('Sam', at(1, 1), 1, 'more', { source: 'tuesday' })
    expect(known(b)).toEqual(['Priya 5', 'Sam 3'])
    expect(b.nameNow('Sam')).toBe('Sam')
    expect(b.nameNow('Nobody')).toBe('Nobody')
    // And once they're forgotten, the name doesn't go back to meaning the voice that had it before.
    b.forget('Sam')
    b.learn('Sam', at(1, 0), 1, 'more', { source: 'monday' })
    expect(known(b)).toEqual(['Priya 5'])
    expect(b.nameNow('Sam')).toBe('Sam')
  })

  it('shows the meeting the new name, and takes back what it taught when the voice turns out to be someone else', () => {
    const b = new VoiceBook()
    const v = new Voices({ book: b })
    v.place('m', at(1, 0), 2)
    v.place('m', at(1, 0), 2)
    v.name('m', 1, 'Sam')
    b.rename('Sam', 'Samira')
    expect(v.nameOf('m', 1)).toBe('Samira')
    v.place('m', at(1, 0), 2)
    expect(known(b)).toEqual(['Samira 3'])
    // Named someone else in the meeting: none of it was Samira's.
    v.name('m', 1, 'Brian')
    expect(known(b)).toEqual(['Brian 3'])
  })

  it('keeps what each meeting taught apart, so the wrong one can be taken back', () => {
    let tick = 0
    const b = new VoiceBook({ now: () => ++tick })
    const v = new Voices({ book: b, recall: 0.9 })
    const hear = (meeting: string, sound: Float32Array, by?: string) => {
      v.place(meeting, sound, 2, undefined, undefined, undefined, by)
      return v.place(meeting, sound, 2, undefined, undefined, undefined, by)!
    }
    v.name('monday', hear('monday', at(1, 0), 'Jo'), 'Sam')
    // On Tuesday someone else is named Sam by mistake.
    v.name('tuesday', hear('tuesday', at(0, 1), 'Lee'), 'Sam')
    const sam = b.list()[0]
    expect(sam.meetings.map((m) => [m.heard, m.how, m.by])).toEqual([
      [2, 'hand', 'Lee'],
      [2, 'hand', 'Jo'],
    ])
    // Neither is known as Sam on Wednesday: what's remembered sounds like neither.
    expect(v.nameOf('wednesday', hear('wednesday', at(1, 0)))).toBeNull()
    // Tuesday's taken back: Sam is Sam again.
    expect(b.takeBack('Sam', sam.meetings[0].id)).toBe(true)
    expect(v.nameOf('thursday', hear('thursday', at(1, 0)))).toBe('Sam')
    expect(v.nameOf('thursday', hear('thursday', at(0, 1)))).toBeNull()
    // The names of meetings say nothing of who was in them.
    expect(sam.meetings.every((m) => /^[\w-]{10}$/.test(m.id) && !m.id.includes('day'))).toBe(true)
  })
})

describe('a meeting that doesn’t sound like the rest of a voice', () => {
  it('is pointed out, with how alike it is to the rest', () => {
    const { b } = book()
    b.learn('Sam', at(4, 0.4), 4, 'hand', { source: 'monday' })
    b.learn('Sam', at(3, 0), 3, 'more', { source: 'tuesday' })
    // Someone else, given Sam's name on Wednesday.
    b.learn('Sam', at(0.5, 5), 5, 'hand', { source: 'wednesday' })
    b.learn('Priya', at(0, 2), 2, 'hand', { source: 'wednesday' })
    const bars = { threshold: 0.72, same: 0.87, recall: 0.9 }
    const fits = (name: string) => b.list(bars).find((v) => v.name === name)!.meetings.map((m) => `${m.id} ${m.fits}${m.odd ? ' odd' : ''}`).sort()
    // The rest is a little unlike every meeting while someone else is in it: only the least like it is the odd one.
    expect(fits('Sam')).toEqual(['monday 0.65', 'tuesday 0.64', 'wednesday 0.16 odd'])
    // One meeting has no rest to be unlike.
    expect(fits('Priya')).toEqual(['wednesday undefined'])
    // Taken back: what's left is all one voice.
    b.takeBack('Sam', 'wednesday')
    expect(fits('Sam')).toEqual(['monday 1', 'tuesday 1'])
    // Two meetings that aren't alike: the one heard less is likelier the mistake.
    b.learn('Lee', at(6, 0), 6, 'hand', { source: 'monday' })
    b.learn('Lee', at(0, 2), 2, 'hand', { source: 'tuesday' })
    expect(fits('Lee')).toEqual(['monday 0', 'tuesday 0 odd'])
    // Not asked how alike is alike: nothing's called odd.
    expect(b.list().every((v) => v.meetings.every((m) => m.fits === undefined && m.odd === undefined))).toBe(true)
    expect(b.list({ same: 0.87, recall: 0.9 })[1].meetings.every((m) => m.odd === undefined)).toBe(true)
  })
})

describe('voices that sound alike', () => {
  it('says which remembered voices could be taken for each other, and which are likely one person', () => {
    const { b } = book()
    b.learn('Sam', at(1, 0), 4)
    b.learn('Sammy', at(0.99, 0.1), 4)
    b.learn('Priya', at(0.85, 0.53), 4)
    b.learn('Lee', at(0, 1), 4)
    const alike = Object.fromEntries(b.list({ same: 0.87, recall: 0.9 }).map((v) => [v.name, v.alike?.map((a) => `${a.name} ${a.score}${a.same ? ' same' : ''}`)]))
    expect(alike).toEqual({ Sam: ['Sammy 0.99 same', 'Priya 0.85'], Sammy: ['Sam 0.99 same', 'Priya 0.9 same'], Priya: ['Sammy 0.9 same', 'Sam 0.85'], Lee: undefined })
    // Not asked for: not worked out.
    expect(b.list().every((v) => v.alike === undefined)).toBe(true)
  })
})

describe('the file the voices are kept in', () => {
  it('reads voices kept the first way: one total each', () => {
    const { b, kept } = book([
      { name: 'Sam', sum: [3, 0, 0, 0], heard: 3, updated: 500 },
      { name: 'Priya', sum: [0, 2, 0, 0], heard: 2, updated: 700, guessed: true },
    ])
    expect(known(b)).toEqual(['Priya 2 (worked out)', 'Sam 3'])
    expect(b.list()[1].meetings).toEqual([{ id: 'earlier', heard: 3, first: 500, at: 500, how: 'hand' }])
    expect(near(b.alike('Sam', at(1, 0)))).toBe(1)
    // More of them goes beside what was there.
    b.learn('Sam', at(1, 0), 1, 'more', { source: 'monday' })
    b.flush()
    expect(kept.file!.version).toBe(2)
    expect(known(new VoiceBook({ load: () => kept.file }))).toEqual(['Priya 2 (worked out)', 'Sam 4'])
  })

  it('writes down everything, and reads it back the same: meetings, the bin and the changes', () => {
    const { b, clock, kept } = book(undefined, 'model-a')
    b.learn('Sam', at(0.123456789, 5), 4, 'hand', { source: 'monday', by: 'Jo' })
    clock.now += DAY
    b.learn('Sam', at(1, 0), 2, 'more', { source: 'tuesday' })
    b.learn('Priya', at(0, 1), 2, 'guess', { source: 'tuesday' })
    b.learn('Lee', at(1, 1), 2)
    b.rename('Lee', 'Priya', 'Jo')
    b.takeBack('Sam', 'tuesday', 'Jo')
    b.forget('Priya', 'Jo')
    b.flush()
    expect(kept.file!.model).toBe('model-a')
    const again = new VoiceBook({ load: () => JSON.parse(JSON.stringify(kept.file)), now: () => clock.now })
    expect(again.list()).toEqual(b.list())
    expect(again.binList()).toEqual(b.binList())
    expect(again.changes()).toEqual(b.changes())
    // To the last digit a voiceprint has.
    expect(again.alike('Sam', at(0.123456789, 5))).toBeCloseTo(1, 10)
    // And what's in the bin can still be put back after a restart.
    expect(again.restore(again.binList().find((x) => x.kind === 'part')!.id)).toBe('Sam')
    expect(known(again)).toEqual(['Sam 6'])
  })

  it('reads back only what makes sense', () => {
    const { b, kept } = book()
    b.learn('Sam', at(1, 0), 2, 'hand', { source: 'monday' })
    b.forget('Sam')
    b.learn('Priya', at(0, 1), 2)
    b.flush()
    const file = JSON.parse(JSON.stringify(kept.file)) as VoiceFile
    const good = file.voices[0]
    const odd = new VoiceBook({
      now: () => 1_000_000,
      load: () => ({
        ...file,
        voices: [
          good,
          { ...good, name: 'priya', parts: [{ ...good.parts[0], heard: 9 }] },
          { ...good, name: 'Cut', parts: [{ ...good.parts[0], sum: 'AAAA' }, { ...good.parts[0], id: 'x' }] },
          // Two numbers long, then four: the second isn't the same kind of voiceprint.
          { ...good, name: 'Short', parts: [{ ...good.parts[0], sum: 'AACAPwAAAAA=', heard: 3 }, { ...good.parts[0], id: 'x' }] },
          { ...good, name: 'NoParts', parts: [] },
          { ...good, name: 'BadPart', parts: [{ ...good.parts[0], id: '../x' }, { ...good.parts[0], heard: 0 }, { ...good.parts[0], sum: 'not base64 at all!' }] },
          { ...good, name: '[\n]' },
          null,
          'voice',
        ],
        bin: [...file.bin, { id: 'x', kind: 'forgot', voice: good }, { id: 'abcdef', kind: 'stolen', voice: good }, { id: 'abcdefg', kind: 'forgot', voice: null }],
        log: [...file.log, { did: 'hacked', name: 'Sam' }, { did: 'forgot' }, 7],
      }),
    })
    // One Priya (the first); a part that's cut short is left out; and so is one of another length than the voice's first.
    expect(known(odd)).toEqual(['Cut 2', 'Priya 2', 'Short 3'])
    expect(odd.list().map((v) => v.meetings.length)).toEqual([1, 1, 1])
    expect(odd.alike('Short', Float32Array.from([1, 0]))).toBe(1)
    expect(odd.binList().map((x) => x.name)).toEqual(['Sam'])
    expect(odd.changes()).toHaveLength(file.log.length)
    expect(new VoiceBook({ load: () => ({ voices: 'none', bin: 3, log: {} }) }).list()).toEqual([])
    expect(
      new VoiceBook({
        load: () => {
          throw new Error('gone')
        },
      }).list(),
    ).toEqual([])
  })

  describe('on disk', () => {
    const dirs: string[] = []
    const dir = () => {
      const d = mkdtempSync(join(tmpdir(), 'bc-voices-'))
      dirs.push(d)
      return d
    }
    afterEach(() => {
      for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true })
    })

    it('never writes over a file it couldn’t read: it’s set aside, and the server says so', () => {
      const d = dir()
      const path = join(d, 'voices.json')
      writeFileSync(path, '{"version":2,"voices":[{"name":"Sam","pa')
      const said: string[] = []
      const b = new VoiceBook(voiceFile(path, (l) => said.push(l), () => Date.UTC(2026, 11, 15, 9, 30)))
      expect(b.list()).toEqual([])
      expect(existsSync(path)).toBe(false)
      const aside = readdirSync(d).find((f) => f.startsWith('voices.unreadable-'))!
      expect(aside).toBe('voices.unreadable-2026-12-15T09-30-00-000Z.json')
      expect(readFileSync(join(d, aside), 'utf8')).toBe('{"version":2,"voices":[{"name":"Sam","pa')
      expect(said.join(' ')).toMatch(/couldn't read .*voices\.json.*set aside as .*unreadable/)
      // What's learnt now goes in a new file; the one set aside is still there.
      b.learn('Priya', at(0, 1), 2)
      b.flush()
      expect((JSON.parse(readFileSync(path, 'utf8')) as VoiceFile).voices.map((v) => v.name)).toEqual(['Priya'])
      expect(existsSync(join(d, aside))).toBe(true)
      // Something that parses but isn't ours is set aside too.
      writeFileSync(path, '{"hello":"world"}')
      expect(new VoiceBook(voiceFile(path)).list()).toEqual([])
      expect(readdirSync(d).filter((f) => f.startsWith('voices.unreadable-'))).toHaveLength(2)
    })

    it('keeps the file as it was a day ago beside it', () => {
      const d = dir()
      const path = join(d, 'voices.json')
      const clock = { now: Date.now() }
      const files = voiceFile(path, () => {}, () => clock.now)
      const b = new VoiceBook(files)
      b.learn('Sam', at(1, 0), 2)
      b.flush()
      // Nothing to copy the first time.
      expect(existsSync(join(d, 'voices.backup.json'))).toBe(false)
      b.learn('Priya', at(0, 1), 2)
      b.flush()
      const names = (f: string) => (JSON.parse(readFileSync(join(d, f), 'utf8')) as VoiceFile).voices.map((v) => v.name)
      expect(names('voices.backup.json')).toEqual(['Sam'])
      // Later the same day: the copy stays.
      b.forget('Sam')
      b.forget('Priya')
      b.flush()
      expect(names('voices.json')).toEqual([])
      expect(names('voices.backup.json')).toEqual(['Sam'])
      // The next day it's copied afresh before writing.
      const old = new Date(Date.now() - 2 * DAY)
      utimesSync(join(d, 'voices.backup.json'), old, old)
      b.learn('Lee', at(1, 1), 2)
      b.flush()
      expect(names('voices.backup.json')).toEqual([])
      expect(names('voices.json')).toEqual(['Lee'])
      expect(readdirSync(d).sort()).toEqual(['voices.backup.json', 'voices.json'])
    })

    it('sets aside voices made with another speaker model, and takes them back with theirs', () => {
      const d = dir()
      const path = join(d, 'voices.json')
      const a = new VoiceBook({ ...voiceFile(path, () => {}, Date.now, 'small.onnx (10 bytes)'), model: 'small.onnx (10 bytes)' })
      a.learn('Sam', at(1, 0), 2)
      a.flush()
      const said: string[] = []
      const b = new VoiceBook({ ...voiceFile(path, (l) => said.push(l), Date.now, 'big.onnx (99 bytes)'), model: 'big.onnx (99 bytes)' })
      expect(b.list()).toEqual([])
      expect(said.join(' ')).toMatch(/another speaker model \(small\.onnx \(10 bytes\)\)/)
      expect(readdirSync(d)).toEqual(['voices.small.onnx_10_bytes_.json'])
      // The same model reads its own; a file from before models were written down is taken as this one's.
      expect(known(new VoiceBook(voiceFile(join(d, 'voices.small.onnx_10_bytes_.json'), () => {}, Date.now, 'small.onnx (10 bytes)')))).toEqual(['Sam 2'])
      writeFileSync(path, JSON.stringify([{ name: 'Old', sum: [1, 0, 0, 0], heard: 5, updated: 1 }]))
      expect(known(new VoiceBook(voiceFile(path, () => {}, Date.now, 'big.onnx (99 bytes)')))).toEqual(['Old 5'])
    })

    it('keeps a copy of a file from before meetings were kept apart, as it was', () => {
      const d = dir()
      const path = join(d, 'voices.json')
      const old = JSON.stringify([{ name: 'Sam', sum: [3, 0, 0, 0], heard: 3, updated: 500 }])
      writeFileSync(path, old)
      const b = new VoiceBook(voiceFile(path))
      b.learn('Sam', at(1, 0), 1, 'more', { source: 'monday' })
      b.flush()
      expect((JSON.parse(readFileSync(path, 'utf8')) as VoiceFile).version).toBe(2)
      expect(readFileSync(join(d, 'voices.before-meetings.json'), 'utf8')).toBe(old)
      // Only the once: a later old-style file (put there by hand) doesn't replace the copy.
      writeFileSync(path, JSON.stringify([{ name: 'Other', sum: [1, 0, 0, 0], heard: 1, updated: 1 }]))
      expect(known(new VoiceBook(voiceFile(path)))).toEqual(['Other 1'])
      expect(readFileSync(join(d, 'voices.before-meetings.json'), 'utf8')).toBe(old)
    })
  })
})

describe('voices as a file to take elsewhere', () => {
  it('brings in the voices it doesn’t know, and leaves the ones it does as they are', () => {
    const { b } = book(undefined, 'model-a')
    b.learn('Sam', at(3, 0), 3, 'hand', { source: 'monday', by: 'Jo' })
    b.learn('Priya', at(0, 2), 2, 'guess', { source: 'monday' })
    const file = JSON.parse(JSON.stringify(b.exported())) as unknown
    expect(file).toMatchObject({ braincraft: 'voices', version: 2, model: 'model-a', dims: 4 })
    const { b: there } = book(undefined, 'model-a')
    there.learn('Sam', at(0, 1), 9)
    expect(there.bringIn(file, 'Lee')).toEqual({ added: ['Priya'], known: ['Sam'], unfit: [] })
    expect(known(there)).toEqual(['Priya 2 (worked out)', 'Sam 9'])
    expect(near(there.alike('Priya', at(0, 1)))).toBe(1)
    expect(there.changes()[0]).toMatchObject({ did: 'brought in', name: 'Priya', by: 'Lee' })
    // Its own voice there: not the same one by another name.
    expect(there.list()[0].id).not.toBe(b.list()[0].id)
  })

  it('takes nothing from another model, or of another length, or that isn’t voices', () => {
    const { b } = book(undefined, 'model-a')
    b.learn('Sam', at(3, 0), 3)
    const file = JSON.parse(JSON.stringify(b.exported())) as { voices: unknown[] }
    expect(book(undefined, 'model-b').b.bringIn(file)).toEqual({ added: [], known: [], unfit: ['Sam'] })
    // Nothing remembered yet, but the server knows how long its voiceprints are.
    expect(book().b.bringIn(file, undefined, 192)).toEqual({ added: [], known: [], unfit: ['Sam'] })
    expect(book().b.bringIn(file, undefined, 4)).toEqual({ added: ['Sam'], known: [], unfit: [] })
    const { b: other } = book()
    other.learn('Lee', Float32Array.from([1, 0, 0, 0, 0, 0]), 2)
    expect(other.bringIn(file)).toEqual({ added: [], known: [], unfit: ['Sam'] })
    for (const bad of [null, 'voices', [], {}, { braincraft: 'board', voices: [] }, { braincraft: 'voices', voices: 'all' }]) expect(book().b.bringIn(bad)).toBeNull()
    expect(book().b.bringIn({ braincraft: 'voices', voices: [{ name: 'X' }, 3, { name: 'Y', parts: [{ id: 'm', heard: 1, sum: '' }] }] })).toEqual({ added: [], known: [], unfit: [] })
  })
})

describe('looking after the voices from the app', () => {
  const setup = (person?: { name?: string; admin: boolean }) => {
    const b = new VoiceBook()
    let next: Float32Array = at(1, 0)
    const voices = new Voices({ book: b })
    const gate = new AiGate({ password: '', equal: (x, y) => x === y, visitor: () => '1.2.3.4', limit: 1000 })
    const t = new Transcriber({
      baseUrl: 'http://whisper.test/v1',
      model: 'whisper-1',
      gate,
      fetch: (async () => new Response(JSON.stringify({ text: 'hi' }), { status: 200 })) as typeof fetch,
      voices: { embedder: { embed: () => next }, voices, who: () => 'me', book: b, ...(person ? { person: () => person } : {}) },
    })
    const call = async (method: string, path: string, body?: unknown) => {
      const r = res()
      const chunk = body === undefined ? Buffer.alloc(0) : Buffer.isBuffer(body) ? body : Buffer.from(JSON.stringify(body))
      const request = Object.assign(req(method, { 'content-type': 'application/json', 'x-braincraft': '1' }), {
        on(event: string, fn: (x?: unknown) => void) {
          if (event === 'data' && chunk.length) fn(chunk)
          if (event === 'end') fn()
          return this
        },
      }) as unknown as IncomingMessage
      await t.voicesRoute(request, r, new URL(`http://localhost${path}`))
      const out = await r.reply
      return { status: out.status, body: out.body as Record<string, unknown> }
    }
    const teach = (name: string, sound: Float32Array, meeting: string, heard = 2) => b.learn(name, sound, heard, 'hand', { source: meeting })
    const names = async () => ((await call('GET', '/api/ai/voices')).body.voices as { name: string }[]).map((v) => v.name)
    return { b, call, teach, names, sound: (s: Float32Array) => (next = s) }
  }

  it('lists them with their meetings, look-alikes, the bin and what changed', async () => {
    const { call, teach } = setup()
    teach('Sam', at(1, 0), 'monday')
    teach('Sammy', at(1, 0.05), 'tuesday')
    const { status, body } = await call('GET', '/api/ai/voices')
    expect(status).toBe(200)
    expect(body).toMatchObject({ binDays: BIN_DAYS, bin: [], can: { files: true, remove: true } })
    expect(body.voices).toMatchObject([
      { name: 'Sam', heard: 2, meetings: [{ id: 'monday', heard: 2, how: 'hand' }], alike: [{ name: 'Sammy', same: true }] },
      { name: 'Sammy', heard: 2, alike: [{ name: 'Sam', same: true }] },
    ])
    expect((body.changes as unknown[]).length).toBe(2)
  })

  it('forgets one and puts it back', async () => {
    const { call, teach, names } = setup({ name: 'Jo', admin: false })
    teach('Sam', at(1, 0), 'monday')
    const gone = await call('DELETE', '/api/ai/voices?name=sam')
    expect(gone).toMatchObject({ status: 200, body: { forgot: 'sam' } })
    expect(await names()).toEqual([])
    const bin = (await call('GET', '/api/ai/voices')).body.bin as { id: string; by: string }[]
    expect(bin).toMatchObject([{ id: gone.body.binned, name: 'Sam', kind: 'forgot', by: 'Jo' }])
    expect(await call('POST', `/api/ai/voices?back=${bin[0].id}`)).toMatchObject({ status: 200, body: { back: 'Sam' } })
    expect(await names()).toEqual(['Sam'])
    expect((await call('POST', `/api/ai/voices?back=${bin[0].id}`)).status).toBe(404)
    expect((await call('DELETE', '/api/ai/voices?name=Nobody')).status).toBe(404)
    expect((await call('DELETE', '/api/ai/voices')).status).toBe(400)
  })

  it('takes back what one meeting taught', async () => {
    const { call, teach, b } = setup()
    teach('Sam', at(1, 0), 'monday')
    teach('Sam', at(0, 1), 'tuesday', 3)
    expect((await call('DELETE', '/api/ai/voices?name=Sam&meeting=friday')).status).toBe(404)
    const took = await call('DELETE', '/api/ai/voices?name=Sam&meeting=tuesday')
    expect(took).toMatchObject({ status: 200, body: { tookBack: 'Sam' } })
    expect(b.list()[0]).toMatchObject({ heard: 2, meetings: [{ id: 'monday' }] })
    expect((await call('POST', `/api/ai/voices?back=${took.body.binned as string}`)).body).toEqual({ back: 'Sam' })
    expect(b.list()[0].heard).toBe(5)
  })

  it('says a worked-out name is right, corrects a name, and joins two', async () => {
    const { call, b, names } = setup({ name: 'Jo', admin: false })
    b.learn('Sam', at(1, 0), 2, 'guess')
    b.learn('Priya', at(0, 1), 2)
    expect(await call('PATCH', '/api/ai/voices?name=Sam', { checked: true })).toMatchObject({ status: 200, body: { checked: 'Sam' } })
    expect(b.unchecked('Sam')).toBe(false)
    expect((await call('PATCH', '/api/ai/voices?name=Nobody', { checked: true })).status).toBe(404)
    expect(await call('PATCH', '/api/ai/voices?name=Sam', { name: 'Samira' })).toEqual({ status: 200, body: { renamed: 'Sam', name: 'Samira' } })
    const joined = await call('PATCH', '/api/ai/voices?name=Samira', { name: 'priya' })
    expect(joined).toMatchObject({ status: 200, body: { renamed: 'Samira', name: 'Priya', joined: true } })
    expect(await names()).toEqual(['Priya'])
    // And apart again.
    await call('POST', `/api/ai/voices?back=${joined.body.binned as string}`)
    expect(await names()).toEqual(['Priya', 'Samira'])
    expect(b.changes().every((c) => c.by === 'Jo' || c.did === 'named' || c.did === 'worked out')).toBe(true)
    expect((await call('PATCH', '/api/ai/voices?name=Priya', {})).status).toBe(400)
  })

  it('keeps the file of voices, and deleting for good, to admins where people have accounts', async () => {
    const member = setup({ name: 'Jo', admin: false })
    member.teach('Sam', at(1, 0), 'monday')
    expect(((await member.call('GET', '/api/ai/voices')).body.can as object)).toEqual({ files: false, remove: false })
    expect((await member.call('GET', '/api/ai/voices?file=1')).status).toBe(403)
    expect((await member.call('POST', '/api/ai/voices?file=1', { braincraft: 'voices', voices: [] })).status).toBe(403)
    const gone = await member.call('DELETE', '/api/ai/voices?name=Sam')
    expect((await member.call('DELETE', `/api/ai/voices?binned=${gone.body.binned as string}`)).status).toBe(403)
    expect(member.b.binList()).toHaveLength(1)

    const admin = setup({ name: 'Lee', admin: true })
    admin.teach('Sam', at(1, 0), 'monday')
    const file = await admin.call('GET', '/api/ai/voices?file=1')
    expect(file).toMatchObject({ status: 200, body: { braincraft: 'voices', voices: [{ name: 'Sam' }] } })
    const out = await admin.call('DELETE', '/api/ai/voices?name=Sam')
    expect(await admin.call('DELETE', `/api/ai/voices?binned=${out.body.binned as string}`)).toMatchObject({ status: 200 })
    expect((await admin.call('DELETE', `/api/ai/voices?binned=${out.body.binned as string}`)).status).toBe(404)
    expect(admin.b.binList()).toEqual([])
    // Brought back in from the file.
    expect((await admin.call('POST', '/api/ai/voices?file=1', file.body)).body).toEqual({ added: ['Sam'], known: [], unfit: [] })
    expect((await admin.call('POST', '/api/ai/voices?file=1', file.body)).body).toEqual({ added: [], known: ['Sam'], unfit: [] })
    expect((await admin.call('POST', '/api/ai/voices?file=1', Buffer.from('{"nope'))).status).toBe(400)
    expect((await admin.call('POST', '/api/ai/voices?file=1', { some: 'thing' })).status).toBe(400)
  })

  it('takes no voices made by a model whose voiceprints are another length', async () => {
    const { call, sound } = setup()
    sound(Float32Array.from([1, 0, 0, 0, 0, 0, 0, 0]))
    const from = book()
    from.b.learn('Sam', at(1, 0), 2)
    // This server's model makes voiceprints of eight numbers; the file's are of four.
    expect((await call('POST', '/api/ai/voices?file=1', from.b.exported())).body).toEqual({ added: [], known: [], unfit: ['Sam'] })
    sound(at(1, 0))
  })
})
