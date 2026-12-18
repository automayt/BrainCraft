import type { ItemLink } from './itemLink'
import type { Rect, Vec } from './geom'

export type Id = number

export type Kind =
  | 'sticky'
  | 'rect'
  | 'ellipse'
  | 'text'
  | 'frame'
  | 'pen'
  | 'mind'
  | 'flow'
  | 'comment'
  | 'image'
  | 'table'
  | 'kanban'
  | 'timeline'
  | 'data'
  | 'link'
  | 'code'
  | 'sequence'

/** A web address shown as a card. The preview fields come from the page, when a server could read it. */
export interface LinkCard {
  url: string
  title?: string
  description?: string
  /** Address of the page's picture. */
  image?: string
  site?: string
  /** Set once a preview was looked for (found or not), so it isn't asked for again. */
  checked?: boolean
}

/** Where an object stands. */
export type Status = 'todo' | 'doing' | 'waiting' | 'undecided' | 'done' | 'dropped'

/** A timestamped work note attached to an object. */
export interface Note {
  id: string
  text: string
  /** Milliseconds since the epoch. */
  at: number
  author?: string
}

// ----- linked data: one dataset, many views ------------------------------------------

export type FieldType = 'text' | 'number' | 'date' | 'select' | 'person' | 'checkbox' | 'relation' | 'rollup' | 'formula' | 'tracked'

/** How a rollup sums up the records a relation links to. */
export type RollupFn = 'count' | 'filled' | 'sum' | 'average' | 'min' | 'max' | 'earliest' | 'latest' | 'percentDone' | 'list'

export interface SelectOption {
  id: string
  name: string
  color: string
}

export interface Field {
  id: string
  name: string
  type: FieldType
  /** The choices of a `select` field, in order. */
  options?: SelectOption[]
  /** A `formula` field's expression (see model/formula.ts). */
  formula?: string
  /** A `relation` field links to records of this dataset (on the same board). */
  relation?: { dataset: string }
  /** A `rollup` field sums up a field (or just the number) of the records a relation links to. */
  rollup?: { relation: string; field?: string; fn: RollupFn }
}

/** A field value: text, a number, an ISO date, a select option's id, a checkbox, or (a relation) linked record ids joined by commas. */
export type FieldValue = string | number | boolean

export interface DataRecord {
  id: string
  values: Record<string, FieldValue>
  /** The record's page: notes, a checklist, a spec, in Markdown (as wiki pages are written). */
  body?: string
}

/** "When this happens, set that" on a database (see model/automations.ts). */
export interface Automation {
  id: string
  /** What starts it: a record added, or a field changing (to a value, or to anything). */
  when: { added: true } | { field: string; to?: FieldValue }
  /** What it sets on that record: a value, today (a date field), or null for empty. */
  set: { field: string; value: FieldValue | 'today' | null }[]
  /** Switched off for now. */
  off?: boolean
}

/** Records shared by every view that shows them. */
export interface Dataset {
  id: string
  name: string
  fields: Field[]
  records: DataRecord[]
  automations?: Automation[]
}

/**
 * A wiki page's place in its wiki: title and position. Its words are a separate `PageBody`, so
 * renaming or moving a page and typing on it never overwrite each other.
 */
export interface Page {
  id: string
  /** The page it sits under; missing (or a page that's gone) means the top level. */
  parent?: string
  /** Order among its siblings, smallest first (ties go by id). */
  rank: number
  title: string
  icon?: string
  created: number
  /** When it went to the trash (with its sub-pages); restorable until deleted for good. */
  trashed?: number
  /** Only people who manage the wiki may change this page and the pages under it (see protection.ts). */
  protected?: true
}

/** A copy of what a page's embed shows, kept in the wiki. `key` is `board` or `board#item`. */
export interface Snap {
  key: string
  at: number
  /** Who saved it; only they refresh it as they read, so viewing a page never shares a board. */
  by?: string
  items: Item[]
  connectors: Connector[]
  datasets?: Dataset[]
}

/** A wiki page's words, in Markdown, and who last changed them. */
export interface PageBody {
  id: string
  text: string
  at: number
  by?: string
}

/**
 * One saved version of a wiki page: its title and words at a moment, who wrote them, and a note
 * about what changed. Versions are only ever added (or pruned when there are too many), never
 * edited, so friends adding them at the same time never clash.
 */
