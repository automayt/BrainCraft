import { afterEach, describe, expect, it, vi } from 'vitest'
import { applyOps } from '../api/ops'
import { Editor } from '../editor/Editor'
import { inFrame } from '../editor/meetingViews'
import * as B from '../model/board'
import { ALL_PICKS } from '../model/meeting'
import type { MeetingRecord } from '../model/meetingReplay'
import { parseReview } from '../model/meetingReview'
import { fakeMeasure } from '../model/test-helpers'
import type { BoardFile, Id } from '../model/types'
import type { Workspace } from '../store/workspace'
import { boardMeetings, meetingAtHand, meetingPeople, meetingWith, peopleIn, recordOf, renamePerson, saveRecord } from './meetingFiles'

// Sam was heard as two voices: by name, and as "Voice 3" from the far end of the room.
const review = parseReview(`Title: Q3 launch planning
Outcomes:
- Decision: Launch moves to May
- Action: Book the venue | Voice 3 | 2026-11-20
Ideas:
- 0:45 | Sam | Launch > Venue | 1 | Three venues downtown are all under budget
- 2:10 | Brian | Launch > Date | 2 | May avoids the conference clash
- 3:05 | Voice 3 | Budget | 2 | Catering can come out of marketing
`)
const lines = [
  { at: 45_000, text: 'There are three venues downtown.', who: 'Sam' },
  { at: 130_000, text: 'May avoids the conference.', who: 'Brian' },
  { at: 185_000, text: 'Catering can come out of marketing.', who: 'Voice 3' },
]

/** A meeting framed and reviewed, its record kept in a file with the board (files held in memory here). */
async function meeting(o: { server?: string; heard?: string[] } = {}) {
  const editor = new Editor(B.emptyBoard(), fakeMeasure)
  const made = applyOps(editor.board, [{ op: 'createNote', text: 'Transcript', color: 'white', at: { x: 0, y: 0 } }], { measure: fakeMeasure })
  const framed = applyOps(made.board, [{ op: 'createFrame', title: 'Meeting', around: made.board.items.map((i) => i.id) }], { measure: fakeMeasure })
  editor.load(framed.board)
  const frame: Id = framed.results[0].id!
  const files = new Map<string, Blob>()
  let n = 0
  const ws = {
    server: o.server ?? null,
    keepMadeFile: async (name: string, type: string, data: Blob) => {
      const id = `file${++n}`
      files.set(id, data)
      editor.addFile({ id, name, type, size: data.size, at: n })
      return id
    },
    fileBlob: async (f: BoardFile) => files.get(f.id) ?? null,
    deleteFile: async () => {},
  } as unknown as Workspace
  const record: MeetingRecord = { v: 2, title: 'Q3 launch planning', started: 0, length: 240_000, lines, steps: [], review, picks: ALL_PICKS, ...(o.heard ? { heard: o.heard } : {}) }
  editor.polishMeeting({ frame, title: record.title, review, detail: 3, picks: ALL_PICKS, length: record.length, howLong: '4 min', lines, people: ['Sam', 'Brian', 'Voice 3'], arrange: true })
  await saveRecord(ws, editor, frame, record)
  return { editor, ws, frame, files }
}

/** What the server was asked, with a server that says yes to it all. */
function serverAsked() {
  const asked: string[] = []
  vi.stubGlobal('fetch', async (url: URL, init: RequestInit) => {
    asked.push(`${init.method} ${url.pathname}${url.search} ${typeof init.body === 'string' ? init.body : ''}`.trim())
    return new Response(JSON.stringify({ named: 'Sam', name: 'Samira' }), { status: 200 })
  })
  return asked
}
afterEach(() => vi.unstubAllGlobals())

/** The names down the side of the speaker timeline. */
const rows = (editor: Editor, frame: Id) =>
  inFrame(editor.board, frame)
    .filter((i) => i.meeting?.view === 'timeline' && ['Sam', 'Brian', 'Voice 3', 'Samira'].includes(i.text.trim()))
    .map((i) => i.text.trim())
    .sort()
const everywhere = (editor: Editor) => JSON.stringify(editor.board.items)

