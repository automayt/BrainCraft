/**
 * Meetings and their files: choosing a recording to take notes from, the record each meeting's
 * frame keeps (what was said, how the notes grew, and its review), reviewing a meeting against its
 * whole transcript in the background, the level of detail its views show, correcting a name once
 * for the whole meeting, and playing a meeting back.
 */

import type { Editor } from '../editor/Editor'
import { MAP_EXAMPLES, MEETING_MAP, MEETING_MAP_GROUPS, MEETING_REVIEW, REVIEW_EXAMPLES } from '../ai/assistant'
import { withBrief } from '../ai/brief'
import { askOnce } from '../ai/once'
import { clipped, saysTooLong } from '../ai/thread'
import { getFile } from '../model/files'
import { ALL_PICKS, type MeetingPicks, clock, howLong, joinFragments, transcriptText, unnamedVoice } from '../model/meeting'
import { voicesApi } from './voices/voicesApi'
import { type MeetingRecord, readRecord } from '../model/meetingReplay'
import { type Detail, DETAILS, type Idea, MAIN_MOST, type Review, cameBack, correctSpeakers, digestOf, fewNotes, firstDetail, firstMapDetail, mapApart, mapNotes, groupNotes, mainBranches, mergeParts, noReview, notesFrom, withoutSharedHead, parseReview, partsOf, peopleOf, renameInReview, reviewFrom, thinReview, unfinished, withoutExamples } from '../model/meetingReview'
import type { Id } from '../model/types'
import type { Workspace } from '../store/workspace'

/** Asks for a meeting's recording (audio, or a video of it); null when none was chosen. */
export function pickRecording(): Promise<File | null> {
  return new Promise((done) => {
    const input = document.createElement('input')
    input.type = 'file'
    input.accept = 'audio/*,video/*,.m4a,.mp3,.wav,.ogg,.webm,.mp4,.mov,.mkv'
    input.onchange = () => done(input.files?.[0] ?? null)
    input.oncancel = () => done(null)
    input.click()
  })
}

/** The file a meeting's frame keeps its record and replay in, if it has one on this board. */
export function replayFileOf(editor: Editor, frame: Id) {
  const item = editor.board.items.find((i) => i.id === frame)
  const id = item?.kind === 'frame' ? item.meeting?.replay : undefined
  const f = id ? getFile(editor.board, id) : undefined
  return f && !f.trashed ? f : null
}

/** Records already read, by file (a record's file never changes: a new one replaces it). */
const read = new Map<string, MeetingRecord>()

/** The record a meeting's frame keeps, read back; a sentence saying why not when it can't be. */
export async function recordOf(ws: Workspace, editor: Editor, frame: Id): Promise<MeetingRecord | string> {
  const f = replayFileOf(editor, frame)
  if (!f) return 'This meeting has no record'
  const known = read.get(f.id)
  if (known) return known
  const blob = await ws.fileBlob(f)
  if (!blob) return f.local ? 'This meeting’s record is only in the browser that took the notes' : 'Couldn’t fetch this meeting’s record'
  const record = readRecord(await blob.text())
  if (!record) return 'This meeting’s record can’t be read'
  read.set(f.id, record)
  return record
}

/** The record of a meeting's frame, when it has been read already (see `recordOf`). */
export function knownRecord(editor: Editor, frame: Id): MeetingRecord | null {
  const f = replayFileOf(editor, frame)
  return (f && read.get(f.id)) ?? null
}

/**
 * Carries on the meeting framed by `frame`: MeetingNotes starts again in it, the clock going on
 * from where it stopped. When it ends, what was said and noted is added to the same record and the
 * same frame, and the whole meeting is reviewed again.
 */
export async function continueMeeting(ws: Workspace, editor: Editor, frame: Id, flow: (on: boolean, o: { meeting: true; resume: { frame: Id; length: number } }) => void) {
  if (editor.readOnly) return editor.setStatus('This board is read-only')
  if (editor.reviewing.has(frame)) return editor.setStatus('This meeting is still being reviewed: carry it on once that’s done')
  const record = await recordOf(ws, editor, frame)
  if (typeof record === 'string') return editor.setStatus(record)
  flow(true, { meeting: true, resume: { frame, length: record.length } })
}