export interface PageRev {
  id: string
  page: string
  at: number
  by?: string
  title: string
  text: string
  /** What changed, in the writer's words. */
  note?: string
  /** Kept for good, however many versions come after it. */
  keep?: boolean
  /** Its number on the page, fixed when saved (older versions going doesn't renumber the rest). */
  n?: number
  /** A small change (ticking checklist items) that the same person's next small change joins. */
  quick?: boolean
}

export type DataViewType = 'table' | 'board' | 'timeline' | 'calendar' | 'gallery' | 'form'

/** A form view: its fields as questions, each answer a new record. */
export interface FormSettings {
  /** Above the questions; the database's name when missing. */
  title?: string
  intro?: string
  /** Fields that must be answered. */
  required?: string[]
  /** Said once someone has answered. */
  thanks?: string
  /** Anyone with the link can answer (with accounts: anyone signed in), without opening the board. */
  shared?: boolean
}

/** How a `data` item shows its dataset. Sorting, filtering and hiding change the view, never the data. */
export interface DataView {
  dataset: string
  type: DataViewType
  sort?: { field: string; dir: 'asc' | 'desc' }
  /** Case-insensitive "contains" across every shown field. */
  query?: string
  /** Fields hidden in this view. */
  hidden?: string[]
  /** Board columns (and timeline lanes) come from this select or person field. */
  groupBy?: string
  /** Timeline bars run from `start` to `end` (date fields). */
  start?: string
  end?: string
  /** The month a calendar view shows (YYYY-MM); this month when missing. */
  month?: string
  /** A form view's title, words and settings. */
  form?: FormSettings
}

/** One step of a flowchart run (runbook mode). */
export interface RunStep {
  node: Id
  /** The shape's text when the step was taken, so history reads right after edits. */
  text: string
  /** When the step was reached. */
  at: number
  /** The way taken out of this step (a decision's answer). */
  choice?: string
  note?: string
}

/** A finished (or stopped) walk through a flowchart. */
export interface RunRecord {
  id: string
  startedAt: number
  endedAt: number
  status: 'done' | 'stopped'
  steps: RunStep[]
  by?: string
}

export interface TableColumn {
  id: string
  name: string
  width: number
  hidden?: boolean
  /**
   * Someone gave it this width (dragged its edge, or the table's side): it's kept when the table is
   * rewritten. Without it, the column is as wide as its text needs.
   */
  sized?: true
}

export interface TableRow {
  id: string
  cells: Record<string, string>
  hidden?: boolean
}

export interface TableData {
  columns: TableColumn[]
  rows: TableRow[]
  sort?: { column: string; dir: 'asc' | 'desc' }
  /** Case-insensitive "contains" filter per column. */
  filters?: Record<string, string>
  showFilters?: boolean
  /** Show hidden rows and columns (faded) so they can be restored. */
  showHidden?: boolean
}

export interface KanbanCard {
  id: string
  title: string
  color?: string
  /** ISO dates (YYYY-MM-DD). */
  start?: string
  due?: string
}

export interface KanbanColumn {
  id: string
  title: string
  cards: KanbanCard[]
}

export interface KanbanData {
  columns: KanbanColumn[]
}

export interface TimelineLane {
  id: string
  name: string
  /**
   * For managing time (see `timelineHours.ts`): the hours a week this person (or team, or machine)
   * has to give, which the lane's load is held against.
   */
  capacity?: number
  /** Hours set aside for the lane over the whole timeline. */
  budget?: number
  /** What an hour of theirs costs. */
  rate?: number
}

export interface TimelineEntry {
  id: string
  lane: string
  title: string
  /** ISO dates (YYYY-MM-DD); no `end` means a milestone. */
  start: string
  end?: string
  color: string
  /** Entries (of this timeline) that must finish before this one starts. */
  after?: string[]
  /** Time planned for it, in hours: over the whole span, or for each working day or week of it (`per`). */
  hours?: number
  per?: 'day' | 'week'
  /** Hours spent on it so far. */
  spent?: number
  /** Not settled yet: drawn lighter, and counted apart from what's planned. */
  tentative?: true
}

/** Hours a timeline as a whole is held to: in all, or each week or month (a retainer). */
export interface TimelineBudget {
  hours: number
  per?: 'week' | 'month'
}

/** Someone or something in a sequence diagram: a lane, left to right. */
export interface SequenceLane {
  id: string
  name: string
  /** A person, drawn as a stick figure rather than a box. */
  actor?: true
}

