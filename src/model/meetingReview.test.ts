import { describe, expect, it } from 'vitest'
import * as B from './board'
const { emptyBoard } = B
import {
  cameBack,
  cleanReview,
  contentSig,
  correctSpeakers,
  handEdited,
  mapNotes,
  mapTree,
  mergeParts,
  moreWords,
  nameGiven,
  nothingIn,
  outcomeRows,
  overviewText,
  parseReview,
  partsOf,
  readClock,
  renameIn,
  renameInReview,
  reviewFrom,
  speakerTimeline,
  swapName,
  thinReview,
  unfinished,
  voicesWorkedOut,
  withoutExamples,
} from './meetingReview'
import type { Item } from './types'

const REVIEW = `Here's the review.
Title: **Q3 launch planning**
Speakers:
- Voice 2 = Sam
- 12:30 = Brian
- Voice 3 = Voice 3
Outcomes:
- Update: Beta is with 40 users | Sam
- Decision: Launch moves to May
- Proposal: Use the downtown venue | Brian
- Action: Book the venue | Brian | 2026-11-20
- Action: Send the invites | ? | next week
- Blocker: Legal review not done | Jo
- Question: Who writes the press kit?
- Mood: everyone happy
Ideas:
- 0:45 | Sam | Launch > Venue | 1 | Three venues downtown are all under budget
- 2:10 | Brian | Launch > Date | 2 | May avoids the conference clash
- 1:05 | ? | Budget | 3 | Catering can come out of marketing
- 3:00 | Brian | Launch | x | Not a weight
- nonsense | Brian | Launch | 1 | No time
`