/** Keeps a meeting's record as a file with the board, linked from its frame (the one it replaces goes). */
export async function saveRecord(ws: Workspace, editor: Editor, frame: Id, record: MeetingRecord): Promise<boolean> {
  const old = replayFileOf(editor, frame)
  const id = await ws.keepMadeFile(`Meeting record: ${record.title}.json`, 'application/json', new Blob([JSON.stringify(record)], { type: 'application/json' }))
  if (!id) return false
  read.set(id, record)
  editor.setMeetingReplay(frame, id)
  if (old && old.id !== id) void ws.deleteFile(old.id)
  return true
}

/** Plays back the meeting framed by `frame`, from `at` ms in. */
export async function playMeeting(ws: Workspace, editor: Editor, frame: Id, at = 0) {
  const record = await recordOf(ws, editor, frame)
  if (typeof record === 'string') return editor.setStatus(record)
  if (!record.steps.length) return editor.setStatus('This meeting has nothing to play back')
  editor.startReplay(record, frame)
  if (at > 0) editor.replayTo(at)
}

/** The meeting's frame an object is in, if any (the innermost, when meetings sit inside one another). */
export function meetingFrameOf(editor: Editor, id: Id): Id | null {
  const i = editor.board.items.find((x) => x.id === id)
  if (!i) return null
  if (i.kind === 'frame' && i.meeting?.replay) return i.id
  const cx = i.x + i.w / 2
  const cy = i.y + i.h / 2
  const frames = editor.board.items.filter((f) => f.kind === 'frame' && f.meeting?.replay && cx >= f.x && cx <= f.x + f.w && cy >= f.y && cy <= f.y + f.h)
  frames.sort((a, z) => a.w * a.h - z.w * z.h)
  return frames[0]?.id ?? null
}

/**
 * The meeting at hand: the selected meeting's frame, the meeting the selection is in, or else the
 * one on the board whose record was written last. Null when the board has no meeting.
 */
export function meetingAtHand(editor: Editor): Id | null {
  const within = editor.single ? meetingFrameOf(editor, editor.single.id) : null
  if (within !== null) return within
  const frames = editor.board.items.filter((i) => i.kind === 'frame' && i.meeting?.replay)
  return frames.map((f) => ({ id: f.id, at: replayFileOf(editor, f.id)?.at ?? 0 })).sort((a, z) => z.at - a.at)[0]?.id ?? null
}

/** The transcript as the review reads it: when, who (as far as was known), what. `part`: only these of its lines. */
export function reviewText(r: MeetingRecord, part: MeetingRecord['lines'] = r.lines): string {
  const day = new Date(r.started).toISOString().slice(0, 10)
  const head = `[The meeting “${r.title}”, on ${day}, ${howLong(r.length)}. Those named in it: ${peopleOf(null, r.lines).join(', ') || 'nobody yet'}.]`
  const lines = joinFragments(part).map((l) => `[${clock(l.at)}] ${l.who ?? 'Not sure who'}: ${l.text}`)
  return `${head}\n\n${lines.join('\n')}`
}

/** A few things as words: "the overview", "the overview and the mind map", "the overview, the mind map and the transcript". */
const listed = (names: readonly string[]) => (names.length > 2 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names.join(' and '))

/**
 * What a finished review did, in words: what it made or made again, and what it left because
 * someone had changed it by hand. A review takes minutes and is waited for elsewhere, so this
 * stays on screen until it's closed (see Toast).
 */