/** A message in a sequence diagram, from one lane to another (or itself), top to bottom. */
export interface SequenceStep {
  id: string
  from: string
  to: string
  text: string
  /**
   * Left out: a call (solid line, filled arrowhead). A reply is dashed; async doesn't wait (open
   * arrowhead); a note is words in a box over the lanes from `from` to `to`.
   */
  style?: 'reply' | 'async' | 'note'
}

/** What a box around messages means: repeated, alternatives, optional, in parallel… */
export type SequenceBoxKind = 'loop' | 'alt' | 'opt' | 'par' | 'critical' | 'break'

/** A box around the messages from `first` to `last` (step ids), with dividers for alternatives. */
export interface SequenceBox {
  id: string
  kind: SequenceBoxKind
  label: string
  first: string
  last: string
  /** Dividers (else / and / option) above these steps, inside the box. */
  elses?: { before: string; label: string }[]
}

export interface SequenceData {
  lanes: SequenceLane[]
  steps: SequenceStep[]
  /** Steps numbered 1, 2, 3… */
  numbered?: true
  boxes?: SequenceBox[]
}

export interface TimelineData {
  lanes: TimelineLane[]
  entries: TimelineEntry[]
  /** Kanban boards whose dated cards appear on this timeline. */
  sources?: Id[]
  /** Days per screen pixel are derived from this range; omitted means fit the content. */
  range?: { start: string; end: string }
  /** Whether hours are shown (totals, load, what's left): yes, no, or (left out) whenever something on it has hours. */
  time?: boolean
  /** What its hours are held to. */
  budget?: TimelineBudget
  /** The sign money is written with, where lanes have rates ("$", "€", "kr"). */
  currency?: string
}

/** Standard flowchart symbols, drawn by `flow` items. */
export type FlowShape = 'process' | 'decision' | 'terminator' | 'data' | 'document' | 'database' | 'subroutine'

export const FLOW_SHAPES: { shape: FlowShape; label: string; hint: string; color: string; w: number; h: number }[] = [
  { shape: 'terminator', label: 'Start / End', hint: 'Where the flow begins or ends', color: '#cdeba5', w: 160, h: 64 },
  { shape: 'process', label: 'Process', hint: 'A step or action', color: '#aad2fa', w: 170, h: 84 },
  { shape: 'decision', label: 'Decision', hint: 'A yes/no question that branches', color: '#fff9b1', w: 180, h: 110 },
  { shape: 'data', label: 'Input / Output', hint: 'Data going in or out', color: '#cdbcff', w: 180, h: 80 },
  { shape: 'document', label: 'Document', hint: 'A document or report', color: '#ffffff', w: 170, h: 90 },
  { shape: 'database', label: 'Database', hint: 'Stored data', color: '#aaebe8', w: 140, h: 100 },
  { shape: 'subroutine', label: 'Subprocess', hint: 'A process defined elsewhere', color: '#aad2fa', w: 180, h: 84 },
]

export const flowShapeInfo = (s: FlowShape | undefined) => FLOW_SHAPES.find((f) => f.shape === s) ?? FLOW_SHAPES[1]

export type ConnectorStyle = 'straight' | 'elbow' | 'curved'
export type Arrowheads = 'end' | 'both' | 'none'

export type Side = 'left' | 'right'

/** An Excalidraw drawing's scene: its elements, and the pictures they show. */
export interface ExcalidrawScene {
  elements: unknown[]
  files?: Record<string, ExcalidrawFile>
}

export interface ExcalidrawFile {
  id: string
  mimeType: string
  dataURL: string
  created: number
}

