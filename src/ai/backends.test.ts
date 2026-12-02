import { describe, expect, it } from 'vitest'
import { addItem, emptyBoard, newItem } from '../model/board'
import { fakeMeasure } from '../model/test-helpers'
import { Assistant, type Proposal, describeError } from './assistant'
import { BackendError, CommandBackend, FenceFilter, INVALID_TOOL, type Message, OpenAiBackend, commandPrompt, parseToolBlocks, toChatMessages, withoutThinking } from './backends'
import { connectionFor } from './settings'

const tools = [{ name: 'read_board', description: 'Describes the board', input_schema: { type: 'object' as const, properties: {} } }]

/** A fetch that answers chat completions with server-sent events, one reply per call, and keeps what was sent. */
function sseFetch(replies: object[][]) {
  const sent: { url: string; body: Record<string, unknown>; headers: Record<string, string> }[] = []
  const f = (async (url: string, init: RequestInit) => {
    sent.push({ url, body: JSON.parse(String(init.body)), headers: init.headers as Record<string, string> })
    const chunks = replies[sent.length - 1] ?? []
    const text = chunks.map((c) => `data: ${JSON.stringify(c)}\n\n`).join('') + 'data: [DONE]\n\n'
    return new Response(text, { status: 200, headers: { 'content-type': 'text/event-stream' } })
  }) as unknown as typeof fetch
  return { f, sent }
}

const delta = (d: object, finish: string | null = null) => ({ choices: [{ delta: d, finish_reason: finish }] })

