import { describe, expect, it } from 'vitest'
import { applyOps, type Op } from '../api/ops'
import { emptyBoard } from '../model/board'
import { fakeMeasure } from '../model/test-helpers'
import { Assistant, MEETING_NOTE } from './assistant'
import { type Backend, BackendError, type TurnRequest, type TurnResult } from './backends'
import { BUDGET, LEFT_OUT, type Message, SUMMARY_SYSTEM, clipped, fit, personIndices, saysTooLong, sizeOf, superseded } from './thread'

const BOARD = 'Board "Launch": ' + 'a note on the board. '.repeat(400)
const said = (text: string): Message => ({ role: 'user', content: [{ type: 'text', text }] })
const answer = (text: string): Message => ({ role: 'assistant', content: [{ type: 'text', text }] })
/** A stretch of a meeting as the assistant sends it: where, the instructions, the board, what was said. */
const stretch = (words: string) => said(`[Open: the canvas board "Launch"] [Nothing selected]\n${MEETING_NOTE}\n\n[The board now:]\n${BOARD}\n\n[Just said in the meeting:]\n${words}`)
/** What a model's server says when it's sent more than the model can take. */
const REFUSED =
  "The model server returned an error (400): This model's maximum context length is 262144 tokens. However, you requested 8192 output tokens and your prompt contains at least 253953 input tokens, for a total of at least 262145 tokens. Please reduce the length of the input prompt or the number of requested output tokens."

describe('a spoken turn that is no longer the latest', () => {
  it('loses its copy of the board and its instructions, and keeps what was said', () => {
    const messages = [stretch('[Sam] the launch moves to June'), answer('Noted.'), stretch('[Jo] then the venue has to change'), answer('Noted.')]
    const out = superseded(messages)
    const first = (out[0].content as { text: string }[])[0].text
    expect(first).toBe('[Open: the canvas board "Launch"] [Nothing selected]\n[MeetingNotes: a stretch of the meeting]\n\n[The board then: left out, it has changed since]\n\n[Just said in the meeting:]\n[Sam] the launch moves to June')
    // The latest stretch is whole: its board is the board now.
    expect(out[2]).toBe(messages[2])
    expect(out[1]).toBe(messages[1])
    // Done once: the same messages come back as the same objects, so nothing is read again for it.
    const again = superseded(out)
    expect(again.every((m, i) => m === out[i])).toBe(true)
  })

  it('does the same for a turn that ends at the board (an agenda, the start of guided thinking)', () => {
    const agenda = said(`[Open: the canvas board "Launch"] [Nothing selected]\n[MeetingNotes: a meeting is starting, and you'll take its notes on this board. Suggest an agenda.]\n\n[The board now:]\n${BOARD}`)
    const out = superseded([agenda, answer('An agenda.'), stretch('[Sam] hello')])
    expect((out[0].content as { text: string }[])[0].text).toBe('[Open: the canvas board "Launch"] [Nothing selected]\n[MeetingNotes: a stretch of the meeting]\n\n[The board then: left out, it has changed since]')
  })

  it('keeps only the latest turn’s board when turns whose requests failed are all in one message', () => {
    // A request that fails leaves its words unanswered, and the next stretch joins them.
    const pile: Message = { role: 'user', content: ['[Sam] one', '[Jo] two', '[Sam] three'].map((w) => (stretch(w).content as { type: 'text'; text: string }[])[0]) }
    const out = superseded([stretch('[Jo] before'), answer('Noted.'), pile])
    const texts = (out[2].content as { text: string }[]).map((b) => b.text)
    expect(texts[0]).toContain('[The board then: left out')
    expect(texts[0]).toContain('[Sam] one')
    expect(texts[1]).toContain('[The board then: left out')
    expect(texts[2]).toBe((pile.content as { text: string }[])[2].text)
    expect(JSON.stringify(out).split('[The board now:]').length - 1).toBe(1)
    expect(JSON.stringify(out[0])).toContain('[The board then: left out')
  })

  it('leaves alone what has no board in it', () => {
    const messages = [said('what is on the trip wiki?'), answer('The hotel.'), said('and the flights?')]
    expect(superseded(messages).every((m, i) => m === messages[i])).toBe(true)
  })
})

