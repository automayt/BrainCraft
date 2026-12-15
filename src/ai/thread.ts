/**
 * Keeping one long conversation with the assistant light, without interrupting it.
 *
 * The boards and wikis are the memory: what's on them can always be read again. So old copies of
 * what was read (board snapshots sent with spoken turns, pages, files, linked content, pictures) are
 * dropped first, in batches so most requests keep the same beginning (which model servers reuse
 * rather than read again). Only when that isn't enough is the oldest part summarised, in the
 * background, keeping the latest exchanges word for word. Pure functions over the messages.
 *
 * Two things hold whatever a summary does (it can fail, come back empty, or fall behind): a
 * spoken turn's copy of the board and its instructions stay only on the latest turn (`superseded`),
 * and a conversation over the most a model can take loses its oldest part outright (`fit`).
 */

import type Anthropic from '@anthropic-ai/sdk'

export type Message = Anthropic.Beta.BetaMessageParam
type Block = Exclude<Message['content'], string>[number]

/** About how big the conversation is, in characters (a token is about four). */
export const sizeOf = (messages: readonly Message[]) => JSON.stringify(messages).length

/** The indices of the person's messages: user messages with words in them (not only tool results). */
export function personIndices(messages: readonly Message[]): number[] {
  const out: number[] = []
  messages.forEach((m, i) => {
    if (m.role !== 'user') return
    if (typeof m.content === 'string' || m.content.some((b) => b.type === 'text')) out.push(i)
  })
  return out
}

const BOARD_START = '\n\n[The board now:]\n'
/** What follows the board in a spoken turn: the person's words, or a stretch of a meeting. */
const SAID = '\n\nThey said: '
const JUST_SAID = '\n\n[Just said in the meeting:]\n'
const LINKED = '\n\n[What the message links to, read for you:]'
/** The long instructions sent with each spoken turn, by how they begin, and the mark older copies shrink to. */
const NOTES: [string, string][] = [
  ['[Live:', '[Live: spoken]'],
  ['[MeetingNotes:', '[MeetingNotes: a stretch of the meeting]'],
  ['[Guided:', '[Guided: a turn of it]'],
]

/**
 * A spoken turn without its copy of the board and its instructions: where it was and what was
 * said stay. The next turn brings both again, so an older copy only takes room.
 */
function withoutBoard(t: string): string {
  const b = t.indexOf(BOARD_START)
  if (b < 0) return t
  const ends = [SAID, JUST_SAID].map((m) => t.indexOf(m, b)).filter((i) => i > b)
  const s = ends.length ? Math.min(...ends) : t.length
  // The first line says where they were; the instructions run from there to the board.
  const nl = t.indexOf('\n')
  const note = nl >= 0 && nl < b ? NOTES.find(([starts]) => t.startsWith(starts, nl + 1)) : undefined
  return `${note ? `${t.slice(0, nl + 1)}${note[1]}` : t.slice(0, b)}\n\n[The board then: left out, it has changed since]${t.slice(s)}`
}

/** Old words: the board snapshot, the spoken turn's instructions and what was linked left out. */
function lighterText(t: string): string {
  const out = withoutBoard(t)
  const l = out.indexOf(LINKED)
  return l >= 0 ? `${out.slice(0, l)}\n\n[What it linked to was read here; left out]` : out
}

/**
 * Every spoken turn but the latest without its copy of the board and its instructions. A meeting
 * sends both with each stretch, so hours of one would otherwise carry hundreds of old boards.
 * Turns whose request failed are all in one message (the next words join what's still unanswered),
 * so it's the latest turn's words that are kept whole, not the latest message. Messages that don't
 * change are the same objects as before.
 */
export function superseded(messages: readonly Message[]): Message[] {
  // The latest words with a board in them: message and block.
  let at: [number, number] | null = null
  messages.forEach((m, i) => {
    if (m.role !== 'user' || typeof m.content === 'string') return
    m.content.forEach((b, k) => {
      if (b.type === 'text' && b.text.includes(BOARD_START)) at = [i, k]
    })
  })
  if (!at) return messages as Message[]
  const [mi, bi] = at as [number, number]
  return messages.map((m, i) => {
    if (i > mi || m.role !== 'user' || typeof m.content === 'string') return m
    let changed = false
    const content = m.content.map((b, k) => {
      if (b.type !== 'text' || (i === mi && k === bi)) return b
      const text = withoutBoard(b.text)
      if (text === b.text) return b
      changed = true
      return { ...b, text }
    })
    return changed ? ({ ...m, content } as Message) : m
  })
}

