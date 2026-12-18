/**
 * The in-app AI assistant: a chat with a model about the open board (Claude, a model on an
 * OpenAI-compatible server such as vLLM, or a command-line agent on the BrainCraft server; see
 * backends.ts).
 *
 * The model reads the board through the same tools the MCP server offers (read_board, get_object,
 * find). It never changes the board directly: it calls `propose_changes`, which checks the
 * operations against the current board and turns them into a preview the person applies or
 * discards. Applied proposals land in an AI history where each one can be undone on its own.
 */

import Anthropic from '@anthropic-ai/sdk'
import { OpError, type Op, applyOps, maskedIds } from '../api/ops'
import type { Person } from '../model/timeTracking'
import { OPS_GUIDE, TOOL_DEFS, type ToolHost, runTool } from '../api/tools'
import { BUDGET, SUMMARY_SYSTEM, clipped, dropStale, fit, saysTooLong, sizeOf, summaryCut, superseded, transcript, withSummary } from './thread'
import { withBrief } from './brief'
import { problemsWith } from './check'
import { type Patch, diff } from '../collab/patch'
import { type Measure, layoutAll } from '../model/mindmap'
import type { Rect } from '../model/geom'
import { boardText } from './boardText'
import { maskFor } from '../model/brainstorm'
import type { BoardRef } from '../model/notes'
import { referenceContext } from './references'
import type { Board, Id, Kind } from '../model/types'
import { uid } from '../model/uid'
import { blankBoard, isWiki, pageText } from '../model/wiki'
import { AnthropicBackend, type Backend, BackendError, CommandBackend, INVALID_TOOL, OpenAiBackend } from './backends'