describe('talking to OpenAI-compatible servers', () => {
  it('turns the conversation into chat messages: tool calls, their results, pictures', () => {
    const messages: Message[] = [
      { role: 'user', content: [{ type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'AAA' } }, { type: 'text', text: 'What is this?' }] },
      { role: 'assistant', content: [{ type: 'text', text: 'Let me look.' }, { type: 'tool_use', id: 'c1', name: 'read_board', input: {} }] },
      { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'c1', content: 'Board "Ideas": 2 objects' }] },
    ]
    const chat = toChatMessages('Be brief.', messages, tools, false)
    expect(chat[0]).toEqual({ role: 'system', content: 'Be brief.' })
    expect(chat[1]).toEqual({ role: 'user', content: [{ type: 'image_url', image_url: { url: 'data:image/png;base64,AAA' } }, { type: 'text', text: 'What is this?' }] })
    expect(chat[2]).toEqual({ role: 'assistant', content: 'Let me look.', tool_calls: [{ id: 'c1', type: 'function', function: { name: 'read_board', arguments: '{}' } }] })
    expect(chat[3]).toEqual({ role: 'tool', tool_call_id: 'c1', content: 'Board "Ideas": 2 objects' })
    // Without tool calling, the tools are described in the system prompt and calls written as blocks.
    const text = toChatMessages('Be brief.', messages, tools, true)
    expect(String(text[0].content)).toContain('```tool')
    expect(text[2]).toMatchObject({ role: 'assistant', content: expect.stringContaining('"name":"read_board"') })
    expect(text[3]).toMatchObject({ role: 'user', content: expect.stringContaining('Result of read_board:') })
  })

  it('streams words and gathers tool calls split across chunks', async () => {
    const { f, sent } = sseFetch([
      [
        delta({ content: 'Looking' }),
        delta({ content: '…' }),
        delta({ tool_calls: [{ index: 0, id: 'c9', function: { name: 'read_', arguments: '{"ki' } }] }),
        delta({ tool_calls: [{ index: 0, function: { name: 'board', arguments: 'nd":"sticky"}' } }] }, 'tool_calls'),
        { choices: [], usage: { prompt_tokens: 120, completion_tokens: 30 } },
      ],
    ])
    const b = new OpenAiBackend({ base: 'http://localhost:8000/v1/', apiKey: 'k', model: 'qwen3', label: 'qwen3', fetch: f })
    let streamed = ''
    const r = await b.turn({ system: 'S', messages: [{ role: 'user', content: 'Hi' }], tools }, (d) => (streamed += d))
    expect(streamed).toBe('Looking…')
    expect(r.stop).toBe('tool_use')
    expect(r.content.at(-1)).toMatchObject({ type: 'tool_use', id: 'c9', name: 'read_board', input: { kind: 'sticky' } })
    expect(r.usage).toEqual({ input: 120, output: 30 })
    expect(sent[0].url).toBe('http://localhost:8000/v1/chat/completions')
    expect(sent[0].headers.authorization).toBe('Bearer k')
    expect(sent[0].body).toMatchObject({ model: 'qwen3', stream: true, tools: [{ type: 'function', function: { name: 'read_board' } }] })
  })

  it('reads tool blocks out of the words for a model without tool calling, never showing them', async () => {
    const { f } = sseFetch([[delta({ content: 'One moment.\n``' }), delta({ content: '`tool\n{"name": "read_board", "input": {}}\n```' }, 'stop')]])
    const b = new OpenAiBackend({ base: 'http://x/v1', model: 'm', textTools: true, label: 'm', fetch: f })
    let streamed = ''
    const r = await b.turn({ system: 'S', messages: [{ role: 'user', content: 'Hi' }], tools }, (d) => (streamed += d))
    expect(streamed).not.toContain('```')
    expect(streamed.trim()).toBe('One moment.')
    expect(r.stop).toBe('tool_use')
    expect(r.content.map((c) => c.type)).toEqual(['text', 'tool_use'])
  })

  it('reports a server error in plain words', async () => {
    const f = (async () => new Response(JSON.stringify({ error: { message: '"auto" tool choice requires --enable-auto-tool-choice' } }), { status: 400 })) as unknown as typeof fetch
    const b = new OpenAiBackend({ base: 'http://x/v1', model: 'm', label: 'm', fetch: f })
    const err = await b.turn({ system: 'S', messages: [{ role: 'user', content: 'Hi' }], tools }, () => {}).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(BackendError)
    expect(describeError(err)).toMatch(/400.*enable-auto-tool-choice/)
  })

  it('runs the whole assistant loop on such a server: read, propose, answer', async () => {
    let b = emptyBoard('Ideas')
    ;[b] = addItem(b, newItem('sticky', { x: 0, y: 0, w: 100, h: 100 }, { text: 'Fast checkout' }))
    const { f, sent } = sseFetch([
      [delta({ tool_calls: [{ index: 0, id: 'a', function: { name: 'read_board', arguments: '{}' } }] }, 'tool_calls')],
      [delta({ tool_calls: [{ index: 0, id: 'b', function: { name: 'propose_changes', arguments: JSON.stringify({ summary: 'Add a note', ops: [{ op: 'createNote', text: 'Saved carts' }] }) } }] }, 'tool_calls')],
      [delta({ content: 'Added a note.' }, 'stop')],
    ])
    const proposals: Proposal[] = []
    let text = ''
    const a = new Assistant(new OpenAiBackend({ base: 'http://x/v1', model: 'm', label: 'm', fetch: f }), { board: () => b, measure: fakeMeasure, selection: () => [] })
    await a.send('Add an idea', { text: (t) => (text += t), status: () => {}, proposal: (p) => proposals.push(p) })
    expect(proposals).toHaveLength(1)
    expect(text).toBe('Added a note.')
    const third = sent[2].body.messages as { role: string; content: string }[]
    expect(third.at(-1)).toMatchObject({ role: 'tool', tool_call_id: 'b' })
    expect(third[3]).toMatchObject({ role: 'tool', content: expect.stringContaining('Board "Ideas"') })
  })
})

describe('tools described in the text', () => {
  it('finds tool blocks, and says when one can’t be read', () => {
    const r = parseToolBlocks('Sure.\n```tool\n{"name": "find", "input": {"query": "x"}}\n```\n```tool\n{oops}\n```')
    expect(r.text).toBe('Sure.')
    expect(r.uses[0]).toEqual({ name: 'find', input: { query: 'x' } })
    expect(r.uses[1].name).toBe(INVALID_TOOL)
    expect(parseToolBlocks('Just words, with ```code``` in them.')).toEqual({ text: 'Just words, with ```code``` in them.', uses: [] })
  })

  it('holds back a tool block as it streams, but never ordinary words', () => {
    let shown = ''
    const f = new FenceFilter((d) => (shown += d))
    for (const c of ['Hel', 'lo there', '\n`', '``to', 'ol\n{}```']) f.push(c)
    f.end()
    expect(shown).toBe('Hello there\n')
    shown = ''
    const g = new FenceFilter((d) => (shown += d))
    g.push('All done.')
    g.end()
    expect(shown).toBe('All done.')
  })
})