describe('a conversation held to the most a model can take', () => {
  const long = Array.from({ length: 30 }, (_, k) => [
    said(`point ${k}: ${'y'.repeat(2000)}`),
    { role: 'assistant', content: [{ type: 'tool_use', id: `t${k}`, name: 'read_board', input: {} }] } as Message,
    { role: 'user', content: [{ type: 'tool_result', tool_use_id: `t${k}`, content: 'the board' }] } as Message,
    answer(`answer ${k}`),
  ]).flat()

  it('is the same when it already fits', () => {
    expect(fit(long, 1_000_000)).toBe(long)
  })

  it('loses its oldest exchanges, whole, and says so', () => {
    const out = fit(long, 20_000)
    expect(sizeOf(out)).toBeLessThanOrEqual(20_000)
    expect(sizeOf(out)).toBeGreaterThan(14_000)
    expect((out[0].content as { text: string }[])[0].text).toBe(LEFT_OUT)
    // It begins at something the person said, and every result left has its call.
    expect(JSON.stringify(out[0])).toMatch(/point \d+/)
    const calls = new Set(out.flatMap((m) => (typeof m.content === 'string' ? [] : m.content.flatMap((b) => (b.type === 'tool_use' ? [b.id] : [])))))
    const results = out.flatMap((m) => (typeof m.content === 'string' ? [] : m.content.flatMap((b) => (b.type === 'tool_result' ? [b.tool_use_id] : []))))
    expect(results.length).toBeGreaterThan(0)
    expect(results.every((id) => calls.has(id))).toBe(true)
    // The latest words are there; the first are not.
    expect(JSON.stringify(out)).toContain('point 29')
    expect(JSON.stringify(out)).not.toContain('point 0:')
  })

  it('keeps the latest exchange whatever its size', () => {
    const out = fit(long, 500)
    expect(personIndices(out)).toEqual([0])
    expect(JSON.stringify(out)).toContain('point 29')
    expect(JSON.stringify(out)).toContain('answer 29')
    // One exchange alone has nothing older to lose.
    const one = [said('y'.repeat(5000)), answer('ok')]
    expect(sizeOf(fit(one, 500))).toBe(sizeOf(one))
  })

  it('drops the oldest words of a latest message that is many turns in one', () => {
    const pile: Message = { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't9', content: 'Applied.' }, ...Array.from({ length: 40 }, (_, k) => ({ type: 'text' as const, text: `unanswered ${k}: ${'z'.repeat(1000)}` }))] }
    const messages = [said('start'), { role: 'assistant', content: [{ type: 'tool_use', id: 't9', name: 'propose_changes', input: {} }] } as Message, pile]
    const out = fit(messages, 10_000)
    expect(sizeOf(out)).toBeLessThanOrEqual(10_000)
    expect(sizeOf(out)).toBeGreaterThan(7_000)
    expect(out).toHaveLength(1)
    const texts = (out[0].content as { type: string; text: string }[]).map((b) => b.text)
    expect(texts[0]).toBe(LEFT_OUT)
    expect(texts.at(-1)).toContain('unanswered 39:')
    expect(JSON.stringify(out)).not.toContain('unanswered 0:')
    // The result for a call that's no longer there goes with it.
    expect(JSON.stringify(out)).not.toContain('tool_result')
    // The same when that message is all there is.
    const alone = fit([{ role: 'user', content: (pile.content as unknown[]).slice(1) } as Message], 10_000)
    expect(sizeOf(alone)).toBeLessThanOrEqual(10_000)
    expect(JSON.stringify(alone)).toContain('unanswered 39:')
  })

  it('drops old reads before it drops what was said', () => {
    const messages = [stretch('[Sam] the launch moves to June'), answer('Noted.'), stretch('[Jo] then the venue has to change'), answer('Noted.'), stretch('[Sam] agreed'), answer('Noted.')]
    const out = fit(messages, sizeOf(messages) - 1000)
    expect(JSON.stringify(out)).toContain('the launch moves to June')
    expect(JSON.stringify(out)).not.toContain(LEFT_OUT)
  })

  it('clips a long text to its beginning and, mostly, its end', () => {
    const text = `START ${'m'.repeat(10_000)} END`
    const out = clipped(text, 1000)
    expect(out.length).toBeLessThan(1100)
    expect(out.startsWith('START')).toBe(true)
    expect(out.endsWith('END')).toBe(true)
    expect(out).toContain('a part left out here')
    expect(clipped('short', 1000)).toBe('short')
  })

  it('knows a server saying it was sent too much from any other failure', () => {
    expect(saysTooLong(new BackendError(REFUSED, 400))).toBe(true)
    expect(saysTooLong(new Error('400 {"type":"error","error":{"type":"invalid_request_error","message":"prompt is too long: 215000 tokens > 200000 maximum"}}'))).toBe(true)
    expect(saysTooLong(new Error("This model's maximum context length is 8192 tokens. However, your messages resulted in 9000 tokens."))).toBe(true)
    expect(saysTooLong(new Error('The model server returned an error (400): the request exceeds the available context size, try increasing it'))).toBe(true)
    expect(saysTooLong(new Error('The agent stopped with code 1: Prompt is too long'))).toBe(true)
    expect(saysTooLong(new BackendError('The model server returned an error (400): "auto" tool choice requires --enable-auto-tool-choice', 400))).toBe(false)
    expect(saysTooLong(new Error('Couldn’t reach the model server'))).toBe(false)
    expect(saysTooLong(null)).toBe(false)
  })
})

