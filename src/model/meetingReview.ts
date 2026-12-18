/**
 * A meeting's review: once it's over, the assistant reads the whole transcript and writes the
 * meeting down once, consolidated — who it really was that spoke, the complete ideas (each with
 * when, who, what it's about and how much it matters) and the outcomes (updates, decisions,
 * proposals, actions, blockers, questions). Every view in the meeting's frame (the overview, the
 * speaker timeline, the mind map, the decisions table, the Kanban of actions) is made from that one
 * record, so they agree, and each idea leads back to when it was said.
 */

import { clock, unnamedVoice } from './meeting'
import type { OutlineNode } from './mindmap'
import type { Item, TableData } from './types'

/** How much a view shows: the important ideas only, the usual amount, or everything. */
export type Detail = 1 | 2 | 3

export const DETAILS: readonly { level: Detail; name: string; hint: string }[] = [
  { level: 1, name: 'Important', hint: 'Only what matters most' },
  { level: 2, name: 'Normal', hint: 'The main points' },
  { level: 3, name: 'Verbose', hint: 'Every idea (the transcript always has every word)' },
]

/** A complete idea from the meeting: when it was said (ms in), by whom, what it's about, and how much it matters. */
export interface Idea {
  at: number
  who?: string
  /**
   * What it's about, broadest first: a concept, then a topic within it ("Launch › Venue"). A
   * note's goes as deep as the meeting went into it ("Launch › Venue › The Mill › Parking").
   */
  path: string[]
  text: string
  weight: Detail
}

export type OutcomeKind = 'update' | 'decision' | 'proposal' | 'action' | 'blocker' | 'question'

/** Something the meeting came to. Proposals were put forward; decisions were agreed. */
export interface Outcome {
  kind: OutcomeKind
  text: string
  /** Who owns it (an action's owner, who proposed it…). */
  who?: string
  /** When it's due, as said. */
  when?: string
}

export interface Review {
  title?: string
  /** The meeting made sense of, in a few sentences, for someone who wasn't there. */
  summary?: string
  /** Who raised what, and when: the points people made, in the order they were first raised (the speaker timeline). */
  ideas: Idea[]
  /**
   * What the meeting amounts to, by subject, as things stood when it ended: the mind map is made
   * from these. (Reviews from before there were notes have none, and their map is made from the ideas.)
   */
  notes?: Idea[]
  outcomes: Outcome[]
  /** People found to be someone else: a voice named from what was said ("Voice 2" is "Sam"). */
  renames: { from: string; to: string }[]
  /** Lines whose speaker wasn't known, now worked out: the line at `at` ms was said by `who`. */
  lineWho: { at: number; who: string }[]
}

/** The longest a summary is kept (a few sentences come to far less). */
const SUMMARY_MAX = 1500
/** The longest a note is kept: a sentence or two. */
const NOTE_MAX = 500
/** How deep what an idea is about goes (a concept and its topic), and what a note is about: the mind map's branches. */
const IDEA_DEEP = 3
/** A name on a path (a subject, a topic, a part of one) is at most this long: more is a sentence. */
const NAME_MAX = 60
/** Six names as written, and a main matter that a big map's branches are put under (see groupNotes). */
const NOTE_DEEP = 7

const KINDS: [RegExp, OutcomeKind][] = [
  [/^(updates?|news|status|progress)$/i, 'update'],
  [/^(decisions?|decided|agreed|agreement)$/i, 'decision'],
  [/^(proposals?|proposed|suggestions?|suggested|ideas?)$/i, 'proposal'],
  [/^(actions?|action items?|to ?dos?|tasks?)$/i, 'action'],
  [/^(blockers?|blocked|risks?|issues?)$/i, 'blocker'],
  [/^(questions?|open questions?|open)$/i, 'question'],
]

export const OUTCOME_NAMES: Record<OutcomeKind, string> = {
  update: 'Update',
  decision: 'Decision',
  proposal: 'Proposal',
  action: 'Action',
  blocker: 'Blocker',
  question: 'Question',
}

/** "4:05" or "1:02:09" → ms; null when it isn't a time. */
export function readClock(s: string): number | null {
  const m = /^\s*\[?(?:(\d{1,2}):)?(\d{1,3}):(\d{2})\]?\s*$/.exec(s)
  if (!m) return null
  return ((Number(m[1] ?? 0) * 60 + Number(m[2])) * 60 + Number(m[3])) * 1000
}