export function reviewedLine(title: string, o: { did: readonly string[]; kept: readonly string[]; cut?: boolean; parts?: number; thin?: boolean; long?: boolean; map?: number; few?: boolean; shown?: { level: string; of: number } }): string {
  const made = o.did.length ? `: ${listed(o.did)} ${o.did.length > 1 ? 'are' : 'is'} made from it now` : o.kept.length ? '' : ': nothing in it needed changing'
  const left = o.kept.length ? `${made ? ';' : ':'} left ${listed(o.kept)} as you changed ${o.kept.length > 1 ? 'them' : 'it'}` : ''
  // An answer that still ran out of room may be missing the end of the meeting: said, not passed over.
  const short = o.cut ? '. The model’s answer ran out of room, so the end of the meeting may be missing' : ''
  // So is a model that wrote little about a long meeting, and what was done about it.
  const little = o.thin
    ? `. The model wrote little about a meeting this long${o.parts ? `, even going through it in ${o.parts} part${o.parts > 1 ? 's' : ''}` : ', and going through it in parts got no more'}: a more capable model would make more of it`
    : o.parts
      ? `. Gone through in ${o.parts} parts, because ${o.long ? 'the meeting is more than the model can read at once' : 'the model’s first answer left most of the meeting out'}`
      : ''
  // The mind map of a long meeting is written on its own; and said when that still came to little.
  const map = o.map
    ? `. Its mind map was written a part of the meeting at a time (${o.map} parts), so that all of a meeting this long is on it`
    : o.few && !o.thin
      ? '. The model wrote few notes for a meeting this long, so its mind map is small: a more capable model would make more of it'
      : ''
  // A map that shows less than all its notes says so, and where the rest is.
  const shown = o.shown ? `. The map shows ${o.shown.level.toLowerCase()} detail of its ${o.shown.of} notes: the frame’s Map menu shows more` : ''
  return `Reviewed “${title}”${made}${left}${short}${little}${map}${shown}`
}

/** How many of the subjects named so far a part of a meeting is told about. */
const SUBJECTS_TOLD = 12

/**
 * Goes through a long meeting in parts of about ten minutes, when the review of the whole of it
 * left most of it out (see thinReview): each part is reviewed on its own for its ideas and notes,
 * and told the subjects named so far, so that the parts put things under the same ones. The whole
 * review's title, outcomes and summary stand. A part that fails ends it, and what the parts before
 * it gave still counts; parts that give no more than the whole review had leave that as it was.
 *
 * `long`: the meeting is more than the model can read at once, so there is no review of the whole:
 * the parts give what the meeting came to as well.
 */
async function reviewInParts(ws: Workspace, editor: Editor, system: string, record: MeetingRecord, whole: Review, long = false): Promise<{ review: Review; parts: number }> {
  const chunks = partsOf(record.lines)
  if (chunks.length < 2) return { review: whole, parts: 0 }
  const points = (r: Review) => r.ideas.length + (r.notes?.length ?? 0)
  const subjects = new Set([...whole.ideas, ...(whole.notes ?? [])].map((i) => i.path[0]))
  const done: { review: Review; from: number; to: number }[] = []
  for (const [k, lines] of chunks.entries()) {
    editor.setStatus(`${long ? 'The meeting is more than the model can read at once' : 'The model’s review left most of the meeting out'}, so it’s being gone through in parts (${k + 1} of ${chunks.length})…`)
    const from = lines[0].at
    const to = lines[lines.length - 1].at
    const named = [...subjects].slice(0, SUBJECTS_TOLD)
    const note = `[This is part ${k + 1} of ${chunks.length} of the meeting: ${clock(from)} to ${clock(to)}. Write ${long ? 'Speakers, Outcomes, Ideas and Notes' : 'Speakers, Ideas and Notes'} for this part alone, in the form you were given, and leave ${long ? 'Title and Summary' : 'Title, Outcomes and Summary'} out.${named.length ? ` Subjects named so far: ${named.join('; ')}. Put things under these where they fit, and name another only for something new.` : ''}]`
    try {
      const said = await askOnce(ws.server, system, `${reviewText(record, lines)}\n\n${note}`, undefined, { use: 'review' })
      const review = parseReview(withoutExamples(said, REVIEW_EXAMPLES))
      for (const i of [...review.ideas, ...(review.notes ?? [])]) subjects.add(i.path[0])
      if (points(review)) done.push({ review, from, to })
    } catch {
      break
    }
  }
  const more = done.reduce((n, p) => n + points(p.review), 0) > points(whole)
  return more ? { review: mergeParts(whole, done), parts: done.length } : { review: whole, parts: 0 }
}

/** How many of the main matters so far a part of a meeting is told when its notes are written. */
const MATTERS_TOLD = 30

/**
 * The mind map of a long meeting, written on its own: when a review's notes are few for the
 * meeting's length (see fewNotes), the meeting is gone through in parts of about ten minutes for
 * its notes alone, by instructions that are only about the map (MEETING_MAP): a note for each
 * thing worth knowing, on a branch as deep as the talk went. Each part reads the transcript as
 * the review corrected it and is told the main matters so far, so that the parts build one map. More
 * main branches than can be taken in are then put under a few main matters, in one more answer.
 *
 * Who said what when, what the meeting came to and its summary stand as the review has them. A
 * part that fails ends it, and what the parts before it gave still counts; parts that give no
 * more notes than the review had leave it as it was.
 */
