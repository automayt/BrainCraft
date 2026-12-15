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

// What the model answers, in turn; how often it was asked, and what it was given to read each time.
const answers: (string | Error)[] = []
const read: string[] = []
let asked = 0
vi.mock('../ai/once', () => ({
  askOnce: async (_server: unknown, _system: string, text: string) => {
    read.push(text)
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
async function meeting(said: typeof lines = lines) {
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
  const record: MeetingRecord = { v: 2, title: 'Meeting', started: 0, length: Math.max(240_000, said[said.length - 1].at + 20_000), lines: said, steps: [], picks: ALL_PICKS }
  await saveRecord(ws, editor, frame, record)
  return { editor, ws, frame }
}

const views = (editor: Editor, frame: Id) => [...new Set(inFrame(editor.board, frame).flatMap((i) => (i.meeting?.view && i.meeting.view !== 'made' ? [i.meeting.view] : [])))].sort()
const said = (editor: Editor, frame: Id) => inFrame(editor.board, frame).map((i) => `${i.text}\n${i.description ?? ''}`).join('\n')

beforeEach(() => {
  answers.length = 0
  read.length = 0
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

  it('leaves out the lines the model copied from the form it was shown', async () => {
    // The form has a line with slots for each kind of thing: a speaker, each outcome, an idea, a note.
    const slotted = (start: string) => REVIEW_EXAMPLES.filter((l) => l.startsWith(start))
    expect(slotted('- Voice 2 = ')).toHaveLength(1)
    expect(slotted('- Decision: ')).toHaveLength(1)
    expect(slotted('- <time> | ')).toHaveLength(2)
    expect(REVIEW_EXAMPLES.length).toBeGreaterThan(10)
    const { editor, ws, frame } = await meeting()
    // An answer with every one of them copied in, among what it really wrote.
    const copied = REVIEW_EXAMPLES.filter((l) => l.startsWith('- '))
    answers.push(GOOD.replace('Outcomes:\n', `Speakers:\n${copied.filter((l) => l.includes(' = ')).join('\n')}\nOutcomes:\n${copied.filter((l) => /^- [A-Z][a-z]+: /.test(l)).join('\n')}\n`).replace('Notes:\n', `${copied.filter((l) => l.startsWith('- <time>')).join('\n')}\nNotes:\n`))
    await reviewMeeting(ws, editor, frame, { arrange: true })
    expect(asked).toBe(1)
    const all = said(editor, frame)
    expect(all).toContain('May avoids the conference clash')
    expect(all).not.toMatch(/<[a-z1][^>]*>/)
    const record = (await recordOf(ws, editor, frame)) as MeetingRecord
    expect(record.review!.ideas).toHaveLength(2)
    expect(record.review!.notes).toHaveLength(1)
    expect(record.review!.outcomes).toHaveLength(2)
    expect(record.review!.renames).toEqual([])
    expect(record.review!.lineWho).toEqual([])
    expect(record.lines.map((l) => l.who)).toEqual(['Sam', 'Brian'])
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

describe('a long meeting whose review leaves most of it out', () => {
  /** Forty minutes, a line every twenty seconds. */
  const long = Array.from({ length: 120 }, (_, k) => ({ at: k * 20_000, text: `What was said in line ${k}.`, who: k % 2 ? 'Brian' : 'Sam' }))
  /** What a model writes about one ten-minute part: a few ideas and a note, at times inside it. */
  const part = (k: number) => `Ideas:
- ${k * 10 + 2}:00 | Sam | Launch > Venue | 2 | First point of part ${k + 1}
- ${k * 10 + 6}:30 | Brian | Budget | 2 | Second point of part ${k + 1}
- ${k * 10 + 9}:00 | Sam | Budget | 3 | Third point of part ${k + 1}
Notes:
- ${k * 10 + 8}:00 | Sam | Launch > Venue | 1 | Where part ${k + 1} ended up`

  it('goes through it in parts, and puts their ideas and notes with the first review’s title, outcomes and summary', async () => {
    const { editor, ws, frame } = await meeting(long)
    // The first answer: two ideas and a note for forty minutes. One part's answer has lines of the form copied into it.
    answers.push(GOOD, part(0), `${part(1)}\n- 17:00 | <who> | <subject> > <topic> | 2 | <where it ended up and why, in a sentence or two>\nSpeakers:\n- 12:30 = <who said that line>`, part(2), part(3))
    await reviewMeeting(ws, editor, frame, { arrange: true })
    expect(asked).toBe(5)
    // The first reading is the whole meeting; each part's is its ten minutes, and says which part it is.
    expect(read[0]).toContain('[39:40] Brian:')
    expect(read[1]).toContain('[0:00] Sam:')
    expect(read[1]).toContain('[9:40] Brian:')
    expect(read[1]).not.toContain('[10:00]')
    expect(read[1]).toContain('[This is part 1 of 4 of the meeting: 0:00 to 9:40.')
    expect(read[4]).toContain('[30:00] Sam:')
    expect(read[4]).not.toContain('[29:40]')
    expect(read[4]).toContain('[This is part 4 of 4 of the meeting: 30:00 to 39:40.')
    // Each part is told the subjects named so far: the first review's, then what the parts before added.
    expect(read[1]).toContain('Subjects named so far: Launch.')
    expect(read[2]).toContain('Subjects named so far: Launch; Budget.')
    const review = ((await recordOf(ws, editor, frame)) as MeetingRecord).review!
    expect(review.title).toBe('Q3 launch planning')
    expect(review.summary).toBe('The launch moves to May and Brian books the venue.')
    expect(review.outcomes.map((o) => o.text)).toEqual(['Launch moves to May', 'Book the venue'])
    expect(review.ideas).toHaveLength(12)
    expect(review.ideas.map((i) => i.text)).not.toContain('May avoids the conference clash')
    expect(review.notes!.map((i) => i.text)).toEqual(['Where part 1 ended up', 'Where part 2 ended up', 'Where part 3 ended up', 'Where part 4 ended up'])
    expect(review.lineWho).toEqual([])
    expect(said(editor, frame)).toContain('Second point of part 4')
    expect(editor.status).toBe('Reviewed “Q3 launch planning”: the overview, the decisions table, the Actions board, the mind map and the speaker timeline are made from it now. Gone through in 4 parts, because the model’s first answer left most of the meeting out')
    expect(staysUntilClosed(editor.status)).toBe(true)
    expect(editor.reviewing.size).toBe(0)
  })

  it('keeps what the parts gave before one failed, and says when that is still little', async () => {
    const { editor, ws, frame } = await meeting(long)
    answers.push(GOOD, part(0), new Error('The model server stopped with an error: out of memory'), part(2))
    await reviewMeeting(ws, editor, frame, { arrange: true })
    // The part that failed ends it: the one after isn't asked for.
    expect(asked).toBe(3)
    const review = ((await recordOf(ws, editor, frame)) as MeetingRecord).review!
    expect(review.ideas.map((i) => i.text)).toEqual(['First point of part 1', 'Second point of part 1', 'Third point of part 1'])
    expect(review.outcomes).toHaveLength(2)
    expect(editor.status).toBe('Reviewed “Q3 launch planning”: the overview, the decisions table, the Actions board, the mind map and the speaker timeline are made from it now. The model wrote little about a meeting this long, even going through it in 1 part: a more capable model would make more of it')
  })

  it('leaves the first review as it was when the parts give no more than it had', async () => {
    const { editor, ws, frame } = await meeting(long)
    answers.push(GOOD, 'Nothing to add.', '', 'Ideas:\n- 22:00 | Sam | Launch | 2 | One point', '')
    await reviewMeeting(ws, editor, frame, { arrange: true })
    expect(asked).toBe(5)
    const review = ((await recordOf(ws, editor, frame)) as MeetingRecord).review!
    expect(review.ideas.map((i) => i.text)).toEqual(['Three venues in the old town all come in under budget', 'May avoids the conference clash'])
    expect(editor.status).toBe('Reviewed “Q3 launch planning”: the overview, the decisions table, the Actions board, the mind map and the speaker timeline are made from it now. The model wrote little about a meeting this long, and going through it in parts got no more: a more capable model would make more of it')
  })

  it('asks once for a long meeting whose review goes right through it', async () => {
    const { editor, ws, frame } = await meeting(long)
    answers.push(`Title: Q3 launch planning\n${[0, 1, 2, 3].map(part).join('\n').replace(/\nIdeas:\n/g, '\n').replace(/\nNotes:\n/g, '\n')}`)
    await reviewMeeting(ws, editor, frame, { arrange: true })
    expect(asked).toBe(1)
    expect(((await recordOf(ws, editor, frame)) as MeetingRecord).review!.ideas).toHaveLength(16)
    expect(editor.status).toBe('Reviewed “Q3 launch planning”: the overview, the mind map and the speaker timeline are made from it now')
  })

  /** What a model's server says when the whole transcript is more than the model can take. */
  const tooMuch = () => new Error("The model server returned an error (400): This model's maximum context length is 262144 tokens. However, you requested 8192 output tokens and your prompt contains at least 253953 input tokens. Please reduce the length of the input prompt.")

  it('goes through a meeting the model can’t read at once in parts, then makes sense of the whole from what they came to', async () => {
    const { editor, ws, frame } = await meeting(long)
    answers.push(tooMuch(), `${part(0)}\nOutcomes:\n- Decision: Launch moves to May`, part(1), `${part(2)}\nOutcomes:\n- Action: Book the venue | Brian | 2026-11-20\n- Decision: Launch moves to May`, part(3), 'Title: Q3 launch planning\nSummary:\nThe launch moves to May and Brian books the venue.')
    await reviewMeeting(ws, editor, frame, { arrange: true })
    // Refused once, not asked the same again: four parts, then the whole from what they came to.
    expect(asked).toBe(6)
    expect(read[1]).toContain('[This is part 1 of 4 of the meeting: 0:00 to 9:40. Write Speakers, Outcomes, Ideas and Notes for this part alone, in the form you were given, and leave Title and Summary out.')
    expect(read[1]).not.toContain('[10:00]')
    // The closing reading has what the parts came to, and none of what was said.
    expect(read[5]).toContain('it was gone through in 4 parts')
    expect(read[5]).toContain('[8:00] Sam (Launch > Venue): Where part 1 ended up')
    expect(read[5]).toContain('[38:00] Sam (Launch > Venue): Where part 4 ended up')
    expect(read[5]).toContain('- Decision: Launch moves to May')
    expect(read[5]).toContain('- Action: Book the venue | Brian | 2026-11-20')
    expect(read[5]).toContain('[Write Title and Summary for the whole meeting from this')
    expect(read[5]).not.toContain('What was said in line')
    const review = ((await recordOf(ws, editor, frame)) as MeetingRecord).review!
    expect(review.title).toBe('Q3 launch planning')
    expect(review.summary).toBe('The launch moves to May and Brian books the venue.')
    // What the parts settled, each once.
    expect(review.outcomes.map((o) => o.text)).toEqual(['Launch moves to May', 'Book the venue'])
    expect(review.ideas).toHaveLength(12)
    expect(review.notes).toHaveLength(4)
    expect(editor.status).toBe('Reviewed “Q3 launch planning”: the overview, the decisions table, the Actions board, the mind map and the speaker timeline are made from it now. Gone through in 4 parts, because the meeting is more than the model can read at once')
    expect(staysUntilClosed(editor.status)).toBe(true)
    expect(editor.reviewing.size).toBe(0)
  })

  it('still makes the views when the closing answer fails: the title and the summary are what’s missing', async () => {
    const { editor, ws, frame } = await meeting(long)
    answers.push(tooMuch(), part(0), part(1), part(2), part(3), new Error('The model server stopped with an error: out of memory'))
    await reviewMeeting(ws, editor, frame, { arrange: true })
    const review = ((await recordOf(ws, editor, frame)) as MeetingRecord).review!
    expect(review.title).toBeUndefined()
    expect(review.summary).toBeUndefined()
    expect(review.ideas).toHaveLength(12)
    expect(editor.status).toContain('Reviewed “Meeting”')
    expect(editor.status).toContain('Gone through in 4 parts, because the meeting is more than the model can read at once')
  })

  it('says so when it can’t be read at once and the parts give nothing', async () => {
    const { editor, ws, frame } = await meeting(long)
    answers.push(tooMuch(), '', '', '', '')
    await reviewMeeting(ws, editor, frame, { arrange: true })
    expect(asked).toBe(5)
    expect(editor.status).toBe('Couldn’t review the meeting: it’s more than the model can read at once, and going through it in parts gave nothing. Its notes are as they were')
    expect(staysUntilClosed(editor.status)).toBe(true)
    expect(views(editor, frame)).toEqual([])
    expect(editor.reviewing.size).toBe(0)
  })
})

describe('what a finished review says', () => {
  it('lists what it made and what it left, and says when the answer ran out of room', () => {
    expect(reviewedLine('Q3', { did: ['the overview'], kept: [] })).toBe('Reviewed “Q3”: the overview is made from it now')
    expect(reviewedLine('Q3', { did: ['the overview', 'the mind map'], kept: ['the Actions board'] })).toBe('Reviewed “Q3”: the overview and the mind map are made from it now; left the Actions board as you changed it')
    expect(reviewedLine('Q3', { did: [], kept: ['the overview', 'the mind map'] })).toBe('Reviewed “Q3”: left the overview and the mind map as you changed them')
    expect(reviewedLine('Q3', { did: [], kept: [] })).toBe('Reviewed “Q3”: nothing in it needed changing')
    expect(reviewedLine('Q3', { did: ['the mind map'], kept: [], cut: true })).toBe('Reviewed “Q3”: the mind map is made from it now. The model’s answer ran out of room, so the end of the meeting may be missing')
    // A long meeting gone through in parts, and one a model wrote little about whatever was tried.
    expect(reviewedLine('Q3', { did: ['the mind map'], kept: [], parts: 6 })).toBe('Reviewed “Q3”: the mind map is made from it now. Gone through in 6 parts, because the model’s first answer left most of the meeting out')
    expect(reviewedLine('Q3', { did: ['the mind map'], kept: [], parts: 6, thin: true })).toBe('Reviewed “Q3”: the mind map is made from it now. The model wrote little about a meeting this long, even going through it in 6 parts: a more capable model would make more of it')
    expect(reviewedLine('Q3', { did: ['the mind map'], kept: [], parts: 0, thin: true })).toBe('Reviewed “Q3”: the mind map is made from it now. The model wrote little about a meeting this long, and going through it in parts got no more: a more capable model would make more of it')
    expect(reviewedLine('Q3', { did: ['the mind map'], kept: [], parts: 0, thin: false })).toBe('Reviewed “Q3”: the mind map is made from it now')
    expect(reviewedLine('Q3', { did: ['the mind map'], kept: [], parts: 40, long: true })).toBe('Reviewed “Q3”: the mind map is made from it now. Gone through in 40 parts, because the meeting is more than the model can read at once')
  })

  it('stays for a problem or a finished review, and fades for the rest', () => {
    expect(staysUntilClosed('Reviewed “Q3”: the overview is made from it now')).toBe(true)
    expect(staysUntilClosed('Couldn’t review the meeting: asked twice, and the model wrote nothing. Its notes are as they were')).toBe(true)
    expect(staysUntilClosed('Reviewing the meeting against its whole transcript…')).toBe(false)
    expect(staysUntilClosed('MeetingNotes framed; reviewing them against the whole transcript…')).toBe(false)
    expect(staysUntilClosed('Showing normal detail')).toBe(false)
  })
})