describe('reading a meeting’s review', () => {
  const r = parseReview(REVIEW)

  it('takes the title, outcomes, ideas and speaker corrections', () => {
    expect(r.title).toBe('Q3 launch planning')
    expect(r.renames).toEqual([{ from: 'Voice 2', to: 'Sam' }])
    expect(r.lineWho).toEqual([{ at: 750_000, who: 'Brian' }])
    expect(r.outcomes).toHaveLength(7)
    expect(r.outcomes[3]).toEqual({ kind: 'action', text: 'Book the venue', who: 'Brian', when: '2026-11-20' })
    expect(r.outcomes[4]).toEqual({ kind: 'action', text: 'Send the invites', when: 'next week' })
  })

  it('takes the summary: after its heading or on its line, as prose, up to the next heading', () => {
    // After the lists, as it's asked for.
    const last = parseReview(`${REVIEW}Summary:\nThe launch moved to **June**, because legal needs three weeks.\nThe venue is still open.\n`)
    expect(last.summary).toBe('The launch moved to June, because legal needs three weeks. The venue is still open.')
    expect(last.ideas).toHaveLength(parseReview(REVIEW).ideas.length)
    // On the heading's own line, dressed up, with the lists after it: they're still read.
    const first = parseReview('Title: Launch\n**Summary:** It moved to June.\n- And the venue is open.\n\nOutcomes:\n- Decision: Launch moves to June\nIdeas:\n- 0:45 | Sam | Launch | 1 | June works\n')
    expect(first.summary).toBe('It moved to June. And the venue is open.')
    expect(first.outcomes).toEqual([{ kind: 'decision', text: 'Launch moves to June' }])
    expect(first.ideas).toHaveLength(1)
    // None written: none kept.
    expect(parseReview(REVIEW).summary).toBeUndefined()
    expect(parseReview('Summary:\nOutcomes:\n- Decision: Go').summary).toBeUndefined()
    // An outcome that happens to be called a summary isn't one, and what follows it is still read.
    const within = parseReview('Outcomes:\n- Summary: all fine\n- Decision: Go\n')
    expect(within.summary).toBeUndefined()
    expect(within.outcomes).toEqual([{ kind: 'decision', text: 'Go' }])
    // A model that goes on and on is cut short.
    expect(parseReview(`Summary:\n${'word '.repeat(600)}`).summary!.length).toBeLessThanOrEqual(1500)
  })

  it('takes the notes apart from the ideas, in the order written, and the map is made from them', () => {
    const r = parseReview(`${REVIEW}Notes:
- 2:10 | Brian | Launch > Date | 1 | The launch moved from April to May: May avoids the conference clash
- 0:45 | Sam | Launch > Venue | 2 | Venue still open: three downtown are under budget, and Brian is to book one by 20 Nov
- 1:05 | ? | Budget | 3 | Catering can come out of marketing
- no time | Sam | Launch | 1 | Not a note
Summary:
It moved to May.
`)
    // Subject by subject, as written: not put in order of time, as the ideas are.
    expect(r.notes!.map((n) => [n.at, n.who, n.path.join(' > '), n.weight])).toEqual([
      [130_000, 'Brian', 'Launch > Date', 1],
      [45_000, 'Sam', 'Launch > Venue', 2],
      [65_000, undefined, 'Budget', 3],
    ])
    expect(r.ideas).toEqual(parseReview(REVIEW).ideas)
    expect(r.summary).toBe('It moved to May.')
    // The map says how things stood, not what was said in turn.
    const map = mapTree(r, 3, 'Q3 launch')
    const leaves = map.order.filter((i) => i).map((i) => i!.text)
    expect(leaves).toEqual(r.notes!.map((n) => n.text))
    expect(map.tree.children!.map((c) => c.text)).toEqual(['Launch', 'Budget'])
    // At a level of detail: the notes that matter that much...
    expect(mapNotes(r, 1).map((n) => n.at)).toEqual([130_000])
    expect(mapNotes(r, 2)).toHaveLength(2)
    // ...and never a map of nothing.
    const minor = parseReview('Ideas:\n- 0:45 | Sam | Launch | 1 | An idea\nNotes:\n- 0:45 | Sam | Launch | 3 | A small note\n')
    expect(mapNotes(minor, 1).map((n) => n.text)).toEqual(['A small note'])
    // A review from before there were notes: the map is made from its ideas, as it was.
    const old = parseReview(REVIEW)
    expect(old.notes).toBeUndefined()
    expect(mapNotes(old, 3)).toEqual(old.ideas)
    expect(mapTree(old, 3, 'Q3 launch').order.filter((i) => i)).toHaveLength(old.ideas.length)
  })

  it('reads a list written without its dashes', () => {
    const r = parseReview(`Title: Launch
Outcomes:
Decision: Launch moves to May
Action: Book the venue | Brian | 20 Nov
A remark that isn't one.
Ideas:
0:45 | Sam | Launch > Venue | 1 | Three venues downtown are all under budget
[2:10] | Brian | Launch > Date | 2 | May avoids the conference clash
Three venues is a lot.
Notes:
2:10 | Brian | Launch > Date | 1 | The launch moved to May
`)
    expect(r.outcomes).toEqual([
      { kind: 'decision', text: 'Launch moves to May' },
      { kind: 'action', text: 'Book the venue', who: 'Brian', when: '20 Nov' },
    ])
    expect(r.ideas.map((i) => i.text)).toEqual(['Three venues downtown are all under budget', 'May avoids the conference clash'])
    expect(r.notes!.map((i) => i.text)).toEqual(['The launch moved to May'])
  })

  it('keeps the notes through a name corrected and a file read back', () => {
    const r = parseReview(`${REVIEW}Notes:\n- 0:45 | Brian | Launch > Venue | 1 | Brian books the venue once Sam hears from finance\n`)
    const renamed = renameInReview(r, 'Brian', 'Bryan')
    expect(renamed.notes).toEqual([{ at: 45_000, who: 'Bryan', path: ['Launch', 'Venue'], weight: 1, text: 'Bryan books the venue once Sam hears from finance' }])
    expect(renameInReview(parseReview(REVIEW), 'Brian', 'Bryan').notes).toBeUndefined()
    const back = cleanReview(JSON.parse(JSON.stringify(r)))!
    expect(back.notes).toEqual(r.notes)
    expect(cleanReview({ ideas: [], outcomes: [], notes: 'nope' })!.notes).toBeUndefined()
    expect(cleanReview({ ideas: [], outcomes: [], notes: [{ at: 1, text: 'x'.repeat(2000), path: ['A'] }, { text: 'no time' }] })!.notes).toEqual([{ at: 1, text: 'x'.repeat(500), path: ['A'], weight: 2 }])
  })

  it('keeps the summary through a name corrected and a file read back', () => {
    const r = parseReview(`${REVIEW}Summary:\nBrian will book the venue once Sam hears from finance.\n`)
    expect(renameInReview(r, 'Brian', 'Bryan').summary).toBe('Bryan will book the venue once Sam hears from finance.')
    expect(renameInReview(parseReview(REVIEW), 'Brian', 'Bryan').summary).toBeUndefined()
    expect(cleanReview(JSON.parse(JSON.stringify(r)))!.summary).toBe(r.summary)
    expect(cleanReview({ ideas: [], outcomes: [], summary: 42 })!.summary).toBeUndefined()
    expect(cleanReview({ ideas: [], outcomes: [], summary: 'x'.repeat(5000) })!.summary).toHaveLength(1500)
  })

  it('keeps ideas in the order said, with their topic path and weight (normal when it can’t tell)', () => {
    expect(r.ideas.map((i) => i.at)).toEqual([45_000, 65_000, 130_000, 180_000])
    expect(r.ideas[0]).toEqual({ at: 45_000, who: 'Sam', path: ['Launch', 'Venue'], weight: 1, text: 'Three venues downtown are all under budget' })
    expect(r.ideas[1].who).toBeUndefined()
    expect(r.ideas[3].weight).toBe(2)
  })

  it('reads clock times', () => {
    expect(readClock('4:05')).toBe(245_000)
    expect(readClock('[1:02:09]')).toBe(3_729_000)
    expect(readClock('soon')).toBeNull()
  })

  it('checks a review read back from a file', () => {
    expect(cleanReview({ ideas: [{ at: 5, text: 'x', path: ['A'], weight: 9, who: 3 }, { at: -1, text: 'y' }], outcomes: [{ kind: 'nope', text: 'z' }, { kind: 'decision', text: 'Yes' }] })).toEqual({
      ideas: [{ at: 5, text: 'x', path: ['A'], weight: 2 }],
      outcomes: [{ kind: 'decision', text: 'Yes' }],
      renames: [],
      lineWho: [],
    })
    expect(cleanReview('nope')).toBeNull()
  })
})