async function writeMap(ws: Workspace, editor: Editor, given: MeetingRecord, review: Review): Promise<{ review: Review; parts: number }> {
  const record = { ...given, lines: correctSpeakers(given.lines, review).lines }
  const chunks = partsOf(record.lines)
  const system = withBrief(MEETING_MAP, editor.board.brief)
  const had = review.notes ?? []
  let notes: Idea[] = []
  let parts = 0
  for (const [k, lines] of chunks.entries()) {
    editor.setStatus(`Writing the meeting’s mind map a part at a time, so that all of a meeting this long is on it (${k + 1} of ${chunks.length})…`)
    const from = lines[0].at
    const to = lines[lines.length - 1].at
    // Only the main matters: told every branch so far, a smaller model files what's new under
    // whichever of them it saw most of.
    const matters = mainBranches([...had, ...notes]).map((m) => m.name)
    const note = `[This is part ${k + 1} of ${chunks.length} of the meeting: ${clock(from)} to ${clock(to)}.${matters.length ? ` The main matters so far: ${matters.slice(-MATTERS_TOLD).join('; ')}.` : ''}]`
    try {
      const said = await askOnce(ws.server, system, `${reviewText(record, lines)}\n\n${note}`, undefined, { use: 'review' })
      const got = notesFrom(withoutExamples(said, MAP_EXAMPLES), { from, to })
      if (got.length) {
        notes.push(...got)
        parts++
      }
    } catch {
      break
    }
  }
  if (notes.length <= had.length) return { review, parts: 0 }
  notes = [...withoutSharedHead(notes)]
  const tops = mainBranches(notes)
  if (tops.length > MAIN_MOST) {
    editor.setStatus('Putting the mind map’s branches in order…')
    const said = await askOnce(ws.server, MEETING_MAP_GROUPS, tops.map((t) => `- ${t.name} (${t.notes})`).join('\n'), undefined, { use: 'review' }).catch(() => '')
    notes = [...groupNotes(notes, said)]
  }
  return { review: { ...review, notes }, parts }
}

/**
 * A meeting more than the model can read at once: gone through in parts, and then the whole is
 * given its title and summary from what the parts came to (far shorter than what was said). Null
 * when the parts gave nothing. A closing answer that fails leaves the title and the summary out.
 */
async function reviewLong(ws: Workspace, editor: Editor, system: string, record: MeetingRecord): Promise<{ review: Review; parts: number } | null> {
  const parts = await reviewInParts(ws, editor, system, record, noReview(), true)
  if (!parts.parts) return null
  editor.setStatus('Putting the parts of the meeting together…')
  const asked = `${reviewText(record, [])}[The meeting is more than can be read at once, so it was gone through in ${parts.parts} parts. What follows is what the parts came to, in order, in place of what was said.]\n\n${clipped(digestOf(parts.review), 80_000)}\n\n[Write Title and Summary for the whole meeting from this, in the form you were given, and leave Speakers, Outcomes, Ideas and Notes out.]`
  const closing = await reviewFrom(() => askOnce(ws.server, system, asked, undefined, { use: 'review' }), REVIEW_EXAMPLES).catch(() => null)
  const { title, summary } = closing?.review ?? {}
  return { review: { ...parts.review, ...(title ? { title } : {}), ...(summary ? { summary } : {}) }, parts: parts.parts }
}

/**
 * What was changed by hand during a meeting whose first review didn't come off, by frame: the
 * review that does come off still leaves those alone.
 */
const touchedThen = new Map<Id, ReadonlySet<Id>>()

/**
 * Reviews a meeting against its whole transcript, in the background: the assistant writes the
 * meeting down once (who really spoke, the complete ideas, what it came to), names are corrected
 * everywhere, and the frame's views are made or updated from it, leaving alone anything changed
 * by hand. `arrange`: the first review lays the frame out afresh; a frame that has never been
 * reviewed (its first review failed) is laid out by the one that works, whoever asked for it.
 *
 * However it ends, it says so in words that stay until they're closed: what it made, or why it
 * made nothing. An answer with nothing in it is asked for once more first.
 */
