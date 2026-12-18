import { describe, expect, it } from 'vitest'
import { applyOps } from '../api/ops'
import * as B from '../model/board'
import { ALL_PICKS } from '../model/meeting'
import { parseReview } from '../model/meetingReview'
import { approxMeasure } from '../model/approxMeasure'
import { NOTE_TEXT, layoutAll } from '../model/mindmap'
import { fakeMeasure } from '../model/test-helpers'
import type { Board, Id } from '../model/types'
import { inFrame, polishMeeting, renameInFrame } from './meetingViews'

const ctx = { measure: fakeMeasure }

const review = parseReview(`Title: Q3 launch planning
Outcomes:
- Decision: Launch moves to May
- Action: Book the venue | Brian | 2026-11-20
Ideas:
- 0:45 | Sam | Launch > Venue | 1 | Three venues downtown are all under budget
- 2:10 | Brian | Launch > Date | 2 | May avoids the conference clash
- 3:05 | Sam | Budget | 3 | Catering can come out of marketing
`)

/** A meeting as it ends: a live mind map and decisions table, a transcript note, all in a frame. */
function meeting(): { b: Board; frame: Id } {
  let b = B.emptyBoard()
  const out = applyOps(
    b,
    [
      { op: 'createMindMap', outline: 'Launch\n- venue thing\n- yeah', at: { x: 0, y: 0 } },
      { op: 'createTable', title: 'Decisions and actions', columns: ['Type', 'What', 'Who', 'When'], rows: [['Decision', 'may', '', '']], at: { x: 0, y: 400 } },
      { op: 'createNote', text: 'Transcript: Meeting, 11 Nov 2026', color: 'white', at: { x: 700, y: 0 } },
    ],
    ctx,
  )
  b = out.board
  const note = out.results[2].id!
  b = B.updateItem(b, note, (i) => ({ ...i, meeting: { view: 'transcript' } }))
  const framed = applyOps(b, [{ op: 'createFrame', title: 'Meeting, 11 Nov 2026', around: b.items.map((i) => i.id) }], ctx)
  return { b: framed.board, frame: framed.results[0].id! }
}

const polish = (b: Board, frame: Id, more: Partial<Parameters<typeof polishMeeting>[1]> = {}) =>
  polishMeeting(b, { frame, title: 'Q3 launch planning', review, detail: 3, picks: ALL_PICKS, length: 240_000, howLong: '4 min', lines: [{ at: 45_000, text: 'There are three venues downtown.', who: 'Sam' }], people: ['Sam', 'Brian'], arrange: true, ...more }, fakeMeasure)

const views = (b: Board, frame: Id) => inFrame(b, frame).reduce<Record<string, number>>((n, i) => ((n[i.meeting?.view ?? 'none'] = (n[i.meeting?.view ?? 'none'] ?? 0) + 1), n), {})

describe('a meeting’s mind map, when its review wrote notes', () => {
  const noted = parseReview(`Title: Q3 launch planning
Outcomes:
- Decision: Launch moves to May
Ideas:
- 0:45 | Sam | Launch > Venue | 1 | Three venues downtown are all under budget
- 2:10 | Brian | Launch > Date | 2 | April was proposed for the launch
- 3:05 | Sam | Launch > Date | 2 | May avoids the conference clash
Notes:
- 3:05 | Sam | Launch > Date | 1 | The launch moved from April to May, which avoids the conference clash
- 0:45 | Sam | Launch > Venue | 2 | Venue still open: three downtown are under budget
`)

  it('is made from the notes (how things stood), while the timeline keeps who said what', () => {
    const { b, frame } = meeting()
    const out = polish(b, frame, { review: noted })
    const inside = inFrame(out.board, frame)
    const map = inside.filter((i) => i.kind === 'mind' && i.meeting?.view === 'map').map((i) => i.text)
    expect(map).toContain('The launch moved from April to May, which avoids the conference clash')
    expect(map).toContain('Venue still open: three downtown are under budget')
    // What was overturned isn't on the map on its own...
    expect(map).not.toContain('April was proposed for the launch')
    expect(map).not.toContain('May avoids the conference clash')
    // ...and is still on the timeline, where it was said.
    const timeline = inside.filter((i) => i.meeting?.view === 'timeline').map((i) => i.text)
    expect(timeline.some((t) => t.includes('April was proposed for the launch'))).toBe(true)
    // A note leads back to when it was settled, and what was said then.
    const note = inside.find((i) => i.text.startsWith('Venue still open'))!
    expect(note.meeting?.at).toBe(45_000)
    expect(note.description).toBe('Said by Sam at 0:45: “There are three venues downtown.”')
  })

  it('is made from notes alone when a review has no ideas', () => {
    const { b, frame } = meeting()
    const only = parseReview('Title: Short\nOutcomes:\n- Decision: Go\nNotes:\n- 0:30 | ? | Launch | 1 | Going ahead in May\n')
    const out = polish(b, frame, { review: only })
    expect(inFrame(out.board, frame).some((i) => i.kind === 'mind' && i.text === 'Going ahead in May')).toBe(true)
  })
})