describe('views made from the review', () => {
  const r = parseReview(REVIEW)

  it('groups the mind map by concept, then topic, at each level of detail', () => {
    const all = mapTree(r, 3, 'Q3 launch')
    expect(all.tree.children.map((c) => c.text)).toEqual(['Launch', 'Budget'])
    const launch = all.tree.children[0]
    expect(launch.children.map((c) => c.text)).toEqual(['Venue', 'Date', 'Not a weight'])
    expect(launch.children[0].children[0]).toEqual({ text: 'Three venues downtown are all under budget', children: [], who: ['Sam'] })
    // Each node made, in order, and the idea it stands for.
    expect(all.order.filter(Boolean)).toHaveLength(4)
    expect(all.order[0]).toBeNull()
    const important = mapTree(r, 1, 'Q3 launch')
    expect(important.tree.children.map((c) => c.text)).toEqual(['Launch'])
    expect(important.order.filter(Boolean)).toHaveLength(1)
  })

  it('gives each person a row, ideas in order without overlapping, coloured by topic, with a key', () => {
    const t = speakerTimeline(r, 3, 240_000)
    const names = t.parts.filter((p) => p.role === 'name').map((p) => p.text)
    expect(names).toEqual(['Sam', 'Not sure who', 'Brian'])
    const ideas = t.parts.filter((p) => p.role === 'idea')
    expect(ideas).toHaveLength(4)
    const brian = ideas.filter((p) => p.idea?.who === 'Brian')
    expect(brian[1].x).toBeGreaterThanOrEqual(brian[0].x + brian[0].w)
    expect(new Set(ideas.filter((p) => p.idea!.path[0] === 'Launch').map((p) => p.color)).size).toBe(1)
    expect(ideas.find((p) => p.idea!.path[0] === 'Budget')!.color).not.toBe(ideas[0].color)
    expect(t.parts.filter((p) => p.role === 'legend').map((p) => p.text)).toEqual(['Launch', 'Budget'])
    expect(t.parts.some((p) => p.role === 'tick' && p.text === '0 min')).toBe(true)
    // Fewer at a lower level of detail.
    expect(speakerTimeline(r, 1, 240_000).parts.filter((p) => p.role === 'idea')).toHaveLength(1)
  })

  it('sums the meeting up with proposals apart from decisions, and every action’s owner', () => {
    const text = overviewText({ title: 'Q3 launch planning', length: '25 min', people: ['Sam', 'Brian'], outcomes: r.outcomes })
    expect(text.split('\n').slice(0, 2)).toEqual(['Overview: Q3 launch planning', '25 min, Sam, Brian'])
    expect(text).toContain('Decided\n• Launch moves to May')
    expect(text).toContain('Proposed, not yet agreed\n• Use the downtown venue (Brian)')
    expect(text).toContain('• Book the venue — Brian, by 2026-11-20')
    expect(text).toContain('• Send the invites — owner not agreed, by next week')
    expect(overviewText({ title: 'T', length: '1 min', people: [], outcomes: [] })).toContain('Nothing was decided or set to do.')
    expect(outcomeRows(r.outcomes)[0]).toEqual(['Decision', 'Launch moves to May', '', ''])
    expect(outcomeRows(r.outcomes).find((x) => x[1] === 'Send the invites')![2]).toBe('Not agreed')
  })

  it('opens the overview with the summary, when the review wrote one', () => {
    const r = parseReview(REVIEW)
    const o = { title: 'Q3 launch planning', length: '25 min', people: ['Sam', 'Brian'], outcomes: r.outcomes }
    const lines = overviewText({ ...o, summary: 'The launch moved to June. The venue is still open.' }).split('\n')
    expect(lines.slice(0, 5)).toEqual(['Overview: Q3 launch planning', '25 min, Sam, Brian', '', 'The launch moved to June. The venue is still open.', ''])
    // The rest is as it was without one.
    expect(lines.slice(5)).toEqual(overviewText(o).split('\n').slice(3))
    // With nothing decided, the summary is still there, and it still says so.
    expect(overviewText({ ...o, outcomes: [], summary: 'They only caught up.' }).split('\n')).toEqual(['Overview: Q3 launch planning', '25 min, Sam, Brian', '', 'They only caught up.', '', 'Nothing was decided or set to do.'])
    expect(overviewText({ ...o, outcomes: [] }).split('\n')).toEqual(['Overview: Q3 launch planning', '25 min, Sam, Brian', '', 'Nothing was decided or set to do.'])
  })

  it('leaves for the next meeting what wasn’t settled', () => {
    expect(unfinished(r.outcomes)).toEqual(['Proposal: Use the downtown venue (Brian)', 'Action: Book the venue (Brian), by 2026-11-20', 'Action: Send the invites, by next week', 'Blocker: Legal review not done (Jo)', 'Question: Who writes the press kit?'])
  })
})