export interface Item extends Rect {
  id: Id
  kind: Kind
  color: string
  text: string
  fontSize: number
  /**
   * A shape or flowchart symbol whose text keeps `fontSize` (set with the text buttons) instead of
   * being sized to the shape. Either way it shrinks rather than spill out (see fitText.ts).
   */
  fontFixed?: true
  /** Stroke points of a `pen` item, in world coordinates. */
  points?: Vec[]
  strokeWidth?: number
  /** Mind-map node: its parent node, or undefined for the central (root) node. */
  parent?: Id
  /** Mind-map node directly under the root: which side of the root it grows on. */
  side?: Side
  /** Mind-map node moved by hand: how far it (and its branch) sits from where the layout would put it. */
  offset?: Vec
  /** Mind-map node: its children are hidden. */
  collapsed?: boolean
  /** Flowchart symbol of a `flow` item. */
  shape?: FlowShape
  /** Free-text description of the object, shown above its comments. */
  description?: string
  /** Work notes (comments) on this object, oldest first. */
  notes?: Note[]
  /** Image data URL of an `image` item. */
  src?: string
  /** Drawn by hand: a wobbly outline and handwriting (see sketch.ts). */
  sketch?: true
  /** An `image` item drawn in Excalidraw: the scene, so it opens again for editing (`src` is its picture). */
  excalidraw?: ExcalidrawScene
  /** When a comment block was written. */
  createdAt?: number
  /** Runs of the flowchart this shape starts (runbook mode), oldest first. */
  runs?: RunRecord[]
  table?: TableData
  /** A view of one of the board's datasets (`data` items). */
  view?: DataView
  kanban?: KanbanData
  timeline?: TimelineData
  /** A sequence diagram's lanes and messages (see `sequence.ts`). */
  sequence?: SequenceData
  /** The web address and preview of a `link` card. */
  link?: LinkCard
  /** A link card for a wiki page (its title and opening words), opened beside the board. */
  page?: { board: string; page: string }
  /** Where the object leads: a wiki page, a board, an object or a web address (see itemLink.ts). */
  linkTo?: ItemLink
  /** A code block's language (an id from model/code; guessed when missing). */
  lang?: string
  /** Emoji reactions: who put each one on. */
  reactions?: Record<string, string[]>
  /** Dot votes, by vote card id (as text), then by person. */
  votes?: Record<string, Record<string, number>>
  /** On a vote card: what's being voted on and how. */
  poll?: Poll
  /** Can't be clicked, moved, edited or deleted until unlocked (right-click or Alt-click reaches it). */
  locked?: boolean
  /** Objects sharing a group id select and move together. */
  group?: string
  /** Where this object stands: to do, in progress, done… */
  status?: Status
  /** Who it's assigned to: people's names (their account names, with accounts). */
  assignees?: string[]
  /** How long it should take, in minutes (time tracked on it is measured against this). */
  estimate?: number
  /** Who last changed it (their name), for "Since you were here". */
  by?: string
  /** On a comment card: a private brainstorm round, and whether it was revealed. */
  brainstorm?: { by: string; revealed?: boolean }
  /** A sticky note written during an open brainstorm: only its writer sees it until the reveal. */
  hiddenBy?: string
  /** The brainstorm card (round) a hidden note was written in. */
  hiddenRound?: Id
  /** A flip card's other side (a sticky note with this is a flip card). Flipping swaps it with `text`. */
  back?: string
  /** A flip card showing its back. */
  flipped?: boolean
  /** On a comment card: a spinner wheel whose options are the card's lines, and its latest spin. */
  wheel?: { spin?: { at: number; from: number; to: number; result: number; label?: string } }
  /**
   * Made by MeetingNotes. On a meeting's frame: the file its record and replay are kept in, and the
   * detail its views are shown at. On a view made from the meeting's review (see
   * `meetingReview.ts`): which view it belongs to, the fingerprint it was made with (a hand edit
   * changes it, and a later review leaves it alone), and for an idea, when in the meeting it was said.
   */
  meeting?: { replay?: string; detail?: 1 | 2 | 3; mapDetail?: 1 | 2 | 3; view?: MeetingView; sig?: string; at?: number }
  /** Set only on the copy drawn for someone a hidden note is hidden from; never saved. */
  masked?: boolean
}

/** The views a meeting's review makes in its frame ('made': something else the meeting made). */
export type MeetingView = 'overview' | 'map' | 'timeline' | 'outcomes' | 'actions' | 'transcript' | 'made'
export const MEETING_VIEWS: ReadonlySet<string> = new Set(['overview', 'map', 'timeline', 'outcomes', 'actions', 'transcript', 'made'])

/** A dot vote:each person spreads `each` votes over the options; totals hidden until revealed. */
export interface Poll {
  options: Id[]
  each: number
  revealed: boolean
  ended?: boolean
}

export interface Connector {
  id: Id
  from: Id
  to: Id
  color: string
  label?: string
  /** Defaults to `straight`. */
  style?: ConnectorStyle
  /** Defaults to `end`. */
  arrows?: Arrowheads
  dashed?: boolean
  /** Where it's been bent to, from halfway between its two objects (so it moves with them). */
  bend?: Vec
  /** How far along the line its label sits, 0 to 1. Defaults to halfway. */
  labelAt?: number
}