describe('a meeting’s views, made from its review', () => {
  it('makes the overview, decisions, actions, mind map and speaker timeline inside the frame, named for the meeting', () => {
    const { b, frame } = meeting()
    const out = polish(b, frame)
    expect(out.kept).toEqual([])
    // What it made, to be said when the review ends.
    expect(out.did).toEqual(['the overview', 'the decisions table', 'the Actions board', 'the mind map', 'the speaker timeline'])
    const f = B.getItem(out.board, frame)!
    expect(f.text).toBe('Q3 launch planning')
    expect(f.meeting?.detail).toBe(3)
    const v = views(out.board, frame)
    expect(v.overview).toBe(1)
    expect(v.outcomes).toBe(1)
    expect(v.actions).toBe(1)
    expect(v.transcript).toBe(1)
    // The live map, fragments and all, is replaced by the one made from the review.
    const map = inFrame(out.board, frame).filter((i) => i.kind === 'mind')
    expect(map.every((i) => i.meeting?.view === 'map')).toBe(true)
    expect(map.map((i) => i.text)).not.toContain('yeah')
    // Read like an outline, all on the right: its left edge is its subject, which stays put.
    const root = map.find((i) => i.parent === undefined)!
    expect(Math.min(...map.map((i) => i.x))).toBe(root.x)
    expect(root.x).toBe(f.x + 60)
    const idea = map.find((i) => i.text.startsWith('Three venues'))!
    expect(idea.meeting?.at).toBe(45_000)
    expect(idea.description).toBe('Said by Sam at 0:45: “There are three venues downtown.”')
    expect(v.timeline).toBeGreaterThan(5)
    // Every object is inside the frame.
    expect(inFrame(out.board, frame)).toHaveLength(out.board.items.length - 1)
    const table = inFrame(out.board, frame).find((i) => i.kind === 'table')!
    expect(table.table!.rows).toHaveLength(2)
  })

  it('puts the ideas left to bring up along the top with the other views, as they are', () => {
    const { b, frame } = meeting()
    // The list sits in the frame when the meeting ends, wherever the meeting left it.
    const f = B.getItem(b, frame)!
    const listed = applyOps(b, [{ op: 'createTable', title: 'Ideas to bring up', columns: ['Idea', 'Why', 'Raised'], rows: [['Who signs off the budget?', 'Nobody was named', '']], at: { x: f.x + f.w / 2 - 100, y: f.y + f.h / 2 - 50 } }], ctx)
    const list = listed.results[0].id!
    expect(inFrame(listed.board, frame).some((i) => i.id === list)).toBe(true)
    const out = polish(listed.board, frame).board
    const at = (view: string) => inFrame(out, frame).find((i) => i.meeting?.view === view)!
    const ideas = B.getItem(out, list)!
    // In the top row, after the Actions board, and still inside the frame.
    expect(ideas.y).toBe(at('overview').y)
    expect(ideas.x).toBeGreaterThan(at('actions').x + at('actions').w)
    expect(inFrame(out, frame).some((i) => i.id === list)).toBe(true)
    // The review leaves what it says alone.
    expect(ideas.table).toEqual(B.getItem(listed.board, list)!.table)
  })

  it('updates the same objects when done again, never adding copies', () => {
    const { b, frame } = meeting()
    const once = polish(b, frame).board
    const twice = polish(once, frame, { arrange: false }).board
    expect(views(twice, frame)).toEqual(views(once, frame))
    expect(twice.items).toHaveLength(once.items.length)
  })

  it('leaves alone what someone changed by hand or locked, and says so', () => {
    const { b, frame } = meeting()
    let once = polish(b, frame).board
    const overview = inFrame(once, frame).find((i) => i.meeting?.view === 'overview')!
    once = B.updateItem(once, overview.id, (i) => ({ ...i, text: 'My own summary' }))
    const table = inFrame(once, frame).find((i) => i.meeting?.view === 'outcomes')!
    once = B.updateItem(once, table.id, (i) => ({ ...i, locked: true }))
    const again = polishMeeting(once, { frame, title: 'Q3', review: { ...review, outcomes: [] }, detail: 2, picks: ALL_PICKS, length: 240_000, howLong: '4 min', lines: [], people: [], arrange: false }, fakeMeasure)
    expect(again.kept).toEqual(['the overview', 'the decisions table'])
    // What it left isn't among what it made again (and with no actions now, the Actions board is as it was).
    expect(again.did).toEqual(['the mind map', 'the speaker timeline'])
    expect(B.getItem(again.board, overview.id)!.text).toBe('My own summary')
    expect(B.getItem(again.board, table.id)!.table!.rows).toHaveLength(2)
  })

  it('keeps a live mind map someone worked on during the meeting', () => {
    const { b, frame } = meeting()
    const live = b.items.filter((i) => i.kind === 'mind').map((i) => i.id)
    const out = polish(b, frame, { touched: new Set([live[1]]) })
    expect(out.kept).toEqual(['the mind map'])
    expect(out.board.items.filter((i) => i.kind === 'mind').map((i) => i.text)).toContain('venue thing')
  })

  it('shows another level of detail in the mind map and timeline only', () => {
    const { b, frame } = meeting()
    const once = polish(b, frame).board
    const overview = inFrame(once, frame).find((i) => i.meeting?.view === 'overview')!
    const less = polish(once, frame, { detail: 1, arrange: false, only: ['map', 'timeline'] }).board
    const ideas = (bb: Board) => inFrame(bb, frame).filter((i) => i.meeting?.at !== undefined && i.kind === 'mind').length
    expect(ideas(once)).toBe(3)
    expect(ideas(less)).toBe(1)
    expect(B.getItem(less, overview.id)).toEqual(overview)
    expect(B.getItem(less, frame)!.meeting?.detail).toBe(1)
  })

  it('takes out what wasn’t picked to keep', () => {
    const { b, frame } = meeting()
    const out = polish(b, frame, { picks: { ...ALL_PICKS, timeline: false, kanban: false } }).board
    const v = views(out, frame)
    expect(v.timeline).toBeUndefined()
    expect(v.actions).toBeUndefined()
  })
})