describe('who spoke, corrected', () => {
  it('names voices and single lines the review worked out, leaving names already right alone', () => {
    const r = parseReview(REVIEW)
    const out = correctSpeakers(
      [
        { at: 1000, who: 'Voice 2', text: 'Sam here, shall we start?' },
        { at: 750_500, who: 'Not sure who', text: 'b' },
        { at: 750_000, who: 'Jo', text: 'Over to you, Brian.' },
        { at: 800_000, text: 'd' },
      ],
      r,
    )
    expect(out.lines.map((l) => l.who)).toEqual(['Sam', 'Brian', 'Jo', undefined])
    expect(out.renames).toEqual([{ from: 'Voice 2', to: 'Sam' }])
  })

  it('takes only a name that was heard in the meeting, or is someone’s already', () => {
    const lines = [
      { at: 1000, who: 'Voice 1', text: 'Welcome back. We’ve got Priya and Jo with us today.' },
      { at: 20_000, who: 'Voice 2', text: 'Thanks. It’s Priya, I look after the community.' },
      { at: 40_000, who: 'Voice 3', text: 'How well does it hold a camera move?' },
      { at: 60_000, who: 'Voice 4', text: 'I only tried it once.' },
      { at: 80_000, text: 'It did fine.' },
      { at: 100_000, who: 'Sam', text: 'Good.' },
    ]
    // As a smaller model reviewed an hour's meeting: two names it was told, one already in use, and two it made up.
    const r = parseReview(['Speakers:', '- Voice 2 = Priya Shah', '- Voice 3 = Eric', '- Voice 4 = jo', '- Voice 1 = Sam', '- 1:20 = Rob'].join('\n'))
    const out = correctSpeakers(lines, r)
    expect(out.lines.map((l) => l.who)).toEqual(['Sam', 'Priya Shah', 'Voice 3', 'jo', undefined, 'Sam'])
    expect(out.renames.map((x) => x.to)).toEqual(['Priya Shah', 'jo', 'Sam'])
    // Lines kept without their words (an older record) have nothing to check a name against: as before.
    const bare = correctSpeakers(
      lines.map(({ at, who }) => ({ at, ...(who ? { who } : {}) })),
      r,
    )
    expect(bare.lines.map((l) => l.who)).toEqual(['Sam', 'Priya Shah', 'Eric', 'jo', 'Rob', 'Sam'])
  })

  it('renames a voice only to a name: what a model writes when it isn’t sure is no one’s name', () => {
    // As a smaller model wrote them, an hour's meeting reviewed.
    const r = parseReview(
      [
        'Speakers:',
        '- Voice 2 = Jo',
        '- Voice 3 = Not confirmed',
        '- Voice 4 = Not confirmed',
        '- Voice 5 = Priya? No, not sure. Leaving as is.',
        '- Voice 6 = probably Brian',
        '- Voice 7 = unknown speaker',
        '- Voice 8 = Brian K. (the producer)',
        '- Voice 9 = the same person as Voice 2, who said so twice over',
        '- Chris = Christopher',
        '- Voice 10 is Dr. Mona Okafor',
        'Outcomes:',
        '- Question: How much does a seed change the result? | Sam (asked about the last two runs)',
        'Ideas:',
        '- 0:30 | Jo (answering) | Models | 2 | One model at a time is enough to keep up with',
      ].join('\n'),
    )
    expect(r.renames).toEqual([
      { from: 'Voice 2', to: 'Jo' },
      { from: 'Voice 8', to: 'Brian K' },
      { from: 'Chris', to: 'Christopher' },
      { from: 'Voice 10', to: 'Dr. Mona Okafor' },
    ])
    // And two voices nobody could name aren't made one person by being called the same nothing.
    const out = correctSpeakers(
      [
        { at: 1000, who: 'Voice 3', text: 'a' },
        { at: 2000, who: 'Voice 4', text: 'b' },
        { at: 3000, who: 'Voice 5', text: 'c' },
      ],
      r,
    )
    expect(out.lines.map((l) => l.who)).toEqual(['Voice 3', 'Voice 4', 'Voice 5'])
    // Whose an outcome or an idea is: the name, without what was added after it.
    expect(r.outcomes[0].who).toBe('Sam')
    expect(r.ideas[0].who).toBe('Jo')
    for (const [said, name] of [['Sam', 'Sam'], ['**Sam**', 'Sam'], ['Sam.', 'Sam'], ['Mary Jo Smith-Lee', 'Mary Jo Smith-Lee'], ['Voice 2', 'Voice 2']] as const) expect(nameGiven(said)).toBe(name)
    for (const said of ['', '?', 'Sam?', 'Not sure who', 'not confirmed', 'Unknown', 'Maybe Sam', 'Sam or Brian; unclear', 'No one', 'Sam, who also took the second half of the meeting on'])
      expect(nameGiven(said)).toBeUndefined()
  })

  it('takes a voice worked out during the meeting only when it’s given a name', () => {
    expect(voicesWorkedOut('Noted the venue shortlist.\nWho: Voice 2 = Sam\nwho: The call = Priya Shah')).toEqual([
      { voice: 'Voice 2', name: 'Sam' },
      { voice: 'The call', name: 'Priya Shah' },
    ])
    // As a model wrote it once, its next words run on from the name: that names nobody.
    expect(voicesWorkedOut('Who: Voice 12 = JoNoted Jo’s local shot tests')).toEqual([])
    expect(voicesWorkedOut('Who: Voice 3 = SamAdded the dates')).toEqual([])
    expect(voicesWorkedOut('Who: Voice 3 = not sure yet\nWho: Voice 4 = Brian?\nWho is next = to speak about all of the things we had left')).toEqual([])
    // Names with more than one capital of their own are still names.
    expect(voicesWorkedOut('Who: Voice 5 = JP\nWho: Voice 6 = Mary Jo O’Neil\nWho: Voice 7 = Ronald McDonald\nWho: Voice 8 = DeShawn').map((w) => w.name)).toEqual(['JP', 'Mary Jo O’Neil', 'Ronald McDonald', 'DeShawn'])
    expect(voicesWorkedOut('Nothing to say about who.')).toEqual([])
  })

  it('starts what the assistant says after changing the board on a line of its own', () => {
    // As its words come, they run on.
    expect(moreWords('Noted the ven', 'ue shortlist.', false)).toBe('Noted the venue shortlist.')
    // After a change to the board, a new line: so a voice named just before it is still a line of its own.
    const said = moreWords('Who: Voice 2 = Sam', 'Noted the venue shortlist.', true)
    expect(said).toBe('Who: Voice 2 = Sam\nNoted the venue shortlist.')
    expect(voicesWorkedOut(said)).toEqual([{ voice: 'Voice 2', name: 'Sam' }])
    // Not a second one where there's a line break already, nor before anything was said.
    expect(moreWords('Mapped it.\n', 'Next question?', true)).toBe('Mapped it.\nNext question?')
    expect(moreWords('Mapped it.', '\nNext question?', true)).toBe('Mapped it.\nNext question?')
    expect(moreWords('', 'Mapped it.', true)).toBe('Mapped it.')
    expect(moreWords('Mapped it.', '', true)).toBe('Mapped it.')
  })

  it('keeps the first name a voice is given, when a model names it twice', () => {
    const r = parseReview(['Speakers:', '- Voice 1 = Sam', '- Voice 5 = Jo', '- Voice 9 = Jo', '- Voice 1 = Lee', '- voice 1 = Sam'].join('\n'))
    // (Two voices that are one person are still both named.)
    expect(r.renames).toEqual([
      { from: 'Voice 1', to: 'Sam' },
      { from: 'Voice 5', to: 'Jo' },
      { from: 'Voice 9', to: 'Jo' },
    ])
  })

  it('takes a line said by its time, whoever it was heard as', () => {
    const r = parseReview(['Speakers:', '- Not sure who at 1:19 = Lee', '- 1:58 = Sam', '- Voice 1 at 1:05:02 = Priya', '- [2:10] = Brian', '- Voice 2 = Jo'].join('\n'))
    expect(r.lineWho).toEqual([
      { at: 79_000, who: 'Lee' },
      { at: 118_000, who: 'Sam' },
      { at: 3_902_000, who: 'Priya' },
      { at: 130_000, who: 'Brian' },
    ])
    expect(r.renames).toEqual([{ from: 'Voice 2', to: 'Jo' }])
    const out = correctSpeakers(
      [
        { at: 79_400, text: 'Hello, I’m Lee. Jo, you next?' },
        { at: 118_000, who: 'Voice 1', text: 'Right on, as Sam always says' },
        { at: 300_000, who: 'Voice 2', text: 'I pick one' },
      ],
      r,
    )
    // (A line heard as a numbered voice is corrected too: the voice was only the server's best guess.)
    expect(out.lines.map((l) => l.who)).toEqual(['Lee', 'Sam', 'Jo'])
  })

  it('changes a name as a whole word, everywhere it shows on an object', () => {
    expect(swapName('Sam said Samuel and sam.', 'Sam', 'Jo')).toBe('Jo said Samuel and Jo.')
    const i = { id: 1, kind: 'table', x: 0, y: 0, w: 1, h: 1, color: '', fontSize: 1, text: 'By Voice 2', assignees: ['Voice 2', 'Sam'], table: { columns: [{ id: 'a', name: 'Who' }], rows: [{ id: 'r', cells: { a: 'Voice 2' } }] } } as unknown as Item
    const out = renameIn(i, 'Voice 2', 'Sam')
    expect(out.text).toBe('By Sam')
    expect(out.assignees).toEqual(['Sam'])
    expect(out.table!.rows[0].cells.a).toBe('Sam')
    expect(renameIn(i, 'Nobody', 'X')).toBe(i)
  })
})

