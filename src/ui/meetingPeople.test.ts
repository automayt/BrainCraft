import { describe, expect, it } from 'vitest'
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
import { meetingPeople, recordOf, renamePerson, saveRecord } from './meetingFiles'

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
async function meeting() {
  const editor = new Editor(B.emptyBoard(), fakeMeasure)
  const made = applyOps(editor.board, [{ op: 'createNote', text: 'Transcript', color: 'white', at: { x: 0, y: 0 } }], { measure: fakeMeasure })
  const framed = applyOps(made.board, [{ op: 'createFrame', title: 'Meeting', around: made.board.items.map((i) => i.id) }], { measure: fakeMeasure })
  editor.load(framed.board)
  const frame: Id = framed.results[0].id!
  const files = new Map<string, Blob>()
  let n = 0
  const ws = {
    server: null,
    keepMadeFile: async (name: string, type: string, data: Blob) => {
      const id = `file${++n}`
      files.set(id, data)
      editor.addFile({ id, name, type, size: data.size, at: n })
      return id
    },
    fileBlob: async (f: BoardFile) => files.get(f.id) ?? null,
    deleteFile: async () => {},
  } as unknown as Workspace
  const record: MeetingRecord = { v: 2, title: 'Q3 launch planning', started: 0, length: 240_000, lines, steps: [], review, picks: ALL_PICKS }
  editor.polishMeeting({ frame, title: record.title, review, detail: 3, picks: ALL_PICKS, length: record.length, howLong: '4 min', lines, people: ['Sam', 'Brian', 'Voice 3'], arrange: true })
  await saveRecord(ws, editor, frame, record)
  return { editor, ws, frame }
}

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