export interface Board {
  version: number
  title: string
  /** An emoji that marks the board in lists, the tab title and links. */
  icon?: string
  /** Items in paint order; later items are drawn on top. Mind-map siblings keep this order too. */
  items: Item[]
  connectors: Connector[]
  nextId: Id
  /** Records shown by `data` items; several items can show the same dataset. */
  datasets?: Dataset[]
  /** A wiki: pages in a tree instead of a canvas. Set when it's made, never changed. */
  kind?: 'wiki'
  pages?: Page[]
  /** The pages' words, one per page (same id). */
  bodies?: PageBody[]
  /** Copies of what the pages embed, for friends who don't have those boards. */
  snaps?: Snap[]
  /** Saved versions of the pages, oldest first (see `revisions.ts`). */
  revs?: PageRev[]
  /** Files kept with the board (see `files.ts`). */
  files?: BoardFile[]
  /** A hand-drawn board: new objects come out drawn by hand (see `sketch.ts`). */
  sketch?: true
  /** Time people spent, and timers running now (see `timeTracking.ts`). */
  time?: TimeEntry[]
  /** A child board: the board it was divided from (see `divide.ts`). Set when it's made. */
  parent?: BoardParent
  /**
   * The board's brief: what it's for, in the words of the people who use it. The assistant is
   * given it with its own instructions in everything it does here (see `ai/brief.ts`).
   */
  brief?: string
}

/** The longest a board's brief can be (characters). */
export const BRIEF_MAX = 4000

/** The board a child board came from: the key links to it use, and its title then. */
export interface BoardParent {
  key: string
  title: string
}

/** What time was spent on: an object, a database record, a wiki page (or, left out, the board). */
export type TimeTarget = { item: Id } | { dataset: string; record: string } | { page: string }

/** Time someone spent: from `start` to `end`, or still running when `end` is missing. */
export interface TimeEntry {
  id: string
  /** Whose time: a person's name (their account name, with accounts). */
  who: string
  /** Their account, with accounts. */
  user?: string
  start: number
  end?: number
  on?: TimeTarget
  /** What the target was called when the time was logged, for when it's gone. */
  label?: string
  note?: string
  /** Who logged it, when it isn't `who` (time logged for someone else). */
  by?: string
}

/** A file kept with a board: its details (its bytes and text are in the file store). */
export interface BoardFile {
  id: string
  name: string
  /** Its media type, e.g. application/pdf. */
  type: string
  /** Bytes. */
  size: number
  /** When it was added. */
  at: number
  by?: string
  /** How much text was read out of it (none for a picture, or a file nothing could be read from). */
  chars?: number
  /** A PDF's pages, or a deck's slides. */
  pages?: number
  /** The wiki page made from it. */
  page?: string
  /** Its opening words, for lists and search. */
  excerpt?: string
  /** Its bytes are only in the browser that added it (the board wasn't shared then). */
  local?: true
  /** When it went to the trash. */
  trashed?: number
}

export const FORMAT_VERSION = 1

export const FILLS: readonly [string, string][] = [
  ['Yellow', '#fff9b1'],
  ['Orange', '#ffcd82'],
  ['Red', '#ffaaa5'],
  ['Pink', '#f6b9e6'],
  ['Violet', '#cdbcff'],
  ['Blue', '#aad2fa'],
  ['Cyan', '#aaebe8'],
  ['Green', '#cdeba5'],
  ['Gray', '#e2e2e6'],
  ['White', '#ffffff'],
]

export const INKS: readonly [string, string][] = [
  ['Black', '#1e1e24'],
  ['Gray', '#787882'],
  ['Red', '#dc3232'],
  ['Orange', '#e87814'],
  ['Green', '#1e9646'],
  ['Blue', '#2864dc'],
  ['Purple', '#823cc8'],
]

/** Branch colours handed out to a mind map's main branches, in order. */
export const BRANCHES: readonly [string, string][] = [
  ['Blue', '#4262ff'],
  ['Orange', '#f2862e'],
  ['Green', '#25a35a'],
  ['Pink', '#e0457b'],
  ['Purple', '#8a4fe0'],
  ['Teal', '#14a3a3'],
  ['Red', '#d93f3f'],
  ['Gold', '#c9a20a'],
]