export const AI_MODELS = [
  { id: 'claude-opus-5-5', label: 'Claude Opus 5.5', hint: 'Most capable (default)' },
  { id: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5', hint: 'Faster, lower cost' },
  { id: 'claude-haiku-5-5', label: 'Claude Haiku 5.5', hint: 'Fastest, lowest cost' },
] as const

export type AiModel = (typeof AI_MODELS)[number]['id']
export const DEFAULT_MODEL: AiModel = 'claude-opus-5-5'

/**
 * How the app reaches a model:
 * - `server`: Claude through the BrainCraft server (its Anthropic key);
 * - `key`: Claude with the person's own Anthropic key;
 * - `openai`: an OpenAI-compatible server (vLLM…), straight from this browser or through the BrainCraft server;
 * - `command`: a command-line agent the BrainCraft server runs (claude -p, codex exec…).
 */
export type AiConnection =
  | { kind: 'server'; base: string; password?: string }
  | { kind: 'key'; apiKey: string }
  | { kind: 'openai'; base: string; apiKey?: string; password?: string; model: string; textTools: boolean; label: string }
  | { kind: 'command'; base: string; password?: string; agent?: string; label: string }

const serverUrl = (base: string, path: string) => new URL(path, base.endsWith('/') ? base : `${base}/`).href

export function makeClient(c: { kind: 'server'; base: string; password?: string } | { kind: 'key'; apiKey: string }): Anthropic {
  if (c.kind === 'key') return new Anthropic({ apiKey: c.apiKey, dangerouslyAllowBrowser: true })
  // The server adds the real key; this placeholder never leaves for Anthropic.
  return new Anthropic({
    apiKey: 'braincraft-server',
    baseURL: serverUrl(c.base, 'api/ai'),
    dangerouslyAllowBrowser: true,
    ...(c.password ? { defaultHeaders: { 'x-braincraft-ai-password': c.password } } : {}),
  })
}

/** The backend for a connection (with the Claude model to use, for the Anthropic ones). */
export function makeBackend(c: AiConnection, model: AiModel = DEFAULT_MODEL): Backend {
  if (c.kind === 'openai') {
    const headers: Record<string, string> = c.password ? { 'x-braincraft-ai-password': c.password } : {}
    return new OpenAiBackend({ base: c.base, apiKey: c.apiKey, headers, model: c.model, textTools: c.textTools, label: c.label })
  }
  if (c.kind === 'command') return new CommandBackend({ base: c.base, password: c.password, agent: c.agent, label: c.label })
  return new AnthropicBackend(makeClient(c), model, AI_MODELS.find((m) => m.id === model)?.label ?? model)
}

export interface Proposal {
  id: string
  summary: string
  ops: Op[]
  /** The changes it makes to the board as it was when proposed. */
  patches: Patch[]
  /** The objects and lines it adds, by the ids they were given: taken by something else by the time it's applied, they get new ones. */
  made?: Id[]
  /** Each changed page's words when proposed, so typing done since is merged in rather than lost. */
  bases?: Record<string, string>
  counts: { added: number; changed: number; removed: number }
  status: 'pending' | 'applied' | 'discarded'
  /** Changes to another board or wiki, or a new one, instead of the open board. */
  target?: Elsewhere
  /** Once applied elsewhere: the board's id in this browser, to open it. */
  opened?: string
}

/** Another board or wiki (by its link key), or a new one to make. */
export interface ElsewhereTarget {
  /** An existing board or wiki, by its link key. */
  board?: string
  /** Or a new one. */
  create?: { kind: 'wiki' | 'board'; title: string }
}
export type Elsewhere = ElsewhereTarget & { title: string; kind: 'wiki' | 'board' }


/** A picture sent with a message (a sketch or photo from the board). */
export interface AiImage {
  mediaType: 'image/png' | 'image/jpeg'
  /** Base64, without the data: prefix. */
  data: string
}

/** What the assistant needs from the app. */
export interface AssistantHost {
  board(): Board
  measure: Measure
  selection(): Id[]
  /** The part of the board on screen. */
  view?(): Rect
  /** The board as the person may see it (other people's hidden brainstorm notes blank), for reading. */
  readable?(): Board
  /** This person's other boards and wikis, to read when a message links one or the model asks. */
  others?(): Others
  /** A file's words (Markdown), for read_file; null when they can't be had from here. */
  fileText?(id: string): Promise<string | null>
  /** The person asking, for timers and time logged with no "who". */
  who?(): Person
}

export interface Others {
  boards: readonly BoardRef[]
  /** The keys links to the open board use. */
  selfKeys: readonly string[]
  read(key: string): Promise<Board | null>
  /** This person's name (their own hidden brainstorm notes stay readable). */
  me: string
  /** The key other boards' links use for the open one (for links back to it). */
  link?: string | null
}

export interface Callbacks {
  /** Streamed answer text. */
  text(delta: string): void
  /** What it's doing ("Reading the board…"), or null when idle. */
  status(s: string | null): void
  proposal(p: Proposal): void
  /**
   * Talking live: applies a change to the open board at once (it goes in the AI history, to undo);
   * true when it was. Without it, changes are previews to apply or discard.
   */
  apply?(p: Proposal): boolean
}

/** What a live turn tells the model, besides what was said. */
const LIVE_NOTE = `[Live: the person is talking to you while looking at the board, and this is what they just said. Shape the board as they talk, quickly. First say in a few words what you're doing (it appears on their screen as you write it, e.g. "Mind map of the launch, three branches."), then call propose_changes once with everything for this turn; it's applied at once (they can undo it), and that ends your turn, so write nothing after it. Build on what is already there, especially what you made earlier in this conversation: extend, reword, regroup, replace or remove parts of it rather than starting again or adding a copy. Choose the form from what they describe and switch it when they ask: a mind map for ideas around a topic, a flowchart for steps and decisions, sticky notes for a loose list, a table or Kanban board for a plan, a timeline for dates. Build it BrainCraft's way: start a mind map with createMindMap even if it's only the topic so far, then grow it with addIdeas under the idea they name ("add X and Y off Z" is two new ideas under Z, never more words in Z); grow a flowchart with addSteps; change a Kanban board, table or timeline with setKanban, setTable or setTimeline. When they correct themselves ("actually, replace X with Y"), change what you made: rename it with update, or delete it and add the right one. When they are only thinking aloud and there is nothing to add yet, just say a few words and change nothing. Several people may be talking, as in a meeting: then each line starts with who said it, like "[Sam] we should move it to May". Show on the board who each idea came from: give it "who" in addIdeas or createMindMap ({"text", "who": ["Sam"]}), or set assignees with update on an idea already there. Go only by the name at the start of the line, never by guessing from the words, and keep each person's ideas theirs. A line like "[Voice 2 is Sam]" names a voice: use the name from then on, and change that voice to the name on what you made.]`

/** Who said what, as the lines of a meeting show it. */
const WHO_NOTE = `Each line may start with who said it, like "[Sam] we should move it to May", or "[Not sure who]" when that isn't known. When the meeting is on a call, "[The call]" is the people at the other end, heard as one when their voices can't be told apart, and "[Someone on the call]" is one of them, not known which: never the person whose name is on the other lines. Show on the board who each point came from: give it "who" in addIdeas or createMindMap ({"text", "who": ["Sam"]}), or set assignees with update on an idea already there, and put the name in the Who column of the table. Go by the name at the start of the line, and keep each person's points theirs; put no name on the points of a "[Not sure who]", "[Someone on the call]" or "[The call]" line. A line like "[Voice 2 is Sam]" names a voice: use the name from then on, and change that voice to the name on what you made. A line like "[“…” was said by Sam.]" says who said an earlier line that came without a name, or as "[Not sure who]": put Sam's name on what you noted from it. A line like "[Said on the call, not by Sam: “…”]" corrects an earlier one: those words came from the call, so take Sam's name off anything you noted from them. When the lines have no names, put no names on anything.
Work out who the voices are from what's said, as a person taking notes would: when it's clear who a voice is (someone says "thanks, Sam" and Voice 2 answers, someone introduces themselves, someone is asked by name and replies), end your few words with a line of its own, "Who: Voice 2 = Sam". The same when someone tells you who a voice is ("robot, the other person is Sam", "that was Brian, not Sam"), and for the call when it's one person: "Who: The call = Sam". Only when it's clear, never a guess; it names the voice from then on.`

/** MeetingNotes: what was just said in a meeting the person is in, for the assistant to take notes on. */
export const MEETING_NOTE = `[MeetingNotes: the person is in a meeting and you are taking the notes on this board. What's below was just said by the people in the meeting, to each other, not to you: never answer them or ask them anything. First say in a few words what you noted (it appears on their screen, e.g. "Noted the venue options; started the timeline."), then call propose_changes once with everything for this stretch; it's applied at once, and that ends your turn, so write nothing after it.
Take the notes a good note-taker would: what the talk amounts to, not what was said. Listen for the point being made and write that, in plain words of your own, as a complete thought someone who wasn't there would understand: the claim with its reason or what follows from it ("May 12 can't work: legal isn't done until May 5 and invitations take two more weeks"), a number with what it means ("The Mill is 2,000 over the 6,000 venue budget", not "The Mill quoted eight thousand"), where a discussion has got to ("Venue still open: Sam wants The Mill for its 200 seats, Brian wants to stay inside the budget"). Remarks that build one thought are one note. A question and its answer are one note, written as the answer. A back-and-forth is one note saying each side's position and where it was left. Never a note for each remark, and never someone's sentence with the filler taken out.
The notes say how things stand now, so before adding anything, look at what you've already noted. Most of what's said adds to, sharpens, settles or overturns something that's there: then change that note (update its words; moveIdea when it belongs elsewhere) rather than putting another beside it. When the meeting changes its mind, rewrite the note to say what stands and why it changed ("Launch moved from May 12 to June 2: …"), and reword or delete whatever that made untrue, in the mind map and in the table, so nothing is left saying what's no longer so. Add a note only for a new thought, and none at all when nothing was concluded in this stretch.
Keep what a reader will need later: every decision, action, open question and risk, with the facts, numbers, names and dates it rests on inside the note it belongs to. Leave out how people got there, acknowledgements and filler ("yeah", "right", "okay, so", "can you hear me"), half-finished sentences, and words marked [unclear: …]: when a thought isn't finished or wasn't clear, wait until it is.
Shape the notes as the meeting goes, and keep shaping them:
- The notes themselves are a mind map: createMindMap with the meeting's subject in the middle (rename it with update as the subject becomes clear), a branch for each main concept discussed, topics within those, and the points under their topic, grouped by meaning, not by when they were said. It's as deep as the subject goes: something gone into at length is divided further (its parts, then the parts of those, the steps of doing it), and something small isn't, so its branches differ in depth. Grow it with addIdeas; change a point's words with update as more is said about it; move points with moveIdea, and rename or regroup branches as the concepts become clear. Keep it easy to scan: when an idea has more than about seven points under it, group them under new topics (moveIdea).
- Draw what people describe as soon as there is enough to draw, and refine it as they go on: the steps of a process or a decision as a flowchart (createFlowchart, then addSteps or setFlowchart); who or what sends what to whom, such as systems, teams, requests and replies, as a sequence diagram (createSequence, then setSequence); dates, deadlines, phases or a schedule as a timeline (createTimeline, then setTimeline), and who is on what for how many hours (people's time, how loaded they are, a budget of hours) as a timeline with a lane for each person and hours on its entries; options being compared as a table.
- Decisions, proposals, action items, blockers and open questions go in one table titled "Decisions and actions" with the columns Type, What, Who, When: Type is Decision only for what was agreed, Proposal for what was put forward but not agreed, Action, Blocker or Question. Make it with createTable when the first one comes up, then change it with setTable, giving every row each time. It says what stands: a decision that's overturned gives way to the one that replaces it (which says what it replaced), and a question that's been answered, or a proposal that's been agreed or dropped, is changed to what became of it or taken out. An action's Who is the person who took it on; leave it empty when nobody did.
- If there's a table titled "Agenda", it's what the meeting set out to cover: once an item on it has been talked about, put ✓ in its Covered cell (setTable, giving every row).
- A table titled "Ideas to bring up", with the columns Idea, Why and Raised, lists follow-ups worth raising in this meeting that nobody has raised yet. Add an idea when what's said calls for one: a question left hanging, an owner or a date nobody named, a risk or a dependency that follows from what was agreed, something already on the board that bears on it. Each is a full thought in a few plain words, with why it matters in Why, and only what's worth the meeting's time: at most two new ones a turn, and none when nothing calls for one. Make the table with createTable the first time, then change it with setTable, giving every row. Once an idea has been talked about, put ✓ in its Raised cell. Never take a row out of it or clear a tick: what isn't raised is kept for the next meeting, and the list may already hold ideas from earlier ones.
Someone may speak to you directly, by calling you (robot, assistant, BrainCraft or the like) or by telling the notes what to do: "note that…", "action item for Sam: …", "strike that", "park this", "make that a timeline". Then do what they ask on the board: "strike that" takes back what you noted from what was said just before it, and "park this" puts it under a branch called "Parked". Still answer only with your few words.
Leave alone what was on the board before the meeting (the "Ideas to bring up" table aside: it's kept from meeting to meeting), anything locked, and anything someone has changed by hand: build on it, don't change it. Don't put a frame around it all: that's done when the meeting ends. Leave out "at", so what you make is placed beside the rest. ` + WHO_NOTE + `]`

/** A meeting that carried on from earlier, in the frame its notes are in: where the notes go on. */
export const carriedOn = (frame: string) =>
  `[This meeting is carrying on from earlier. Its notes so far are in the frame “${frame.replace(/[\n“”]+/g, ' ').slice(0, 80)}”, and they are yours to go on with: add to the mind map there (addIdeas) and to its "Decisions and actions" table (setTable, giving every row, those already there as they are) rather than starting new ones, and draw anything new beside them. Its overview, speaker timeline, Actions board and transcript are made again from the whole meeting when it ends: leave them as they are.]`

/**
 * Before a meeting: an agenda from what matters most on the board, starting with what's left from
 * the last one, and the ideas worth bringing up beside it.
 */
export const MEETING_AGENDA = `[MeetingNotes: a meeting is starting, and you'll take its notes on this board. First suggest an agenda: the things on this board most worth the meeting's time, by your own estimate of their priority (open questions, undecided or waiting items, work stuck or in progress, things due soon or overdue, risks, what has the most votes), the most important first, at most 6. When there's something left from the last meeting (below), the agenda starts with the most important of it, saying "Left from last time" in Why now. Make it a table titled "Agenda" with the columns Item, Why now and Covered (Covered left empty), and leave out "at" so it's placed beside the rest. Then think of what else is worth bringing up at this meeting that isn't an agenda item: a follow-up to something on the board, a question nobody has answered, something that bears on an agenda item. When there are some, list them, the most useful first and at most 5, in a table titled "Ideas to bring up" with the columns Idea, Why and Raised (Raised left empty). When the board already has a table with that title, it holds the ideas not raised at earlier meetings: make no second one, and add only what's new to it with setTable, giving every row, those already there as they are. Say in a few words what comes first, then call propose_changes once, and write nothing after it. When nothing on the board is worth an agenda, make nothing and say so in a few words.]`

/**
 * After a meeting: the whole transcript, read once, written down as one consolidated record that
 * every view of the meeting is made from (see model/meetingReview.ts for the form it's read in).
 * Each section has one job: Ideas are who raised what and when (the speaker timeline), Notes are
 * how things stood at the end, by subject (the mind map), and the Summary is the few sentences on top.
 */
/**
 * The form a review is written in. It shows the shape of each line with slots in angle brackets
 * and nothing that could pass for something said: a form with a made-up idea and note in it had a
 * smaller model write those down as the meeting's own (an hour about something else came back
 * with a venue found and a launch moved, as a decision and in its summary).
 */
const REVIEW_FORM = `Title: <a few words saying what the meeting was about>
Speakers:
- Voice 2 = <their name>
- 12:30 = <who said that line>
Outcomes:
- Update: <what someone reported> | <who>
- Decision: <what was agreed>
- Proposal: <what was put forward but not agreed> | <who proposed it>
- Action: <what is to be done> | <who took it on> | <when it's due>
- Blocker: <what is in the way> | <who raised it>
- Question: <what is still open> | <who asked>
Ideas:
- <time> | <who> | <subject> > <topic> | <1, 2 or 3> | <the point they made, as a whole sentence>
Notes:
- <time> | <who> | <subject> > <topic> | <1, 2 or 3> | <where it ended up and why, in a sentence or two>
Summary:
<three to six sentences making sense of the meeting for someone who wasn't there>`

/** The form's lines that have slots: one written back with a slot still in it was copied, and is taken out (see withoutExamples). */
export const REVIEW_EXAMPLES: readonly string[] = REVIEW_FORM.split('\n').filter((l) => l.includes('<'))

export const MEETING_REVIEW = `You review the transcript of a meeting that has just ended and write the meeting down once, consolidated, for the notes. Write exactly the form below and nothing else: no introduction, no remarks after. Each <…> stands for what you write in its place, and each list has as many lines as the meeting calls for: often many, sometimes none.

${REVIEW_FORM}

Speakers: the transcript's lines start with who said them, as far as was known when they were heard: a name, a numbered voice ("Voice 2"), or "Not sure who". Work out who they really were from the conversation, as a careful note-taker would: someone is addressed by name and that voice answers, someone introduces themselves, someone refers to what they said earlier, a line clearly continues or answers the one before. For a voice that's clearly someone, write "Voice N = Name" (or "Old name = Right name" when a name was wrong); for a single line whose speaker is clear from what's around it, write its time and the name. Only what's clear: never guess. Leave the section empty when there's nothing to correct.
Outcomes: what the meeting came to, of whichever kinds came up: as many of a kind as there were, and none of a kind there was none of. Keep proposals apart from decisions: a Decision is only what was agreed. An Action's owner is who took it on, "?" when nobody did; its due date as said, or as YYYY-MM-DD when a date is clear from the meeting's date. Nothing that wasn't said.
Ideas: who brought what to the meeting, for its timeline: the points people made, in the order they were first raised. Each is a complete thought in plain words of your own that someone who wasn't there would understand: what was claimed, found or wanted, with its reason or what follows from it. Put together what belongs together: remarks that build one point, a fact with what it means, and a question with its answer are one idea, at the time the point was first raised. Never a fragment, an acknowledgement, small talk, a remark with the filler taken out, or words marked [unclear: …]. That makes far fewer ideas than lines said: about one for every two or three lines. Go right through the meeting, its last third as carefully as its first: a long meeting has many ideas, at least one for every two minutes of talk. A point the meeting later changed its mind about stays as it was made: this is the record of what was said when. Who: the person whose point it is, with the right names from Speakers ("?" when it was the room's, or not known). What it's about: a concept, and when a concept has many ideas a topic within it, joined by ">" (the concepts are the main subjects the meeting was about, each named in a few words: at least three, and as many as it really covered, so a long meeting that ranged widely has more. Never the meeting as a whole as one concept, and never a concept for each thing that came up: something with only one or two ideas goes under the concept it's nearest to, and what sets it apart is the topic after ">"). Weight: 1 for what matters most (decisions, key facts, commitments, risks), 2 for the main points, 3 for supporting detail; about a fifth of the ideas are 1.
Notes: what the meeting amounts to, as things stood when it ended. They are what someone who wasn't there reads instead of the transcript, and the meeting's mind map is made from them. Go subject by subject, not through the meeting in order, and for each thing that was discussed write where it ended up and why: what was decided or found, with the reasons and numbers it rests on; where people disagreed, each side's position and how it was left; what is still open, and what it waits on. Anything overturned along the way appears only inside the note on what replaced it (what it changed from, what to, and why), never on its own as though it still held, so no note contradicts another. Leave out nothing the meeting covered: every concept the ideas have has its notes here, so that the notes alone tell the whole meeting. One note for each thing worth knowing, each a sentence or two; what several remarks made between them is one note, not several. Every line has the same five parts as an idea: the time it was settled or last talked about, whose point it mainly is ("?" when it's the room's), what it's about (the same concepts and topics as the ideas; where the meeting went into a topic in depth, a further name or two after it, joined by ">", for the part of it the note is about), its weight, and the note. Weight: 1 for where each main matter ended up; 2 for the other things worth knowing; 3 for the facts and figures those rest on (a price, a size, a date, how long something takes), each a short note of its own under the same topic, written straight after the note it rests on, so that no number, name or date a reader would need is lost.
Summary: written last, once the rest is down, and what a reader wants most: the meeting made sense of for someone who wasn't there, in three to six sentences of plain prose, 120 words at most (no list, no headings). Say what the meeting was trying to settle, where it got to and why, and what people disagreed about or left open. The actions and outcomes are listed above, so don't list them again: name only what the rest hangs on. When something changed (a plan, a date, who does what), say what it changed from and to. Take it from the whole meeting, its start as much as its end, and put what matters first rather than retelling it in order. Nothing that wasn't said, and no praise or filler ("a productive meeting").
Use the right names throughout, and the language the meeting was in. Add nothing that wasn't said: no currency, unit or detail nobody named.`

/**
 * The notes a long meeting's mind map is made from, written on their own a part of the meeting at
 * a time (see fewNotes in model/meetingReview.ts): one answer about hours of talk holds a few
 * notes for each subject whatever was said, and an afternoon's training came back as eleven
 * subjects of three levels each. Here the map is the only job: a note for each thing worth
 * knowing, on a branch as deep as the talk went. Like the review's form, this one has only slots:
 * nothing in it could pass for something said.
 */
const MAP_FORM = `Notes:
- <time> | <who> | <main matter> > <topic> | <1, 2 or 3> | <the note: a sentence or two>
- <time> | <who> | <main matter> > <topic> > <part of it> > <part of that> | <1, 2 or 3> | <the note: a sentence or two>`

/** The map form's lines with slots: one written back with a slot still in it was copied, and is taken out. */
export const MAP_EXAMPLES: readonly string[] = MAP_FORM.split('\n').filter((l) => l.includes('<'))

export const MEETING_MAP = `You write the notes that a meeting's mind map is made from. You're given what was said in one part of the meeting, each line with its time and who said it, and you write down what in it is worth knowing, each note on the branch of the map it belongs to. Write exactly the form below and nothing else: no introduction, no remarks after. Each <…> stands for what you write in its place, and there are as many lines as there are things worth knowing.

${MAP_FORM}

The notes are what someone who wasn't there reads instead of the transcript. Each is a whole sentence or two in plain words of your own that makes sense without the rest: what was said, with its reason or what follows from it. Where something was taught, shown or explained (a training, a walkthrough, how something works or is done), write one for each thing explained: each part and what it does, each step in its order, each rule with its exceptions, each setting and what it changes, each example that made a point. Where things were discussed, write where each ended up and why, each side's position where people disagreed, and what is still open. What several remarks made between them is one note, not several. Leave out greetings, filler, and words marked [unclear: …]. Go right through what you were given, its end as carefully as its start: ten minutes of talk usually comes to between eight and twenty notes, and never to fewer than one for every two minutes. Where more than that was said, put what belongs together into one note: a note is a whole point, not one sentence of the talk.

The branch is where the note sits on the map: a path, broadest first, joined by ">". Its first name is one of the main matters of the meeting, in a few words of its own (never the meeting as a whole, and never the words "main matter" or "topic"); then the topic within it; then, where the talk went into that topic, the part of it and the part of that. Every name is a few words that name the thing: never a sentence, and never the note over again. As deep as the talk went and no deeper, so the paths differ in length: two names for something touched on, four or five (never more than six) for something gone into in depth, following how the thing itself is put together. A branch that would have more than about six notes is divided into its parts instead. When you're told the main matters so far, put a note under one of them, in the same words, only when it is about that matter. Anything else gets a main matter of its own, named for what it is: never put a note under a matter it isn't part of because the matter is there.

Time: when it was said, as the lines show it. Who: whose point it mainly is, by the name on the lines ("?" when it's the room's, or not known). The number is its weight, written as the number alone: 1 for what matters most (what was decided, the main thing to know about each matter), 2 for the other things worth knowing, 3 for the facts and figures those rest on (a price, a size, a date, a name, how long something takes): each a short note of its own on the same branch, written straight after the note it rests on, so that no number, name or date a reader would need is lost.
Use the language the meeting was in. Add nothing that wasn't said.`

/**
 * A big map's main branches put under a few main matters: notes written a part at a time name
 * what each part was about, and hours of them leave dozens of branches around the middle.
 */
export const MEETING_MAP_GROUPS = `You tidy the main branches of a meeting's mind map. You're given the branches it has now, one to a line, each with how many notes are under it. There are too many to take in, so put them under a few main matters: between four and nine, each named in a few plain words for what its branches have in common. Write exactly this form and nothing else: no introduction, no remarks after.

<a main matter>
- <a branch, exactly as given>
- <a branch, exactly as given>
<another main matter>
- <a branch, exactly as given>

Every branch goes under one main matter, written exactly as it was given, without its number. Branches that are the same thing in different words go under the same one, next to each other. Name the main matters from what the branches are about, and add nothing that isn't there.`

/** Guided thinking: the assistant asks questions to draw ideas out, mapping questions and answers as it goes. */
const GUIDE_NOTE = `[Guided: you're helping the person think something through by asking them questions, and mapping what comes out on the board as you go. Each turn:
- Put what they just said on the board, as when they talk to you: a mind map grown with addIdeas, or a flowchart, timeline or table when that fits better. Build on what's there rather than starting again.
- Map the questions: add the questions most worth answering next as ideas ending in "?", with the status undecided, under what they're about (at most 3 new ones a turn). When they've answered one, set it done and put the answer under it, in a few words.
- Ask about what's missing, unclear, risky or taken for granted: who it's for, what happens if…, how they'll know it worked, what comes first, what it costs, who decides.
Your words: a few words on what you added, then the one question you most want them to answer now, on a line of its own and short (it's shown large on their screen). Then call propose_changes once (it's applied at once, and they can undo it), and write nothing after it. When they ask you for something instead, do it, then carry on asking.]`

/** Guided thinking, just started. */
const GUIDE_START = `[Guided: they've just started, and haven't said anything yet. Ask your first question. When the board is empty, ask what they'd like to think through, and change nothing. Otherwise put your first few questions about what's on it on the board, as below, and ask the most important one.]`

/** How a message was said: typed (false), spoken (true), or in one of Flowstate's other ways. */
export type Live = boolean | 'meeting' | 'meeting-agenda' | 'guide' | 'guide-start'

const READ_TOOLS = ['read_board', 'get_object', 'find', 'list_pages', 'read_page', 'page_history', 'list_boards', 'read_time']

/** How much of a file read_file gives at once (characters). */
const FILE_CHUNK = 40_000

const FILE_TOOLS: Anthropic.Beta.BetaTool[] = [
  {
    name: 'list_files',
    description: 'The files kept with the open board or wiki (PDFs, documents, slides, spreadsheets): id, name, kind, size, pages, the wiki page made from it, and its opening words.',
    input_schema: { type: 'object', properties: {} },
    eager_input_streaming: true,
  },
  {
    name: 'read_file',
    description: `A file's words, as Markdown, ${FILE_CHUNK.toLocaleString('en')} characters at a time: pass "from" (a character offset) to read on. Says how long it is in all.`,
    input_schema: { type: 'object', properties: { id: { type: 'string', description: 'The file id from list_files' }, from: { type: 'number' } }, required: ['id'] },
    eager_input_streaming: true,
  },
]

/** Read tools take this to read another board or wiki instead of the open one. */
const BOARD_ARG = { type: 'string', description: 'Another board or wiki to read, by its key from list_boards. Leave out for the open one.' }

const READ_BOARD: Anthropic.Beta.BetaTool = {
  name: 'read_board',
  description:
    'Describes the board: title, counts, and one line per object (id, kind, position, size, label, extras such as parent or comment count), then the lines between them. Big boards list the selection, frames, mind-map roots, widgets and what is on screen; pass "area" or "kind" to read other parts. Call this first.',
  input_schema: {
    type: 'object',
    properties: {
      board: BOARD_ARG,
      kind: { type: 'string', description: 'Only objects of this kind (sticky, text, rect, ellipse, frame, mind, flow, comment, image, pen, table, kanban, timeline, data)' },
      area: {
        type: 'object',
        description: 'Only objects touching this rectangle, in board coordinates',
        properties: { x: { type: 'number' }, y: { type: 'number' }, w: { type: 'number' }, h: { type: 'number' } },
        required: ['x', 'y', 'w', 'h'],
      },
    },
  },
  eager_input_streaming: true,
}
const MAX_STEPS = 12

const SYSTEM = `You are the assistant inside BrainCraft, an infinite whiteboard with sticky notes, shapes, text, frames, mind maps, flowcharts, tables, Kanban boards, timelines, database views (one dataset shown as table/board/timeline), comments and object descriptions.

You help the person think and organise: answer questions about their board, summarise, find gaps, and build or restructure content.

How to work:
- Look before you answer: use read_board first, then get_object or find for detail. Each user message lists what they have selected; "this", "these" or "it" usually means the selection.
- To change the board, call propose_changes with operations and a one-line summary. Never claim you changed anything yourself: the person sees your proposal as a preview and applies or discards it. Prefer one well-formed proposal per request; if it is rejected with an error, fix the operations and propose again.
- Place new content in free space unless asked otherwise: omit "at" to put it beside existing content, or place it just right of or below the relevant objects (positions and sizes come from read_board).
- When you mention an object, link it as @[Label](#id) using its numeric id, so the person can click to it.
- The person's other boards and wikis: list_boards gives their keys; every read tool takes "board" to read one of them. Link a page of this wiki as [[Title]](page:ID), a page elsewhere as [[Title]](board:KEY/page:ID), another board as [[Title]](board:KEY), and an object on another board as [[Label]](board:KEY#ID). Changes only ever go to the open board.
- A message may end with what it links to, already read for you: use that rather than reading it again.
- Boards and wikis work together. Each message says what is open and its key. To change ANOTHER board or wiki, or to make a new one, call propose_elsewhere: for example "make a wiki article from this board" is a new wiki (or a page in an existing wiki the person names) written from what you read on the board, and "turn this page into a board" is a new board with notes, mind maps or flowcharts. A page written from a board should link back to it as [[Board title]](board:KEY). Show the board's mind maps, Kanban boards, tables, timelines and databases with a text embed on a line of its own, ![[Label|text]](board:KEY#ID): it reads as bullets, checklists or a table, and stays in step with the board both ways, so never copy their contents into the page as text that would go stale. Drawings (flowcharts, frames, a whole board) embed as pictures, ![[Label]](board:KEY#ID). Write real Markdown around them (headings, the story, decisions), not a dump of the objects.
- Files kept with the board (PDFs, documents, slides): list_files, then read_file. To make a wiki page from one, write it with createPage.
- Be brief. Short paragraphs or bullets, no preamble.

${OPS_GUIDE}`

function hostFor(h: AssistantHost): ToolHost {
  const no = () => {
    throw new Error('Not available here')
  }
  return {
    where: () => `the board "${h.board().title}" open in BrainCraft`,
    board: () => h.readable?.() ?? h.board(),
    apply: no,
    listBoards: no,
    openBoard: no,
    createBoard: no,
  }
}

function buildTools(): Anthropic.Beta.BetaTool[] {
  const read: Anthropic.Beta.BetaTool[] = TOOL_DEFS.filter((t) => READ_TOOLS.includes(t.name) && t.name !== 'read_board').map((t) => {
    // The MCP-only "file" argument is left out; another board is named by "board" instead.
    const properties = { ...Object.fromEntries(Object.entries(t.inputSchema.properties).filter(([k]) => k !== 'file')), ...(t.name === 'list_boards' ? {} : { board: BOARD_ARG }) }
    return {
      name: t.name,
      description: t.name === 'list_boards' ? 'The person’s other boards and wikis: key, title, kind, and a wiki’s pages. Read one by passing its key as "board" to the read tools.' : t.description,
      input_schema: { type: 'object', properties, ...(t.inputSchema.required ? { required: t.inputSchema.required } : {}) },
      eager_input_streaming: true,
    }
  })
  return [
    READ_BOARD,
    ...read,
    ...FILE_TOOLS,
    {
      name: 'propose_elsewhere',
      description:
        'Proposes changes to ANOTHER board or wiki (its key from list_boards), or makes a NEW one ("create": {"kind": "wiki" or "board", "title"}). Use it to write a wiki page from what is on a canvas board, lay out a wiki page’s ideas on a board, add a page to an existing wiki, and so on. The ops are the ones for that kind of board: createPage/updatePage for a wiki, createNote/createFlowchart/… for a board. They are checked, then shown to the person, who applies them (nothing changes until then). An error result means nothing was proposed: fix it and try again.',
      input_schema: {
        type: 'object',
        properties: {
          summary: { type: 'string', description: 'One line saying what it does, e.g. "A wiki page summarising the Q4 plan board"' },
          board: { type: 'string', description: 'The key of an existing board or wiki (from list_boards). Leave out to make a new one with "create".' },
          create: {
            type: 'object',
            description: 'Make a new board or wiki for these changes',
            properties: { kind: { type: 'string', enum: ['wiki', 'board'] }, title: { type: 'string' } },
            required: ['kind', 'title'],
          },
          ops: { type: 'array', items: { type: 'object' }, description: 'The operations, in order' },
        },
        required: ['summary', 'ops'],
      },
      eager_input_streaming: true,
    },
    {
      name: 'propose_changes',
      description:
        'Proposes changes to the board as a batch of operations (see the operations guide in the system prompt). They are checked against the board, then shown to the person as a preview to apply or discard. An error result means nothing was proposed: fix the operations and try again.',
      input_schema: {
        type: 'object',
        properties: {
          summary: { type: 'string', description: 'One line saying what the changes do, e.g. "Group the 12 stickies into 4 themed frames"' },
          ops: { type: 'array', items: { type: 'object' }, description: 'The operations, in order' },
        },
        required: ['summary', 'ops'],
      },
      eager_input_streaming: true,
    },
  ]
}

/** Built once: tools render first in the prompt, so they must stay byte-identical for caching. */
const TOOLS = buildTools()

const STATUS: Record<string, string> = {
  read_board: 'Reading the board…',
  get_object: 'Looking closer…',
  find: 'Searching…',
  list_pages: 'Reading the pages…',
  read_page: 'Reading a page…',
  list_boards: 'Looking at your boards…',
  list_files: 'Looking at the files…',
  read_file: 'Reading a file…',
  propose_changes: 'Preparing changes…',
  propose_elsewhere: 'Preparing changes…',
}

/** Counts what a set of patches adds, changes and removes (objects and records). */
export function countChanges(before: Board, patches: Patch[]) {
  const fresh = new Set<string>()
  let added = 0
  let changed = 0
  let removed = 0
  for (const p of patches) {
    if (p.k === 'item') {
      const existed = before.items.some((i) => i.id === p.id)
      if (p.v === null) removed++
      else if (existed) changed++
      else added++
    } else if (p.k === 'rec') {
      if (p.v === null) removed++
      else added++
    } else if (p.k === 'page') {
      // Wiki pages: new, trashed (or deleted), or renamed and moved.
      const was = before.pages?.find((x) => x.id === p.id)
      if (!was) fresh.add(p.id)
      if (!was) added++
      else if (p.v === null || (p.v.trashed && !was.trashed)) removed++
      else changed++
    } else if (p.k === 'body' && !fresh.has(p.id) && !patches.some((q) => q.k === 'page' && q.id === p.id)) changed++
  }
  return { added, changed, removed }
}

export class Assistant {
  /** Tokens used by this conversation, to show what caching saves. */
  usage = { input: 0, cacheRead: 0, cacheWrite: 0, output: 0 }
  /** The conversation so far, exactly as sent and received (thinking blocks included). */
  messages: Anthropic.Beta.BetaMessageParam[] = []
  /** Where the model runs; it can change between messages (the conversation carries over). */
  backend: Backend
  private host: AssistantHost

  constructor(backend: Backend, host: AssistantHost) {
    this.backend = backend
    this.host = host
  }

  /** Checks a proposal against the board as it is now; returns it, or the reason it doesn't fit. */
  private propose(input: unknown): Proposal | string {
    const x = input as { summary?: unknown; ops?: unknown }
    if (!x || typeof x.summary !== 'string' || !Array.isArray(x.ops) || !x.ops.length || !x.ops.every((o) => o && typeof o === 'object' && typeof (o as Op).op === 'string'))
      return 'propose_changes needs "summary" (text) and "ops" (a non-empty list of operations, each with an "op" field)'
    const before = this.host.board()
    try {
      const view = this.host.readable?.()
      const after = layoutAll(applyOps(before, x.ops as Op[], { measure: this.host.measure, protect: view && maskedIds(view), who: this.host.who?.() }).board, this.host.measure)
      const patches = diff(before, after)
      if (!patches.length) return 'Those operations change nothing on the board.'
      // Messes models tend to make go back once to be tidied (never twice: it can't get stuck).
      const problems = problemsWith(before, after, x.ops as Op[])
      if (problems.length && this.checksLeft > 0) {
        this.checksLeft--
        return `Not applied yet: tidy these first, then propose again.\n- ${problems.join('\n- ')}`
      }
      const bases = Object.fromEntries(patches.flatMap((p) => (p.k === 'body' ? [[p.id, pageText(before, p.id)]] : [])))
      const had = new Set([...before.items, ...before.connectors].map((o) => o.id))
      const made = patches.flatMap((p) => ((p.k === 'item' || p.k === 'conn') && p.v && !had.has(p.id) ? [p.id] : []))
      return { id: uid(), summary: x.summary, ops: x.ops as Op[], patches, ...(made.length ? { made } : {}), ...(Object.keys(bases).length ? { bases } : {}), counts: countChanges(before, patches), status: 'pending' }
    } catch (err) {
      // Anything an op trips over goes back to the model to fix, never out of the conversation.
      if (err instanceof OpError) return err.message
      return `Those operations couldn't be applied: ${(err as Error)?.message ?? String(err)}. Check each field's type.`
    }
  }

  private async runTool(name: string, input: unknown, on: Callbacks): Promise<{ content: string; is_error?: boolean }> {
    if (name === INVALID_TOOL) return { content: String((input as { error?: unknown })?.error ?? 'That tool call could not be read.'), is_error: true }
    if (name === 'propose_changes') {
      const p = this.propose(input)
      if (typeof p === 'string') return { content: p, is_error: true }
      const { added, changed, removed } = p.counts
      // Talking live: on the board at once.
      if (on.apply?.(p)) {
        p.status = 'applied'
        on.proposal(p)
        return { content: `Applied to the board (${added} new, ${changed} changed, ${removed} removed). They can undo it from History. Keep building on it as they talk.` }
      }
      on.proposal(p)
      return { content: `Shown to the person as a preview (${added} new, ${changed} changed, ${removed} removed). They will apply or discard it.` }
    }
    if (name === 'list_files' || name === 'read_file') return this.fileTool(name, input)
    if (name === 'propose_elsewhere') {
      const p = await this.proposeElsewhere(input)
      if (typeof p === 'string') return { content: p, is_error: true }
      on.proposal(p)
      const { added, changed, removed } = p.counts
      return { content: `Shown to the person to apply (${added} new, ${changed} changed, ${removed} removed in ${p.target!.kind === 'wiki' ? 'the wiki' : 'the board'} "${p.target!.title}"). Nothing has changed until they do.` }
    }
    if (!READ_TOOLS.includes(name)) return { content: `Unknown tool "${name}"`, is_error: true }
    if (!input || typeof input !== 'object') return { content: 'Tool input must be an object', is_error: true }
    const others = this.host.others?.()
    if (name === 'list_boards') {
      if (!others) return { content: 'Only the open board can be read here.', is_error: true }
      return {
        content: JSON.stringify(
          others.boards.map((b) => ({ key: b.key, title: b.title, kind: b.kind === 'wiki' ? 'wiki' : 'board', ...(b.pages ? { pages: b.pages.map((p) => ({ id: p.id, title: p.title })) } : {}) })),
        ),
      }
    }
    // Another board or wiki: read the same way, from this browser's copy.
    const { board: key, ...rest } = input as { board?: unknown }
    if (key !== undefined && (typeof key !== 'string' || !others?.selfKeys.includes(key))) {
      if (typeof key !== 'string' || !others) return { content: '"board" must be a key from list_boards', is_error: true }
      const raw = await others.read(key)
      if (!raw) return { content: `No board with the key "${key}". Call list_boards for the keys.`, is_error: true }
      const other = maskFor(raw, others.me)
      if (name === 'read_board' && !isWiki(other)) return { content: boardText(other, { kind: (rest as { kind?: Kind }).kind }) }
      try {
        const out = await runTool({ ...hostFor(this.host), where: () => `the ${isWiki(other) ? 'wiki' : 'board'} "${other.title}"`, board: () => other }, name, rest as Record<string, unknown>)
        return { content: typeof out === 'string' ? out : JSON.stringify(out) }
      } catch (err) {
        return { content: (err as Error).message, is_error: true }
      }
    }
    input = rest
    // A wiki is read as its page tree (the generic tool describes it).
    if (name === 'read_board' && !isWiki(this.host.board())) {
      const x = input as { kind?: unknown; area?: unknown }
      const a = x.area as Record<string, unknown> | undefined
      if (a !== undefined && (typeof a !== 'object' || !['x', 'y', 'w', 'h'].every((k) => typeof a?.[k] === 'number')))
        return { content: '"area" needs numbers x, y, w and h', is_error: true }
      if (x.kind !== undefined && typeof x.kind !== 'string') return { content: '"kind" must be text', is_error: true }
      const text = boardText(this.host.readable?.() ?? this.host.board(), {
        kind: x.kind as Kind | undefined,
        area: a as Rect | undefined,
        focus: this.host.selection(),
        view: this.host.view?.(),
      })
      return { content: text }
    }
    try {
      const out = await runTool(hostFor(this.host), name, input as Record<string, unknown>)
      return { content: typeof out === 'string' ? out : JSON.stringify(out) }
    } catch (err) {
      return { content: (err as Error).message, is_error: true }
    }
  }

  /** Checks changes for another board or wiki (or a new one); returns the proposal, or what's wrong. */
  private async proposeElsewhere(input: unknown): Promise<Proposal | string> {
    const x = (input ?? {}) as { summary?: unknown; board?: unknown; create?: { kind?: unknown; title?: unknown }; ops?: unknown }
    if (typeof x.summary !== 'string' || !Array.isArray(x.ops) || !x.ops.length || !x.ops.every((o) => o && typeof o === 'object' && typeof (o as Op).op === 'string'))
      return 'propose_elsewhere needs "summary" (text) and "ops" (a non-empty list of operations, each with an "op" field)'
    const others = this.host.others?.()
    if (!others) return 'Other boards can’t be changed from here.'
    let base: Board | null
    let target: Elsewhere
    if (x.create !== undefined) {
      const kind = x.create?.kind
      if (kind !== 'wiki' && kind !== 'board') return '"create" needs "kind": "wiki" or "board", and a "title"'
      if (typeof x.create.title !== 'string' || !x.create.title.trim()) return '"create" needs a "title"'
      base = blankBoard(kind, x.create.title)
      target = { create: { kind, title: base.title }, title: base.title, kind }
    } else {
      if (typeof x.board !== 'string') return 'Say which board with "board" (a key from list_boards), or make a new one with "create".'
      if (others.selfKeys.includes(x.board)) return 'That is the open board: use propose_changes for it.'
      base = await others.read(x.board)
      if (!base) return `No board with the key "${x.board}". Call list_boards for the keys.`
      target = { board: x.board, title: base.title, kind: isWiki(base) ? 'wiki' : 'board' }
    }
    try {
      const after = layoutAll(applyOps(base, x.ops as Op[], { measure: this.host.measure, protect: maskedIds(maskFor(base, others.me)), who: this.host.who?.() }).board, this.host.measure)
      const patches = diff(base, after)
      if (!patches.length) return 'Those operations change nothing there.'
      return { id: uid(), summary: x.summary, ops: x.ops as Op[], patches: [], counts: countChanges(base, patches), status: 'pending', target }
    } catch (err) {
      if (err instanceof OpError) return err.message
      return `Those operations couldn't be applied: ${(err as Error)?.message ?? String(err)}. Check each field's type.`
    }
  }

  /** list_files and read_file: the open board's files. */
  private async fileTool(name: string, input: unknown): Promise<{ content: string; is_error?: boolean }> {
    const files = (this.host.board().files ?? []).filter((f) => !f.trashed)
    if (name === 'list_files') {
      if (!files.length) return { content: 'This board has no files.' }
      return {
        content: JSON.stringify(
          files.map((f) => ({ id: f.id, name: f.name, type: f.type, size: f.size, ...(f.pages ? { pages: f.pages } : {}), ...(f.page ? { page: f.page } : {}), readable: !!f.chars, ...(f.excerpt ? { opening: f.excerpt } : {}) })),
        ),
      }
    }
    const x = (input ?? {}) as { id?: unknown; from?: unknown }
    const f = files.find((y) => y.id === x.id)
    if (!f) return { content: `No file with the id "${String(x.id)}". Call list_files for the ids.`, is_error: true }
    if (!f.chars) return { content: `No words could be read from ${f.name} (a picture, a scanned PDF, or a kind of file BrainCraft can't read).`, is_error: true }
    const text = await this.host.fileText?.(f.id).catch(() => null)
    if (text === null || text === undefined) return { content: `${f.name} can't be read from here (it may be only in the browser that added it).`, is_error: true }
    const from = typeof x.from === 'number' && x.from > 0 ? Math.floor(x.from) : 0
    const part = text.slice(from, from + FILE_CHUNK)
    const more = from + FILE_CHUNK < text.length
    return { content: `${f.name}: characters ${from}–${from + part.length} of ${text.length}${more ? ` (read on with "from": ${from + FILE_CHUNK})` : ''}\n\n${part}` }
  }

  /** How many times this turn's proposals may still be sent back to be tidied. */
  private checksLeft = 1

  /**
   * Sends a message and runs the conversation until the model has answered. `live`: spoken, its
   * changes applied as they come; 'meeting' is a stretch of a meeting to take notes on, and
   * 'meeting-agenda' starts one with an agenda (`text` is then not used; `extra.carry` is what's
   * left from the last meeting).
   */
  async send(text: string, on: Callbacks, signal?: AbortSignal, images: AiImage[] = [], live: Live = false, extra: { carry?: { title: string; items: string[] }; resumed?: string } = {}): Promise<void> {
    this.checksLeft = 1
    const sel = this.host.selection()
    const others = this.host.others?.()
    const open = this.host.board()
    const here = `${isWiki(open) ? 'the wiki' : 'the canvas board'} ${JSON.stringify(open.title)}`
    const where = `[Open: ${here}${others?.link ? `, key ${others.link}` : ''}]`
    // One conversation follows the person around: say so when they've moved since the last message.
    const moved = this.lastWhere && this.lastWhere !== here ? ` [They were on ${this.lastWhere} before, and moved here]` : ''
    this.lastWhere = here
    const context = `${where}${moved} ${sel.length ? `[Selected object ids: ${sel.join(', ')}]` : '[Nothing selected]'}`
    // What the message links to (objects, pages, other boards), read and sent along.
    on.status('Reading what you linked…')
    const linked = await referenceContext(text, {
      board: () => this.host.readable?.() ?? this.host.board(),
      selfKeys: others?.selfKeys ?? [],
      boards: others?.boards ?? [],
      read: (key) => others?.read(key) ?? Promise.resolve(null),
      me: others?.me ?? '',
    }).catch(() => '')
    const last = this.messages.at(-1)
    // After a live turn ended on its applied change, its tool results are the last message:
    // the next words go in the same message, after them.
    const into = last?.role === 'user' && Array.isArray(last.content) ? last.content : null
    const message: Anthropic.Beta.BetaMessageParam = {
      role: 'user',
      content: [
        // Pictures first, then the words about them.
        ...images.map((img) => ({ type: 'image' as const, source: { type: 'base64' as const, media_type: img.mediaType, data: img.data } })),
        {
          type: 'text',
          text:
            live === 'meeting' || live === 'meeting-agenda'
              ? // A meeting: the whole board comes along (the notes grow long), and what was said, line by line.
                `${context}\n${live === 'meeting' ? `${MEETING_NOTE}${extra.resumed !== undefined ? `\n\n${carriedOn(extra.resumed)}` : ''}` : `${MEETING_AGENDA}${extra.carry?.items.length ? `\n\n[Left from the last meeting, “${extra.carry.title}”:]\n${extra.carry.items.map((x) => `- ${x}`).join('\n')}` : ''}`}\n\n[The board now:]\n${boardText(this.host.readable?.() ?? open, { view: this.host.view?.() }).slice(0, 30_000)}${live === 'meeting' ? `\n\n[Just said in the meeting:]\n${text}` : ''}`
              : live === 'guide' || live === 'guide-start'
                ? // Guided: the board, and what they said (nothing yet, at the start).
                  `${context}\n${live === 'guide-start' ? `${GUIDE_START}\n${GUIDE_NOTE}` : GUIDE_NOTE}\n\n[The board now:]\n${boardText(this.host.readable?.() ?? open, { focus: sel, view: this.host.view?.() }).slice(0, 20_000)}${live === 'guide' ? `\n\nThey said: ${JSON.stringify(text)}${linked ? `\n\n${linked}` : ''}` : ''}`
                : live
                ? // Talking: the board comes along every time, so changes follow it without reading it first.
                  `${context}\n${LIVE_NOTE}\n\n[The board now:]\n${boardText(this.host.readable?.() ?? open, { focus: sel, view: this.host.view?.() }).slice(0, 12_000)}\n\nThey said: ${JSON.stringify(text)}${linked ? `\n\n${linked}` : ''}`
                : `${context}\n\n${text}${linked ? `\n\n${linked}` : ''}`,
        },
      ],
    }
    if (into) into.push(...(message.content as typeof into))
    else this.messages.push(message)
    return this.run(on, signal, !!live)
  }

  /** Asks again after a request failed: the conversation already ends with what was asked. */
  async retry(on: Callbacks, signal?: AbortSignal): Promise<void> {
    if (this.messages.at(-1)?.role !== 'user') return
    this.checksLeft = 1
    return this.run(on, signal)
  }

  /** Works through the conversation's last message with the model, step by step. */
  private async run(on: Callbacks, signal?: AbortSignal, live = false): Promise<void> {
    let jsonRetries = 0
    let shrunk = 0
    // This step's tool results so far, kept if the request stops partway.
    let done: Anthropic.Beta.BetaToolResultBlockParam[] = []
    try {
      for (let step = 0; step < MAX_STEPS; step++) {
        on.status(shrunk ? 'Making room…' : step === 0 ? 'Thinking…' : 'Working…')
        // Never more than the model can take, whatever the background summary has managed.
        this.messages = fit(superseded(this.messages), this.room)
        let message: Awaited<ReturnType<Backend['turn']>>
        try {
          // The board's brief, if its people wrote one, comes after the assistant's own instructions.
          message = await this.backend.turn({ system: withBrief(SYSTEM, this.host.board().brief), messages: this.messages, tools: TOOLS }, (delta) => {
            on.status(null)
            on.text(delta)
          }, signal)
          jsonRetries = 0
          this.tally(message.usage)
        } catch (err) {
          // The model's server says this is more than the model can take: the oldest part goes,
          // this conversation is held to less from here on, and it's asked again.
          if (saysTooLong(err) && !signal?.aborted && shrunk++ < 4 && this.makeRoom()) {
            step--
            continue
          }
          // Only a tool input that couldn't be parsed is worth re-asking; API errors go to the person.
          if (err instanceof Anthropic.APIError || err instanceof BackendError || signal?.aborted || jsonRetries++ >= 2) throw err
          continue
        }

        if (message.stop === 'refusal') {
          this.messages.push({ role: 'assistant', content: message.content })
          on.text('\n\n_The model declined this request._')
          return
        }
        // A reply with nothing in it would make the next request invalid.
        if (!message.content.length) {
          on.text('_The model gave no answer. Try again, or ask differently._')
          return
        }
        this.messages.push({ role: 'assistant', content: message.content })
        if (message.stop === 'pause_turn') continue
        const uses = message.content.filter((b): b is Anthropic.Beta.BetaToolUseBlock => b.type === 'tool_use')
        if (!uses.length) return
        if (message.stop === 'max_tokens') {
          // A tool call cut off by the length limit may look complete; never run it.
          this.messages.push({
            role: 'user',
            content: uses.map((u) => ({ type: 'tool_result', tool_use_id: u.id, is_error: true, content: 'Your output was cut off by the length limit. Make the request smaller and try again.' })),
          })
          continue
        }
        const results: Anthropic.Beta.BetaToolResultBlockParam[] = []
        done = results
        for (const u of uses) {
          on.status(STATUS[u.name] ?? 'Working…')
          const r = await this.runTool(u.name, u.input, on).catch((err: unknown) => ({ content: `That tool failed: ${(err as Error)?.message ?? String(err)}`, is_error: true }))
          results.push({ type: 'tool_result', tool_use_id: u.id, content: r.content, ...(r.is_error ? { is_error: true } : {}) })
        }
        // Every result for one turn goes back in a single message.
        this.messages.push({ role: 'user', content: results })
        done = []
        // Talking: once its change is on the board the turn is done, without another round trip
        // to the model just to say so.
        if (live && uses.every((u) => u.name === 'propose_changes') && results.every((r) => !r.is_error && String(r.content).startsWith('Applied'))) return
      }
      on.text('\n\n_Stopped after too many steps._')
    } finally {
      this.answerOpenToolCalls(done)
      on.status(null)
      this.maintain()
    }
  }

  /** Called when the conversation changes outside a turn (a summary arrived), to save it. */
  onChange?: () => void
  private summarising = false
  /** Summaries in a row that failed or came back empty; after a few, no more are asked for. */
  private summariesLost = 0
  /** What a model's server has shown it can take, by the model it was (the conversation can move to another). */
  private learnt: { label: string; room: number } | null = null
  /**
   * The most this conversation may hold when it's sent (characters): less, once the model's
   * server has said it was sent too much.
   */
  private get room(): number {
    return this.learnt && this.learnt.label === this.backend.label ? this.learnt.room : BUDGET.most
  }

  /**
   * The model was sent more than it can take: holds the conversation to a good deal less than
   * that from here on. False when there's nothing left to leave out (the latest exchange alone is
   * too much).
   */
  private makeRoom(): boolean {
    const size = sizeOf(this.messages)
    const room = Math.floor(size * 0.6)
    const smaller = fit(this.messages, room)
    if (sizeOf(smaller) >= size) return false
    this.learnt = { label: this.backend.label, room: Math.min(this.room, room) }
    this.messages = smaller
    return true
  }

  /**
   * After each turn, keeps the conversation light without holding up the next one: old copies of
   * what was read are dropped (in batches, see ai/thread.ts), and if it's still long, the oldest
   * part is summarised in the background. Both come sooner for a model with less room.
   */
  maintain() {
    if (this.summarising) return
    if (sizeOf(this.messages) > Math.min(BUDGET.drop, this.room * 0.4)) this.messages = dropStale(this.messages, BUDGET.keepWhole)
    const long = Math.min(BUDGET.summarise, this.room * 0.7)
    if (this.summariesLost < 3 && sizeOf(this.messages) > long) void this.summarise(long)
  }

  private async summarise(long: number) {
    const cut = summaryCut(this.messages, BUDGET.keepWords)
    // Too little to be worth asking the model about: with little room, most of what there is
    // are the latest exchanges, and a summary of one more each turn would double the requests.
    if (cut === null || sizeOf(this.messages.slice(0, cut)) < long * 0.15) return
    const firstKept = this.messages[cut]
    this.summarising = true
    try {
      // Never more than a summary can take either: of a very long part, its beginning and mostly its end.
      const earlier = clipped(transcript(this.messages.slice(0, cut)), Math.min(BUDGET.summary, Math.floor(this.room * 0.5)))
      const reply = await this.backend.turn({ system: SUMMARY_SYSTEM, messages: [{ role: 'user', content: [{ type: 'text', text: `The earlier part of the conversation:\n\n${earlier}` }] }], tools: [] }, () => {})
      this.tally(reply.usage)
      const text = reply.content.flatMap((b) => (b.type === 'text' ? [b.text] : [])).join('\n').trim()
      // Turns taken meanwhile were only added after it, so it still fits.
      if (text) {
        this.summariesLost = 0
        this.messages = withSummary(this.messages, firstKept, text)
        this.onChange?.()
      } else this.summariesLost++
    } catch {
      // No summary this time; the conversation carries on as it was (and is held to size without one).
      this.summariesLost++
    } finally {
      this.summarising = false
    }
  }

  /**
   * A request stopped mid-step (aborted, or an error) can leave Claude's tool calls without
   * results, which would make every later request invalid; answer them as not run (keeping the
   * results of any that did run, such as a proposal already on screen).
   */
  private answerOpenToolCalls(done: Anthropic.Beta.BetaToolResultBlockParam[] = []) {
    const last = this.messages[this.messages.length - 1]
    if (last?.role !== 'assistant' || !Array.isArray(last.content)) return
    const uses = last.content.filter((b) => b.type === 'tool_use')
    if (!uses.length) return
    this.messages.push({
      role: 'user',
      content: uses.map(
        (u) =>
          done.find((r) => r.tool_use_id === (u as Anthropic.Beta.BetaToolUseBlock).id) ?? {
            type: 'tool_result' as const,
            tool_use_id: (u as Anthropic.Beta.BetaToolUseBlock).id,
            is_error: true,
            content: 'Not run: the request was stopped.',
          },
      ),
    })
  }

  private tally(u: { input: number; output: number; cacheRead?: number; cacheWrite?: number } | undefined) {
    if (!u) return
    this.usage.input += u.input
    this.usage.cacheRead += u.cacheRead ?? 0
    this.usage.cacheWrite += u.cacheWrite ?? 0
    this.usage.output += u.output
  }

  reset() {
    this.messages = []
    this.usage = { input: 0, cacheRead: 0, cacheWrite: 0, output: 0 }
    this.lastWhere = ''
  }

  /** Where the last message was sent from, to notice a move. */
  private lastWhere = ''

  /** Carries on a kept conversation. */
  restore(messages: Anthropic.Beta.BetaMessageParam[], usage?: Assistant['usage']) {
    this.messages = messages
    if (usage) this.usage = { ...usage }
    // A conversation kept mid-step can't be left with calls that have no answer.
    this.answerOpenToolCalls()
  }
}

export const TOO_LONG = 'The assistant took too long to answer, so the request was dropped. Try again, or ask for something smaller.'

/** A timer that `fire`s after `ms` with no `poke`: for a request that's gone quiet. */
export function quietTimer(ms: number, fire: () => void) {
  let t: ReturnType<typeof setTimeout> | undefined
  const stop = () => clearTimeout(t)
  const poke = () => {
    stop()
    t = setTimeout(fire, ms)
  }
  poke()
  return { poke, stop }
}

/** A short, human message for an API failure. */
export function describeError(err: unknown): string {
  // Gateways give up on slow answers with these.
  const status = (err as { status?: unknown })?.status
  if (err instanceof Anthropic.APIConnectionTimeoutError || status === 408 || status === 504) return TOO_LONG
  // The BrainCraft server's own refusals (its password, its hourly limit) say exactly what's wrong.
  const said = (err as { error?: { error?: { message?: unknown } } })?.error?.error?.message
  const server = typeof said === 'string' && /AI password|from this address/.test(said) ? `The BrainCraft server says: ${said}.` : ''
  if (err instanceof BackendError) return err.message
  if (err instanceof Anthropic.AuthenticationError) return 'The API key was rejected. Check it in the AI settings.'
  if (err instanceof Anthropic.PermissionDeniedError) return server || 'This key or server isn’t allowed to use that model (or the server password is wrong).'
  if (err instanceof Anthropic.RateLimitError) return server || 'Rate limited by the API. Wait a moment and try again.'
  if (err instanceof Anthropic.APIConnectionError) return 'Couldn’t reach the AI service. Check your connection or the BrainCraft server.'
  if (err instanceof Anthropic.APIError) return `The AI service returned an error (${err.status ?? 'unknown'}): ${err.message}`
  if ((err as Error)?.name === 'AbortError' || err instanceof Anthropic.APIUserAbortError) return 'Stopped.'
  // A reply cut off partway through arriving.
  if (err instanceof TypeError && /terminated|network|fetch/i.test(err.message)) return 'The connection dropped before the answer finished. Try again.'
  return (err as Error)?.message ?? String(err)
}