describe('a meeting reviewed again, once its frame is laid out', () => {
  /** A review of a much longer meeting: more of everything, so every view comes out bigger. */
  const longer = (n: number) =>
    parseReview(
      [
        'Title: Q3 launch planning',
        'Outcomes:',
        ...Array.from({ length: n }, (_, k) => `- Decision: Decision ${k + 1} about the launch, written out at enough length that its row is a tall one`),
        ...Array.from({ length: n }, (_, k) => `- Action: Action ${k + 1} for the launch | ${k % 2 ? 'Brian' : 'Sam'} | 2026-11-${10 + k}`),
        'Ideas:',
        ...Array.from({ length: n * 3 }, (_, k) => `- ${k}:${String((k * 7) % 60).padStart(2, '0')} | ${['Sam', 'Brian', 'Jo', 'Priya'][k % 4]} | ${['Launch', 'Budget', 'Venue', 'People'][k % 4]} > Part ${k % 3} | ${1 + (k % 3)} | Idea ${k + 1}, said at enough length that it takes up some room wherever it is put`),
        'Summary:',
        Array.from({ length: n }, (_, k) => `Sentence ${k + 1} of a long summary of everything the meeting came to.`).join(' '),
      ].join('\n'),
    )
  type Box = { x: number; y: number; w: number; h: number }
  /** Where each view is, and each other thing the frame holds (a mind map as one), wherever it has got to. */
  const boxes = (b: Board, frame: Id) => {
    const sets = new Map<string, Set<Id>>()
    for (const i of b.items) {
      if (i.id === frame) continue
      const root = i.kind === 'mind' ? (B.rootOf(b, i.id) ?? i) : i
      const view = root.meeting?.view
      const key = view && view !== 'made' ? view : `${i.kind} ${root.id}`
      sets.set(key, (sets.get(key) ?? new Set<Id>()).add(i.id))
    }
    const box = (ids: Set<Id>): Box => {
      const r = B.bounds(b, ids)!
      return { x: r.x, y: r.y, w: r.w, h: r.h }
    }
    return new Map<string, Box>([...sets].map(([k, ids]) => [k, box(ids)] as const).sort(([p], [q]) => (p < q ? -1 : 1)))
  }
  const over = (b: Board, frame: Id) => {
    const all = [...boxes(b, frame)]
    return all.flatMap(([p, r], k) => all.slice(k + 1).flatMap(([q, s]) => (r.x < s.x + s.w && s.x < r.x + r.w && r.y < s.y + s.h && s.y < r.y + r.h ? [`${p} over ${q}`] : [])))
  }
  const outside = (b: Board, frame: Id) => {
    const f = B.getItem(b, frame)!
    return [...boxes(b, frame)].flatMap(([k, r]) => (r.x >= f.x && r.y >= f.y && r.x + r.w <= f.x + f.w && r.y + r.h <= f.y + f.h ? [] : [k]))
  }
  const corner = (b: Board, frame: Id, view: string) => {
    const r = boxes(b, frame).get(view)!
    return [r.x, r.y]
  }

  it('makes room for views that come out bigger: none lies over another, and the frame holds them all', () => {
    const { b, frame } = meeting()
    const once = polish(b, frame).board
    expect(over(once, frame)).toEqual([])
    expect(outside(once, frame)).toEqual([])
    const twice = polish(once, frame, { arrange: false, review: longer(8), length: 1_800_000 }).board
    // It did come out bigger (all but the Actions board, which keeps its size and scrolls).
    const was = boxes(once, frame)
    const now = boxes(twice, frame)
    for (const v of ['overview', 'outcomes', 'timeline', 'map']) expect(now.get(v)!.w * now.get(v)!.h, v).toBeGreaterThan(was.get(v)!.w * was.get(v)!.h)
    expect(over(twice, frame)).toEqual([])
    expect(outside(twice, frame)).toEqual([])
    // What nothing grew into is where it was: the overview at the top left, and each row's left edge.
    expect(corner(twice, frame, 'overview')).toEqual(corner(once, frame, 'overview'))
    expect(corner(twice, frame, 'timeline')[0]).toBe(corner(once, frame, 'timeline')[0])
    expect(corner(twice, frame, 'map')[0]).toBe(corner(once, frame, 'map')[0])
    // And things keep their order: the timeline under the top row, the mind map under the timeline.
    expect(now.get('timeline')!.y).toBeGreaterThanOrEqual(now.get('overview')!.y + now.get('overview')!.h)
    expect(now.get('map')!.y).toBeGreaterThanOrEqual(now.get('timeline')!.y + now.get('timeline')!.h)
  })

  it('moves nothing when the review comes out the same, wherever things have been put since', () => {
    const { b, frame } = meeting()
    let once = polish(b, frame).board
    // The mind map dragged somewhere of its own, and a note added beside it.
    const map = new Set(once.items.filter((i) => i.meeting?.view === 'map').map((i) => i.id))
    const f = B.getItem(once, frame)!
    once = B.translate(once, map, 900, 40)
    const noted = applyOps(once, [{ op: 'createNote', text: 'Ask Jo about this', color: 'yellow', at: { x: f.x + f.w - 300, y: f.y + f.h - 300 } }], ctx)
    // The note joined to the overview and to the map's subject by connectors: each still its own thing.
    const overview = once.items.find((i) => i.meeting?.view === 'overview')!.id
    const subject = once.items.find((i) => i.meeting?.view === 'map' && i.parent === undefined)!.id
    once = applyOps(noted.board, [{ op: 'connect', from: noted.results[0].id!, to: overview }, { op: 'connect', from: noted.results[0].id!, to: subject }], ctx).board
    const twice = polish(once, frame, { arrange: false }).board
    expect([...boxes(twice, frame)]).toEqual([...boxes(once, frame)])
    expect(B.getItem(twice, frame)).toMatchObject({ x: f.x, y: f.y, w: f.w, h: f.h })
  })

  it('makes the mind map again from the corner it had, not from its middle', () => {
    const { b, frame } = meeting()
    const once = polish(b, frame).board
    const twice = polish(once, frame, { arrange: false, review: longer(8), length: 1_800_000, only: ['map'] }).board
    // Taller than it was, and all of that below where it began.
    expect(boxes(twice, frame).get('map')!.h).toBeGreaterThan(boxes(once, frame).get('map')!.h)
    expect(corner(twice, frame, 'map')).toEqual(corner(once, frame, 'map'))
  })

  it('puts views made for the first time in a row under what was there', () => {
    const { b, frame } = meeting()
    // A first review with nothing decided: no decisions table of its own, no Actions board.
    const once = polish(b, frame, { review: { ...review, outcomes: [] } }).board
    expect(views(once, frame).outcomes).toBeUndefined()
    expect(views(once, frame).actions).toBeUndefined()
    const lowest = Math.max(...[...boxes(once, frame).values()].map((r) => r.y + r.h))
    const twice = polish(once, frame, { arrange: false }).board
    const now = boxes(twice, frame)
    expect(now.get('outcomes')!.y).toBeGreaterThan(lowest)
    expect(now.get('actions')!.y).toBe(now.get('outcomes')!.y)
    expect(over(twice, frame)).toEqual([])
    expect(outside(twice, frame)).toEqual([])
  })

  it('moves what a bigger view would cover, and leaves what is locked', () => {
    const { b, frame } = meeting()
    let once = polish(b, frame).board
    const at = boxes(once, frame).get('outcomes')!
    // Notes just under the decisions table: one free with another under it, one locked, and one
    // laid over the table's bottom edge on purpose.
    const added = applyOps(
      once,
      [
        { op: 'createNote', text: 'Mine, to move', color: 'yellow', w: 120, h: 80, at: { x: at.x + 20, y: at.y + at.h + 10 } },
        { op: 'createNote', text: 'Mine, under it', color: 'yellow', w: 120, h: 80, at: { x: at.x + 20, y: at.y + at.h + 10 + 80 + 10 } },
        { op: 'createNote', text: 'Mine, locked', color: 'pink', w: 120, h: 80, at: { x: at.x + at.w / 2 - 60, y: at.y + at.h + 10 } },
        { op: 'createNote', text: 'Mine, laid over it', color: 'green', w: 120, h: 80, at: { x: at.x + at.w - 140, y: at.y + at.h - 30 } },
      ],
      ctx,
    )
    const [free, under, locked, laid] = added.results.map((r) => r.id!)
    once = B.updateItem(added.board, locked, (i) => ({ ...i, locked: true }))
    const where = (bb: Board, id: Id) => [B.getItem(bb, id)!.x, B.getItem(bb, id)!.y]
    const twice = polish(once, frame, { arrange: false, review: longer(8), length: 1_800_000 }).board
    const table = boxes(twice, frame).get('outcomes')!
    expect(table.h).toBeGreaterThan(at.h + 200)
    // The free one is under the table still, by as much as it was, and the one under that under it.
    expect(where(twice, free)).toEqual([at.x + 20, table.y + table.h + 10])
    expect(where(twice, under)).toEqual([at.x + 20, table.y + table.h + 10 + 80 + 10])
    // The locked one hasn't moved, nor the one that was over the table already.
    expect(where(twice, locked)).toEqual(where(once, locked))
    expect(where(twice, laid)).toEqual(where(once, laid))
  })
})