/** A result longer than this, from before the latest exchanges, is left out (it can be read again). */
const BIG_RESULT = 600

function lighterBlock(b: Block): Block {
  if (b.type === 'text') return { ...b, text: lighterText(b.text) }
  if (b.type === 'image') return { type: 'text', text: '[A picture was sent here.]' }
  if (b.type === 'tool_result') {
    const text = typeof b.content === 'string' ? b.content : JSON.stringify(b.content ?? '')
    if (text.length <= BIG_RESULT) return b
    return { ...b, content: `[${text.length.toLocaleString('en')} characters read here earlier; left out to save room. Read it again if you need it.]` }
  }
  if (b.type === 'tool_use' && (b.name === 'propose_changes' || b.name === 'propose_elsewhere')) {
    const input = (b.input ?? {}) as { summary?: unknown; ops?: unknown[] }
    const n = Array.isArray(input.ops) ? input.ops.length : 0
    if (JSON.stringify(input).length <= BIG_RESULT) return b
    return { ...b, input: { summary: input.summary, ops: [], left_out: `${n} operations, left out to save room` } }
  }
  return b
}

/**
 * Leaves out what was read before the last `keep` exchanges: board snapshots, pages, files, linked
 * content, pictures, and the operations of changes already made. What was said stays.
 */
export function dropStale(messages: readonly Message[], keep: number): Message[] {
  const people = personIndices(messages)
  if (people.length <= keep) return [...messages]
  const cut = people[people.length - keep]
  return messages.map((m, i) => (i >= cut || typeof m.content === 'string' ? m : { ...m, content: m.content.map(lighterBlock) } as Message))
}

export interface Budget {
  /** Past this size (characters), stale reads are dropped. */
  drop: number
  /** Past this, after dropping, the oldest part is summarised. */
  summarise: number
  /** Exchanges kept whole when dropping. */
  keepWhole: number
  /** Exchanges kept word for word when summarising. */
  keepWords: number
  /** The most a conversation may hold when it's sent: past this, its oldest part is left out. */
  most: number
  /** The most of a conversation given to be summarised at once. */
  summary: number
}

export const BUDGET: Budget = { drop: 90_000, summarise: 160_000, keepWhole: 3, keepWords: 12, most: 400_000, summary: 120_000 }

/** The conversation as plain text, for summarising (results shortened). */
export function transcript(messages: readonly Message[]): string {
  const lines: string[] = []
  for (const m of messages) {
    const who = m.role === 'user' ? 'Person' : 'Assistant'
    if (typeof m.content === 'string') {
      lines.push(`${who}: ${m.content}`)
      continue
    }
    for (const b of m.content) {
      if (b.type === 'text') lines.push(`${who}: ${lighterText(b.text)}`)
      else if (b.type === 'tool_use') {
        const input = (b.input ?? {}) as { summary?: string }
        lines.push(`(Assistant used ${b.name}${input.summary ? `: ${input.summary}` : ''})`)
      } else if (b.type === 'tool_result') {
        const text = typeof b.content === 'string' ? b.content : JSON.stringify(b.content ?? '')
        lines.push(`(Result: ${text.slice(0, 300)}${text.length > 300 ? '…' : ''})`)
      }
    }
  }
  return lines.join('\n')
}

export const SUMMARY_SYSTEM = `You keep the memory of a conversation between a person and the assistant in BrainCraft (boards and wikis). Summarise the earlier part of their conversation you're given, for the assistant to carry on from: what the person is working on and why, decisions and preferences they stated, what was made or changed on which board or wiki, and anything still open. Be specific (names, numbers, titles) and brief: a few short paragraphs or bullets. Leave out what's on the boards themselves; that can be read again.`

