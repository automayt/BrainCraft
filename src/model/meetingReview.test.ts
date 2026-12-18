import { describe, expect, it } from 'vitest'
import * as B from './board'
const { emptyBoard } = B
import {
  cameBack,
  cleanReview,
  contentSig,
  correctSpeakers,
  MAP_MOST,
  fewNotes,
  firstMapDetail,
  mapApart,
  handEdited,
  mapNotes,
  mapTree,
  groupNotes,
  mainBranches,
  notesFrom,
  withoutSharedHead,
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

describe('a mind map as deep and as big as the meeting', () => {
  const r = parseReview(`Title: How the press works
Ideas:
- 1:00 | Jo | Press > Feed > Rollers > Tension > Spring > Rate > Units | 2 | The feed was explained
Notes:
- 4:00 | Jo | Press > Feed | 1 | Paper is drawn in by two rollers and squared before it reaches the plate
- 5:10 | Jo | Press > Feed > Rollers > Tension | 2 | Tension is set by a spring on the upper roller
- 5:20 | Jo | Press > Feed > Rollers > Tension | 3 | Four newtons for 80 gram paper
- 5:30 | Jo | press > feed > rollers > tension | 3 | Six for card
- 6:00 | Jo | Press > Feed > Rollers > Wear | 2 | Rollers are changed when the grooves go smooth
- 6:10 | Jo | Press > Feed > Rollers > Tension | 3 | Checked every Monday
- 9:00 | Jo | Safety | 3 | The guard is tested with a card, never a hand
- 9:30 | Jo | Press > Plate > Heating > Zones > Left > Sensor > Wiring > Colours | 2 | The left sensor is wired brown to brown
`)
  /** A tree as an outline, a level to a tab. */
  const outline = (n: { text: string; children: unknown[] }, depth = 0): string[] => [`${'\t'.repeat(depth)}${n.text}`, ...(n.children as { text: string; children: unknown[] }[]).flatMap((c) => outline(c, depth + 1))]

  it('reads a note’s path as deep as it was written, to seven names, and an idea’s to three', () => {
    expect(r.notes!.map((n) => n.path.length)).toEqual([2, 4, 4, 4, 4, 4, 1, 7])
    expect(r.notes![7].path).toEqual(['Press', 'Plate', 'Heating', 'Zones', 'Left', 'Sensor', 'Wiring'])
    expect(r.ideas[0].path).toEqual(['Press', 'Feed', 'Rollers'])
    // Read back from a meeting's record the same way.
    const back = cleanReview(JSON.parse(JSON.stringify({ ...r, notes: [{ ...r.notes![7], path: [...r.notes![7].path, 'Colours', 'More'] }], ideas: [{ ...r.ideas[0], path: ['a', 'b', 'c', 'd'] }] })))!
    expect(back.notes![0].path).toHaveLength(7)
    expect(back.ideas[0].path).toHaveLength(3)
  })

  it('branches as deep as each note’s path, and hangs a fact from the note it was written after', () => {
    const { tree, order } = mapTree(r, 3, 'Training')
    expect(outline(tree)).toEqual([
      'Training',
      '\tPress',
      '\t\tFeed',
      '\t\t\tPaper is drawn in by two rollers and squared before it reaches the plate',
      '\t\t\tRollers',
      '\t\t\t\tTension',
      '\t\t\t\t\tTension is set by a spring on the upper roller',
      // The two figures written straight after it, whatever capitals their path was given.
      '\t\t\t\t\t\tFour newtons for 80 gram paper',
      '\t\t\t\t\t\tSix for card',
      // One written after a note about something else is on its branch, not under either note.
      '\t\t\t\t\tChecked every Monday',
      '\t\t\t\tWear',
      '\t\t\t\t\tRollers are changed when the grooves go smooth',
      '\t\tPlate',
      '\t\t\tHeating',
      '\t\t\t\tZones',
      '\t\t\t\t\tLeft',
      '\t\t\t\t\t\tSensor',
      '\t\t\t\t\t\t\tWiring',
      '\t\t\t\t\t\t\t\tThe left sensor is wired brown to brown',
      // A fact with no note before it on its own branch.
      '\tSafety',
      '\t\tThe guard is tested with a card, never a hand',
    ])
    // Every node knows its note, in the order the map's nodes are made.
    expect(order.map((i) => i?.text ?? null)).toEqual(outline(tree).map((l) => (r.notes!.some((n) => n.text === l.trim()) ? l.trim() : null)))
    // Branches differ in depth: that is the point.
    const depths = new Set(outline(tree).map((l) => l.lastIndexOf('\t') + 1))
    expect([...depths].sort()).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8])
  })

  it('leaves the facts out below full detail, and never hangs an idea from another', () => {
    expect(outline(mapTree(r, 2, 'Training').tree).filter((l) => /newtons|card|Monday|guard/.test(l))).toEqual([])
    // A review from before there were notes: its map is its ideas, side by side as they always were.
    const old = parseReview('Ideas:\n- 1:00 | Jo | Press | 2 | The feed has two rollers\n- 1:30 | Jo | Press | 3 | They are steel')
    expect(outline(mapTree(old, 3, 'Training').tree)).toEqual(['Training', '\tPress', '\t\tThe feed has two rollers', '\t\tThey are steel'])
  })

  /** A line every twenty seconds for so many minutes. */
  const talk = (minutes: number) => Array.from({ length: minutes * 3 }, (_, k) => ({ at: k * 20_000, text: `Line ${k}`, who: 'Sam' }))
  const notes = (n: number, each = 60_000) => ({ ideas: [], notes: Array.from({ length: n }, (_, k) => ({ at: k * each, path: ['Press'], text: `Note ${k}`, weight: 2 as const })), outcomes: [], renames: [], lineWho: [] })

  it('counts a review’s notes as few when there’s under one for every three minutes of talk', () => {
    expect(fewNotes(notes(19), talk(60))).toBe(true)
    expect(fewNotes(notes(20), talk(60))).toBe(false)
    // Five hours: eleven subjects of a few notes each is few, however good each is.
    expect(fewNotes(notes(40), talk(300))).toBe(true)
    expect(fewNotes(notes(100), talk(300))).toBe(false)
    // None at all is few; a short meeting is never asked for more; silence isn't talk.
    expect(fewNotes({ ideas: [], outcomes: [], renames: [], lineWho: [] }, talk(60))).toBe(true)
    expect(fewNotes(notes(1), talk(14))).toBe(false)
    expect(fewNotes(notes(0), [])).toBe(false)
    const gap = [...talk(15), ...talk(15).map((l) => ({ ...l, at: l.at + 45 * 60_000 }))]
    expect(fewNotes(notes(10), gap)).toBe(false)
    expect(fewNotes(notes(9), gap)).toBe(true)
  })

  it('writes the map on its own for half an hour of talk or more, and for less when the notes are few', () => {
    // Half an hour of talk, however many notes its review wrote: they sit two names deep whatever was said.
    expect(mapApart(notes(200), talk(30))).toBe(true)
    expect(mapApart(notes(200), talk(300))).toBe(true)
    // Less than that: only when the notes are few, and never under a quarter of an hour.
    expect(mapApart(notes(200), talk(25))).toBe(false)
    expect(mapApart(notes(9), talk(25))).toBe(false)
    expect(mapApart(notes(8), talk(25))).toBe(true)
    expect(mapApart(notes(0), talk(14))).toBe(false)
    // Silence isn't talk: ten minutes either side of an hour of it is twenty, and twenty either side is forty.
    const gap = [...talk(10), ...talk(10).map((l) => ({ ...l, at: l.at + 90 * 60_000 }))]
    expect(mapApart(notes(200), gap)).toBe(false)
    expect(mapApart(notes(200), [...talk(20), ...talk(20).map((l) => ({ ...l, at: l.at + 90 * 60_000 }))])).toBe(true)
  })

  it('hangs a fact from the note written before it on the same branch, and nowhere else', () => {
    const n = (path: string, weight: 1 | 2 | 3, text: string) => ({ at: 0, path: path.split(' > '), text, weight })
    const r = {
      ideas: [],
      notes: [n('Press > Feed', 2, 'How the feed works'), n('Press > Feed', 3, 'Four newtons'), n('Press > Feed', 3, 'Two rollers'), n('Press > Feed > Rollers', 3, 'Rubber, 40 mm'), n('Press', 3, 'Built in 2019'), n('Press', 3, 'Weighs two tonnes')],
      outcomes: [],
      renames: [],
      lineWho: [],
    }
    const outline = (t: { text: string; children: unknown[] }, d = 0): string[] => [`${'\t'.repeat(d)}${t.text}`, ...(t.children as { text: string; children: unknown[] }[]).flatMap((c) => outline(c, d + 1))]
    expect(outline(mapTree(r, 3, 'Training').tree)).toEqual([
      'Training',
      '\tPress',
      '\t\tFeed',
      // Two facts after one note both hang from the note, not the second from the first.
      '\t\t\tHow the feed works',
      '\t\t\t\tFour newtons',
      '\t\t\t\tTwo rollers',
      // A fact on a deeper branch, or a shallower one, goes on its own branch.
      '\t\t\tRollers',
      '\t\t\t\tRubber, 40 mm',
      // And facts with no note before them sit side by side.
      '\t\tBuilt in 2019',
      '\t\tWeighs two tonnes',
    ])
  })

  it('reads a weight written as the form’s slot, and ends a branch before a name that is a sentence', () => {
    // As one model wrote every line of a part: the weight in brackets, joined on to the branch.
    const said = [
      '- 20:22 | Sam | Timelines > Spent > Spent and maybe > <1> | Spent is what has been used so far',
      '- 21:00 | Sam | Timelines > Budget | <3> | A budget holds all its hours to a number',
      '- 21:16 | Sam | Timelines > Budget > It warns at nine tenths of the budget, and again when the hours are over it. > 3 | It warns at nine tenths',
      '- 21:30 | Sam | <Timelines> > [Lanes] | 2 | Each lane is a person',
      `- 22:00 | Sam | ${'A first name that runs on and on, as a sentence would, '.repeat(2)} > Lanes | 2 | Cut short`,
    ].join('\n')
    expect(notesFrom(said).map((n) => `${n.path.join(' > ')} ${n.weight}`)).toEqual(['Timelines > Spent > Spent and maybe 1', 'Timelines > Budget 3', 'Timelines > Budget 3', 'Timelines > Lanes 2', 'A first name that runs on and on, as a sentence would, A fir 2'])
    // A main matter written as the form's slot is read as its name.
    const notes = ['Feed', 'Plate', 'Guard', 'Cleaning'].map((p) => ({ at: 0, path: [p], text: 'x', weight: 2 as const }))
    expect(groupNotes(notes, '<Paper>\n- Feed\n- Plate\n<Care>\n- Guard\n- Cleaning').map((n) => n.path[0])).toEqual(['Paper', 'Paper', 'Care', 'Care'])
  })

  it('reads the notes of a part written on their own, each kept inside its part', () => {
    // With the heading or without it, with a dash or without, and whatever else the model wrote around them.
    const said = 'Here are the notes.\nNotes:\n- 3:00 | Jo | Press > Feed > Rollers | 2 | First\n12:00 | Jo | Press > Plate | 3 | Second\n- 55:00 | ? | Press | 1 | Out of its part\nIdeas:\n- 4:00 | Jo | Press | 2 | Not a note'
    expect(notesFrom(said).map((n) => `${n.at / 60_000} ${n.path.join('/')} ${n.weight} ${n.who ?? '-'} ${n.text}`)).toEqual(['3 Press/Feed/Rollers 2 Jo First', '12 Press/Plate 3 Jo Second', '55 Press 1 - Out of its part'])
    expect(notesFrom('- 3:00 | Jo | Press > Feed | 2 | First').map((n) => n.text)).toEqual(['First'])
    expect(notesFrom(said, { from: 600_000, to: 1_200_000 }).map((n) => n.at / 60_000)).toEqual([10, 12, 20])
    expect(notesFrom('I have nothing to add.')).toEqual([])
    expect(notesFrom('')).toEqual([])
  })

  const note = (path: string, text = 'x') => ({ at: 0, path: path.split(' > '), text, weight: 2 as const })

  it('takes off a first name every note has, which is the meeting over again', () => {
    const six = ['subject > Feed > Rollers', 'Subject > Feed', 'subject > Plate', 'subject > Plate > Heating', 'subject > Safety', 'subject > Safety']
    expect(withoutSharedHead(six.map((p) => note(p))).map((n) => n.path.join(' > '))).toEqual(['Feed > Rollers', 'Feed', 'Plate', 'Plate > Heating', 'Safety', 'Safety'])
    // Not when one note is the first name alone, when one has another, or when there are only a few notes.
    for (const kept of [[...six.slice(1), 'subject'], [...six.slice(1), 'Other > Feed'], six.slice(0, 5)]) {
      const notes = kept.map((p) => note(p))
      expect(withoutSharedHead(notes)).toBe(notes)
    }
    // The map is made without it too, however the review was written.
    const r = { ideas: [], notes: six.map((p, k) => note(p, `Note ${k}`)), outcomes: [], renames: [], lineWho: [] }
    const { tree, order } = mapTree(r, 3, 'Training')
    expect(tree.children.map((c) => c.text)).toEqual(['Feed', 'Plate', 'Safety'])
    expect(order.filter((i) => i).map((i) => i!.path[0])).toEqual(['subject', 'Subject', 'subject', 'subject', 'subject', 'subject'])
    // Each node still stands for the review's own note, as it was written.
    expect(order.filter((i) => i)).toEqual(r.notes)
  })

  it('counts a map’s main branches, and puts them under a few main matters as an answer says', () => {
    const notes = ['Flowcharts > Magnets', 'Mind maps', 'flowcharts > Lines', 'Sequence diagrams', 'Sign-in', 'Groups > Roles', 'Backups'].map((p, k) => note(p, `Note ${k}`))
    expect(mainBranches(notes)).toEqual([
      { name: 'Flowcharts', notes: 2 },
      { name: 'Mind maps', notes: 1 },
      { name: 'Sequence diagrams', notes: 1 },
      { name: 'Sign-in', notes: 1 },
      { name: 'Groups', notes: 1 },
      { name: 'Backups', notes: 1 },
    ])
    const paths = (answer: string) => groupNotes(notes, answer).map((n) => n.path.join(' > '))
    // As asked for; with headings, numbers, colons, bold and the counts written back; a branch that isn't on the map is passed over.
    const grouped = ['Drawing > Flowcharts > Magnets', 'Drawing > Mind maps', 'Drawing > flowcharts > Lines', 'Drawing > Sequence diagrams', 'People > Sign-in', 'People > Groups > Roles', 'Backups']
    expect(paths('Drawing\n- Flowcharts\n- Mind maps\n- Sequence diagrams\nPeople\n- Sign-in\n- Groups\nBackups\n- Backups')).toEqual(grouped)
    expect(paths('Here you go.\n\n## 1. **Drawing**:\n* flowcharts (2)\n* Mind maps (1 note)\n* Sequence diagrams\n* Whiteboards\n\n2) People\n• Sign-in\n• Groups (1)\n• Flowcharts')).toEqual(grouped)
    // Branches of a note each that the answer leaves out go together (see below for a big one left out).
    expect(paths('Drawing\n- Flowcharts\n- Mind maps\n- Sequence diagrams')).toEqual(['Drawing > Flowcharts > Magnets', 'Drawing > Mind maps', 'Drawing > flowcharts > Lines', 'Drawing > Sequence diagrams', 'Also covered > Sign-in', 'Also covered > Groups > Roles', 'Also covered > Backups'])
    // An answer that places under half the branches, leaves as many at the top, or puts all under one, changes nothing.
    for (const useless of ['', 'Sorry, I can’t.', 'Drawing\n- Flowcharts\n- Mind maps', 'A\n- Flowcharts\nB\n- Mind maps\nC\n- Sequence diagrams\nD\n- Sign-in\nE\n- Groups\nF\n- Backups', 'Everything\n- Flowcharts\n- Mind maps\n- Sequence diagrams\n- Sign-in\n- Groups\n- Backups', '- Flowcharts\n- Mind maps\n- Sequence diagrams\n- Sign-in'])
      expect(groupNotes(notes, useless)).toBe(notes)
    // Small branches the answer passes over go together under one of their own; a big one left out stays a main branch.
    const more = [...notes, note('Magnets'), note('Line handles > Bending'), note('Wikis > Pages'), note('Wikis > Search'), note('Wikis > Macros')]
    expect(groupNotes(more, 'Drawing\n- Flowcharts\n- Mind maps\n- Sequence diagrams\nPeople\n- Sign-in\n- Groups').map((n) => n.path.join(' > ')).slice(6)).toEqual([
      'Also covered > Backups',
      'Also covered > Magnets',
      'Also covered > Line handles > Bending',
      'Wikis > Pages',
      'Wikis > Search',
      'Wikis > Macros',
    ])
    // One small branch alone stays where it is.
    expect(groupNotes(notes, 'Drawing\n- Flowcharts\n- Mind maps\n- Sequence diagrams\nPeople\n- Sign-in\n- Groups').at(-1)!.path).toEqual(['Backups'])
    // A path already as deep as it goes loses its last name, not its first.
    const deep = [note('A > b > c > d > e > f > g'), note('B'), note('C'), note('D')]
    expect(groupNotes(deep, 'One\n- A\n- B\nTwo\n- C\n- D')[0].path).toEqual(['One', 'A', 'b', 'c', 'd', 'e', 'f'])
  })

  it('leaves out the form’s own words for a name, written down as one', () => {
    const said = ['- 1:00 | Sam | Main matter > Wikis > Macros | 2 | First', '- 2:00 | Sam | main matter > topic > Search | 2 | Second', '- 3:00 | Sam | Wikis > Part of it > Pages | 2 | Third', '- 4:00 | Sam | Main matter | 2 | Fourth', '- 5:00 | Sam | Main matters of the day > Topics | 2 | Fifth'].join('\n')
    expect(notesFrom(said).map((n) => n.path.join(' > '))).toEqual(['Wikis > Macros', 'Search', 'Wikis > Pages', 'Other', 'Main matters of the day > Topics'])
    // A review's own notes are left as they were written: its form has other words.
    expect(parseReview(`Notes:\n${said}`).notes![0].path).toEqual(['Main matter', 'Wikis', 'Macros'])
  })

  it('opens a map with all its notes, and a very big one a level or two down', () => {
    const of = (ones: number, twos: number, threes: number) => ({
      ideas: [],
      notes: [...Array(ones).fill(1), ...Array(twos).fill(2), ...Array(threes).fill(3)].map((weight, k) => ({ at: k * 1000, path: ['Press'], text: `Note ${k}`, weight: weight as 1 | 2 | 3 })),
      outcomes: [],
      renames: [],
      lineWho: [],
    })
    expect(firstMapDetail(of(100, 300, 100))).toBe(3)
    expect(firstMapDetail(of(100, 300, 101))).toBe(2)
    expect(firstMapDetail(of(200, 300, 150))).toBe(2)
    expect(firstMapDetail(of(200, 301, 150))).toBe(1)
    // However many there are of what matters most, that is where it stops.
    expect(firstMapDetail(of(900, 0, 0))).toBe(1)
    expect(firstMapDetail({ ideas: [], outcomes: [], renames: [], lineWho: [] })).toBe(3)
    expect(MAP_MOST).toBe(500)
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