describe('what a bigger view moves out of its way', () => {
  it('moves a flowchart as one thing, though only its first step was in the way', () => {
    const picks = { ...ALL_PICKS, kanban: false }
    const { b, frame } = meeting()
    let once = polish(b, frame, { picks }).board
    const table = inFrame(once, frame).find((i) => i.meeting?.view === 'outcomes')!
    // Its first step under the table's right-hand end, the rest off to the right of it.
    const drawn = applyOps(once, [{ op: 'createFlowchart', mermaid: 'flowchart LR\n  A[One] --> B[Two] --> C[Three]', at: { x: table.x + table.w - 60, y: table.y + table.h + 10 } }], ctx)
    // (The frame pulled out wide enough to hold it all.)
    once = B.updateItem(drawn.board, frame, (f) => ({ ...f, w: f.w + 2000 }))
    const steps = once.items.filter((i) => ['One', 'Two', 'Three'].includes(i.text)).map((i) => i.id)
    expect(steps).toHaveLength(3)
    expect(steps.every((id) => inFrame(once, frame).some((i) => i.id === id))).toBe(true)
    const beyond = steps.filter((id) => B.getItem(once, id)!.x >= table.x + table.w)
    expect(beyond.length).toBeGreaterThan(0)
    const more = parseReview(['Title: Q3 launch planning', 'Outcomes:', ...Array.from({ length: 12 }, (_, k) => `- Decision: Decision ${k + 1} about the launch`), 'Ideas:', '- 0:45 | Sam | Launch > Venue | 1 | Three venues downtown are all under budget'].join('\n'))
    const twice = polish(once, frame, { picks, arrange: false, review: more }).board
    const grown = B.getItem(twice, table.id)!
    expect(grown.h).toBeGreaterThan(table.h + 100)
    const moved = steps.map((id) => [B.getItem(twice, id)!.x - B.getItem(once, id)!.x, B.getItem(twice, id)!.y - B.getItem(once, id)!.y])
    // All three went down by the same amount, clear of the table, and none sideways.
    expect(moved[0][1]).toBeGreaterThan(100)
    expect(moved).toEqual(steps.map(() => [0, moved[0][1]]))
    expect(Math.min(...steps.map((id) => B.getItem(twice, id)!.y))).toBe(grown.y + grown.h + 10)
  })
})