describe('telling hand edits from made ones', () => {
  it('fingerprints what an object says, not where it is', () => {
    const [b] = B.addItem(emptyBoard(), B.newItem('sticky', { x: 0, y: 0, w: 100, h: 100 }, { text: 'Hi' }))
    const i = b.items[0]
    const tagged: Item = { ...i, meeting: { view: 'overview', sig: contentSig(i) } }
    expect(handEdited(tagged)).toBe(false)
    expect(handEdited({ ...tagged, x: 500, collapsed: true })).toBe(false)
    expect(handEdited({ ...tagged, text: 'Changed' })).toBe(true)
    expect(handEdited({ ...tagged, locked: true })).toBe(true)
  })

  const decisions = (): Item => {
    const table = { columns: [{ id: 'a', name: 'Type', width: 150 }, { id: 'b', name: 'What', width: 150 }], rows: [{ id: 'r1', cells: { a: 'Decision', b: 'Move the launch' } }, { id: 'r2', cells: { a: 'Action', b: 'Book it' } }] }
    return B.newItem('table', { x: 0, y: 0, w: 400, h: 200 }, { text: 'Decisions and actions', table }) as Item
  }

  it('takes shaping a table for what it is: not a change to what it says', () => {
    const i = decisions()
    const tagged: Item = { ...i, meeting: { view: 'outcomes', sig: contentSig(i) } }
    const t = tagged.table!
    // Columns made wider, one sized by hand, sorted, filtered, a row hidden: it says what it said.
    const shaped: Item = {
      ...tagged,
      w: 900,
      table: { ...t, columns: [{ ...t.columns[0], width: 96 }, { ...t.columns[1], width: 420, sized: true }], rows: [{ ...t.rows[0], hidden: true }, t.rows[1]], sort: { column: 'a', dir: 'asc' }, filters: { b: 'book' }, showFilters: true },
    }
    expect(handEdited(shaped)).toBe(false)
    // A cell's words changed, a column renamed, a row gone or added, or rows in another order: changed by hand.
    const cell: Item = { ...tagged, table: { ...t, rows: [t.rows[0], { ...t.rows[1], cells: { ...t.rows[1].cells, b: 'Book the venue' } }] } }
    expect(handEdited(cell)).toBe(true)
    expect(handEdited({ ...tagged, table: { ...t, columns: [t.columns[0], { ...t.columns[1], name: 'Which' }] } })).toBe(true)
    expect(handEdited({ ...tagged, table: { ...t, rows: [t.rows[0]] } })).toBe(true)
    expect(handEdited({ ...tagged, table: { ...t, rows: [t.rows[1], t.rows[0]] } })).toBe(true)
  })

  it('still knows a table from a meeting before tables could be shaped', () => {
    // The fingerprint as it was taken then: of the whole table, widths and all.
    const before = (i: Item) => {
      const what = JSON.stringify([i.kind, i.text, i.color, i.description ?? '', i.assignees ?? [], i.status ?? '', i.table ?? null, i.kanban ?? null, i.parent ?? null, i.locked ?? false])
      let h = 0x811c9dc5
      for (let k = 0; k < what.length; k++) {
        h ^= what.charCodeAt(k)
        h = Math.imul(h, 0x01000193)
      }
      return (h >>> 0).toString(36)
    }
    const i = decisions()
    const old: Item = { ...i, meeting: { view: 'outcomes', sig: before(i) } }
    expect(old.meeting!.sig).not.toBe(contentSig(i))
    expect(handEdited(old)).toBe(false)
    // Opened now, its columns are widened to their text (and can be sized by hand): still as the meeting made it.
    const t = old.table!
    expect(handEdited({ ...old, table: { ...t, columns: [t.columns[0], { ...t.columns[1], width: 420, sized: true }] } })).toBe(false)
    // But a cell changed by hand since then still shows.
    expect(handEdited({ ...old, table: { ...t, rows: [{ ...t.rows[0], cells: { ...t.rows[0].cells, b: 'Keep the date' } }, t.rows[1]] } })).toBe(true)
  })
})