describe('a command-line agent on the server', () => {
  it('sends the whole conversation as one prompt and reads its tool blocks back', async () => {
    const sent: { url: string; body: { prompt: string }; headers: Record<string, string> }[] = []
    const f = (async (url: string, init: RequestInit) => {
      sent.push({ url, body: JSON.parse(String(init.body)), headers: init.headers as Record<string, string> })
      return new Response(JSON.stringify({ text: 'Checking.\n```tool\n{"name":"read_board","input":{}}\n```' }), { status: 200 })
    }) as unknown as typeof fetch
    const b = new CommandBackend({ base: 'http://srv:8080', password: 'pw', label: 'claude on this server', fetch: f })
    let shown = ''
    const r = await b.turn({ system: 'You help.', messages: [{ role: 'user', content: 'What’s here?' }], tools }, (d) => (shown += d))
    expect(sent[0].url).toBe('http://srv:8080/api/ai/command')
    expect(sent[0].headers['x-braincraft-ai-password']).toBe('pw')
    expect(sent[0].body.prompt).toContain('You help.')
    expect(sent[0].body.prompt).toContain('What’s here?')
    expect(sent[0].body.prompt).toContain('read_board: Describes the board')
    expect(shown).toBe('Checking.')
    expect(r.stop).toBe('tool_use')
    expect(commandPrompt({ system: 'S', messages: [{ role: 'user', content: 'Hi' }], tools }).trimEnd().endsWith('## You (the assistant)')).toBe(true)
    // A particular agent goes in the address.
    await new CommandBackend({ base: 'http://srv:8080/', agent: 'claude', label: 'x', fetch: f }).turn({ system: 'S', messages: [{ role: 'user', content: 'Hi' }], tools }, () => {})
    expect(sent[1].url).toBe('http://srv:8080/api/ai/command?agent=claude')
  })
})

describe('choosing where the assistant runs', () => {
  const ai = { available: true, password: false, providers: ['anthropic', 'openai', 'command'] as ('anthropic' | 'openai' | 'command')[], openaiModels: ['qwen3', 'llama'], textTools: true, command: 'claude', agents: [{ id: 'claude', label: 'Claude Code (claude -p)' }, { id: 'codex', label: 'Codex (codex exec)' }], agentsLocal: true }
  const base = { model: 'claude-opus-5-5' as const }
  it('picks the server’s provider and model, or your own model server', () => {
    expect(connectionFor({ ...base, mode: 'server' }, 'http://s/', ai)).toEqual({ kind: 'server', base: 'http://s/' })
    expect(connectionFor({ ...base, mode: 'server', provider: 'openai', serverModel: 'llama' }, 'http://s/', ai)).toMatchObject({ kind: 'openai', base: 'http://s/api/ai/openai', model: 'llama', textTools: true })
    expect(connectionFor({ ...base, mode: 'server', provider: 'command' }, 'http://s/', ai)).toMatchObject({ kind: 'command', base: 'http://s/', agent: 'claude', label: 'Claude Code (claude -p) on this server' })
    expect(connectionFor({ ...base, mode: 'server', provider: 'command', agent: 'codex' }, 'http://s/', ai)).toMatchObject({ agent: 'codex', label: 'Codex (codex exec) on this server' })
    // An agent the server no longer has: its first one.
    expect(connectionFor({ ...base, mode: 'server', provider: 'command', agent: 'gone' }, 'http://s/', ai)).toMatchObject({ agent: 'claude' })
    expect(connectionFor({ ...base, mode: 'openai', openaiBase: 'http://localhost:8000/v1', openaiModel: 'qwen3' }, null, ai)).toMatchObject({ kind: 'openai', base: 'http://localhost:8000/v1', model: 'qwen3', textTools: false })
    expect(connectionFor({ ...base, mode: 'openai', openaiBase: 'http://localhost:8000/v1' }, null, ai)).toBeNull()
    expect(connectionFor({ ...base, mode: 'server' }, 'http://s/', { ...ai, password: true })).toBeNull()
  })
})