export async function reviewMeeting(ws: Workspace, editor: Editor, frame: Id, o: { record?: MeetingRecord; picks?: MeetingPicks; touched?: ReadonlySet<Id>; arrange?: boolean } = {}) {
  if (editor.reviewing.has(frame) || editor.readOnly) return
  const got = o.record ?? (await recordOf(ws, editor, frame))
  if (typeof got === 'string') return editor.setStatus(got)
  if (!got.lines.length) return editor.setStatus('Nothing was said in this meeting to review')
  editor.setReviewing(frame, true)
  editor.setStatus('Reviewing the meeting against its whole transcript…')
  if (o.touched) touchedThen.set(frame, o.touched)
  try {
    // The board's brief says what the meeting was about, so the record keeps to it as the notes did.
    // Asked of what's chosen for reviews (the assistant's own, unless another was picked): it's read once and waited for.
    let cut = false
    const system = withBrief(MEETING_REVIEW, editor.board.brief)
    const asked = reviewText(got)
    const first = await reviewFrom(() => {
      cut = false
      return askOnce(ws.server, system, asked, undefined, { use: 'review', cut: () => (cut = true) })
    }, REVIEW_EXAMPLES).catch((err: unknown) => {
      // The model's server says the whole transcript is more than the model can take.
      if (saysTooLong(err)) return null
      throw err
    })
    if (first && !first.review) return editor.setStatus(`Couldn’t review the meeting: asked twice, and ${cameBack(first.said)}. Its notes are as they were`)
    // A review that leaves most of a long meeting out (a smaller model stops after a handful of
    // points, or part way): the meeting is gone through in parts as well. One that couldn't be
    // read at once is gone through in parts instead.
    const whole = !first?.review ? await reviewLong(ws, editor, system, got) : thinReview(first.review, got.lines) ? await reviewInParts(ws, editor, system, got, first.review) : { review: first.review, parts: 0 }
    if (!whole) return editor.setStatus('Couldn’t review the meeting: it’s more than the model can read at once, and going through it in parts gave nothing. Its notes are as they were')
    // A long meeting, or one whose notes are few for its length: its mind map is made from the
    // notes, so they are written on their own, a part at a time. Everything else in the review stands.
    const mapped = mapApart(whole.review, got.lines) ? await writeMap(ws, editor, got, whole.review) : { review: whole.review, parts: 0 }
    const review = mapped.review
    // Who spoke, corrected once for everything.
    const fixed = correctSpeakers(got.lines, review)
    for (const r of fixed.renames) editor.renameInMeeting(frame, r.from, r.to)
    const lines = fixed.lines
    const title = review.title ?? got.title
    const picks = { ...ALL_PICKS, ...got.picks, ...o.picks }
    const at = editor.board.items.find((i) => i.id === frame)
    const detail = at?.meeting?.detail ?? firstDetail(review)
    // The mind map shows all its notes unless another level was picked for it: a long meeting's
    // timeline starts with what matters most, and its map is the whole of the notes.
    const mapDetail = at?.meeting?.mapDetail ?? firstMapDetail(review)
    // Never reviewed yet (a frame's level of detail is set by its first review): this is the first.
    const never = at?.meeting?.detail === undefined
    const out = editor.polishMeeting({
      frame,
      title,
      review,
      detail,
      mapDetail,
      picks,
      length: got.length,
      howLong: howLong(got.length),
      lines,
      people: peopleOf(review, lines),
      transcript: transcriptText({ lines: joinFragments(lines) }),
      touched: o.touched ?? (never ? touchedThen.get(frame) : undefined),
      arrange: !!o.arrange || never,
    })
    if (out === null) return editor.setStatus('Couldn’t use the meeting’s review: its frame is gone')
    touchedThen.delete(frame)
    await saveRecord(ws, editor, frame, { ...got, v: 2, title, lines, review, picks })
    editor.setStatus(reviewedLine(title, { ...out, cut, parts: whole.parts, thin: thinReview(review, got.lines), long: !first, map: mapped.parts, few: fewNotes(review, got.lines), shown: mapDetail < 3 && mapNotes(review, mapDetail).length < (review.notes?.length ?? 0) ? { level: DETAILS.find((d) => d.level === mapDetail)?.name ?? '', of: review.notes!.length } : undefined }))
  } catch (err) {
    editor.setStatus(`Couldn’t review the meeting (${(err as Error).message}); its notes are as they were`)
  } finally {
    editor.setReviewing(frame, false)
  }
}