/** A name, or nothing when it says nobody's known. What a model adds in brackets after it ("Sam (asked twice)") isn't part of it. */
const person = (s: string | undefined): string | undefined => {
  const t = (s ?? '')
    .replace(/[[\]*_`]+/g, '')
    .replace(/\s*\([^)]*\)?\s*$/, '')
    .trim()
  return !t || /^(-|–|—|\?|none|nobody|n\/a|unknown|not sure( who)?|unclear)$/i.test(t) ? undefined : t.slice(0, 60)
}

/**
 * An outcome that says there wasn't one: "None", "N/A", "None raised", "No specific blockers were
 * raised". Only about the kinds themselves: "No budget was agreed for catering" is something the
 * meeting came to.
 */
const NOTHING = /^(?:n\/a|(?:none|nothing)(?:\s+(?:was|were|raised|mentioned|identified|discussed|noted|recorded|reported|yet|so far))*|no\s+(?:\w+\s+){0,2}(?:blockers?|decisions?|actions?(?:\s+items?)?|questions?|proposals?|updates?|outcomes?)\b[^.]{0,60})[.!]?$/i

/** Words a model writes where it has no name to give. */
const NO_NAME = /\b(not|no|unknown|unclear|unsure|unconfirmed|confirmed|unidentified|nobody|someone|somebody|anyone|maybe|perhaps|possibly|probably|likely|guess|leave|leaving|same|sure|tbd|n\/a)\b/i

/**
 * Who a voice or a line really was, as the review gave it: a name and nothing else. A model that
 * isn't sure says so in the name's place ("Not confirmed", "Sam? No, not sure. Leaving as is."),
 * and that is no one's name: nothing is renamed to it.
 */
export const nameGiven = (s: string | undefined): string | undefined => {
  const t = person(s)
  if (!t || /[?!;:]/.test(t) || NO_NAME.test(t) || t.split(/\s+/).length > 4) return undefined
  return t.replace(/[.,]+$/, '') || undefined
}

/**
 * The voices the assistant worked out as the meeting went, from its words: lines of their own,
 * "Who: Voice 2 = Sam". Only a name is taken for one: a line that ran on into the words after it
 * ("Who: Voice 2 = SamNoted the venue shortlist") names nobody.
 */
export function voicesWorkedOut(words: string): { voice: string; name: string }[] {
  const out: { voice: string; name: string }[] = []
  for (const m of words.matchAll(/^\s*who\s*:\s*(.+?)\s*=\s*(.+?)\s*$/gim)) {
    const name = nameGiven(m[2])
    // (Two words run together and then more in small letters is a sentence, not "Ronald McDonald".)
    if (name && !/\p{Ll}\p{Lu}\p{Ll}{2,}\S*\s+\p{Ll}/u.test(name)) out.push({ voice: m[1].trim(), name })
  }
  return out
}

/**
 * The assistant's words so far with more of them added. What it says after changing the board
 * starts a line of its own: said straight on, "Who: Voice 2 = Sam" and "Noted the venue" came out
 * as one line, and the voice was named "SamNoted the venue".
 */
export const moreWords = (sofar: string, more: string, afterChange: boolean): string =>
  afterChange && sofar.trim() && more && !/\n[ \t]*$/.test(sofar) && !/^[ \t]*\n/.test(more) ? `${sofar}\n${more}` : sofar + more

const clean = (s: string) =>
  s
    .replace(/[*_`]+/g, '')
    .replace(/\s+/g, ' ')
    .trim()

/**
 * An idea's or a note's five parts: when, who, what it's about, its weight, and what it says.
 * They're divided by "|", with ">" inside the third (subject > topic), and a smaller model mixes
 * the two up ("3:40 | Jo > Models > 1 | …", "3:40 | Jo | Models > Prompts > 1 > …"). A line that
 * isn't five cells is read by its shape instead: a time, then who and what it's about, a weight
 * standing alone (or as the form's slot has it, "<1>"), and the rest.
 */
function fiveCells(item: string): string[] | null {
  const cells = item.split('|').map((s) => s.trim())
  if (cells.length >= 5) return cells
  const m = /^(\[?(?:\d{1,2}:)?\d{1,3}:\d{2}\]?)\s*[|>]\s*(.+?)\s*[|>]\s*<?([123])>?\s*[|>]\s*(\S.*)$/.exec(item.trim())
  if (!m) return null
  const [who, ...path] = m[2].split(/\s*[|>]\s*/)
  return path.length ? [m[1], who, path.join(' > '), m[3], m[4]] : null
}

/**
 * Reads the review the assistant wrote:
 *
 *     Title: Q3 launch planning
 *     Outcomes:
 *     - Decision: Launch moves to May
 *     - Action: Book the venue | Brian | 20 Nov
 *     Ideas:
 *     - 4:05 | Brian | Launch > Venue | 1 | Three venues downtown are all under budget
 *     Speakers:
 *     - Voice 2 = Sam
 *     - 12:30 = Brian
 *     Summary:
 *     The launch moved to May, which leaves the budget two thousand over…
 */
export function parseReview(text: string): Review {
  const out: Review = { ideas: [], outcomes: [], renames: [], lineWho: [] }
  let part: 'outcomes' | 'ideas' | 'notes' | 'speakers' | 'summary' | null = null
  const summary: string[] = []
  const notes: Idea[] = []
  for (const raw of text.split('\n')) {
    const line = raw.trim()
    if (!line) continue
    const title = /^[#>*_\s-]*title\s*[:：]\s*(.+)$/i.exec(line)
    if (title && !out.title) {
      out.title = clean(title[1]).replace(/^["“]|["”]$/g, '').replace(/[.。]$/, '').slice(0, 80) || undefined
      continue
    }
    // The summary: on its heading's line, on the lines after it, or both; the next heading ends it.
    const sum = /^[#>*_\s]*(?:summary|in short)[*_\s]*[:：][*_\s]*(.*)$/i.exec(line)
    if (sum) {
      part = 'summary'
      if (clean(sum[1])) summary.push(clean(sum[1]))
      continue
    }
    const head = /^[#*_\s]*(outcomes?|results?|ideas?|notes?|speakers?|people)\s*[:：]?[*_\s]*$/i.exec(line)
    if (head) {
      const h = head[1].toLowerCase()
      part = h.startsWith('outcome') || h.startsWith('result') ? 'outcomes' : h.startsWith('idea') ? 'ideas' : h.startsWith('note') ? 'notes' : 'speakers'
      continue
    }
    if (part === 'summary') {
      const said = clean(line.replace(/^(?:[-*•]|\d+[.)])\s+/, ''))
      if (said) summary.push(said)
      continue
    }
    // A line of a list. Some models leave the dash off: then a line that reads as one of its section's is taken as one.
    const item =
      /^(?:[-*•]|\d+[.)])\s+(.+)$/.exec(line)?.[1] ??
      ((part === 'ideas' || part === 'notes') && /^\[?\d{1,3}:\d{2}/.test(line) && fiveCells(line) ? line : part === 'outcomes' && /^[A-Za-z ]{3,20}\s*[:：]\s*\S/.test(line) ? line : undefined)
    if (!item || !part) continue
    if (part === 'outcomes') {
      const m = /^([A-Za-z ]{3,20})\s*[:：]\s*(.+)$/.exec(item)
      const kind = m ? KINDS.find(([re]) => re.test(m[1].trim()))?.[1] : undefined
      if (!m || !kind) continue
      const [what, who, when] = m[2].split('|').map((s) => s.trim())
      const t = clean(what)
      // A model that fills in every kind writes "None" or "No blockers were raised" for one there was none of.
      if (!t || NOTHING.test(t)) continue
      // The name alone: some write the form's words after it ("James proposed it").
      const w = person(who?.replace(/\s+(?:proposed|suggested|raised|asked|reported|took)\b.*$/i, ''))
      const due = clean(when ?? '')
      out.outcomes.push({ kind, text: t.slice(0, 300), ...(w ? { who: w } : {}), ...(due && !/^(-|–|—|none|n\/a|\?)$/i.test(due) ? { when: due.slice(0, 40) } : {}) })
    } else if (part === 'ideas' || part === 'notes') {
      const cells = fiveCells(item)
      if (!cells) continue
      const at = readClock(cells[0])
      const t = clean(cells.slice(4).join(' | '))
      if (at === null || !t) continue
      const w = Number(cells[3].replace(/[<>\s]/g, ''))
      const names = cells[2]
        .split(/\s*(?:>|›|»|\/)\s*/)
        .map((s) => clean(s.replace(/^[<[]+|[\]>]+$/g, '')))
        .filter(Boolean)
      // A name is a few words. Where a model wrote the note over again as the last name of its
      // branch, the branch ends before it (and a first name that long is cut short).
      const wordy = names.findIndex((n) => n.length > NAME_MAX)
      const path = (wordy < 0 ? names : wordy ? names.slice(0, wordy) : [names[0].slice(0, NAME_MAX)]).slice(0, part === 'notes' ? NOTE_DEEP : IDEA_DEEP)
      const who = person(cells[1])
      // A note runs to a sentence or two; an idea is one point.
      const one: Idea = { at, ...(who ? { who } : {}), path: path.length ? path : ['Other'], text: t.slice(0, part === 'notes' ? NOTE_MAX : 300), weight: w === 1 || w === 3 ? w : 2 }
      if (part === 'notes') notes.push(one)
      else out.ideas.push(one)
    } else {
      const m = /^(.+?)\s*(?:=|→|->|\bis\b)\s*(.+)$/.exec(item)
      if (!m) continue
      const to = nameGiven(m[2])
      const from = clean(m[1])
      if (!to || !from) continue
      // A line, by its time: alone ("12:30"), or after whoever it was heard as ("Not sure who at 12:30").
      const at = readClock(from) ?? readClock(/(?:^|\s)\[?((?:\d{1,2}:)?\d{1,3}:\d{2})\]?$/.exec(from)?.[1] ?? '')
      if (at !== null) out.lineWho.push({ at, who: to })
      // A voice is one person: named twice (a model sometimes names it again for one line of it), the first stands.
      else if (from.toLowerCase() !== to.toLowerCase() && !out.renames.some((x) => x.from.toLowerCase() === from.toLowerCase())) out.renames.push({ from: from.slice(0, 60), to })
    }
  }
  out.ideas.sort((a, b) => a.at - b.at)
  // The notes stay in the order written: subject by subject, not by when.
  if (notes.length) out.notes = notes
  const whole = summary.join(' ').slice(0, SUMMARY_MAX).trim()
  if (whole) out.summary = whole
  return out
}

/** A review with nothing in it to make a view from: no ideas, outcomes, notes or summary. */
export const nothingIn = (r: Review) => !r.ideas.length && !r.outcomes.length && !r.notes?.length && !r.summary

/** What an idea or note says: the last cell of its line, as it would be compared. */
const saidIn = (line: string) =>
  clean(line.split('|').pop() ?? '')
    .toLowerCase()
    .replace(/[.。]+$/, '')

/** A slot in the review's form: what stands for something to be written there. */
const SLOT = /<[^<>|\n]{2,}>/g

/**
 * A model's answer without the lines it copied from the form it was shown: any line that still
 * has one of the form's slots in it ("<their name>"), and any idea or note that says what one of
 * the form's says, whatever time or name is on it. A smaller model writes the form's own lines
 * down again as though they'd been said.
 */
export function withoutExamples(reply: string, examples: readonly string[]): string {
  if (!examples.length) return reply
  const said = new Set(examples.filter((e) => e.split('|').length >= 5).map(saidIn).filter(Boolean))
  const slots = new Set(examples.flatMap((e) => e.match(SLOT) ?? []).map((s) => s.toLowerCase()))
  const copied = (l: string) => (l.toLowerCase().match(SLOT) ?? []).some((s) => slots.has(s)) || (l.split('|').length >= 5 && said.has(saidIn(l)))
  return reply
    .split('\n')
    .filter((l) => !copied(l))
    .join('\n')
}

/** How long a stretch of a meeting a review is looked for in, and how long a part of one is when it's reviewed in parts. */
const STRETCH = 5 * 60_000
const PART = 10 * 60_000

/**
 * Whether a review leaves most of a long meeting out: a meeting of a quarter of an hour or more
 * with fewer ideas and notes than one for every four minutes of talk, or with nothing from half of
 * the five-minute stretches people talked in (a silence isn't something a review left out). A
 * model asked for an idea for every two minutes writes several times that; a smaller one given an
 * hour to read stops after a handful, or part way.
 */
export function thinReview(review: Review, lines: readonly { at: number }[]): boolean {
  const talked = talkedIn(lines)
  if (!talked) return false
  const start = lines[0].at
  const points = [...review.ideas, ...(review.notes ?? [])]
  if (points.length < (talked.length * STRETCH) / (4 * 60_000)) return true
  const covered = new Set(points.map((p) => Math.floor((p.at - start) / STRETCH)))
  return talked.filter((k) => covered.has(k)).length < talked.length / 2
}

/** The five-minute stretches of a meeting people talked in; null for a meeting under a quarter of an hour. */
function talkedIn(lines: readonly { at: number }[]): number[] | null {
  if (lines.length < 2) return null
  const start = lines[0].at
  if (lines[lines.length - 1].at - start < 15 * 60_000) return null
  const talk = new Map<number, number>()
  for (const l of lines) talk.set(Math.floor((l.at - start) / STRETCH), (talk.get(Math.floor((l.at - start) / STRETCH)) ?? 0) + 1)
  return [...talk].filter(([, n]) => n >= 3).map(([k]) => k)
}

/**
 * Whether a review's notes are few for how long the meeting went on: fewer than one for every
 * three minutes of talk. The mind map is made from the notes, and one answer about hours of talk
 * gives a few for each subject whatever was said: an afternoon's training came back as eleven
 * subjects of three levels each. The map's notes are then written on their own, a part of the
 * meeting at a time (see notesFrom), and the rest of the review stands as it is.
 */
export function fewNotes(review: Review, lines: readonly { at: number }[]): boolean {
  const talked = talkedIn(lines)
  return !!talked && (review.notes?.length ?? 0) < (talked.length * STRETCH) / (3 * 60_000)
}

/** A meeting with this much talk in it has its mind map written on its own, whatever its review's notes. */
const MAP_APART_FROM = 30 * 60_000

/**
 * Whether a meeting's mind map is written on its own, a part of the meeting at a time (see
 * notesFrom): a meeting with half an hour of talk or more, and a shorter one whose review wrote
 * few notes. A review is asked for who said what, what it all came to and a summary besides, in a
 * form whose notes sit two names deep, and gives a map of the same shape whatever the meeting
 * was: a few subjects, a few topics in each. Asked for the notes alone, ten minutes at a time,
 * a model writes what each part held, as deep as it went.
 */
export function mapApart(review: Review, lines: readonly { at: number }[]): boolean {
  const talked = talkedIn(lines)
  return !!talked && (talked.length * STRETCH >= MAP_APART_FROM || fewNotes(review, lines))
}

/** A meeting's lines in parts of about ten minutes each, in order; a last part too short to stand alone joins the one before. */
export function partsOf<T extends { at: number }>(lines: readonly T[], each = PART): T[][] {
  const out: T[][] = []
  if (!lines.length) return out
  const start = lines[0].at
  for (const l of lines) {
    const k = Math.floor((l.at - start) / each)
    while (out.length <= k) out.push([])
    out[k].push(l)
  }
  const parts = out.filter((p) => p.length)
  const last = parts[parts.length - 1]
  if (parts.length > 1 && (last[last.length - 1].at - last[0].at < each / 3 || last.length < 4)) parts[parts.length - 2].push(...parts.pop()!)
  return parts
}

/**
 * One review from a review of the whole meeting and reviews of its parts. The whole one read all
 * of it once: its title, summary and outcomes stand (the parts' outcomes only when it has none),
 * and who it found people to be comes first. The ideas and notes are the parts', which between
 * them go right through the meeting; each is kept inside the stretch its part covered.
 */
export function mergeParts(whole: Review, parts: readonly { review: Review; from: number; to: number }[]): Review {
  const inside = (i: Idea, p: { from: number; to: number }): Idea => (i.at < p.from || i.at > p.to ? { ...i, at: Math.min(p.to, Math.max(p.from, i.at)) } : i)
  const ideas = parts.flatMap((p) => p.review.ideas.map((i) => inside(i, p)))
  const notes = parts.flatMap((p) => (p.review.notes ?? []).map((i) => inside(i, p)))
  const renames = [...whole.renames]
  for (const r of parts.flatMap((p) => p.review.renames)) if (!renames.some((x) => x.from.toLowerCase() === r.from.toLowerCase())) renames.push(r)
  const lineWho = [...whole.lineWho]
  for (const l of parts.flatMap((p) => p.review.lineWho)) if (!lineWho.some((x) => x.at === l.at)) lineWho.push(l)
  const outcomes = whole.outcomes.length ? whole.outcomes : parts.flatMap((p) => p.review.outcomes).filter((o, k, all) => all.findIndex((x) => x.kind === o.kind && x.text.toLowerCase() === o.text.toLowerCase()) === k)
  const out: Review = { ...whole, ideas: ideas.length ? ideas.sort((a, b) => a.at - b.at) : whole.ideas, outcomes, renames, lineWho }
  if (notes.length) out.notes = notes
  return out
}

/**
 * The notes in an answer that was asked for a part of a meeting's notes alone (the mind map's, see
 * MEETING_MAP in ai/assistant.ts): its lines, read as a review's notes are, under a heading or
 * without one, each kept inside the stretch the part covered.
 */
export function notesFrom(said: string, part?: { from: number; to: number }): Idea[] {
  const notes = (parseReview(`Notes:\n${said}`).notes ?? []).map((i) => {
    // The form's own words for a name, written down as one ("Main matter > Wikis"), name nothing.
    const path = i.path.filter((p) => !SLOT_NAME.test(p))
    return path.length === i.path.length ? i : { ...i, path: path.length ? path : ['Other'] }
  })
  return part ? notes.map((i) => (i.at < part.from || i.at > part.to ? { ...i, at: Math.min(part.to, Math.max(part.from, i.at)) } : i)) : notes
}

/** What the map's form calls the names on a branch: a model writes one down as a name now and then. */
const SLOT_NAME = /^(?:the\s+)?(?:main\s+(?:matter|topic|subject)|topic|subject|part\s+of\s+(?:it|that))$/i

/** How many notes a first name has to be on to say nothing: every one of at least this many. */
const SHARED_FROM = 6

/**
 * Notes without a first name they all have: the meeting itself written as the one subject of
 * everything (a model does this whatever it's told, and one wrote the word "subject"). It says
 * nothing the middle of the map doesn't, and makes one branch of the whole map.
 */
export function withoutSharedHead(notes: readonly Idea[]): readonly Idea[] {
  if (notes.length < SHARED_FROM) return notes
  const head = notes[0].path[0].toLowerCase()
  return notes.every((n) => n.path.length > 1 && n.path[0].toLowerCase() === head) ? notes.map((n) => ({ ...n, path: n.path.slice(1) })) : notes
}

/** A map's main branches (the first name of each note's path), in the order first written, each with how many notes are under it. */
export function mainBranches(notes: readonly Idea[]): { name: string; notes: number }[] {
  const out = new Map<string, { name: string; notes: number }>()
  for (const n of notes) {
    const key = n.path[0].toLowerCase()
    const has = out.get(key)
    if (has) has.notes++
    else out.set(key, { name: n.path[0], notes: 1 })
  }
  return [...out.values()]
}

/** A branch with this many notes or fewer that a grouping leaves out goes with the others like it, under this name. */
const STRAY_NOTES = 2
export const STRAYS = 'Also covered'

/** More main branches than this are put under a few main matters (see groupNotes). */
export const MAIN_MOST = 9

/**
 * A big map's notes with their main branches put under a few main matters, as an answer to
 * MEETING_MAP_GROUPS says: a main matter on a line of its own, then the branches under it, each
 * on a line starting with a dash:
 *
 *     Drawing
 *     - Flowcharts
 *     - Sequence diagrams (14)
 *
 * A branch it doesn't mention stays where it is, and one under a main matter of its own name is
 * that main matter. Where it leaves several branches of a note or two each unmentioned (a model
 * passes over the small ones), those go together under one branch of their own, so that they
 * aren't each a main branch of the map. An answer that places under half the branches, or leaves
 * no fewer at the top than there were, or puts everything under one, changes nothing.
 */
export function groupNotes(notes: readonly Idea[], answer: string): readonly Idea[] {
  const tops = mainBranches(notes)
  const known = new Set(tops.map((t) => t.name.toLowerCase()))
  const under = new Map<string, string>()
  let matter = ''
  for (const raw of answer.split('\n')) {
    const line = raw.trim()
    if (!line) continue
    const item = /^[-*•]\s+(.+)$/.exec(line)
    if (!item) {
      // A main matter, however it was dressed: "## 1. **Drawing**:".
      matter = clean(line.replace(/^#*\s*(?:\d+[.)]\s*)?/, '').replace(/[*_<>]+/g, '').replace(/[:：]\s*$/, '')).slice(0, NAME_MAX)
      continue
    }
    const name = clean(item[1]).replace(/\s*\(\d+(?:\s+notes?)?\)$/i, '').toLowerCase()
    if (matter && known.has(name) && !under.has(name)) under.set(name, matter)
  }
  const placed = (name: string) => under.get(name.toLowerCase()) ?? name
  const after = new Set(tops.map((t) => placed(t.name).toLowerCase()))
  if (under.size < tops.length / 2 || after.size >= tops.length || after.size < 2) return notes
  const strays = tops.filter((t) => t.notes <= STRAY_NOTES && !under.has(t.name.toLowerCase()) && !after.has(STRAYS.toLowerCase()))
  const stray = new Set(strays.length > 1 ? strays.map((t) => t.name.toLowerCase()) : [])
  const matterOf = (name: string) => (stray.has(name.toLowerCase()) ? STRAYS : placed(name))
  return notes.map((n) => {
    const m = matterOf(n.path[0])
    return m.toLowerCase() === n.path[0].toLowerCase() ? n : { ...n, path: [m, ...n.path].slice(0, NOTE_DEEP) }
  })
}

/** A review with nothing in it yet. */
export const noReview = (): Review => ({ ideas: [], outcomes: [], renames: [], lineWho: [] })

/**
 * What a review found, as lines to read in place of the transcript: its notes (its ideas, when it
 * has none) in order, each with its subject, then what the meeting came to. For a meeting too
 * long to read at once, whose parts were reviewed one by one: the whole is made sense of from this.
 */
export function digestOf(r: Review): string {
  const points = [...(r.notes?.length ? r.notes : r.ideas)].sort((a, b) => a.at - b.at)
  const said = points.map((p) => `[${clock(p.at)}] ${p.who ?? 'Not sure who'} (${p.path.join(' > ')}): ${p.text}`)
  const came = r.outcomes.map((o) => `- ${o.kind[0].toUpperCase()}${o.kind.slice(1)}: ${o.text}${o.who ? ` | ${o.who}` : ''}${o.when ? ` | ${o.when}` : ''}`)
  return [said.join('\n'), came.length ? `What it came to:\n${came.join('\n')}` : ''].filter(Boolean).join('\n\n')
}

/** What an answer that couldn't be used was, briefly, for whoever has to find out why. */
export function cameBack(reply: string): string {
  const t = reply.replace(/\s+/g, ' ').trim()
  if (!t) return 'the model wrote nothing'
  return `the model’s answer wasn’t in the form asked for: ${t.length.toLocaleString('en')} characters, starting “${t.slice(0, 80)}${t.length > 80 ? '…' : ''}”`
}

/**
 * A review asked for until one comes back with something in it, twice at most: a model that
 * answers with nothing, or not in the form, usually does better asked again, and the review is
 * waited for anyway. `review` is null when neither answer could be used; `said` is the last one.
 */
export async function reviewFrom(ask: () => Promise<string>, examples: readonly string[] = [], tries = 2): Promise<{ review: Review | null; said: string }> {
  let said = ''
  for (let go = 0; go < tries; go++) {
    said = await ask()
    const review = parseReview(withoutExamples(said, examples))
    if (!nothingIn(review)) return { review, said }
  }
  return { review: null, said }
}

/** The ideas a view shows at a level of detail. */
export const ideasAt = (r: Review, detail: Detail) => r.ideas.filter((i) => i.weight <= detail)

/**
 * What the mind map shows at a level of detail: the meeting's notes (how things stood at the end,
 * by subject) or, for a review that has none, its ideas. A level that would leave notes out
 * altogether shows them all: a map of nothing helps nobody.
 */
export function mapNotes(r: Review, detail: Detail): Idea[] {
  if (!r.notes?.length) return ideasAt(r, detail)
  const shown = r.notes.filter((i) => i.weight <= detail)
  return shown.length ? shown : r.notes
}

/**
 * The mind map of a meeting at a level of detail: its subject in the middle, a branch for each
 * concept, topics within them as deep as the notes go into each, and under those the meeting's
 * notes (or its ideas, when it has no notes), in the order written. A fact or figure (weight 3)
 * written straight after the note it rests on hangs from that note, not beside it. `order` gives
 * the note each node stands for (null for the subject and the groups), in the order the map's
 * nodes are made.
 */
export function mapTree(r: Review, detail: Detail, subject: string): { tree: OutlineNode; order: (Idea | null)[] } {
  const root: OutlineNode = { text: subject, children: [] }
  const groups = new Map<string, OutlineNode>()
  const ideaOf = new Map<OutlineNode, Idea>()
  const nests = !!r.notes?.length
  // A first name every note has is the meeting over again: the notes' branches start after it.
  const skip = r.notes?.length && withoutSharedHead(r.notes) !== r.notes ? 1 : 0
  /** The last note that wasn't a fact or figure, and the map's node for it. */
  let rests: { on: Idea; node: OutlineNode } | null = null
  for (const whole of mapNotes(r, detail)) {
    const idea = skip ? { ...whole, path: whole.path.slice(skip) } : whole
    if (nests && idea.weight === 3 && rests && rests.on.path.length === idea.path.length && rests.on.path.every((p, k) => p.toLowerCase() === idea.path[k].toLowerCase())) {
      const node: OutlineNode = { text: idea.text, children: [], ...(idea.who ? { who: [idea.who] } : {}) }
      ideaOf.set(node, whole)
      rests.node.children.push(node)
      continue
    }
    let at = root
    let key = ''
    for (const name of idea.path) {
      key += `\u0000${name.toLowerCase()}`
      let g = groups.get(key)
      if (!g) {
        g = { text: name, children: [] }
        groups.set(key, g)
        at.children.push(g)
      }
      at = g
    }
    const node: OutlineNode = { text: idea.text, children: [], ...(idea.who ? { who: [idea.who] } : {}) }
    ideaOf.set(node, whole)
    at.children.push(node)
    if (idea.weight !== 3) rests = { on: idea, node }
  }
  const order: (Idea | null)[] = []
  const walk = (n: OutlineNode) => {
    order.push(ideaOf.get(n) ?? null)
    n.children.forEach(walk)
  }
  walk(root)
  return { tree: root, order }
}

/** One piece of a speaker timeline, placed from its top left corner. */
export interface TimelinePart {
  role: 'title' | 'lane' | 'name' | 'idea' | 'tick' | 'legend' | 'key'
  kind: 'text' | 'rect' | 'sticky'
  x: number
  y: number
  w: number
  h: number
  text: string
  color: string
  fontSize?: number
  idea?: Idea
}

/** Topic colours on the timeline: the sticky-note fills, in an order that keeps neighbours apart. */
export const TOPIC_FILLS = ['#aad2fa', '#ffcd82', '#cdeba5', '#f6b9e6', '#cdbcff', '#aaebe8', '#fff9b1', '#ffaaa5', '#e2e2e6']

const NOT_SURE = 'Not sure who'

/** Minutes between the times along the top: about eight of them. */
function tickEvery(length: number): number {
  const min = length / 60_000
  for (const step of [1, 2, 5, 10, 15, 20, 30, 60]) if (min / step <= 8) return step
  return 120
}

/**
 * A speaker timeline: a row for each person in the order they first spoke, their complete ideas
 * along it as cards in the order said (placed by when, nudged right so none overlap), coloured by
 * what they're about, with the minutes along the top and a key to the colours.
 */
export function speakerTimeline(r: Review, detail: Detail, length: number, title = 'Who said what, when'): { parts: TimelinePart[]; w: number; h: number } {
  const ideas = ideasAt(r, detail)
  const parts: TimelinePart[] = []
  const nameW = 170
  const card = { w: 210, gap: 14 }
  const laneH = 150
  const top = 110
  const end = Math.max(length, ideas.at(-1)?.at ?? 0, 60_000)
  const lanes: string[] = []
  for (const i of ideas) {
    const who = i.who ?? NOT_SURE
    if (!lanes.includes(who)) lanes.push(who)
  }
  // Wide enough that the busiest row's cards sit near when they were said.
  const busiest = Math.max(1, ...lanes.map((l) => ideas.filter((i) => (i.who ?? NOT_SURE) === l).length))
  const span = Math.max(1400, Math.min(busiest * (card.w + card.gap) * 1.15, 12_000))
  const xAt = (ms: number) => nameW + 20 + (ms / end) * span
  const topics: string[] = []
  for (const i of ideas) if (!topics.includes(i.path[0])) topics.push(i.path[0])
  const fill = (topic: string) => TOPIC_FILLS[topics.indexOf(topic) % TOPIC_FILLS.length]
  let right = xAt(end)
  lanes.forEach((who, k) => {
    const y = top + k * laneH
    let next = nameW + 20
    for (const i of ideas.filter((x) => (x.who ?? NOT_SURE) === who)) {
      const x = Math.max(xAt(i.at), next)
      next = x + card.w + card.gap
      right = Math.max(right, next)
      parts.push({ role: 'idea', kind: 'sticky', x, y: y + 12, w: card.w, h: laneH - 24, text: i.text, color: fill(i.path[0]), idea: i })
    }
  })
  const w = right + 20
  lanes.forEach((who, k) => {
    const y = top + k * laneH
    parts.unshift({ role: 'lane', kind: 'rect', x: 0, y, w, h: laneH, text: '', color: k % 2 ? '#ffffff' : '#e2e2e6' })
    // A filled label, so the name reads the same on the light rows in either theme.
    parts.push({ role: 'name', kind: 'rect', x: 10, y: y + 12, w: nameW - 10, h: laneH - 24, text: who, color: k % 2 ? '#ffffff' : '#e2e2e6', fontSize: 22 })
  })
  parts.unshift({ role: 'title', kind: 'text', x: 0, y: 0, w: Math.min(w, 900), h: 44, text: title, color: '#1e1e24', fontSize: 30 })
  const step = tickEvery(end)
  for (let m = 0; m * 60_000 <= end; m += step) parts.push({ role: 'tick', kind: 'text', x: xAt(m * 60_000) - 4, y: top - 40, w: 90, h: 30, text: `${m} min`, color: '#787882', fontSize: 18 })
  // The key: each topic's colour.
  const keyY = top + lanes.length * laneH + 30
  let kx = 0
  topics.forEach((t) => {
    const tw = Math.min(320, 40 + t.length * 11)
    parts.push({ role: 'key', kind: 'rect', x: kx, y: keyY, w: 28, h: 28, text: '', color: fill(t) })
    parts.push({ role: 'legend', kind: 'text', x: kx + 36, y: keyY - 2, w: tw, h: 32, text: t, color: '#1e1e24', fontSize: 18 })
    kx += tw + 50
  })
  return { parts, w: Math.max(w, kx), h: keyY + (topics.length ? 40 : 0) }
}

/**
 * The overview: the meeting summed up in a few sentences, then what it came to in a few lines,
 * proposals kept apart from what was agreed.
 */
export function overviewText(o: { title: string; length: string; people: readonly string[]; outcomes: readonly Outcome[]; summary?: string }): string {
  const by = (k: OutcomeKind) => o.outcomes.filter((x) => x.kind === k)
  const lines: string[] = [`Overview: ${o.title}`, `${o.length}${o.people.length ? `, ${o.people.join(', ')}` : ''}`]
  if (o.summary) lines.push('', o.summary)
  const head = lines.length
  const section = (name: string, list: Outcome[], line: (x: Outcome) => string) => {
    if (!list.length) return
    lines.push('', name, ...list.map((x) => `• ${line(x)}`))
  }
  const said = (x: Outcome) => `${x.text}${x.who ? ` (${x.who})` : ''}`
  section('Key updates', by('update'), said)
  section('Decided', by('decision'), (x) => x.text)
  section('Proposed, not yet agreed', by('proposal'), said)
  section('Actions', by('action'), (x) => `${x.text} — ${x.who ?? 'owner not agreed'}${x.when ? `, by ${x.when}` : ''}`)
  section('Blockers', by('blocker'), said)
  section('Open questions', by('question'), said)
  if (lines.length === head) lines.push('', 'Nothing was decided or set to do.')
  return lines.join('\n')
}

/** The decisions-and-actions table's rows, from the outcomes (updates are in the overview only). */
export function outcomeRows(outcomes: readonly Outcome[]): string[][] {
  const order: OutcomeKind[] = ['decision', 'action', 'blocker', 'question', 'proposal']
  return order.flatMap((k) => outcomes.filter((x) => x.kind === k).map((x) => [OUTCOME_NAMES[k], x.text, x.who ?? (k === 'action' ? 'Not agreed' : ''), x.when ?? '']))
}

/** What's left from a meeting for the next one: actions, blockers, questions and proposals not yet settled. */
export function unfinished(outcomes: readonly Outcome[]): string[] {
  return outcomes.filter((x) => x.kind === 'action' || x.kind === 'blocker' || x.kind === 'question' || x.kind === 'proposal').map((x) => `${OUTCOME_NAMES[x.kind]}: ${x.text}${x.who ? ` (${x.who})` : ''}${x.when ? `, by ${x.when}` : ''}`)
}

/** Who spoke, from the review's ideas and the transcript, in the order they were first heard. */
export function peopleOf(r: Review | null, lines: readonly { who?: string }[]): string[] {
  const out: string[] = []
  for (const w of [...lines.map((l) => l.who), ...(r?.ideas.map((i) => i.who) ?? [])]) if (w && w !== NOT_SURE && !out.includes(w)) out.push(w)
  return out
}

// ----- names changed once, everywhere ----------------------------------------------------

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** Replaces a person's name as a whole word (never inside another word). */
export function swapName(text: string, from: string, to: string): string {
  if (!from.trim() || from === to) return text
  return text.replace(new RegExp(`(?<![\\p{L}\\p{N}])${escape(from)}(?![\\p{L}\\p{N}])`, 'giu'), to)
}

/** An object with a person's name changed wherever it shows: its words, description, who it's for, its cells and cards. */
export function renameIn(i: Item, from: string, to: string): Item {
  const s = (t: string) => swapName(t, from, to)
  let out: Item = i
  const set = <K extends keyof Item>(k: K, v: Item[K]) => {
    if (out[k] !== v) out = { ...out, [k]: v }
  }
  set('text', s(i.text))
  if (i.description !== undefined) set('description', s(i.description))
  if (i.assignees) {
    const next = [...new Set(i.assignees.map((a) => (a.toLowerCase() === from.toLowerCase() ? to : a)))]
    if (next.join('\u0000') !== i.assignees.join('\u0000')) set('assignees', next)
  }
  if (i.table) {
    const rows = i.table.rows.map((r) => {
      const cells = Object.fromEntries(Object.entries(r.cells).map(([k, v]) => [k, typeof v === 'string' ? s(v) : v]))
      return Object.entries(cells).some(([k, v]) => v !== r.cells[k]) ? { ...r, cells } : r
    })
    if (rows.some((r, k) => r !== i.table!.rows[k])) set('table', { ...i.table, rows })
  }
  if (i.kanban) {
    const columns = i.kanban.columns.map((c) => {
      const cards = c.cards.map((card) => (s(card.title) !== card.title ? { ...card, title: s(card.title) } : card))
      return cards.some((card, k) => card !== c.cards[k]) ? { ...c, cards } : c
    })
    if (columns.some((c, k) => c !== i.kanban!.columns[k])) set('kanban', { ...i.kanban, columns })
  }
  return out
}

/** A review with a person's name changed throughout. */
export function renameInReview(r: Review, from: string, to: string): Review {
  const same = (w: string | undefined) => (w && w.toLowerCase() === from.toLowerCase() ? to : w)
  return {
    ...r,
    ...(r.summary ? { summary: swapName(r.summary, from, to) } : {}),
    ideas: r.ideas.map((i) => ({ ...i, who: same(i.who), text: swapName(i.text, from, to) })),
    ...(r.notes ? { notes: r.notes.map((i) => ({ ...i, who: same(i.who), text: swapName(i.text, from, to) })) } : {}),
    outcomes: r.outcomes.map((o) => ({ ...o, who: same(o.who), text: swapName(o.text, from, to) })),
  }
}

// ----- telling hand edits from made ones -------------------------------------------------

/** A short fingerprint of some data. */
function sigOf(data: unknown): string {
  const what = JSON.stringify(data)
  let h = 0x811c9dc5
  for (let k = 0; k < what.length; k++) {
    h ^= what.charCodeAt(k)
    h = Math.imul(h, 0x01000193)
  }
  return (h >>> 0).toString(36)
}

/**
 * What a table says: its columns' names and its rows' cells. How it's shaped and shown (how wide
 * its columns are, how it's sorted or filtered, what's hidden) isn't what it says, and a rewrite
 * keeps all of that.
 */
const tableSays = (t: TableData) => [t.columns.map((c) => c.name), t.rows.map((r) => t.columns.map((c) => r.cells[c.id] ?? ''))]

/**
 * A fingerprint of what an object says (not where it is, nor whether a branch is folded, nor how
 * a table's columns are sized): made views keep the one they were made with, so a view someone
 * has since changed by hand is left as they made it.
 */
export function contentSig(i: Item): string {
  return sigOf([i.kind, i.text, i.color, i.description ?? '', i.assignees ?? [], i.status ?? '', i.table ? tableSays(i.table) : null, i.kanban ?? null, i.parent ?? null, i.locked ?? false])
}

/**
 * A table's fingerprint as it was taken before tables could be shaped: of the whole table, with
 * every column the width they were all made with then. A meeting's tables from before are still
 * told from ones changed by hand (and widening their columns since isn't that).
 */
function sigBefore(i: Item): string | null {
  if (!i.table) return null
  const table = { ...i.table, columns: i.table.columns.map((c) => ({ id: c.id, name: c.name, width: 150, ...(c.hidden ? { hidden: true } : {}) })) }
  return sigOf([i.kind, i.text, i.color, i.description ?? '', i.assignees ?? [], i.status ?? '', table, i.kanban ?? null, i.parent ?? null, i.locked ?? false])
}

/** Changed by hand since it was made (or locked): a review leaves it as it is. */
export const handEdited = (i: Item) => !!i.locked || (i.meeting?.sig !== undefined && i.meeting.sig !== contentSig(i) && i.meeting.sig !== sigBefore(i))

/** What was said around an idea, from the transcript: its line and the next ones, briefly. */
export function saidAround(lines: readonly { at: number; text: string; who?: string }[], at: number, max = 320): string {
  const from = lines.findIndex((l) => l.at >= at - 3000)
  if (from < 0) return ''
  let out = ''
  for (const l of lines.slice(from, from + 4)) {
    if (out.length > max) break
    out += `${out ? ' ' : ''}${l.text}`
  }
  return out.length > max ? `${out.slice(0, max - 1).replace(/\s+\S*$/, '')}…` : out
}

/** A review read back from a meeting's record (a shared board's file): checked like anything else that arrives. */
export function cleanReview(raw: unknown): Review | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Record<string, unknown>
  const str = (v: unknown, max: number) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : undefined)
  const list = (v: unknown): Record<string, unknown>[] => (Array.isArray(v) ? v.filter((x): x is Record<string, unknown> => !!x && typeof x === 'object').slice(0, 2000) : [])
  const time = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.min(v, 1e9) : null)
  const kinds = new Set(Object.keys(OUTCOME_NAMES))
  const read = (given: unknown, max: number, deep: number): Idea[] => {
    const out: Idea[] = []
    for (const i of list(given)) {
      const at = time(i.at)
      const text = str(i.text, max)
      if (at === null || !text) continue
      const path = Array.isArray(i.path) ? i.path.map((p) => str(p, 80)).filter((p): p is string => !!p).slice(0, deep) : []
      const who = str(i.who, 60)
      out.push({ at, text, path: path.length ? path : ['Other'], weight: i.weight === 1 || i.weight === 3 ? i.weight : 2, ...(who ? { who } : {}) })
    }
    return out
  }
  const ideas = read(r.ideas, 300, IDEA_DEEP)
  const notes = read(r.notes, NOTE_MAX, NOTE_DEEP)
  const outcomes: Outcome[] = []
  for (const o of list(r.outcomes)) {
    const text = str(o.text, 300)
    if (!text || typeof o.kind !== 'string' || !kinds.has(o.kind)) continue
    const who = str(o.who, 60)
    const when = str(o.when, 40)
    outcomes.push({ kind: o.kind as OutcomeKind, text, ...(who ? { who } : {}), ...(when ? { when } : {}) })
  }
  const title = str(r.title, 80)
  const summary = str(r.summary, SUMMARY_MAX)
  return { ...(title ? { title } : {}), ...(summary ? { summary } : {}), ideas, ...(notes.length ? { notes } : {}), outcomes, renames: [], lineWho: [] }
}

/** "Voice 2" or the call as a whole: a voice not yet known by name. */
const unnamed = (who: string | undefined) => !who || unnamedVoice(who) || who.toLowerCase() === NOT_SURE.toLowerCase()

/**
 * The transcript's speakers, corrected by the review: voices it worked out ("Voice 2" is Sam) and
 * single lines whose speaker it could tell from what was around them. Returns the lines and the
 * names that changed (to change on the board too).
 *
 * A name is only taken when it was heard: said by someone in the meeting ("thanks, Sam", "I'm
 * Sam"), or someone's already. People in a meeting are called by name or say who they are, and a
 * name that's nowhere in what was said is one a model made up (a smaller one named two voices of
 * an hour's meeting "Eric" and "Rob", names nobody in it said).
 */
export function correctSpeakers<L extends { at: number; who?: string; text?: string }>(lines: readonly L[], r: Review): { lines: L[]; renames: { from: string; to: string }[] } {
  const said = new Set(lines.map((l) => l.who?.toLowerCase()).filter(Boolean))
  // Every word said, and every name already in use. (Where the lines come without their words, there's nothing to check against.)
  const words = lines.some((l) => l.text) ? new Set(lines.flatMap((l) => `${l.text ?? ''} ${l.who ?? ''}`.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [])) : null
  const heard = (name: string) => !words || (name.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).some((w) => w.length > 1 && words.has(w))
  const renames = r.renames.filter((x) => said.has(x.from.toLowerCase()) && x.from.toLowerCase() !== x.to.toLowerCase() && heard(x.to))
  const to = new Map(renames.map((x) => [x.from.toLowerCase(), x.to]))
  const out = lines.map((l) => {
    const who = l.who && to.get(l.who.toLowerCase())
    let next = who ? { ...l, who } : l
    if (unnamed(next.who)) {
      const fix = r.lineWho.find((x) => Math.abs(x.at - l.at) <= 1500 && heard(x.who))
      if (fix) next = { ...next, who: fix.who }
    }
    return next
  })
  return { lines: out, renames }
}

/** How much of a meeting's speaker timeline shows at first: the main points, or for a long meeting the important ones. */
export const firstDetail = (r: Review): Detail => (r.ideas.length > 80 ? 1 : 2)

/** A mind map opens with at most this many notes: more than that is a board that's slow to move around. */
export const MAP_MOST = 500

/**
 * How much of a meeting's mind map shows at first: all of its notes, the map being the notes, and
 * a long meeting's big. One with more than a map can open with (hours of a dense training)
 * starts a level down, or two: the rest is a pick of the frame's Map menu away.
 */
export const firstMapDetail = (r: Review): Detail => ([3, 2] as const).find((d) => mapNotes(r, d).length <= MAP_MOST) ?? 1