describe('a model that thinks before it answers', () => {
  const ask = { system: 'S', messages: [{ role: 'user' as const, content: 'Review this meeting' }], tools: [] }
  const said = (r: { content: { type: string; text?: string }[] }) => r.content.flatMap((b) => (b.type === 'text' ? [b.text] : [])).join('')

  it('is asked again with its thinking off when it spent its whole answer thinking', async () => {
    const { f, sent } = sseFetch([
      // Thinking, kept apart from its words by the server (under either name), until the answer ran out.
      [delta({ reasoning_content: 'Let me go through the transcript. ' }), delta({ reasoning: 'First, the date…' }, 'length')],
      [delta({ content: 'Title: Launch planning' }, 'stop')],
    ])
    const b = new OpenAiBackend({ base: 'http://x/v1', model: 'm', label: 'm', fetch: f })
    let streamed = ''
    const r = await b.turn(ask, (d) => (streamed += d))
    expect(said(r)).toBe('Title: Launch planning')
    expect(r.stop).toBe('end_turn')
    // Its thinking was never shown as words.
    expect(streamed).toBe('Title: Launch planning')
    expect(sent).toHaveLength(2)
    expect(sent[0].body.chat_template_kwargs).toBeUndefined()
    expect(sent[1].body.chat_template_kwargs).toEqual({ enable_thinking: false })
    expect(sent[1].body.messages).toEqual(sent[0].body.messages)
  })

  it('is asked once only when it answered, however much it thought', async () => {
    const { f, sent } = sseFetch([[delta({ reasoning: 'Thinking it over. ' }), delta({ content: 'Done.' }, 'stop')]])
    const r = await new OpenAiBackend({ base: 'http://x/v1', model: 'm', label: 'm', fetch: f }).turn(ask, () => {})
    expect(said(r)).toBe('Done.')
    expect(r.thought).toBe('Thinking it over. '.length)
    expect(sent).toHaveLength(1)
    // An answer cut off part way is no reason either: that's carried on, not started again.
    const cut = sseFetch([[delta({ content: 'Title: Launch\nOutcomes:' }, 'length')]])
    const part = await new OpenAiBackend({ base: 'http://x/v1', model: 'm', label: 'm', fetch: cut.f }).turn(ask, () => {})
    expect(part.stop).toBe('max_tokens')
    expect(cut.sent).toHaveLength(1)
  })

  it('keeps the first reply when the server won’t be told not to think, or still writes nothing', async () => {
    let n = 0
    const refusing = (async () => {
      n++
      if (n === 1) return new Response(`data: ${JSON.stringify(delta({ reasoning: 'Hmm. ' }, 'length'))}\n\ndata: [DONE]\n\n`, { status: 200 })
      return new Response(JSON.stringify({ error: { message: 'This server doesn’t pass on "chat_template_kwargs"' } }), { status: 400 })
    }) as unknown as typeof fetch
    const r = await new OpenAiBackend({ base: 'http://x/v1', model: 'm', label: 'm', fetch: refusing }).turn(ask, () => {})
    expect(n).toBe(2)
    expect(r).toMatchObject({ content: [], stop: 'max_tokens', thought: 5 })
    // Asked without thinking and still nothing: said as it is, and not asked a third time.
    const { f, sent } = sseFetch([[delta({ reasoning: 'Hmm. ' }, 'length')], [delta({}, 'length')]])
    const still = await new OpenAiBackend({ base: 'http://x/v1', model: 'm', label: 'm', fetch: f }).turn(ask, () => {})
    expect(still).toMatchObject({ content: [], stop: 'max_tokens' })
    expect(sent).toHaveLength(2)
  })

  it('gives an answer that has to be whole all the room the server has, and holds the rest to a limit', async () => {
    const usual = sseFetch([[delta({ content: 'Hi.' }, 'stop')]])
    await new OpenAiBackend({ base: 'http://x/v1', model: 'm', label: 'm', fetch: usual.f }).turn(ask, () => {})
    expect(usual.sent[0].body.max_tokens).toBe(8192)
    const whole = sseFetch([[delta({ reasoning: 'Long thought. ' }, 'length')], [delta({ content: 'Title: Launch' }, 'stop')]])
    await new OpenAiBackend({ base: 'http://x/v1', model: 'm', label: 'm', fetch: whole.f }).turn({ ...ask, room: 'most' }, () => {})
    // No limit sent: the server allows what's left of the model's context. The same when asked again.
    expect('max_tokens' in whole.sent[0].body).toBe(false)
    expect('max_tokens' in whole.sent[1].body).toBe(false)
    expect(whole.sent[1].body.chat_template_kwargs).toEqual({ enable_thinking: false })
  })

  it('leaves out thinking that comes inside its words, finished or cut off', async () => {
    expect(withoutThinking('<think>\nThe date first.\n</think>\n\nTitle: Launch')).toBe('Title: Launch')
    expect(withoutThinking('Title: Launch\n<thinking>again</thinking>\nOutcomes:')).toBe('Title: Launch\n\nOutcomes:')
    expect(withoutThinking('<think>never finished, the answer ran out')).toBe('')
    expect(withoutThinking('No thinking here.')).toBe('No thinking here.')
    // Thinking in the words until the answer ran out: nothing was written, so it's asked again without.
    const { f, sent } = sseFetch([[delta({ content: '<think>Let me read the whole transcript' }, 'length')], [delta({ content: '<think>ok</think>Title: Launch' }, 'stop')]])
    const r = await new OpenAiBackend({ base: 'http://x/v1', model: 'm', label: 'm', fetch: f }).turn(ask, () => {})
    expect(said(r)).toBe('Title: Launch')
    expect(sent).toHaveLength(2)
  })

  it('is asked again with its thinking off when it thought, stopped and wrote nothing', async () => {
    const { f, sent } = sseFetch([[delta({ reasoning_content: 'The review would be: Title: Launch…' }, 'stop')], [delta({ content: 'Title: Launch' }, 'stop')]])
    const r = await new OpenAiBackend({ base: 'http://x/v1', model: 'm', label: 'm', fetch: f }).turn(ask, () => {})
    expect(said(r)).toBe('Title: Launch')
    expect(sent).toHaveLength(2)
    expect(sent[1].body.chat_template_kwargs).toEqual({ enable_thinking: false })
    // One that neither thought nor wrote is not asked again: it had nothing to say.
    const quiet = sseFetch([[delta({}, 'stop')]])
    const none = await new OpenAiBackend({ base: 'http://x/v1', model: 'm', label: 'm', fetch: quiet.f }).turn(ask, () => {})
    expect(none).toMatchObject({ content: [], stop: 'end_turn' })
    expect(quiet.sent).toHaveLength(1)
  })
})