/** How much a meeting's mind map shows: the level picked for it, or the timeline's on a frame from before it had one of its own. */
export const mapDetailOf = (frame: { meeting?: { detail?: Detail; mapDetail?: Detail } } | undefined): Detail | undefined => frame?.meeting?.mapDetail ?? frame?.meeting?.detail

/** Shows a meeting's mind map or its speaker timeline at another level of detail (the transcript keeps every word). */
export async function showDetail(ws: Workspace, editor: Editor, frame: Id, detail: Detail, view: 'map' | 'timeline') {
  const record = await recordOf(ws, editor, frame)
  if (typeof record === 'string') return editor.setStatus(record)
  if (!record.review) return editor.setStatus('Review this meeting first: its views are made from the review')
  const at = editor.board.items.find((i) => i.id === frame)
  const kept = editor.polishMeeting({
    frame,
    title: at?.text || record.title,
    review: record.review,
    detail: view === 'timeline' ? detail : (at?.meeting?.detail ?? detail),
    mapDetail: view === 'map' ? detail : mapDetailOf(at),
    picks: { ...ALL_PICKS, ...record.picks },
    length: record.length,
    howLong: howLong(record.length),
    lines: record.lines,
    people: peopleOf(record.review, record.lines),
    arrange: false,
    only: [view],
  })?.kept ?? null
  const name = DETAILS.find((d) => d.level === detail)?.name ?? ''
  if (kept !== null) editor.setStatus(kept.length ? `Left ${kept.join(' and ')} as you changed it` : `${view === 'map' ? 'The mind map' : 'The speaker timeline'} shows ${name.toLowerCase()} detail`)
}

/** Everyone who spoke in a meeting, as its record has them. */
export async function meetingPeople(ws: Workspace, editor: Editor, frame: Id): Promise<string[] | string> {
  const record = await recordOf(ws, editor, frame)
  if (typeof record === 'string') return record
  return peopleIn(record).map((p) => p.name)
}

/** Someone who spoke in a meeting: how much they said, and something they said to know them by. */
export interface MeetingPerson {
  name: string
  /** How many things they said. */
  lines: number
  /** One of them: long enough to tell who's talking, short enough to read at a glance. */
  said?: string
}

/** Everyone who spoke in a meeting, in the order they were first heard. */
export function peopleIn(record: Pick<MeetingRecord, 'lines' | 'review'>): MeetingPerson[] {
  const all = new Map<string, MeetingPerson & { words: number }>()
  for (const l of record.lines) {
    if (!l.who) continue
    const p = all.get(l.who) ?? { name: l.who, lines: 0, words: 0 }
    p.lines++
    // The first thing of a sentence's length they said clearly says most of who they are.
    const words = l.unclear ? 0 : l.text.trim().split(/\s+/).length
    if (p.words < 8 && words > p.words) {
      p.words = words
      p.said = l.text.trim().length > 160 ? `${l.text.trim().slice(0, 157).trimEnd()}…` : l.text.trim()
    }
    all.set(l.who, p)
  }
  for (const i of record.review?.ideas ?? []) if (i.who && !all.has(i.who)) all.set(i.who, { name: i.who, lines: 0, words: 0 })
  return [...all.values()].map(({ name, lines, said }) => ({ name, lines, ...(said ? { said } : {}) }))
}

/**
 * The meeting on this board that the server knows by `meeting` (its short name for a conversation)
 * and that has someone called `person` in it: its frame, or null.
 */
export async function meetingWith(ws: Workspace, editor: Editor, meeting: string, person: string): Promise<Id | null> {
  for (const f of editor.board.items) {
    if (f.kind !== 'frame' || !f.meeting?.replay) continue
    const record = await recordOf(ws, editor, f.id).catch(() => null)
    if (!record || typeof record === 'string' || !record.heard?.includes(meeting)) continue
    if (peopleIn(record).some((p) => p.name.toLowerCase() === person.trim().toLowerCase())) return f.id
  }
  return null
}