describe('who was in a meeting, put right afterwards', () => {
  it('makes two of them one person: one name in the record, one row on the timeline', async () => {
    const { editor, ws, frame } = await meeting()
    expect(await meetingPeople(ws, editor, frame)).toEqual(['Sam', 'Brian', 'Voice 3'])
    expect(rows(editor, frame)).toEqual(['Brian', 'Sam', 'Voice 3'])

    await renamePerson(ws, editor, frame, 'Voice 3', 'Sam')

    // Everything either said is Sam's: the transcript, the ideas, what was set to do.
    const record = (await recordOf(ws, editor, frame)) as MeetingRecord
    expect(record.lines.map((l) => l.who)).toEqual(['Sam', 'Brian', 'Sam'])
    expect(record.review!.ideas.map((i) => i.who)).toEqual(['Sam', 'Brian', 'Sam'])
    expect(record.review!.outcomes.find((o) => o.kind === 'action')!.who).toBe('Sam')
    expect(await meetingPeople(ws, editor, frame)).toEqual(['Sam', 'Brian'])
    // One row for Sam, with what was said in either voice on it; no "Voice 3" left anywhere on the board.
    expect(rows(editor, frame)).toEqual(['Brian', 'Sam'])
    expect(everywhere(editor)).not.toContain('Voice 3')
    const cards = inFrame(editor.board, frame).filter((i) => i.meeting?.view === 'timeline')
    expect(cards.some((i) => i.text.includes('Catering can come out of marketing'))).toBe(true)
    expect(editor.status).toBe('“Voice 3” and “Sam” are one person everywhere in this meeting')
  })

  it('takes a name written another way for the same person', async () => {
    const { editor, ws, frame } = await meeting()
    await renamePerson(ws, editor, frame, 'Voice 3', 'sam')
    const record = (await recordOf(ws, editor, frame)) as MeetingRecord
    // Whoever is counted goes by lower and upper case alike, so they're one row.
    expect(new Set(record.lines.map((l) => l.who?.toLowerCase()))).toEqual(new Set(['sam', 'brian']))
    expect(editor.status).toContain('are one person')
  })

  it('only renames when the name is nobody else’s', async () => {
    const { editor, ws, frame } = await meeting()
    await renamePerson(ws, editor, frame, 'Sam', 'Samira')
    const record = (await recordOf(ws, editor, frame)) as MeetingRecord
    expect(record.lines.map((l) => l.who)).toEqual(['Samira', 'Brian', 'Voice 3'])
    expect(rows(editor, frame)).toEqual(['Brian', 'Samira', 'Voice 3'])
    expect(editor.status).toBe('“Sam” is “Samira” everywhere in this meeting')
  })

  it('tells the server whose voice it was: one kept without a name is named, one it remembers is renamed', async () => {
    const asked = serverAsked()
    const { editor, ws, frame } = await meeting({ server: 'https://bc.test/sub', heard: ['mtg-one-01'] })
    // "Voice 3" is one the server kept from this meeting: it's Sam's voice from now on.
    await renamePerson(ws, editor, frame, 'Voice 3', 'Sam', { password: 'pw', unnamed: 'held 3' })
    expect(asked).toEqual(['POST /sub/api/ai/voices?unnamed=held%203 {"name":"Sam"}'])
    // Where the server keeps the meeting's voices outlives the change.
    expect(((await recordOf(ws, editor, frame)) as MeetingRecord).heard).toEqual(['mtg-one-01'])
    asked.length = 0
    // Brian is remembered by that name: known by the new one.
    await renamePerson(ws, editor, frame, 'Brian', 'Bryan', { password: 'pw' })
    expect(asked).toEqual(['PATCH /sub/api/ai/voices?name=Brian {"name":"Bryan"}'])
    asked.length = 0
    // A name the server didn't take for the voice, put right: the kept voice is named, and nobody remembered is renamed.
    await renamePerson(ws, editor, frame, 'Bryan', 'Lee', { password: 'pw', unnamed: 'held 2' })
    expect(asked).toEqual(['POST /sub/api/ai/voices?unnamed=held%202 {"name":"Lee"}'])
    asked.length = 0
    // The name came from the server (the voice was named there): only the board catches up.
    await renamePerson(ws, editor, frame, 'Lee', 'Ann', { password: 'pw', local: true })
    await renamePerson(ws, editor, frame, 'Ann', 'Jo', { unnamed: 'held 9', local: true })
    expect(asked).toEqual([])
    expect(((await recordOf(ws, editor, frame)) as MeetingRecord).lines.map((l) => l.who)).toEqual(['Sam', 'Jo', 'Sam'])
  })

  it('asks the server nothing when a voice it doesn’t keep is named, or one is given only a number', async () => {
    const asked = serverAsked()
    const { editor, ws, frame } = await meeting({ server: 'https://bc.test' })
    // From before voices were kept unnamed: there's nothing of "Voice 3" to name.
    await renamePerson(ws, editor, frame, 'Voice 3', 'Lee')
    await renamePerson(ws, editor, frame, 'Sam', 'Voice 9', { unnamed: 'held 1' })
    expect(asked).toEqual([])
    expect(((await recordOf(ws, editor, frame)) as MeetingRecord).lines.map((l) => l.who)).toEqual(['Voice 9', 'Brian', 'Lee'])
  })

  it('leaves a timeline someone changed by hand as they made it', async () => {
    const { editor, ws, frame } = await meeting()
    const card = inFrame(editor.board, frame).find((i) => i.meeting?.view === 'timeline' && i.text.includes('Catering'))!
    editor.load(B.updateItem(editor.board, card.id, (i) => ({ ...i, text: 'Catering: my own words' })))
    await renamePerson(ws, editor, frame, 'Voice 3', 'Sam')
    expect(everywhere(editor)).toContain('Catering: my own words')
    // The record is put right all the same.
    expect(((await recordOf(ws, editor, frame)) as MeetingRecord).lines.map((l) => l.who)).toEqual(['Sam', 'Brian', 'Sam'])
  })
})

