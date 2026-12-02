import { beforeEach, describe, expect, it, vi } from 'vitest'
import { applyOps } from '../api/ops'
import { REVIEW_EXAMPLES } from '../ai/assistant'
import { Editor } from '../editor/Editor'
import { inFrame } from '../editor/meetingViews'
import * as B from '../model/board'
import { ALL_PICKS } from '../model/meeting'
import type { MeetingRecord } from '../model/meetingReplay'
import { fakeMeasure } from '../model/test-helpers'
import type { BoardFile, Id } from '../model/types'
import type { Workspace } from '../store/workspace'
import { recordOf, reviewMeeting, reviewedLine, saveRecord } from './meetingFiles'
import { staysUntilClosed } from './statusStays'

// What the model answers, in turn; and how often it was asked.
const answers: (string | Error)[] = []
let asked = 0
vi.mock('../ai/once', () => ({
  askOnce: async () => {
    const a = answers[asked++]
    if (a instanceof Error) throw a
    return a ?? ''
  },
}))

const GOOD = `Title: Q3 launch planning
Outcomes:
- Decision: Launch moves to May
- Action: Book the venue | Brian | 2026-11-20
Ideas:
- 0:45 | Sam | Launch > Venue | 1 | Three venues in the old town all come in under budget
- 2:10 | Brian | Launch > Date | 2 | May avoids the conference clash
Notes:
- 2:10 | Brian | Launch > Date | 1 | The launch is in May, clear of the conference
Summary:
The launch moves to May and Brian books the venue.`

const lines = [
  { at: 45_000, text: 'There are three venues in the old town, all under budget.', who: 'Sam' },
  { at: 130_000, text: 'May avoids the conference.', who: 'Brian' },
]

/** A meeting just framed, with its record kept but no review yet (files held in memory here). */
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
  const record: MeetingRecord = { v: 2, title: 'Meeting', started: 0, length: 240_000, lines, steps: [], picks: ALL_PICKS }
  await saveRecord(ws, editor, frame, record)
  return { editor, ws, frame }
}

const views = (editor: Editor, frame: Id) => [...new Set(inFrame(editor.board, frame).flatMap((i) => (i.meeting?.view && i.meeting.view !== 'made' ? [i.meeting.view] : [])))].sort()
const said = (editor: Editor, frame: Id) => inFrame(editor.board, frame).map((i) => `${i.text}\n${i.description ?? ''}`).join('\n')

beforeEach(() => {
  answers.length = 0
  asked = 0
})