describe('ideas and notes whose dividers a model mixed up', () => {
  it('reads a line by its shape when "|" and ">" were swapped about', () => {
    const r = parseReview(
      [
        'Ideas:',
        '- 3:40 | Jo > Models > 1 | Jo takes one model at a time',
        '- 11:11 | Lee | Models > Dancing > 2 | Dancing is a hard test because limbs pass through each other',
        '- 50:28 | Sam | Models > Shows > 1 > One model will be behind most generated shows',
        '- 2:41 | Priya > Models | 3 > It makes whimsical clips, and its best are > the rest',
        '7:50 | Priya > Models > Story > 1 | Two of them infer a story from a prompt',
        'Notes:',
        '- [54:30] | Priya | Models > How they work > 2 > Its conditioning differs | from the others',
        // Not enough to go on: no weight standing alone, or nothing it's about.
        '- 12:00 | Lee > Models > Dancing is hard',
        '- 13:00 | Lee | 2 | Nobody said what this was about',
        '- Lee thinks three models > two',
      ].join('\n'),
    )
    expect(r.ideas).toEqual([
      { at: 161_000, who: 'Priya', path: ['Models'], weight: 3, text: 'It makes whimsical clips, and its best are > the rest' },
      { at: 220_000, who: 'Jo', path: ['Models'], weight: 1, text: 'Jo takes one model at a time' },
      { at: 470_000, who: 'Priya', path: ['Models', 'Story'], weight: 1, text: 'Two of them infer a story from a prompt' },
      { at: 671_000, who: 'Lee', path: ['Models', 'Dancing'], weight: 2, text: 'Dancing is a hard test because limbs pass through each other' },
      { at: 3_028_000, who: 'Sam', path: ['Models', 'Shows'], weight: 1, text: 'One model will be behind most generated shows' },
    ])
    expect(r.notes).toEqual([{ at: 3_270_000, who: 'Priya', path: ['Models', 'How they work'], weight: 2, text: 'Its conditioning differs | from the others' }])
    // A line written as asked is read as it always was, ">" in what it says and all.
    expect(parseReview('Ideas:\n- 1:00 | Jo | Models > Prompts | 2 | Short prompts > long ones | usually').ideas).toEqual([{ at: 60_000, who: 'Jo', path: ['Models', 'Prompts'], weight: 2, text: 'Short prompts > long ones | usually' }])
  })
})

describe('outcomes a model wrote to fill the form', () => {
  it('leaves out one that says there was none, and keeps one that says what wasn’t settled', () => {
    const r = parseReview(
      ['Outcomes:', '- Blocker: No specific blockers were raised.', '- Question: None', '- Proposal: N/A', '- Update: None raised', '- Action: No action items were assigned', '- Decision: No budget was agreed for catering', '- Update: None of the three venues is free on the day', '- Question: Nothing was said about who signs off: who does?'].join('\n'),
    )
    expect(r.outcomes.map((o) => o.text)).toEqual(['No budget was agreed for catering', 'None of the three venues is free on the day', 'Nothing was said about who signs off: who does?'])
  })

  it('takes the name alone where the form’s words were written after it', () => {
    const r = parseReview(['Outcomes:', '- Proposal: Run every model on camera moves alone | Jo proposed it', '- Action: Share the prompting guides | Priya took it on | Friday', '- Blocker: Renders are slow on small cards | Lee raised it', '- Question: Which model for close-ups? | Sam asked', '- Update: The newest model is out | Brian reported it', '- Action: Book the room | Brian'].join('\n'))
    expect(r.outcomes.map((o) => o.who)).toEqual(['Jo', 'Priya', 'Lee', 'Sam', 'Brian', 'Brian'])
    expect(r.outcomes[1].when).toBe('Friday')
  })
})