describe('a model server that fails after saying its answer is coming', () => {
  const ask = { system: 'S', messages: [{ role: 'user' as const, content: 'Review this meeting' }], tools: [] }
  const backend = (f: typeof fetch) => new OpenAiBackend({ base: 'http://x/v1', model: 'm', label: 'm', fetch: f })

  it('says what the server said went wrong, rather than reading it as an answer with nothing in it', async () => {
    const inWords = sseFetch([[{ error: { message: 'The model ran out of memory' } }]])
    await expect(backend(inWords.f).turn(ask, () => {})).rejects.toThrow('The model server stopped with an error: The model ran out of memory')
    // The same part way through an answer: half a review is not the review.
    const partWay = sseFetch([[delta({ content: 'Title: Launch\nOutcomes:' }), { error: 'engine died' }]])
    await expect(backend(partWay.f).turn(ask, () => {})).rejects.toThrow('stopped with an error: engine died')
    const noReason = sseFetch([[{ error: {} }]])
    await expect(backend(noReason.f).turn(ask, () => {})).rejects.toThrow('stopped with an error: it gave no reason')
  })

  it('says so when the answer was closed before anything came', async () => {
    const nothing = sseFetch([[]])
    await expect(backend(nothing.f).turn(ask, () => {})).rejects.toThrow('closed its answer before writing anything')
    // An answer that ended properly with nothing in it is the model's, not a failure.
    const ended = sseFetch([[delta({}, 'stop')]])
    await expect(backend(ended.f).turn(ask, () => {})).resolves.toMatchObject({ content: [], stop: 'end_turn' })
  })
})