describe('the people of a meeting, to know them by', () => {
  const said = (who: string | undefined, text: string, o: { unclear?: true } = {}) => ({ at: 0, text, ...(who ? { who } : {}), ...o })

  it('lists them as they were first heard, with how much each said', () => {
    const people = peopleIn({
      lines: [said('Voice 2', 'Right.'), said('Sam', 'OK.'), said(undefined, 'Nobody in particular said this.'), said('Voice 2', 'Let’s look at the three venues downtown before we settle the date.'), said('Sam', 'Fine by me.'), said('Voice 2', 'Yes.')],
      review,
    })
    expect(people.map((p) => [p.name, p.lines])).toEqual([['Voice 2', 3], ['Sam', 2], ['Brian', 0], ['Voice 3', 0]])
    // Named only in the review's ideas: nothing they said is to hand.
    expect('said' in people[2]).toBe(false)
  })

  it('quotes the first thing of a sentence’s length each said, or else the longest', () => {
    const [long, short, mumbled] = peopleIn({
      lines: [
        said('Jo', 'Mm.'),
        said('Jo', 'I think we should move the launch to the second week of May.'),
        said('Jo', 'And another much longer thing said later on that would tell you just as well who was talking here.'),
        said('Lee', 'Yes.'),
        said('Lee', 'Sounds good to me.'),
        said('Lee', 'OK.'),
        said('Ann', 'something about the [unclear: budget] maybe and the rest of what was planned', { unclear: true }),
        said('Ann', 'Hm.'),
      ],
    })
    expect(long.said).toBe('I think we should move the launch to the second week of May.')
    expect(short.said).toBe('Sounds good to me.')
    // What wasn't heard clearly doesn't say who's talking.
    expect(mumbled.said).toBe('Hm.')
    const [wordy] = peopleIn({ lines: [said('Jo', `${'word '.repeat(60)}end`)] })
    expect(wordy.said).toHaveLength(158)
    expect(wordy.said!.endsWith('…')).toBe(true)
  })
})

describe('the meetings on a board', () => {
  it('knows where the server keeps their voices, each place once', async () => {
    const { editor, ws, frame } = await meeting({ heard: ['mtg-one-01', 'mtg-two-02'] })
    expect(await boardMeetings(ws, editor)).toEqual(['mtg-one-01', 'mtg-two-02'])
    // A second meeting on the board, carried on from the same conversation and one more.
    const note = applyOps(editor.board, [{ op: 'createNote', text: 'Second transcript', at: { x: 4000, y: 0 } }], { measure: fakeMeasure })
    const framed = applyOps(note.board, [{ op: 'createFrame', title: 'Second meeting', around: [note.results[0].id!] }], { measure: fakeMeasure })
    editor.load(framed.board)
    const second: Id = framed.results[0].id!
    await saveRecord(ws, editor, second, { v: 2, title: 'Second meeting', started: 5, length: 1000, lines: [], steps: [], heard: ['mtg-two-02', 'mtg-three-3'] })
    expect((await boardMeetings(ws, editor)).sort()).toEqual(['mtg-one-01', 'mtg-three-3', 'mtg-two-02'])

    // The meeting at hand: the one the selection is in, or else the one recorded last.
    editor.select([])
    expect(meetingAtHand(editor)).toBe(second)
    editor.select([frame])
    expect(meetingAtHand(editor)).toBe(frame)
    const inside = editor.board.items.find((i) => i.text === 'Transcript')!
    editor.select([inside.id])
    expect(meetingAtHand(editor)).toBe(frame)
  })

  it('finds the meeting the server means, by its short name and someone in it', async () => {
    const { editor, ws, frame } = await meeting({ heard: ['mtg-one-01'] })
    expect(await meetingWith(ws, editor, 'mtg-one-01', 'voice 3')).toBe(frame)
    // Another meeting's voice of the same number, or someone this one never had.
    expect(await meetingWith(ws, editor, 'mtg-two-02', 'Voice 3')).toBeNull()
    expect(await meetingWith(ws, editor, 'mtg-one-01', 'Voice 7')).toBeNull()
  })

  it('has none to offer on a board without a meeting, or from before its voices were kept', async () => {
    expect(meetingAtHand(new Editor(B.emptyBoard(), fakeMeasure))).toBeNull()
    const { editor, ws } = await meeting()
    expect(await boardMeetings(ws, editor)).toEqual([])
  })
})