describe('reviewing a meeting, however the model answers', () => {
  it('makes the views and says what it made, in words that stay until they’re closed', async () => {
    const { editor, ws, frame } = await meeting()
    answers.push(GOOD)
    await reviewMeeting(ws, editor, frame, { arrange: true })
    expect(asked).toBe(1)
    expect(views(editor, frame)).toEqual(['actions', 'map', 'outcomes', 'overview', 'timeline'])
    expect(editor.status).toBe('Reviewed “Q3 launch planning”: the overview, the decisions table, the Actions board, the mind map and the speaker timeline are made from it now')
    expect(staysUntilClosed(editor.status)).toBe(true)
    expect(editor.reviewing.size).toBe(0)
    expect(((await recordOf(ws, editor, frame)) as MeetingRecord).review!.ideas).toHaveLength(2)
  })

  it('asks again when the answer has nothing in it, and uses the second', async () => {
    const { editor, ws, frame } = await meeting()
    answers.push('', GOOD)
    await reviewMeeting(ws, editor, frame, { arrange: true })
    expect(asked).toBe(2)
    expect(views(editor, frame)).toContain('map')
    expect(editor.status).toMatch(/^Reviewed “Q3 launch planning”: /)
  })

  it('says why, and keeps saying it, when neither answer could be used', async () => {
    const { editor, ws, frame } = await meeting()
    const before = JSON.stringify(editor.board.items)
    answers.push('I’m sorry, there is no transcript to review.', 'I’m sorry, there is no transcript to review.')
    await reviewMeeting(ws, editor, frame, { arrange: true })
    expect(asked).toBe(2)
    expect(JSON.stringify(editor.board.items)).toBe(before)
    expect(editor.status).toBe('Couldn’t review the meeting: asked twice, and the model’s answer wasn’t in the form asked for: 44 characters, starting “I’m sorry, there is no transcript to review.”. Its notes are as they were')
    expect(staysUntilClosed(editor.status)).toBe(true)
    expect(editor.reviewing.size).toBe(0)
    // The same when it wrote nothing at all.
    asked = 0
    answers.length = 0
    await reviewMeeting(ws, editor, frame, { arrange: true })
    expect(editor.status).toBe('Couldn’t review the meeting: asked twice, and the model wrote nothing. Its notes are as they were')
  })

  it('says what the model’s server said when it failed', async () => {
    const { editor, ws, frame } = await meeting()
    answers.push(new Error('The model server stopped with an error: out of memory'))
    await reviewMeeting(ws, editor, frame, { arrange: true })
    expect(editor.status).toBe('Couldn’t review the meeting (The model server stopped with an error: out of memory); its notes are as they were')
    expect(staysUntilClosed(editor.status)).toBe(true)
    expect(editor.reviewing.size).toBe(0)
  })

  it('lays the frame out when the review that works isn’t the first asked for, and still leaves what was changed by hand', async () => {
    const { editor, ws, frame } = await meeting()
    // Something the notes made during the meeting, and changed by hand then.
    const live = applyOps(editor.board, [{ op: 'createMindMap', outline: 'Launch\n  my own branch', at: { x: 40, y: 40 } }], { measure: fakeMeasure })
    editor.load(live.board)
    const mine = editor.board.items.find((i) => i.text === 'my own branch')!.id
    answers.push(new Error('The model server stopped with an error: out of memory'))
    await reviewMeeting(ws, editor, frame, { arrange: true, touched: new Set([mine]) })
    expect(editor.status).toMatch(/^Couldn’t review the meeting/)
    // Asked for again from the frame, as its Review button does: no options.
    answers.push(GOOD)
    await reviewMeeting(ws, editor, frame)
    expect(editor.status).toBe('Reviewed “Q3 launch planning”: the overview, the decisions table, the Actions board and the speaker timeline are made from it now; left the mind map as you changed it')
    expect(editor.board.items.some((i) => i.id === mine && i.text === 'my own branch')).toBe(true)
    // Laid out: the overview, the decisions table and the Actions board side by side, none over another.
    const box = (view: string) => B.itemBounds(inFrame(editor.board, frame).find((i) => i.meeting?.view === view)!)
    const apart = (p: { x: number; y: number; w: number; h: number }, q: { x: number; y: number; w: number; h: number }) => p.x + p.w <= q.x || q.x + q.w <= p.x || p.y + p.h <= q.y || q.y + q.h <= p.y
    expect(apart(box('overview'), box('outcomes'))).toBe(true)
    expect(apart(box('overview'), box('actions'))).toBe(true)
    expect(apart(box('outcomes'), box('actions'))).toBe(true)
    expect(apart(box('overview'), box('timeline'))).toBe(true)
    // And a later review of a frame already reviewed leaves things where they've been put since.
    const overview = inFrame(editor.board, frame).find((i) => i.meeting?.view === 'overview')!
    editor.board = B.updateItem(editor.board, overview.id, (i) => ({ ...i, x: i.x + 37, y: i.y + 53 }))
    answers.push(GOOD)
    await reviewMeeting(ws, editor, frame)
    const now = B.getItem(editor.board, overview.id)!
    expect([now.x, now.y]).toEqual([overview.x + 37, overview.y + 53])
  })

  it('uses a review that has notes and a summary but no ideas or outcomes', async () => {
    const { editor, ws, frame } = await meeting()
    answers.push('Title: Launch\nNotes:\n- 2:10 | Brian | Launch > Date | 1 | The launch is in May, clear of the conference\nSummary:\nThe launch moves to May.')
    await reviewMeeting(ws, editor, frame, { arrange: true })
    expect(asked).toBe(1)
    expect(views(editor, frame)).toEqual(['map', 'overview'])
    expect(editor.status).toBe('Reviewed “Launch”: the overview and the mind map are made from it now')
  })

  it('leaves out the idea and the note the model copied from the form it was shown', async () => {
    const { editor, ws, frame } = await meeting()
    answers.push(GOOD.replace('Notes:\n', `- ${REVIEW_EXAMPLES[0]}\nNotes:\n- ${REVIEW_EXAMPLES[1]}\n`))
    await reviewMeeting(ws, editor, frame, { arrange: true })
    const all = said(editor, frame)
    expect(all).toContain('May avoids the conference clash')
    expect(all).not.toContain('Three venues downtown')
    expect(all).not.toContain('invitations couldn')
    const record = (await recordOf(ws, editor, frame)) as MeetingRecord
    expect(record.review!.ideas).toHaveLength(2)
    expect(record.review!.notes).toHaveLength(1)
  })

  it('says what it left when reviewing again, and that stays too', async () => {
    const { editor, ws, frame } = await meeting()
    answers.push(GOOD, GOOD)
    await reviewMeeting(ws, editor, frame, { arrange: true })
    const overview = inFrame(editor.board, frame).find((i) => i.meeting?.view === 'overview')!
    editor.board = B.updateItem(editor.board, overview.id, (i) => ({ ...i, text: 'My own overview' }))
    await reviewMeeting(ws, editor, frame)
    expect(editor.status).toBe('Reviewed “Q3 launch planning”: the decisions table, the Actions board, the mind map and the speaker timeline are made from it now; left the overview as you changed it')
    expect(B.getItem(editor.board, overview.id)!.text).toBe('My own overview')
  })
})

describe('what a finished review says', () => {
  it('lists what it made and what it left, and says when the answer ran out of room', () => {
    expect(reviewedLine('Q3', { did: ['the overview'], kept: [] })).toBe('Reviewed “Q3”: the overview is made from it now')
    expect(reviewedLine('Q3', { did: ['the overview', 'the mind map'], kept: ['the Actions board'] })).toBe('Reviewed “Q3”: the overview and the mind map are made from it now; left the Actions board as you changed it')
    expect(reviewedLine('Q3', { did: [], kept: ['the overview', 'the mind map'] })).toBe('Reviewed “Q3”: left the overview and the mind map as you changed them')
    expect(reviewedLine('Q3', { did: [], kept: [] })).toBe('Reviewed “Q3”: nothing in it needed changing')
    expect(reviewedLine('Q3', { did: ['the mind map'], kept: [], cut: true })).toBe('Reviewed “Q3”: the mind map is made from it now. The model’s answer ran out of room, so the end of the meeting may be missing')
  })

  it('stays for a problem or a finished review, and fades for the rest', () => {
    expect(staysUntilClosed('Reviewed “Q3”: the overview is made from it now')).toBe(true)
    expect(staysUntilClosed('Couldn’t review the meeting: asked twice, and the model wrote nothing. Its notes are as they were')).toBe(true)
    expect(staysUntilClosed('Reviewing the meeting against its whole transcript…')).toBe(false)
    expect(staysUntilClosed('MeetingNotes framed; reviewing them against the whole transcript…')).toBe(false)
    expect(staysUntilClosed('Showing normal detail')).toBe(false)
  })
})