describe('a review that leaves most of a long meeting out', () => {
  /** A line every twenty seconds for so many minutes. */
  const talk = (minutes: number) => Array.from({ length: minutes * 3 }, (_, k) => ({ at: k * 20_000, text: `Line ${k}`, who: 'Sam' }))
  const point = (minute: number) => ({ at: minute * 60_000, path: ['Models'], text: `A point made at minute ${minute}`, weight: 2 as const })
  const review = (ideas: number[], notes: number[] = []) => ({ ideas: ideas.map(point), ...(notes.length ? { notes: notes.map(point) } : {}), outcomes: [], renames: [], lineWho: [] })

  it('is one with too few points for the meeting’s length, or with nothing from half of it', () => {
    const hour = talk(60)
    // Six points for an hour.
    expect(thinReview(review([3, 4, 7, 10, 27, 40]), hour)).toBe(true)
    // Twelve, one from every stretch of it: still under one for every four minutes.
    expect(thinReview(review(Array.from({ length: 12 }, (_, k) => k * 5 + 2)), hour)).toBe(true)
    // Plenty of points, all from the first twenty minutes.
    expect(thinReview(review(Array.from({ length: 20 }, (_, k) => k)), hour)).toBe(true)
    // One for every three minutes, right through: enough. Notes count as ideas do.
    expect(thinReview(review(Array.from({ length: 20 }, (_, k) => k * 3)), hour)).toBe(false)
    expect(thinReview(review([0, 6, 12, 18, 24, 30, 36, 42], [3, 9, 15, 21, 27, 33, 39, 45, 51, 57]), hour)).toBe(false)
    // A short meeting is never looked at this way: a handful of points is what it has.
    expect(thinReview(review([2]), talk(12))).toBe(false)
    expect(thinReview(review([]), [])).toBe(false)
    // Twenty minutes nobody talked in aren't missing from a review, and it needn't have points for them:
    // ten for forty minutes of talk is enough, though the clock ran for an hour.
    const gap = [...talk(20), ...talk(20).map((l) => ({ ...l, at: l.at + 40 * 60_000 }))]
    expect(thinReview(review([0, 2, 5, 7, 10, 40, 42, 45, 50, 55]), gap)).toBe(false)
    expect(thinReview(review([0, 2, 5, 7, 10, 40, 42, 45, 50]), gap)).toBe(true)
  })

  it('splits a meeting into parts of about ten minutes, the last never a scrap', () => {
    expect(partsOf(talk(60)).map((p) => p.length)).toEqual([30, 30, 30, 30, 30, 30])
    // Two minutes over: they join the part before.
    expect(partsOf(talk(32)).map((p) => p.length)).toEqual([30, 30, 36])
    expect(partsOf(talk(36)).map((p) => p.length)).toEqual([30, 30, 30, 18])
    expect(partsOf(talk(8))).toHaveLength(1)
    expect(partsOf([])).toEqual([])
    // Every line is in exactly one part, in order.
    expect(partsOf(talk(47)).flat()).toEqual(talk(47))
    // Parts are by the clock, so a silence leaves no empty part.
    expect(partsOf([...talk(10), ...talk(10).map((l) => ({ ...l, at: l.at + 50 * 60_000 }))])).toHaveLength(2)
  })

  it('puts the parts’ ideas and notes with the whole review’s title, summary and outcomes', () => {
    const whole = { ...review([3, 27]), title: 'Video models', summary: 'They compared the models.', outcomes: [{ kind: 'decision' as const, text: 'Ship on Friday' }], renames: [{ from: 'Voice 2', to: 'Jo' }], lineWho: [{ at: 60_000, who: 'Lee' }] }
    const first = { ...review([1, 4, 55], [8]), outcomes: [{ kind: 'action' as const, text: 'Book the room' }], renames: [{ from: 'Voice 2', to: 'Joe' }, { from: 'Voice 3', to: 'Priya' }], lineWho: [{ at: 60_000, who: 'Sam' }, { at: 120_000, who: 'Priya' }] }
    const second = review([12, 18], [15])
    const all = mergeParts(whole, [
      { review: first, from: 0, to: 10 * 60_000 },
      { review: second, from: 10 * 60_000, to: 20 * 60_000 },
    ])
    expect(all.title).toBe('Video models')
    expect(all.summary).toBe('They compared the models.')
    expect(all.outcomes.map((o) => o.text)).toEqual(['Ship on Friday'])
    // A time a part gave from outside its own stretch is brought inside it; the order is by time.
    expect(all.ideas.map((i) => i.at / 60_000)).toEqual([1, 4, 10, 12, 18])
    expect(all.notes!.map((i) => i.at / 60_000)).toEqual([8, 15])
    // Who people are: the whole review's word first, then what only a part found.
    expect(all.renames).toEqual([{ from: 'Voice 2', to: 'Jo' }, { from: 'Voice 3', to: 'Priya' }])
    expect(all.lineWho).toEqual([{ at: 60_000, who: 'Lee' }, { at: 120_000, who: 'Priya' }])
    // With no outcomes of its own, the whole review takes the parts', each once.
    const none = mergeParts({ ...whole, outcomes: [] }, [{ review: first, from: 0, to: 600_000 }, { review: { ...second, outcomes: [{ kind: 'action' as const, text: 'book the room' }] }, from: 600_000, to: 1_200_000 }])
    expect(none.outcomes.map((o) => o.text)).toEqual(['Book the room'])
    // Parts that came to nothing leave the whole review as it was.
    expect(mergeParts(whole, [{ review: review([]), from: 0, to: 600_000 }]).ideas).toEqual(whole.ideas)
  })
})