/**
 * A meeting's note-taker standing in for a model: each stretch adds a note to the board. `summary`:
 * what asking it to summarise does. `limit`: it refuses anything longer, as a model's server does.
 */
function meeting(o: { summary: 'works' | 'fails' | 'empty'; limit?: number; down?: () => boolean }) {
  let board = emptyBoard('Long meeting')
  const sent: number[] = []
  const tally = { summaries: 0, refused: 0, n: 0, summaryMost: 0 }
  const backend: Backend = {
    label: 'sim',
    async turn(req: TurnRequest): Promise<TurnResult> {
      const size = sizeOf(req.messages)
      if (req.system === SUMMARY_SYSTEM) {
        tally.summaries++
        tally.summaryMost = Math.max(tally.summaryMost, size)
        if (o.summary === 'fails') throw new Error('500')
        return { content: o.summary === 'empty' ? [] : [{ type: 'text', text: 'They talked the plan through. '.repeat(20), citations: null }], stop: 'end_turn' }
      }
      if (size > (o.limit ?? Infinity)) {
        tally.refused++
        throw new BackendError(REFUSED, 400)
      }
      sent.push(size)
      if (o.down?.()) throw new BackendError('The model server returned an error (503): overloaded', 503)
      tally.n++
      return {
        content: [{ type: 'tool_use', id: `t${tally.n}`, name: 'propose_changes', input: { summary: `Notes ${tally.n}`, ops: [{ op: 'createNote', text: `Point ${tally.n}: ${'the team agreed on something worth writing down. '.repeat(4)}` }] } }],
        stop: 'tool_use',
      } as TurnResult
    },
  }
  const assistant = new Assistant(backend, { board: () => board, measure: fakeMeasure, selection: () => [] })
  const statuses: string[] = []
  const on = {
    text: () => {},
    status: (s: string | null) => void (s && statuses.push(s)),
    proposal: () => {},
    apply: (p: { ops: Op[] }) => {
      board = applyOps(board, p.ops, { measure: fakeMeasure }).board
      return true
    },
  }
  let heard = 0
  /** Hears that many stretches more. `failing`: a stretch whose request fails is left, as the panel leaves it. */
  const hear = async (turns: number, failing = false) => {
    for (let k = 0; k < turns; k++) {
      const go = assistant.send(`[Voice ${heard % 4}] stretch ${heard}: ${'and so we were saying that the thing is what it is, you know. '.repeat(40)}`, on, undefined, [], 'meeting')
      heard++
      await (failing ? go.catch(() => {}) : go)
      await new Promise((r) => setTimeout(r, 0))
    }
  }
  return { assistant, sent, tally, hear, statuses, backend }
}