/** The server's short names for every meeting on the board whose voices it told apart. */
export async function boardMeetings(ws: Workspace, editor: Editor): Promise<string[]> {
  const frames = editor.board.items.filter((i) => i.kind === 'frame' && i.meeting?.replay)
  const records = await Promise.all(frames.map((f) => recordOf(ws, editor, f.id).catch(() => null)))
  return [...new Set(records.flatMap((r) => (r && typeof r !== 'string' ? (r.heard ?? []) : [])))]
}

/**
 * One correction for a whole meeting: a person's name changed on everything in its frame, in its
 * record (transcript and review), and in the voices the server remembers. A name someone else in
 * the meeting already has makes the two one person (one person heard as two voices): everything
 * either said is theirs, and the speaker timeline and mind map are made again with one of them.
 *
 * `unnamed`: the person is one of the meeting's voices the server keeps without a name (what it
 * knows them by): named now, their voice is that person's from then on, in every meeting.
 * `local`: the server knows already (it's where the name came from), so only the board is put right.
 */
export async function renamePerson(ws: Workspace, editor: Editor, frame: Id, from: string, to: string, o: { password?: string; unnamed?: string; local?: boolean } = {}) {
  const name = to.replace(/[[\]\n]+/g, ' ').trim().slice(0, 40)
  if (!name || name === from) return
  editor.renameInMeeting(frame, from, name)
  const record = await recordOf(ws, editor, frame)
  let joined = false
  if (typeof record !== 'string') {
    const same = (w?: string) => (w && w.toLowerCase() === from.toLowerCase() ? name : w)
    // Someone else in the meeting has that name already: the two are one person.
    joined = from.toLowerCase() !== name.toLowerCase() && [...record.lines.map((l) => l.who), ...(record.review?.ideas ?? []).map((i) => i.who)].some((w) => w?.toLowerCase() === name.toLowerCase())
    const lines = record.lines.map((l) => (same(l.who) !== l.who ? { ...l, who: same(l.who) } : l))
    const review = record.review ? renameInReview(record.review, from, name) : undefined
    await saveRecord(ws, editor, frame, { ...record, v: 2, lines, ...(review ? { review } : {}) })
    // One row for them on the speaker timeline, not two with the same name (views changed by hand stay as they are).
    if (joined && review) {
      const at = editor.board.items.find((i) => i.id === frame)
      editor.polishMeeting({
        frame,
        title: at?.text || record.title,
        review,
        detail: at?.meeting?.detail ?? firstDetail(review),
        mapDetail: mapDetailOf(at),
        picks: { ...ALL_PICKS, ...record.picks },
        length: record.length,
        howLong: howLong(record.length),
        lines,
        people: peopleOf(review, lines),
        arrange: false,
        only: ['map', 'timeline'],
      })
    }
  }
  if (ws.server && !o.local && !unnamedVoice(name)) {
    const voices = voicesApi(ws.server, o.password)
    // A voice the server kept without a name is that person's from now on; one it remembers by the
    // old name is known by the new one. (Never both: kept without a name, it isn't the one remembered.)
    if (o.unnamed) await voices.nameUnnamed(o.unnamed, name).catch(() => {})
    else if (!unnamedVoice(from)) await voices.rename(from, name).catch(() => {})
  }
  editor.setStatus(joined ? `“${from}” and “${name}” are one person everywhere in this meeting` : `“${from}” is “${name}” everywhere in this meeting`)
}

/** What's left from the last meeting on this board, for the next one's agenda. */
export async function carryOver(ws: Workspace, editor: Editor): Promise<{ title: string; items: string[] } | null> {
  const frames = editor.board.items.filter((i) => i.kind === 'frame' && i.meeting?.replay)
  const latest = frames
    .map((f) => ({ f, file: replayFileOf(editor, f.id) }))
    .filter((x) => x.file)
    .sort((a, z) => z.file!.at - a.file!.at)[0]
  if (!latest) return null
  const record = await recordOf(ws, editor, latest.f.id)
  if (typeof record === 'string' || !record.review) return null
  const items = unfinished(record.review.outcomes)
  return items.length ? { title: latest.f.text || record.title, items: items.slice(0, 12) } : null
}
