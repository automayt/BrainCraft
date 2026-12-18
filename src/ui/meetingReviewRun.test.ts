import { beforeEach, describe, expect, it, vi } from 'vitest'
import { applyOps } from '../api/ops'
import { MAP_EXAMPLES, MEETING_MAP, MEETING_MAP_GROUPS, MEETING_REVIEW, REVIEW_EXAMPLES } from '../ai/assistant'
import { Editor } from '../editor/Editor'
import { inFrame } from '../editor/meetingViews'
import * as B from '../model/board'
import { ALL_PICKS } from '../model/meeting'
import type { MeetingRecord } from '../model/meetingReplay'
import { fakeMeasure } from '../model/test-helpers'
import type { BoardFile, Id } from '../model/types'
import type { Workspace } from '../store/workspace'
import { recordOf, reviewMeeting, reviewedLine, saveRecord, showDetail } from './meetingFiles'
import { staysUntilClosed } from './statusStays'

// What the model answers, in turn; how often it was asked, and what it was given to read each time.
const answers: (string | Error)[] = []
const read: string[] = []
/** Which instructions each was asked under. */
const under: string[] = []
let asked = 0
vi.mock('../ai/once', () => ({
  askOnce: async (_server: unknown, system: string, text: string) => {
    read.push(text)
    under.push(system)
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
  under.length = 0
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
    // (The mind map's own form has two more, of its own.)
    expect(MAP_EXAMPLES.filter((l) => l.startsWith('- <time> | '))).toHaveLength(2)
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
  /**
   * What a model writes about one ten-minute part: a few ideas, a note on where it ended up and
   * three more things worth knowing, at times inside it.
   *
   * (A meeting this long has its mind map written on its own afterwards, in four more answers:
   * these tests give none, so the review's notes stand. That is tested further down.)
   */
  const part = (k: number) => `Ideas:
- ${k * 10 + 2}:00 | Sam | Launch > Venue | 2 | First point of part ${k + 1}
- ${k * 10 + 6}:30 | Brian | Budget | 2 | Second point of part ${k + 1}
- ${k * 10 + 9}:00 | Sam | Budget | 3 | Third point of part ${k + 1}
Notes:
- ${k * 10 + 8}:00 | Sam | Launch > Venue | 1 | Where part ${k + 1} ended up
- ${k * 10 + 3}:00 | Sam | Launch > Venue | 2 | Something else part ${k + 1} found
- ${k * 10 + 5}:00 | Brian | Budget | 2 | What part ${k + 1} said of the budget
- ${k * 10 + 7}:00 | Brian | Budget | 3 | A figure from part ${k + 1}`

  it('goes through it in parts, and puts their ideas and notes with the first review’s title, outcomes and summary', async () => {
    const { editor, ws, frame } = await meeting(long)
    // The first answer: two ideas and a note for forty minutes. One part's answer has lines of the form copied into it.
    answers.push(GOOD, part(0), `${part(1)}\n- 17:00 | <who> | <subject> > <topic> | 2 | <where it ended up and why, in a sentence or two>\nSpeakers:\n- 12:30 = <who said that line>`, part(2), part(3))
    await reviewMeeting(ws, editor, frame, { arrange: true })
    expect(under.map((u) => (u === MEETING_MAP ? 'map' : u === MEETING_REVIEW ? 'review' : '?')).join(' ')).toBe('review review review review review map map map map')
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
    expect(review.notes!.filter((i) => i.weight === 1).map((i) => i.text)).toEqual(['Where part 1 ended up', 'Where part 2 ended up', 'Where part 3 ended up', 'Where part 4 ended up'])
    expect(review.notes).toHaveLength(16)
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
    // The part that failed ends it: the one after isn't asked for. (The four asked after it are
    // for the mind map alone: nothing came of them here.)
    expect(asked).toBe(7)
    expect(under.map((u) => (u === MEETING_MAP ? 'map' : u === MEETING_REVIEW ? 'review' : '?')).join(' ')).toBe('review review review map map map map')
    const review = ((await recordOf(ws, editor, frame)) as MeetingRecord).review!
    expect(review.ideas.map((i) => i.text)).toEqual(['First point of part 1', 'Second point of part 1', 'Third point of part 1'])
    expect(review.outcomes).toHaveLength(2)
    expect(editor.status).toBe('Reviewed “Q3 launch planning”: the overview, the decisions table, the Actions board, the mind map and the speaker timeline are made from it now. The model wrote little about a meeting this long, even going through it in 1 part: a more capable model would make more of it')
  })

  it('leaves the first review as it was when the parts give no more than it had', async () => {
    const { editor, ws, frame } = await meeting(long)
    answers.push(GOOD, 'Nothing to add.', '', 'Ideas:\n- 22:00 | Sam | Launch | 2 | One point', '')
    await reviewMeeting(ws, editor, frame, { arrange: true })
    // Four parts, then four more for the mind map alone, which gave nothing either.
    expect(asked).toBe(9)
    const review = ((await recordOf(ws, editor, frame)) as MeetingRecord).review!
    expect(review.ideas.map((i) => i.text)).toEqual(['Three venues in the old town all come in under budget', 'May avoids the conference clash'])
    expect(editor.status).toBe('Reviewed “Q3 launch planning”: the overview, the decisions table, the Actions board, the mind map and the speaker timeline are made from it now. The model wrote little about a meeting this long, and going through it in parts got no more: a more capable model would make more of it')
  })

  it('asks once for the review of a long meeting when it goes right through it', async () => {
    const { editor, ws, frame } = await meeting(long)
    const all = [0, 1, 2, 3].map(part)
    answers.push(`Title: Q3 launch planning\nIdeas:\n${all.map((p) => p.slice('Ideas:\n'.length, p.indexOf('\nNotes:'))).join('\n')}\nNotes:\n${all.map((p) => p.slice(p.indexOf('Notes:\n') + 'Notes:\n'.length)).join('\n')}`)
    await reviewMeeting(ws, editor, frame, { arrange: true })
    expect(under.map((u) => (u === MEETING_MAP ? 'map' : u === MEETING_REVIEW ? 'review' : '?')).join(' ')).toBe('review map map map map')
    expect(((await recordOf(ws, editor, frame)) as MeetingRecord).review!.ideas).toHaveLength(12)
    expect(((await recordOf(ws, editor, frame)) as MeetingRecord).review!.notes).toHaveLength(16)
    expect(editor.status).toBe('Reviewed “Q3 launch planning”: the overview, the mind map and the speaker timeline are made from it now')
  })

  /** What a model's server says when the whole transcript is more than the model can take. */
  const tooMuch = () => new Error("The model server returned an error (400): This model's maximum context length is 262144 tokens. However, you requested 8192 output tokens and your prompt contains at least 253953 input tokens. Please reduce the length of the input prompt.")

  it('goes through a meeting the model can’t read at once in parts, then makes sense of the whole from what they came to', async () => {
    const { editor, ws, frame } = await meeting(long)
    answers.push(tooMuch(), `${part(0)}\nOutcomes:\n- Decision: Launch moves to May`, part(1), `${part(2)}\nOutcomes:\n- Action: Book the venue | Brian | 2026-11-20\n- Decision: Launch moves to May`, part(3), 'Title: Q3 launch planning\nSummary:\nThe launch moves to May and Brian books the venue.')
    await reviewMeeting(ws, editor, frame, { arrange: true })
    // Refused once, not asked the same again: four parts, then the whole from what they came to.
    // (And four more for the mind map alone, as for every meeting too long to read at once.)
    expect(asked).toBe(10)
    expect(under.slice(0, 6).every((u) => u === MEETING_REVIEW)).toBe(true)
    expect(under.slice(6).every((u) => u === MEETING_MAP)).toBe(true)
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
    expect(review.notes).toHaveLength(16)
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

describe('the mind map of a long meeting, written on its own', () => {
  /** Forty minutes, a line every twenty seconds, two voices, one of them called by name once. */
  const long = Array.from({ length: 120 }, (_, k) => ({ at: k * 20_000, text: k === 4 ? 'Thanks, Brian.' : `What was said in line ${k}.`, who: k % 2 ? 'Voice 2' : 'Sam' }))
  /** A review that reads right through the meeting, with a point every three minutes, and two notes for all of it. */
  const WHOLE = `Title: Press training
Speakers:
- Voice 2 = Brian
Outcomes:
- Action: Order new rollers | Brian | 2026-11-20
Ideas:
${Array.from({ length: 14 }, (_, k) => `- ${k * 3}:00 | ${k % 2 ? 'Brian' : 'Sam'} | Press > Feed | ${k % 5 ? 2 : 1} | Point ${k + 1} of the training`).join('\n')}
Notes:
- 9:00 | Sam | Press > Feed | 1 | The feed was explained
- 30:00 | Brian | Press > Plate | 1 | So was the plate
Summary:
Sam explained the press and Brian asked about the plate.`
  /** What a model writes for the notes of one part: branches of different depths, a figure after its note. */
  const notesOf = (k: number, top = 'Press') => `Notes:
- ${k * 10 + 2}:00 | Sam | ${top} > Feed > Rollers > Tension | 1 | Tension in part ${k + 1}
- ${k * 10 + 2}:30 | Sam | ${top} > Feed > Rollers > Tension | 3 | Four newtons, said in part ${k + 1}
- ${k * 10 + 5}:00 | Brian | ${top} > Plate | 2 | The plate in part ${k + 1}
- ${k * 10 + 7}:00 | Sam | Safety ${k + 1} | 2 | The guard in part ${k + 1}`
  const whatFor = () => under.map((u) => (u === MEETING_MAP ? 'map' : u === MEETING_REVIEW ? 'review' : u === MEETING_MAP_GROUPS ? 'groups' : '?')).join(' ')
  const mapOn = (editor: Editor, frame: Id) => inFrame(editor.board, frame).filter((i) => i.kind === 'mind' && i.meeting?.view === 'map')

  it('goes through the meeting a part at a time for its notes alone, and leaves the rest of the review as it was', async () => {
    const { editor, ws, frame } = await meeting(long)
    // One part's answer has lines of the form copied into it, and remarks around its notes.
    // One part's answer has lines of the form copied into it (one with a time and a name put in), and remarks around its notes;
    // another has a note timed outside its part.
    answers.push(
      WHOLE,
      notesOf(0),
      `Here are the notes.\n${notesOf(1)}\n${MAP_EXAMPLES.join('\n')}\n- 12:00 | Sam | <main matter> > Feed | 2 | A line of the form with a time and a name put in\nThat is all.`,
      `${notesOf(2)}\n- 55:00 | Sam | Press > Plate | 2 | Timed outside its part`,
      notesOf(3),
    )
    await reviewMeeting(ws, editor, frame, { arrange: true })
    expect(whatFor()).toBe('review map map map map')
    // Each part reads its ten minutes, with the names the review worked out, and is told the main matters so far.
    expect(read[1]).toContain('[0:00] Sam:')
    expect(read[1]).toContain('[9:40] Brian:')
    expect(read[1]).not.toContain('Voice 2')
    expect(read[1]).not.toContain('[10:00]')
    expect(read[1].endsWith('[This is part 1 of 4 of the meeting: 0:00 to 9:40. The main matters so far: Press.]')).toBe(true)
    expect(read[2]).toContain('[10:00] Sam:')
    expect(read[2].endsWith('[This is part 2 of 4 of the meeting: 10:00 to 19:40. The main matters so far: Press; Safety 1.]')).toBe(true)
    expect(read[4].endsWith('[This is part 4 of 4 of the meeting: 30:00 to 39:40. The main matters so far: Press; Safety 1; Safety 2; Safety 3.]')).toBe(true)
    const review = ((await recordOf(ws, editor, frame)) as MeetingRecord).review!
    // The notes are the parts'; who said what when and what it came to are the review's.
    expect(review.notes).toHaveLength(17)
    expect(review.notes!.map((n) => n.text)).not.toContain('The feed was explained')
    expect(review.notes!.filter((n) => /</.test(n.text) || n.path.some((p) => /</.test(p)))).toEqual([])
    // A note is kept inside the part it was written for: the map's nodes play the meeting back from there.
    expect(review.notes!.find((n) => n.text === 'Timed outside its part')!.at).toBe(29 * 60_000 + 40_000)
    expect(review.notes![0]).toEqual({ at: 120_000, who: 'Sam', path: ['Press', 'Feed', 'Rollers', 'Tension'], weight: 1, text: 'Tension in part 1' })
    expect(review.ideas).toHaveLength(14)
    expect(review.title).toBe('Press training')
    expect(review.summary).toBe('Sam explained the press and Brian asked about the plate.')
    expect(review.outcomes.map((o) => o.text)).toEqual(['Order new rollers'])
    // The map is as deep as the notes go, a figure hanging from its note; the timeline is the review's ideas.
    const map = mapOn(editor, frame)
    const at = (text: string) => map.find((i) => i.text === text)!
    const up = (text: string): string[] => {
      const out: string[] = []
      for (let i = at(text); i.parent !== undefined; i = map.find((m) => m.id === i.parent)!) out.unshift(map.find((m) => m.id === i.parent)!.text)
      return out
    }
    expect(up('Four newtons, said in part 3')).toEqual(['Press training', 'Press', 'Feed', 'Rollers', 'Tension', 'Tension in part 3'])
    expect(up('The guard in part 2')).toEqual(['Press training', 'Safety 2'])
    expect(inFrame(editor.board, frame).filter((i) => i.meeting?.view === 'timeline' && i.kind === 'sticky')).toHaveLength(14)
    expect(editor.status).toBe('Reviewed “Press training”: the overview, the decisions table, the Actions board, the mind map and the speaker timeline are made from it now. Its mind map was written a part of the meeting at a time (4 parts), so that all of a meeting this long is on it')
    expect(staysUntilClosed(editor.status)).toBe(true)
    expect(editor.reviewing.size).toBe(0)
  })

  it('shows all of the map at first, and each of the map and the timeline at the level picked for it', async () => {
    const { editor, ws, frame } = await meeting(long)
    answers.push(WHOLE, notesOf(0), notesOf(1), notesOf(2), notesOf(3))
    await reviewMeeting(ws, editor, frame, { arrange: true })
    const notes = () => mapOn(editor, frame).filter((i) => i.meeting?.at !== undefined).length
    const cards = () => inFrame(editor.board, frame).filter((i) => i.meeting?.view === 'timeline' && i.kind === 'sticky').length
    const levels = () => editor.board.items.find((i) => i.id === frame)!.meeting
    const ids = (view: string) => inFrame(editor.board, frame).filter((i) => i.meeting?.view === view).map((i) => i.id)
    expect(levels()).toMatchObject({ detail: 2, mapDetail: 3 })
    expect([notes(), cards()]).toEqual([16, 14])
    // The map's level changes the map alone: the timeline isn't made again, and keeps its own.
    const timeline = ids('timeline')
    await showDetail(ws, editor, frame, 1, 'map')
    expect([notes(), cards()]).toEqual([4, 14])
    expect(levels()).toMatchObject({ detail: 2, mapDetail: 1 })
    expect(editor.status).toBe('The mind map shows important detail')
    await showDetail(ws, editor, frame, 2, 'map')
    expect([notes(), cards()]).toEqual([12, 14])
    expect(levels()).toMatchObject({ detail: 2, mapDetail: 2 })
    expect(ids('timeline')).toEqual(timeline)
    expect(editor.status).toBe('The mind map shows normal detail')
    // And the timeline's the timeline alone.
    const map = ids('map')
    await showDetail(ws, editor, frame, 1, 'timeline')
    expect([notes(), cards()]).toEqual([12, 3])
    expect(levels()).toMatchObject({ detail: 1, mapDetail: 2 })
    expect(ids('map')).toEqual(map)
    expect(editor.status).toBe('The speaker timeline shows important detail')
    // Reviewed again, each keeps the level picked for it.
    answers.push(WHOLE, notesOf(0), notesOf(1), notesOf(2), notesOf(3))
    await reviewMeeting(ws, editor, frame)
    expect([notes(), cards()]).toEqual([12, 3])
    await showDetail(ws, editor, frame, 3, 'map')
    expect([notes(), cards()]).toEqual([16, 3])
    await showDetail(ws, editor, frame, 1, 'map')
    expect([notes(), cards()]).toEqual([4, 3])
    // Reviewed again at a level that leaves notes out, it says so; at one that leaves none out, it doesn't.
    answers.push(WHOLE, notesOf(0), notesOf(1), notesOf(2), notesOf(3))
    await reviewMeeting(ws, editor, frame)
    expect(editor.status).toContain('The map shows important detail of its 16 notes: the frame’s Map menu shows more')
    await showDetail(ws, editor, frame, 2, 'map')
    const noFacts = (k: number) => notesOf(k).replace(/ \| 3 \| /g, ' | 2 | ')
    answers.push(WHOLE, noFacts(0), noFacts(1), noFacts(2), noFacts(3))
    await reviewMeeting(ws, editor, frame)
    expect(notes()).toBe(16)
    expect(editor.status).not.toContain('The map shows')
  })

  it('opens a very big map a level down, says so, and shows the rest when asked', async () => {
    const { editor, ws, frame } = await meeting(long)
    // Every part writes a hundred notes and thirty facts: 520 in all, more than a map opens with.
    const many = (k: number) => Array.from({ length: 130 }, (_, n) => `- ${k * 10 + (n % 9)}:00 | Sam | Press > Part ${n % 7} | ${n < 100 ? 2 : 3} | Note ${k}.${n}`).join('\n')
    answers.push(WHOLE, many(0), many(1), many(2), many(3))
    await reviewMeeting(ws, editor, frame, { arrange: true })
    const notes = () => mapOn(editor, frame).filter((i) => i.meeting?.at !== undefined).length
    expect(((await recordOf(ws, editor, frame)) as MeetingRecord).review!.notes).toHaveLength(520)
    expect(editor.board.items.find((i) => i.id === frame)!.meeting).toMatchObject({ detail: 2, mapDetail: 2 })
    expect(notes()).toBe(400)
    expect(editor.status).toBe('Reviewed “Press training”: the overview, the decisions table, the Actions board, the mind map and the speaker timeline are made from it now. Its mind map was written a part of the meeting at a time (4 parts), so that all of a meeting this long is on it. The map shows normal detail of its 520 notes: the frame’s Map menu shows more')
    await showDetail(ws, editor, frame, 3, 'map')
    expect(notes()).toBe(520)
    // Reviewed again, it keeps the level picked, and has nothing more to say about it.
    answers.push(WHOLE, many(0), many(1), many(2), many(3))
    await reviewMeeting(ws, editor, frame)
    expect(notes()).toBe(520)
    expect(editor.status).not.toContain('The map shows')
  })

  it('puts more main branches than can be taken in under a few main matters, in one more answer', async () => {
    const { editor, ws, frame } = await meeting(long)
    // Every part names three main branches of its own: twelve around the middle.
    const wide = (k: number) => ['Feed', 'Plate', 'Guard'].map((name, n) => `- ${k * 10 + n + 1}:00 | Sam | ${name} ${k + 1} > Setting | 2 | ${name} in part ${k + 1}\n- ${k * 10 + n + 1}:30 | Sam | ${name} ${k + 1} | 2 | More of ${name} in part ${k + 1}`).join('\n')
    const groups = `Paper\n${[1, 2, 3, 4].map((k) => `- Feed ${k}\n- Plate ${k}`).join('\n')}\nSafety\n${[1, 2, 3, 4].map((k) => `- Guard ${k} (2)`).join('\n')}`
    answers.push(WHOLE, wide(0), wide(1), wide(2), wide(3), groups)
    await reviewMeeting(ws, editor, frame, { arrange: true })
    expect(whatFor()).toBe('review map map map map groups')
    // It's given the main branches, each with how many notes are under it, and nothing else.
    expect(read[5]).toBe([1, 2, 3, 4].flatMap((k) => [`- Feed ${k} (2)`, `- Plate ${k} (2)`, `- Guard ${k} (2)`]).join('\n'))
    const review = ((await recordOf(ws, editor, frame)) as MeetingRecord).review!
    expect(review.notes!.map((n) => n.path.join(' > ')).slice(0, 6)).toEqual(['Paper > Feed 1 > Setting', 'Paper > Feed 1', 'Paper > Plate 1 > Setting', 'Paper > Plate 1', 'Safety > Guard 1 > Setting', 'Safety > Guard 1'])
    const map = mapOn(editor, frame)
    const root = map.find((i) => i.parent === undefined)!
    expect(map.filter((i) => i.parent === root.id).map((i) => i.text)).toEqual(['Paper', 'Safety'])
    // An answer that can't be used, or none, leaves the branches as the parts named them.
    for (const useless of ['I would group them by theme.', new Error('The model server stopped')]) {
      const other = await meeting(long)
      answers.length = 0
      asked = 0
      answers.push(WHOLE, wide(0), wide(1), wide(2), wide(3), useless)
      await reviewMeeting(other.ws, other.editor, other.frame, { arrange: true })
      const kept = mapOn(other.editor, other.frame)
      expect(kept.filter((i) => i.parent === kept.find((r) => r.parent === undefined)!.id)).toHaveLength(12)
      expect(other.editor.status).toContain('Its mind map was written a part of the meeting at a time (4 parts)')
    }
  })

  it('takes off a first name every note was given, and keeps what the parts wrote before one failed', async () => {
    const { editor, ws, frame } = await meeting(long)
    answers.push(WHOLE, notesOf(0, 'subject > Press').replace('- 7:00 | Sam | Safety 1', '- 7:00 | Sam | subject > Safety 1'), notesOf(1, 'subject > Press').replace('| Safety 2 |', '| subject > Safety 2 |'), new Error('The model server stopped with an error: out of memory'), notesOf(3))
    await reviewMeeting(ws, editor, frame, { arrange: true })
    // The part that failed ends it: the one after isn't asked for.
    expect(whatFor()).toBe('review map map map')
    const review = ((await recordOf(ws, editor, frame)) as MeetingRecord).review!
    expect(review.notes).toHaveLength(8)
    expect([...new Set(review.notes!.map((n) => n.path[0]))]).toEqual(['Press', 'Safety 1', 'Safety 2'])
    // Still few for forty minutes, and said.
    expect(editor.status).toBe('Reviewed “Press training”: the overview, the decisions table, the Actions board, the mind map and the speaker timeline are made from it now. Its mind map was written a part of the meeting at a time (2 parts), so that all of a meeting this long is on it')
  })

  it('leaves the review’s notes as they were when the parts write no more than it had, and says the map is small', async () => {
    const { editor, ws, frame } = await meeting(long)
    answers.push(WHOLE, 'Notes:\n- 2:00 | Sam | Press | 2 | One note', 'Nothing more to add.', '', 'Notes:\n- 32:00 | Sam | Press | 2 | Another')
    await reviewMeeting(ws, editor, frame, { arrange: true })
    expect(asked).toBe(5)
    const review = ((await recordOf(ws, editor, frame)) as MeetingRecord).review!
    expect(review.notes!.map((n) => n.text)).toEqual(['The feed was explained', 'So was the plate'])
    expect(editor.status).toBe('Reviewed “Press training”: the overview, the decisions table, the Actions board, the mind map and the speaker timeline are made from it now. The model wrote few notes for a meeting this long, so its mind map is small: a more capable model would make more of it')
  })

  it('is written on its own for half an hour of talk or more, and for less only when the review’s notes are few', async () => {
    const short = await meeting()
    answers.push(GOOD)
    await reviewMeeting(short.ws, short.editor, short.frame, { arrange: true })
    expect(asked).toBe(1)
    /** A review of the first minutes with this many notes. */
    const withNotes = (n: number, minutes: number) =>
      `${WHOLE.slice(0, WHOLE.indexOf('Ideas:'))}Ideas:\n${Array.from({ length: 14 }, (_, k) => `- ${Math.floor((k * minutes) / 14)}:00 | Sam | Press > Feed | 2 | Point ${k + 1}`).join('\n')}\nNotes:\n${Array.from({ length: n }, (_, k) => `- ${Math.floor((k * minutes) / n)}:00 | Sam | Press > Feed | 2 | Note ${k + 1}`).join('\n')}`
    const run = async (minutes: number, notes: number) => {
      answers.length = 0
      under.length = 0
      asked = 0
      const { editor, ws, frame } = await meeting(long.filter((l) => l.at < minutes * 60_000))
      answers.push(withNotes(notes, minutes))
      await reviewMeeting(ws, editor, frame, { arrange: true })
      return whatFor()
    }
    // Twenty-five minutes: a note for every three minutes of it is enough, and fewer isn't.
    expect(await run(25, 9)).toBe('review')
    expect(await run(25, 7)).toBe('review map map map')
    // Half an hour or more: however many notes the review wrote, two names deep as they are.
    expect(await run(30, 30)).toBe('review map map map')
    expect(await run(40, 40)).toBe('review map map map map')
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
    // The mind map of a long meeting written on its own, and one that still came out small.
    expect(reviewedLine('Q3', { did: ['the mind map'], kept: [], map: 30 })).toBe('Reviewed “Q3”: the mind map is made from it now. Its mind map was written a part of the meeting at a time (30 parts), so that all of a meeting this long is on it')
    expect(reviewedLine('Q3', { did: ['the mind map'], kept: [], parts: 40, long: true, map: 40 })).toBe('Reviewed “Q3”: the mind map is made from it now. Gone through in 40 parts, because the meeting is more than the model can read at once. Its mind map was written a part of the meeting at a time (40 parts), so that all of a meeting this long is on it')
    expect(reviewedLine('Q3', { did: ['the mind map'], kept: [], few: true })).toBe('Reviewed “Q3”: the mind map is made from it now. The model wrote few notes for a meeting this long, so its mind map is small: a more capable model would make more of it')
    // Said once: a model that wrote little of everything has been said to.
    // A very big map that opens a level down says so, and where the rest is.
    expect(reviewedLine('Q3', { did: ['the mind map'], kept: [], map: 30, shown: { level: 'Normal', of: 673 } })).toBe('Reviewed “Q3”: the mind map is made from it now. Its mind map was written a part of the meeting at a time (30 parts), so that all of a meeting this long is on it. The map shows normal detail of its 673 notes: the frame’s Map menu shows more')
    expect(reviewedLine('Q3', { did: ['the mind map'], kept: [], thin: true, few: true })).toBe('Reviewed “Q3”: the mind map is made from it now. The model wrote little about a meeting this long, and going through it in parts got no more: a more capable model would make more of it')
  })

  it('stays for a problem or a finished review, and fades for the rest', () => {
    expect(staysUntilClosed('Reviewed “Q3”: the overview is made from it now')).toBe(true)
    expect(staysUntilClosed('Couldn’t review the meeting: asked twice, and the model wrote nothing. Its notes are as they were')).toBe(true)
    expect(staysUntilClosed('Reviewing the meeting against its whole transcript…')).toBe(false)
    expect(staysUntilClosed('MeetingNotes framed; reviewing them against the whole transcript…')).toBe(false)
    expect(staysUntilClosed('Showing normal detail')).toBe(false)
  })
})