export const MIND_ROOT_COLOR = '#1e1e24'
export const TEXT_ON_FILL = '#1e1e24'

/** Whether the item's colour is an ink (text/line) colour rather than a fill. */
export const usesInk = (k: Kind) => k === 'text' || k === 'pen'
export const hasText = (k: Kind) => k !== 'pen' && k !== 'image' && k !== 'link'
/** Objects with handles to drag. (A table's make it wider or narrower; it's as tall as its rows.) */
export const isResizable = (k: Kind) => k !== 'mind' && k !== 'sequence'
/** Objects with their own interactive content (live once selected). */
export const isWidget = (k: Kind) => k === 'table' || k === 'kanban' || k === 'timeline' || k === 'data'
/** Height of the draggable title strip on widgets. */
export const WIDGET_TITLE_H = 40

export function defaultSize(k: Kind): { w: number; h: number } {
  switch (k) {
    case 'sticky':
      return { w: 200, h: 200 }
    case 'rect':
      return { w: 220, h: 140 }
    case 'ellipse':
      return { w: 180, h: 180 }
    case 'text':
      return { w: 260, h: 44 }
    case 'frame':
      return { w: 800, h: 600 }
    case 'mind':
      return { w: 160, h: 52 }
    case 'flow':
      return { w: 170, h: 84 }
    case 'comment':
      return { w: 260, h: 150 }
    case 'image':
      return { w: 320, h: 240 }
    case 'table':
      return { w: 520, h: 220 }
    case 'kanban':
      return { w: 860, h: 460 }
    case 'timeline':
      return { w: 1000, h: 320 }
    case 'data':
      return { w: 760, h: 360 }
    case 'link':
      return { w: 360, h: 120 }
    case 'code':
      return { w: 460, h: 240 }
    case 'sequence':
      return { w: 400, h: 200 }
    case 'pen':
      return { w: 1, h: 1 }
  }
}

export function defaultColor(k: Kind): string {
  switch (k) {
    case 'sticky':
      return FILLS[0][1]
    case 'rect':
    case 'ellipse':
      return FILLS[6][1]
    case 'frame':
      return '#ffffff'
    case 'mind':
      return MIND_ROOT_COLOR
    case 'flow':
      return FLOW_SHAPES[1].color
    case 'comment':
      return '#fff4d6'
    case 'kanban':
      return '#eef0f5'
    case 'image':
    case 'table':
    case 'timeline':
    case 'data':
    case 'link':
      return '#ffffff'
    case 'code':
      return '#16181d'
    case 'sequence':
      return '#ffffff'
    case 'text':
    case 'pen':
      return INKS[0][1]
  }
}

export function defaultFontSize(k: Kind): number {
  switch (k) {
    case 'text':
      return 28
    case 'frame':
      return 18
    case 'flow':
      return 17
    case 'comment':
      return 16
    case 'code':
      return 14
    case 'table':
    case 'kanban':
    case 'timeline':
    case 'data':
      return 18
    default:
      return 22
  }
}

/** What an object is called in lists: comment cards that became a vote, brainstorm or wheel, and flip cards, get their own names. */
export function itemKindLabel(i: Pick<Item, 'kind' | 'poll' | 'brainstorm' | 'wheel' | 'back' | 'excalidraw'>): string {
  if (i.kind === 'comment') {
    if (i.poll) return 'Vote'
    if (i.brainstorm) return 'Private brainstorm'
    if (i.wheel) return 'Spinner wheel'
  }
  if (i.kind === 'sticky' && typeof i.back === 'string') return 'Flip card'
  if (i.kind === 'image' && i.excalidraw) return 'Excalidraw drawing'
  return KIND_LABELS[i.kind]
}

export const KIND_LABELS: Record<Kind, string> = {
  sticky: 'Sticky note',
  rect: 'Rectangle',
  ellipse: 'Ellipse',
  text: 'Text',
  frame: 'Frame',
  pen: 'Drawing',
  mind: 'Mind map idea',
  flow: 'Flowchart shape',
  comment: 'Comment block',
  image: 'Image',
  table: 'Table',
  kanban: 'Kanban board',
  timeline: 'Timeline',
  data: 'Database view',
  link: 'Link card',
  code: 'Code block',
  sequence: 'Sequence diagram',
}