describe('a meeting hours long', () => {
  it('sends each stretch with one copy of the board, however far in it is', async () => {
    const m = meeting({ summary: 'works' })
    await m.hear(150)
    // Before, every stretch kept its own copy of the board and the instructions: a dozen of them
    // went with each request, and more once summaries fell behind.
    const last = JSON.stringify(m.assistant.messages)
    expect(last.split('[The board now:]').length - 1).toBeLessThanOrEqual(1)
    expect(Math.max(...m.sent)).toBeLessThan(BUDGET.summarise + 60_000)
    // Summarised a batch at a time, not after every stretch.
    expect(m.tally.summaries).toBeGreaterThan(0)
    expect(m.tally.summaries).toBeLessThan(10)
    expect(last).toContain('stretch 149')
  }, 60_000)

  it.each(['fails', 'empty'] as const)('stays within the most a model can take when summarising %s', async (summary) => {
    const m = meeting({ summary })
    await m.hear(150)
    expect(Math.max(...m.sent)).toBeLessThanOrEqual(BUDGET.most)
    // And a summary that keeps failing stops being asked for.
    expect(m.tally.summaries).toBe(3)
    const now = JSON.stringify(m.assistant.messages)
    expect(now).toContain(LEFT_OUT)
    expect(now).toContain('stretch 149')
    expect(now).not.toContain('stretch 0:')
  }, 60_000)

  it('makes room and asks again when the model’s server says it was sent too much', async () => {
    const m = meeting({ summary: 'fails', limit: 120_000 })
    await m.hear(120)
    // Every stretch got its notes: none was left as an error for the person to deal with.
    expect(m.tally.n).toBe(120)
    // And having been told once, it stays under what that server takes.
    expect(m.tally.refused).toBeGreaterThan(0)
    expect(m.tally.refused).toBeLessThanOrEqual(2)
    expect(JSON.stringify(m.assistant.messages)).toContain('stretch 119')
    // What the person saw of it: a word while it made room, as often as it was refused.
    expect(m.statuses.filter((s) => s === 'Making room…')).toHaveLength(m.tally.refused)
    // Held to less from then on: the summary comes sooner than it would for a model with all the room.
    expect(m.tally.summaries).toBeGreaterThan(0)
    expect(Math.max(...m.sent.slice(-40))).toBeLessThan(100_000)
  }, 60_000)

  it('gives a conversation moved to another model that model’s own room', async () => {
    const m = meeting({ summary: 'fails', limit: 120_000 })
    await m.hear(60)
    expect(m.tally.refused).toBeGreaterThan(0)
    const small = Math.max(...m.sent.slice(-10))
    // The same conversation, now on a model that takes anything.
    let most = 0
    m.assistant.backend = { label: 'roomy', turn: (req, on, signal) => ((most = Math.max(most, sizeOf(req.messages))), m.backend.turn({ ...req, messages: [] }, on, signal)) }
    await m.hear(80)
    expect(most).toBeGreaterThan(small * 1.5)
  }, 60_000)

  it('summarises in batches for a model with little room, not after every stretch', async () => {
    const m = meeting({ summary: 'works', limit: 120_000 })
    await m.hear(120)
    expect(m.tally.n).toBe(120)
    expect(m.tally.summaries).toBeLessThan(40)
  }, 60_000)

  it('gets over a model server that was down for a while: one board goes with what was missed, and then it’s noted', async () => {
    let down = false
    const m = meeting({ summary: 'works', down: () => down })
    await m.hear(5)
    down = true
    await m.hear(60, true)
    // Each stretch that failed joined the ones before it, unanswered. Before, each brought its own
    // copy of the board and the instructions, and nothing ever took them out again.
    expect(m.assistant.messages.at(-1)!.role).toBe('user')
    expect(Math.max(...m.sent)).toBeLessThan(BUDGET.most)
    const asked = JSON.stringify(m.assistant.messages)
    expect(asked.split('[The board now:]').length - 1).toBe(1)
    expect(asked).toContain('stretch 6:')
    down = false
    await m.hear(1)
    // Five noted before, and now the one that carries everything missed.
    expect(m.tally.n).toBe(6)
    expect(m.assistant.messages.at(-1)!.role).toBe('user')
    expect(JSON.stringify(m.assistant.messages.at(-1))).toContain('Applied to the board')
  }, 60_000)

  it('gets a conversation that was already far too long going again by itself', async () => {
    const m = meeting({ summary: 'fails', limit: 120_000 })
    // As a browser kept it from before: hundreds of stretches, each with its board, in one message.
    m.assistant.messages = [{ role: 'user', content: Array.from({ length: 300 }, (_, k) => (stretch(`[Sam] old stretch ${k}: ${'said then. '.repeat(200)}`).content as { type: 'text'; text: string }[])[0]) }]
    expect(sizeOf(m.assistant.messages)).toBeGreaterThan(3_000_000)
    await m.hear(3)
    expect(m.tally.n).toBe(3)
    expect(m.tally.refused).toBeLessThanOrEqual(3)
    expect(sizeOf(m.assistant.messages)).toBeLessThan(120_000)
    expect(JSON.stringify(m.assistant.messages)).toContain('stretch 2:')
  }, 60_000)

  it('gives a summary no more than it can take, of however much there is to summarise', async () => {
    const m = meeting({ summary: 'works' })
    m.assistant.messages = Array.from({ length: 40 }, (_, k) => [said(`earlier ${k}: ${'w'.repeat(8000)}`), answer('Noted.')]).flat()
    await m.hear(1)
    expect(m.tally.summaries).toBe(1)
    expect(m.tally.summaryMost).toBeGreaterThan(BUDGET.summary / 2)
    expect(m.tally.summaryMost).toBeLessThan(BUDGET.summary + 2000)
  })

  it('says so when even the latest exchange alone is too much', async () => {
    const m = meeting({ summary: 'works', limit: 1000 })
    await expect(m.hear(1)).rejects.toThrow(/maximum context length/)
    expect(m.tally.refused).toBe(1)
  })
})