describe('an answer that can’t be used, and one that copies the form', () => {
  const EXAMPLES = ['4:05 | Brian | Launch > Venue | 1 | Three venues downtown are all under budget', "16:20 | Sam | Launch > Date | 1 | The launch moved from May 12 to June 2, because invitations couldn't go out in time"]
  const GOOD = 'Title: Video models\nIdeas:\n- 3:02 | Jo | Models | 1 | The newest model follows a prompt to the letter\n'

  it('counts a review as having something in it when it has ideas, outcomes, notes or a summary', () => {
    expect(nothingIn(parseReview(''))).toBe(true)
    expect(nothingIn(parseReview('Title: Only a title'))).toBe(true)
    expect(nothingIn(parseReview('I could not find a meeting in this transcript.'))).toBe(true)
    expect(nothingIn(parseReview(GOOD))).toBe(false)
    expect(nothingIn(parseReview('Outcomes:\n- Decision: Go'))).toBe(false)
    // Notes and a summary with no ideas or outcomes still make a mind map and an overview.
    expect(nothingIn(parseReview('Notes:\n- 0:30 | ? | Launch | 1 | Going ahead in May'))).toBe(false)
    expect(nothingIn(parseReview('Summary:\nThe launch goes ahead in May.'))).toBe(false)
  })

  it('leaves out the idea and the note a model copied from the form, whatever time or name it put on them', () => {
    const reply = [
      'Title: Video models',
      'Ideas:',
      '- 3:02 | Jo | Models | 1 | The newest model follows a prompt to the letter',
      '- 4:05 | Brian | Launch > Venue | 1 | Three venues downtown are all under budget',
      '- 7:10 | Jo | Models > Venue | 2 | **Three venues downtown are all under budget.**',
      'Notes:',
      "- 16:20 | Sam | Launch > Date | 1 | The launch moved from May 12 to June 2, because invitations couldn't go out in time",
      '- 5:00 | Jo | Models | 1 | Prompts are followed more literally than a year ago',
      'Summary:',
      'Three venues downtown are all under budget, said nobody: this line has no cells and stays.',
    ].join('\n')
    const r = parseReview(withoutExamples(reply, EXAMPLES))
    expect(r.ideas.map((i) => i.text)).toEqual(['The newest model follows a prompt to the letter'])
    expect(r.notes!.map((i) => i.text)).toEqual(['Prompts are followed more literally than a year ago'])
    expect(r.summary).toContain('this line has no cells and stays')
    // With nothing to leave out, an answer is as it was.
    expect(withoutExamples(reply, [])).toBe(reply)
    expect(withoutExamples(GOOD, EXAMPLES)).toBe(GOOD)
  })

  it('asks once more when an answer has nothing in it, and gives up after the second', async () => {
    const answers = ['Sorry, I need the transcript first.', GOOD, 'never asked for']
    let asked = 0
    const second = await reviewFrom(async () => answers[asked++]!)
    expect(asked).toBe(2)
    expect(second.review!.ideas).toHaveLength(1)
    expect(second.said).toBe(GOOD)
    // A good answer is asked for once.
    asked = 1
    expect((await reviewFrom(async () => answers[asked++]!)).review!.title).toBe('Video models')
    expect(asked).toBe(2)
    // Two with nothing in them: no review, and the last answer to say what came back.
    let n = 0
    const none = await reviewFrom(async () => ['', 'Still nothing I can use.'][n++]!)
    expect(n).toBe(2)
    expect(none).toEqual({ review: null, said: 'Still nothing I can use.' })
    // An answer made only of the form's examples has nothing in it either.
    let m = 0
    const copied = await reviewFrom(async () => (m++, `Ideas:\n- ${EXAMPLES[0]}\nNotes:\n- ${EXAMPLES[1]}`), EXAMPLES)
    expect(m).toBe(2)
    expect(copied.review).toBeNull()
  })

  it('leaves out every line that still has one of the form’s slots in it', () => {
    const FORM = ['Title: <a few words saying what the meeting was about>', '- Voice 2 = <their name>', '- 12:30 = <who said that line>', '- Decision: <what was agreed>', '- Blocker: <what is in the way> | <who raised it>', '- <time> | <who> | <subject> > <topic> | <1, 2 or 3> | <the point they made, as a whole sentence>', '<three to six sentences making sense of the meeting for someone who wasn’t there>']
    const reply = [
      'Title: <a few words saying what the meeting was about>',
      'Speakers:',
      '- Voice 2 = <their name>',
      '- Voice 3 = Jo',
      '- 12:30 = <Who said that line>',
      'Outcomes:',
      '- Decision: <what was agreed>',
      '- Decision: Ship the newest model on Friday',
      '- Blocker: <what is in the way> | Jo',
      'Ideas:',
      '- <time> | <who> | <subject> > <topic> | <1, 2 or 3> | <the point they made, as a whole sentence>',
      '- 3:02 | Jo | <subject> > Prompts | 1 | Copied half way: a slot is still in it',
      '- 3:02 | Jo | Models > Prompts | 1 | The newest model follows a prompt to the letter, <unclear> and all',
      'Summary:',
      '<three to six sentences making sense of the meeting for someone who wasn’t there>',
      'The newest model ships on Friday.',
    ].join('\n')
    const r = parseReview(withoutExamples(reply, FORM))
    expect(r.title).toBeUndefined()
    expect(r.renames).toEqual([{ from: 'Voice 3', to: 'Jo' }])
    expect(r.lineWho).toEqual([])
    expect(r.outcomes.map((o) => o.text)).toEqual(['Ship the newest model on Friday'])
    // Angle brackets of the model's own are its words, not a slot.
    expect(r.ideas.map((i) => i.text)).toEqual(['The newest model follows a prompt to the letter, <unclear> and all'])
    expect(r.summary).toBe('The newest model ships on Friday.')
  })

  it('says what came back when an answer couldn’t be used', () => {
    expect(cameBack('')).toBe('the model wrote nothing')
    expect(cameBack('  \n ')).toBe('the model wrote nothing')
    expect(cameBack('Sorry,\nI need the transcript first.')).toBe('the model’s answer wasn’t in the form asked for: 35 characters, starting “Sorry, I need the transcript first.”')
    const long = cameBack('x'.repeat(1500))
    expect(long).toContain('1,500 characters')
    expect(long).toContain(`“${'x'.repeat(80)}…”`)
  })
})