/**
 * Replaces everything before `firstKept` (a message still in `messages`) with `summary`, put at
 * the start of that message; results for tool calls no longer there are dropped. Unchanged when
 * `firstKept` is gone.
 */
export function withSummary(messages: readonly Message[], firstKept: Message, summary: string): Message[] {
  const at = messages.indexOf(firstKept)
  if (at < 0) return [...messages]
  return startingAt(messages, at, `[Earlier in this conversation, summarised:]\n${summary.trim()}`)
}

/** The conversation from the person's message at `at` on, with `lead` in place of what came before. */
function startingAt(messages: readonly Message[], at: number, lead: string): Message[] {
  const head = messages[at].content
  const rest = typeof head === 'string' ? [{ type: 'text' as const, text: head }] : head.filter((b) => b.type !== 'tool_result')
  return [{ role: 'user', content: [{ type: 'text', text: lead }, ...rest] }, ...messages.slice(at + 1)]
}

export const LEFT_OUT = '[The earlier part of this conversation was left out to make room. What was made is on the boards and wikis, and can be read again.]'

/**
 * The conversation in no more than `most` characters, whatever it takes: old reads go first (all
 * but the latest exchange's), then the oldest exchanges, a whole one at a time, and then, of a
 * latest message that is many turns in one (each one's request failed, and the next joined it),
 * its oldest words. The latest words and what followed them always stay, however long. Unchanged
 * (the same array) when it already fits.
 */
export function fit(messages: readonly Message[], most: number): Message[] {
  if (sizeOf(messages) <= most) return messages as Message[]
  const light = dropStale(messages, 1)
  if (sizeOf(light) <= most) return light
  const people = personIndices(light)
  if (!people.length) return light
  // How much there is from each message on, to find the cut without measuring the whole again.
  const from: number[] = Array.from({ length: light.length + 1 }, () => 0)
  for (let i = light.length - 1; i >= 0; i--) from[i] = from[i + 1] + JSON.stringify(light[i]).length + 1
  const room = most - LEFT_OUT.length - 60
  const at = people.slice(1).find((i) => from[i] <= room)
  if (at !== undefined) return startingAt(light, at, LEFT_OUT)
  // Even the latest exchange is too much. Its first message is all that can give: its oldest
  // words and pictures go, one at a time, and the last of them stay.
  const last = people[people.length - 1]
  const head = light[last].content
  if (typeof head === 'string') return people.length > 1 ? startingAt(light, last, LEFT_OUT) : light
  const words = head.filter((b) => b.type !== 'tool_result')
  let over = from[last] - room
  let drop = 0
  while (over > 0 && drop < words.length - 1) over -= JSON.stringify(words[drop++]).length + 1
  if (!drop) return people.length > 1 ? startingAt(light, last, LEFT_OUT) : light
  const kept = new Set(words.slice(drop))
  const shorter = { ...light[last], content: head.filter((b) => b.type !== 'tool_result' && kept.has(b)) } as Message
  return startingAt([...light.slice(0, last), shorter, ...light.slice(last + 1)], last, LEFT_OUT)
}

/** A long text held to `most` characters: its beginning and, mostly, its end. */
export function clipped(text: string, most: number): string {
  if (text.length <= most) return text
  const head = Math.floor(most * 0.2)
  return `${text.slice(0, head)}\n[… a part left out here …]\n${text.slice(text.length - (most - head))}`
}

/** Whether a failure is the model's server saying it was sent more than the model can take. */
export function saysTooLong(err: unknown): boolean {
  const text = (err as { message?: unknown } | null)?.message
  return (
    typeof text === 'string' &&
    /context (?:length|window|size)|context[_ ]length[_ ]exceeded|prompt is too long|too many (?:input |prompt )?tokens|reduce the length|exceeds? the (?:available |maximum |model'?s? )*context/i.test(text)
  )
}

/** Where to cut for a summary: the person message starting the last `keep` exchanges, if there are more. */
export function summaryCut(messages: readonly Message[], keep: number): number | null {
  const people = personIndices(messages)
  return people.length > keep ? people[people.length - keep] : null
}