describe('one correction for a whole meeting', () => {
  it('changes a name on everything in the frame, and what was untouched still counts as untouched', () => {
    const { b, frame } = meeting()
    const once = polish(b, frame).board
    const renamed = renameInFrame(once, frame, 'Brian', 'Bryan')
    const texts = inFrame(renamed, frame).map((i) => `${i.text} ${i.description ?? ''} ${(i.assignees ?? []).join(' ')}`)
    expect(texts.some((t) => /\bBrian\b/.test(t))).toBe(false)
    expect(texts.some((t) => /\bBryan\b/.test(t))).toBe(true)
    // Still made by the review, so the next review may update them.
    const again = polish(renamed, frame, { arrange: false })
    expect(again.kept).toEqual([])
  })
})

describe('a mind map with a level of its own, as big as the meeting', () => {
  /** A review with so many subjects of so many notes each, a fact after every note. */
  const big = (subjects: number, each: number) =>
    parseReview(
      `Title: Press training\nIdeas:\n- 0:30 | Jo | Press | 1 | The press was explained\n- 0:50 | Jo | Press | 2 | So was its feed\nNotes:\n${Array.from({ length: subjects }, (_, s) =>
        Array.from({ length: each }, (_, k) => `- ${s}:${String(k).padStart(2, '0')} | Jo | Subject ${s} > Part ${k % 3} | ${k ? 2 : 1} | Note ${s}.${k}\n- ${s}:${String(k).padStart(2, '0')} | Jo | Subject ${s} > Part ${k % 3} | 3 | Fact ${s}.${k}`).join('\n'),
      ).join('\n')}`,
    )
  const mapOf = (b: Board, frame: Id) => inFrame(b, frame).filter((i) => i.kind === 'mind' && i.meeting?.view === 'map')
  const cards = (b: Board, frame: Id) => inFrame(b, frame).filter((i) => i.meeting?.view === 'timeline' && i.kind === 'sticky')

  it('shows all its notes while the timeline shows what matters most, and remembers each level', () => {
    const { b, frame } = meeting()
    const out = polish(b, frame, { review: big(2, 3), detail: 1, mapDetail: 3 }).board
    // The subject, 2 subjects, 3 parts each, and 6 notes with their 6 facts.
    expect(mapOf(out, frame)).toHaveLength(1 + 2 + 6 + 12)
    expect(cards(out, frame).map((c) => c.text)).toEqual(['The press was explained'])
    expect(B.getItem(out, frame)!.meeting).toMatchObject({ detail: 1, mapDetail: 3 })
    // A fact hangs from its note.
    const fact = mapOf(out, frame).find((i) => i.text === 'Fact 1.2')!
    expect(B.getItem(out, fact.parent!)!.text).toBe('Note 1.2')
    // Shown at another level, only the map is made again, and the timeline's level stays.
    const less = polish(out, frame, { review: big(2, 3), detail: 1, mapDetail: 1, arrange: false, only: ['map'] }).board
    expect(mapOf(less, frame).filter((i) => /^(Note|Fact)/.test(i.text)).map((i) => i.text)).toEqual(['Note 0.0', 'Note 1.0'])
    expect(cards(less, frame).map((c) => c.id)).toEqual(cards(out, frame).map((c) => c.id))
    expect(B.getItem(less, frame)!.meeting).toMatchObject({ detail: 1, mapDetail: 1 })
    // And the other way about.
    const more = polish(less, frame, { review: big(2, 3), detail: 2, mapDetail: 1, arrange: false, only: ['timeline'] }).board
    expect(cards(more, frame)).toHaveLength(2)
    expect(mapOf(more, frame).map((i) => i.id)).toEqual(mapOf(less, frame).map((i) => i.id))
  })

  it('lays its notes out at the width a sentence reads at, from the first', () => {
    const { b, frame } = meeting()
    const long = 'Magnets: drop or drag a shape near another one and it snaps into line beside it, one gap away, and connects to it; hold Alt to place it freely.'
    const r = parseReview(`Title: Press training\nIdeas:\n- 0:30 | Jo | Press | 1 | The press was explained\nNotes:\n- 0:40 | Jo | Press > Feed | 1 | ${long}`)
    const out = polishMeeting(b, { frame, title: 'Press training', review: r, detail: 3, picks: ALL_PICKS, length: 240_000, howLong: '4 min', lines: [], people: ['Jo'], arrange: true }, approxMeasure).board
    const note = mapOf(out, frame).find((i) => i.text === long)!
    expect(note.w).toBeGreaterThan(NOTE_TEXT * 0.8)
    // And it is the size it will keep: nothing moves when the board is next laid out.
    expect(layoutAll(out, approxMeasure)).toBe(out)
    // Made again at another level, the same.
    const again = polishMeeting(out, { frame, title: 'Press training', review: r, detail: 3, mapDetail: 2, picks: ALL_PICKS, length: 240_000, howLong: '4 min', lines: [], people: ['Jo'], arrange: false, only: ['map'] }, approxMeasure).board
    expect(mapOf(again, frame).find((i) => i.text === long)!.w).toBe(note.w)
    expect(layoutAll(again, approxMeasure)).toBe(again)
    // And it keeps the corner the old one had, measured as it is drawn.
    const corner = (board: Board) => B.bounds(board, new Set(mapOf(board, frame).map((i) => i.id)))!
    expect([corner(again).x, corner(again).y]).toEqual([corner(out).x, corner(out).y])
  })

  it('shows what the timeline shows on a frame from before it had a level of its own', () => {
    const { b, frame } = meeting()
    const out = polish(b, frame, { review: big(2, 3), detail: 1 }).board
    expect(mapOf(out, frame).filter((i) => /^(Note|Fact)/.test(i.text))).toHaveLength(2)
    expect(B.getItem(out, frame)!.meeting?.mapDetail).toBeUndefined()
  })

  it('keeps a small map on one side, and spreads a big one over both, about half its notes each', () => {
    const sides = (review: ReturnType<typeof big>) => {
      const { b, frame } = meeting()
      const out = polish(b, frame, { review, mapDetail: 2 }).board
      const root = mapOf(out, frame).find((i) => i.parent === undefined)!
      const main = mapOf(out, frame).filter((i) => i.parent === root.id)
      const notes = (id: Id): number => mapOf(out, frame).filter((i) => i.parent === id).reduce((n, i) => n + (i.text.startsWith('Note') ? 1 : notes(i.id)), 0)
      return { root, out, frame, main: main.map((m) => `${m.text} ${m.side} ${notes(m.id)}`) }
    }
    // Forty notes: one side.
    expect(sides(big(4, 10)).main).toEqual(['Subject 0 right 10', 'Subject 1 right 10', 'Subject 2 right 10', 'Subject 3 right 10'])
    // More: the first branches on the right, the rest on the left.
    const wide = sides(big(6, 10))
    expect(wide.main).toEqual(['Subject 0 right 10', 'Subject 1 right 10', 'Subject 2 right 10', 'Subject 3 left 10', 'Subject 4 left 10', 'Subject 5 left 10'])
    const box = (text: string) => mapOf(wide.out, wide.frame).find((i) => i.text === text)!
    expect(box('Subject 0').x).toBeGreaterThan(wide.root.x)
    expect(box('Subject 5').x + box('Subject 5').w).toBeLessThan(wide.root.x)
    // Still inside its frame.
    const f = B.getItem(wide.out, wide.frame)!
    for (const i of mapOf(wide.out, wide.frame)) expect(i.x >= f.x && i.y >= f.y && i.x + i.w <= f.x + f.w && i.y + i.h <= f.y + f.h).toBe(true)
    // One subject far bigger than the rest is never split, and the first always stays on the right.
    const lopsided = parseReview(`Notes:\n${Array.from({ length: 50 }, (_, k) => `- 1:00 | Jo | Big | 2 | Note b${k}`).join('\n')}\n- 2:00 | Jo | Small | 2 | Note s`)
    expect(sides(lopsided).main).toEqual(['Big right 50', 'Small left 1'])
  })

  it('keeps the notes taken as the meeting went on when they hold far more than the review wrote', () => {
    /** A meeting whose live mind map has so many points. */
    const withLive = (points: number) => {
      const made = applyOps(B.emptyBoard(), [{ op: 'createMindMap', outline: `Press\n${Array.from({ length: points }, (_, k) => `- Live point ${k}`).join('\n')}`, at: { x: 0, y: 0 } }], ctx)
      const framed = applyOps(made.board, [{ op: 'createFrame', title: 'Meeting', around: made.board.items.map((i) => i.id) }], ctx)
      return { b: framed.board, frame: framed.results[0].id! as Id }
    }
    const few = big(2, 3)
    // A hundred points, and a review that wrote twenty-one nodes' worth: both are there.
    const kept = withLive(100)
    const out = polish(kept.b, kept.frame, { review: few, mapDetail: 3 })
    expect(out.did).toContain('the mind map (beside the notes taken as the meeting went on, which hold more than the review wrote)')
    expect(out.kept).toEqual([])
    const minds = inFrame(out.board, kept.frame).filter((i) => i.kind === 'mind')
    expect(minds.filter((i) => i.text.startsWith('Live point'))).toHaveLength(100)
    expect(minds.filter((i) => i.meeting?.view === 'map')).toHaveLength(21)
    // Neither lies over the other.
    const boxOf = (ids: typeof minds) => B.bounds(out.board, new Set(ids.map((i) => i.id)))!
    const live = boxOf(minds.filter((i) => i.meeting?.view !== 'map'))
    const map = boxOf(minds.filter((i) => i.meeting?.view === 'map'))
    expect(live.x + live.w <= map.x || map.x + map.w <= live.x || live.y + live.h <= map.y || map.y + map.h <= live.y).toBe(true)
    // Reviewed again, the map is made again and the live notes are still there, once.
    const again = polish(out.board, kept.frame, { review: few, mapDetail: 3, arrange: false })
    expect(again.did).toContain('the mind map')
    expect(inFrame(again.board, kept.frame).filter((i) => i.text.startsWith('Live point'))).toHaveLength(100)
    expect(inFrame(again.board, kept.frame).filter((i) => i.meeting?.view === 'map')).toHaveLength(21)
    // Judged by all the review wrote (three times its 21 nodes), not by the level shown.
    const count = (m: { b: Board; frame: Id }) => inFrame(m.b, m.frame).filter((i) => i.kind === 'mind').length
    const shown = withLive(62 - (count(withLive(62)) - 63))
    expect(count(shown)).toBe(63)
    expect(polish(shown.b, shown.frame, { review: few, mapDetail: 1 }).did).toContain('the mind map')
    const one = withLive(63 - (count(withLive(62)) - 63))
    expect(polish(one.b, one.frame, { review: few, mapDetail: 1 }).did).not.toContain('the mind map')
    // A few live notes are replaced as before, however little the review wrote.
    const some = withLive(40)
    const replaced = polish(some.b, some.frame, { review: parseReview('Notes:\n- 1:00 | Jo | Press | 1 | One note'), mapDetail: 3 })
    expect(replaced.did).toContain('the mind map')
    expect(inFrame(replaced.board, some.frame).filter((i) => i.text.startsWith('Live point'))).toHaveLength(0)
  })
})
