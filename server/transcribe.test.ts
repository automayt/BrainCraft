import { createServer, type Server } from 'node:http'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { AiGate } from './aiProxy'
import { Transcriber, contextOf, readTranscript, wellWritten } from './transcribe'

describe('what was said before, for speech to text to go by', () => {
  it('is left out when it came out as a run of words with no stops', () => {
    const run = 'hello everybody good to see y all um it is me again priya i look after community here and i am stoked to jam with some models today'
    expect(wellWritten(run)).toBe('')
    // One stop in a long run is still a run.
    expect(wellWritten(`${run} with you. i will pass it to lee`)).toBe('')
    const written = 'Hello, everybody. Good to see you all. It’s me again, Priya. I look after community here, and I am glad to be back.'
    expect(wellWritten(written)).toBe(written)
    // Too short to tell, and languages written without spaces: as they are.
    expect(wellWritten('yeah for sure')).toBe('yeah for sure')
    expect(wellWritten('会議は来週の火曜日に行われます場所は東京です参加者は五人です予算についても話します')).toBe('会議は来週の火曜日に行われます場所は東京です参加者は五人です予算についても話します')
    expect(wellWritten('')).toBe('')
  })
})

describe('speech to text for talking to the assistant', () => {
  const asked: { url: string; auth?: string; model?: string; language?: string; file?: { type: string; name: string; size: number } }[] = []
  let answer: () => Response = () => Response.json({ text: '  a mind map about the launch ' })
  const t = new Transcriber({
    baseUrl: 'http://stt.local/v1/',
    model: 'whisper-large-v3',
    apiKey: 'k',
    gate: new AiGate({ password: 'pw', equal: (a, b) => a === b }),
    maxBytes: 5000,
    fetch: (async (url: string, init: RequestInit) => {
      const form = init.body as FormData
      const file = form.get('file') as File
      asked.push({
        url,
        auth: (init.headers as Record<string, string>).authorization,
        model: String(form.get('model')),
        language: form.get('language') ? String(form.get('language')) : undefined,
        file: { type: file.type, name: file.name, size: file.size },
      })
      return answer()
    }) as typeof fetch,
  })
  let server: Server
  let base = ''
  beforeAll(async () => {
    server = createServer((req, res) => void t.handle(req, res, new URL(req.url ?? '/', 'http://x')))
    await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok))
    const a = server.address()
    base = `http://127.0.0.1:${typeof a === 'object' && a ? a.port : 0}`
  })
  afterAll(() => server.close())

  const post = (body: BodyInit, type = 'audio/webm;codecs=opus', password = 'pw', lang = 'en-US') =>
    fetch(`${base}/api/ai/transcribe?lang=${lang}`, { method: 'POST', body, headers: { 'content-type': type, 'x-braincraft-ai-password': password } })

  it('passes a recording to the transcription endpoint and gives back the words', async () => {
    const r = await post(new Uint8Array(400).fill(1))
    expect(r.status).toBe(200)
    expect(await r.json()).toEqual({ text: 'a mind map about the launch' })
    expect(asked.at(-1)).toEqual({ url: 'http://stt.local/v1/audio/transcriptions', auth: 'Bearer k', model: 'whisper-large-v3', language: 'en', file: { type: 'audio/webm', name: 'speech.webm', size: 400 } })
    // Safari records mp4.
    await post(new Uint8Array(400), 'audio/mp4')
    expect(asked.at(-1)!.file!.name).toBe('speech.mp4')
  })

  it('takes only audio, within its size, from people who may use the AI', async () => {
    expect((await post(new Uint8Array(400), 'text/html')).status).toBe(415)
    expect((await post(new Uint8Array(6000))).status).toBe(413)
    expect((await post(new Uint8Array(10))).status).toBe(400)
    expect((await post(new Uint8Array(400), 'audio/webm', 'wrong')).status).toBe(403)
  })

  it('says so when the transcription server fails', async () => {
    answer = () => new Response('model not loaded', { status: 503 })
    const r = await post(new Uint8Array(400))
    expect(r.status).toBe(502)
    expect(((await r.json()) as { error: string }).error).toMatch(/503: model not loaded/)
  })

  it('asks how sure it was, with what came before, and falls back when the endpoint can’t say', async () => {
    const formats: string[] = []
    const prompts: string[] = []
    let detailed = true
    const t2 = new Transcriber({
      baseUrl: 'http://stt.local/v1',
      model: 'w',
      gate: new AiGate({ equal: (a, b) => a === b }),
      fetch: (async (_url: string, init: RequestInit) => {
        const form = init.body as FormData
        formats.push(String(form.get('response_format')))
        prompts.push(String(form.get('prompt') ?? ''))
        if (form.get('response_format') === 'verbose_json' && !detailed) return new Response('unknown format', { status: 400 })
        if (form.get('response_format') === 'json') return Response.json({ text: 'Book Kubernetes venue' })
        return Response.json({ text: 'Book Kubernetes venue', segments: [{ text: ' Book the venue.', avg_logprob: -0.2, no_speech_prob: 0.01, compression_ratio: 1.2 }] })
      }) as typeof fetch,
    })
    const s2 = createServer((req, res) => void t2.handle(req, res, new URL(req.url ?? '/', 'http://x')))
    await new Promise<void>((ok) => s2.listen(0, '127.0.0.1', ok))
    const a = s2.address()
    const url = `http://127.0.0.1:${typeof a === 'object' && a ? a.port : 0}/api/ai/transcribe`
    const say = () => fetch(url, { method: 'POST', body: new Uint8Array(400).fill(1), headers: { 'content-type': 'audio/wav', 'x-transcribe-context': encodeURIComponent('Sam, Kubernetes. We were saying') } })
    expect(await (await say()).json()).toEqual({ text: 'Book the venue.' })
    expect(formats).toEqual(['verbose_json'])
    expect(prompts).toEqual(['Sam, Kubernetes. We were saying'])
    // What came before as a run of words without a stop isn't handed on to be copied.
    const RUN = 'here today we got sam we got priya we got lee we got brian a lot of these people are new so i am going to go around the room'
    await fetch(url, { method: 'POST', body: new Uint8Array(400).fill(1), headers: { 'content-type': 'audio/wav', 'x-transcribe-context': encodeURIComponent(RUN), 'x-transcribe-terms': encodeURIComponent('Sam, Priya') } })
    expect(prompts.at(-1)).toBe('Sam, Priya.')
    formats.length = 1
    prompts.length = 1
    detailed = false
    expect(await (await say()).json()).toEqual({ text: 'Book Kubernetes venue' })
    // Asked once more in detail, then plainly from then on.
    expect(formats).toEqual(['verbose_json', 'verbose_json', 'json'])
    await say()
    expect(formats.at(-1)).toBe('json')
    s2.close()
  })

  it('tries once more when the connection to speech to text drops, but not when it takes too long', async () => {
    /** What happens each time it's asked, in turn (the last one from then on). */
    let goes: (() => Response | Error)[] = []
    let asked = 0
    const t4 = new Transcriber({
      baseUrl: 'http://stt.local/v1',
      model: 'w',
      gate: new AiGate({ equal: (a, b) => a === b }),
      retryMs: 1,
      fetch: (async () => {
        const go = goes[Math.min(asked++, goes.length - 1)]()
        if (go instanceof Error) throw go
        return go
      }) as typeof fetch,
    })
    const s4 = createServer((req, res) => void t4.handle(req, res, new URL(req.url ?? '/', 'http://x')))
    await new Promise<void>((ok) => s4.listen(0, '127.0.0.1', ok))
    const a = s4.address()
    const url = `http://127.0.0.1:${typeof a === 'object' && a ? a.port : 0}/api/ai/transcribe`
    const say = async (...next: (() => Response | Error)[]) => {
      goes = next
      asked = 0
      const r = await fetch(url, { method: 'POST', body: new Uint8Array(400).fill(1), headers: { 'content-type': 'audio/wav' } })
      return { status: r.status, body: (await r.json()) as { text?: string; error?: string } }
    }
    const dropped = () => new TypeError('fetch failed')
    const heard = () => Response.json({ text: 'Book the venue.' })
    // Dropped once: asked again, and the phrase is heard.
    expect(await say(dropped, heard)).toEqual({ status: 200, body: { text: 'Book the venue.' } })
    expect(asked).toBe(2)
    // Dropped twice: that's said, and it isn't asked a third time.
    const twice = await say(dropped, dropped, heard)
    expect(twice.status).toBe(502)
    expect(twice.body.error).toMatch(/Couldn’t reach the transcription server \(fetch failed\)/)
    expect(asked).toBe(2)
    // Taking too long isn't a dropped connection: asking again would take as long.
    const slow = await say(() => Object.assign(new Error('The operation was aborted due to timeout'), { name: 'TimeoutError' }), heard)
    expect(slow.status).toBe(502)
    expect(asked).toBe(1)
    // An answer that's an error is an answer: not asked again.
    expect((await say(() => new Response('model not loaded', { status: 503 }), heard)).status).toBe(502)
    expect(asked).toBe(1)
    s4.close()
  })

  it('hears a phrase again, without what came before, when it only says that again', async () => {
    /** What the endpoint says: by the prompt it was given. */
    let hears: (prompt: string) => unknown = () => ({ text: '' })
    const prompts: string[] = []
    const t3 = new Transcriber({
      baseUrl: 'http://stt.local/v1',
      model: 'w',
      gate: new AiGate({ equal: (a, b) => a === b }),
      fetch: (async (_url: string, init: RequestInit) => {
        const prompt = String((init.body as FormData).get('prompt') ?? '')
        prompts.push(prompt)
        const said = hears(prompt)
        return said === null ? new Response('busy', { status: 503 }) : Response.json(said)
      }) as typeof fetch,
    })
    const s3 = createServer((req, res) => void t3.handle(req, res, new URL(req.url ?? '/', 'http://x')))
    await new Promise<void>((ok) => s3.listen(0, '127.0.0.1', ok))
    const a = s3.address()
    const url = `http://127.0.0.1:${typeof a === 'object' && a ? a.port : 0}/api/ai/transcribe`
    const TERMS = 'Sam, Brian, Kubernetes'
    const BEFORE = 'We move the launch to May. I’m talking about the venue.'
    // What was said, then the terms: nearest the speech, where they do the most for spelling.
    const BOTH = `${BEFORE} ${TERMS}.`
    const say = async (headers: Record<string, string> = { 'x-transcribe-terms': encodeURIComponent(TERMS), 'x-transcribe-context': encodeURIComponent(BEFORE) }) => {
      prompts.length = 0
      const r = await fetch(url, { method: 'POST', body: new Uint8Array(400).fill(1), headers: { 'content-type': 'audio/wav', ...headers } })
      return (await r.json()) as { text: string; unclear?: boolean }
    }

    // Something new: asked once, with the terms and what came before.
    hears = () => ({ text: 'And the caterer is booked.' })
    expect(await say()).toEqual({ text: 'And the caterer is booked.' })
    expect(prompts).toEqual([BOTH])

    // Over a noise it says the last line again; given nothing, it hears nothing.
    hears = (prompt) => ({ text: prompt.includes('venue') ? ' I’m talking about the venue.' : '' })
    expect(await say()).toEqual({ text: '' })
    // The second time with nothing given at all.
    expect(prompts).toEqual([BOTH, ''])

    // ...or a stock line: nothing was said either.
    hears = (prompt) => ({ text: prompt ? 'I’m talking about the venue.' : ' Thank you.' })
    expect(await say()).toEqual({ text: '' })
    hears = (prompt) => ({ text: prompt ? 'I’m talking about the venue.' : ' We’ll be right back.' })
    expect(await say()).toEqual({ text: '' })

    // ...or something else: that is what was said.
    hears = (prompt) => ({ text: prompt ? 'I’m talking about the venue.' : 'And who pays the caterer?' })
    expect(await say()).toEqual({ text: 'And who pays the caterer?' })

    // The same both times: it really was said again.
    hears = () => ({ text: 'I’m talking about the venue.' })
    expect(await say()).toEqual({ text: 'I’m talking about the venue.' })
    expect(prompts).toHaveLength(2)
    // Near enough the same (a word spelled another way): the first hearing stands, as it's written on the board.
    hears = (prompt) => ({ text: prompt ? 'We move the launch to May.' : 'We moved the lunch to May' })
    expect(await say()).toEqual({ text: 'We move the launch to May.' })

    // The second go failed: what it said stands.
    hears = (prompt) => (prompt ? { text: 'We move the launch to May.' } : null)
    expect(await say()).toEqual({ text: 'We move the launch to May.' })

    // The terms recited back, all of them or one: heard again the same way.
    hears = (prompt) => ({ text: prompt ? 'Sam, Brian, Kubernetes.' : '' })
    expect(await say()).toEqual({ text: '' })
    expect(prompts).toEqual([BOTH, ''])
    hears = (prompt) => ({ text: prompt ? 'Kubernetes.' : ' You' })
    expect(await say()).toEqual({ text: '' })
    // One term someone really said is heard both times.
    hears = (prompt) => ({ text: prompt ? 'Kubernetes.' : 'Kubernets.' })
    expect(await say()).toEqual({ text: 'Kubernetes.' })
    expect(prompts).toHaveLength(2)

    // An older app sends it all as what came before: still heard again without it.
    hears = (prompt) => ({ text: prompt ? 'We were saying' : 'you' })
    expect(await say({ 'x-transcribe-context': encodeURIComponent('Sam. We were saying') })).toEqual({ text: '' })
    expect(prompts).toEqual(['Sam. We were saying', ''])

    // A short answer it wasn't sure of is heard again too, whatever it says.
    const stretch = (text: string, sure: number) => ({ text, segments: [{ text: ` ${text}`, avg_logprob: sure, no_speech_prob: 0, compression_ratio: 0.9 }] })
    // The same both times: someone mumbled it.
    hears = () => stretch('See about the deposit.', -0.75)
    expect(await say()).toEqual({ text: 'See about the deposit.' })
    expect(prompts).toEqual([BOTH, ''])
    // A stock line the second time: it was a noise.
    hears = (prompt) => (prompt ? stretch('See about the deposit.', -0.75) : stretch('Thank you.', -0.3))
    expect(await say()).toEqual({ text: '' })
    // Something else the second time: not clearly heard, and marked so.
    hears = (prompt) => (prompt ? stretch('See about the deposit.', -0.75) : stretch('Seed a bowl of posset.', -0.9))
    expect(await say()).toEqual({ text: '[unclear: See about the deposit.]', unclear: true })
    // Sure of it, or long: taken at its word, asked once.
    hears = () => stretch('See about the deposit.', -0.4)
    expect(await say()).toEqual({ text: 'See about the deposit.' })
    expect(prompts).toHaveLength(1)
    hears = () => stretch('Someone should see about the deposit before the end of next week.', -0.75)
    expect(await say()).toEqual({ text: 'Someone should see about the deposit before the end of next week.' })
    expect(prompts).toHaveLength(1)
    // Nothing was given the first time: a second hearing would be the same one.
    hears = () => stretch('See about the deposit.', -0.75)
    expect(await say({})).toEqual({ text: 'See about the deposit.' })
    expect(prompts).toEqual([''])

    // The prompt stays short: the terms first, then as much of what was said as fits.
    hears = () => ({ text: 'fine' })
    await say({ 'x-transcribe-terms': encodeURIComponent(`${'A'.repeat(300)}${'B'.repeat(100)}`), 'x-transcribe-context': encodeURIComponent(`${'So old, old. '.repeat(100)}the last words`) })
    expect(prompts[0].length).toBeLessThanOrEqual(803)
    expect(prompts[0].endsWith(`the last words. ${'A'.repeat(300)}.`)).toBe(true)
    // The latest of what was said, and the first of the terms.
    expect(prompts[0]).toContain('old, old')
    expect(prompts[0]).not.toContain('B')
    // Terms alone, and what was said alone, as they are.
    await say({ 'x-transcribe-terms': encodeURIComponent(TERMS) })
    expect(prompts[0]).toBe(`${TERMS}.`)
    await say({ 'x-transcribe-context': encodeURIComponent('We were saying') })
    expect(prompts[0]).toBe('We were saying')
    s3.close()
  })
})

describe('reading what speech to text heard', () => {
  it('marks what it wasn’t sure of, and drops what it made up over silence', () => {
    expect(
      readTranscript({
        text: 'whole',
        segments: [
          { text: ' We move the launch to May.', avg_logprob: -0.3, no_speech_prob: 0.02, compression_ratio: 1.3 },
          { text: ' Cooper Netties cluster', avg_logprob: -1.4, no_speech_prob: 0.1, compression_ratio: 1.1 },
          { text: ' Thank you.', avg_logprob: -0.9, no_speech_prob: 0.8, compression_ratio: 1 },
          { text: ' Thanks for watching!', avg_logprob: -0.2, no_speech_prob: 0.1, compression_ratio: 1 },
        ],
      }),
    ).toEqual({ text: 'We move the launch to May. [unclear: Cooper Netties cluster]', unclear: true })
    expect(readTranscript({ text: ' Thanks for watching! ' })).toEqual({ text: '', unclear: false })
    expect(readTranscript({ text: ' hello ' })).toEqual({ text: 'hello', unclear: false })
    expect(readTranscript(null)).toEqual({ text: '', unclear: false })
  })

  it('says once what it said over and over', () => {
    // Inside one stretch: going round is why it compressed so well, so it isn't unclear for that.
    expect(readTranscript({ text: 'x', segments: [{ text: ' I’m talking about. I’m talking about. I’m talking about. I’m talking about.', avg_logprob: -0.3, no_speech_prob: 0.05, compression_ratio: 3.1 }] })).toEqual({
      text: 'I’m talking about.',
      unclear: false,
    })
    // One stretch after another.
    const loop = { text: ' Bye-bye.', avg_logprob: -0.4, no_speech_prob: 0.1, compression_ratio: 0.6 }
    expect(readTranscript({ text: 'x', segments: [{ text: ' See you Monday.', avg_logprob: -0.2 }, loop, loop, loop, loop] })).toEqual({ text: 'See you Monday. Bye-bye.', unclear: false })
    // Unclear ones too, their marks and all.
    const mumble = { text: ' the the venue', avg_logprob: -1.3, no_speech_prob: 0.2, compression_ratio: 1 }
    expect(readTranscript({ text: 'x', segments: [mumble, mumble, mumble] })).toEqual({ text: '[unclear: the the venue]', unclear: true })
    // Without stretches.
    expect(readTranscript({ text: ' We ship Friday. We ship Friday. We ship Friday. ' })).toEqual({ text: 'We ship Friday.', unclear: false })
    // Repetitive in some other way: still marked.
    expect(readTranscript({ text: 'x', segments: [{ text: ' and a one and a two and a three and', avg_logprob: -0.3, compression_ratio: 2.6 }] })).toEqual({ text: '[unclear: and a one and a two and a three and]', unclear: true })
  })

  it('believes a stock line only when it was sure of it', () => {
    const stock = (avg_logprob: number, no_speech_prob: number) => readTranscript({ text: 'x', segments: [{ text: ' Thank you.', avg_logprob, no_speech_prob, compression_ratio: 0.8 }] }).text
    expect(stock(-0.2, 0.05)).toBe('Thank you.')
    expect(stock(-0.5, 0)).toBe('Thank you.')
    expect(stock(-0.2, 0.5)).toBe('')
    expect(stock(-0.9, 0.05)).toBe('')
    // As heard over a room's noise by a real model: not very sure, and no sign of silence at all.
    expect(stock(-0.82, 0)).toBe('')
    expect(stock(-0.7, 0)).toBe('')
    // More than a stock line is kept on the same footing.
    expect(readTranscript({ text: 'x', segments: [{ text: ' Thank you, Sam.', avg_logprob: -0.9, no_speech_prob: 0.5 }] }).text).toBe('Thank you, Sam.')
    // An endpoint that doesn't say how sure it was: taken at its word.
    expect(readTranscript({ text: 'x', segments: [{ text: ' Bye.' }] }).text).toBe('Bye.')
  })

  it('takes the context the app sent, as plain words', () => {
    expect(contextOf(encodeURIComponent('Sam, Brian.\nWe said'))).toBe('Sam, Brian. We said')
    expect(contextOf('%E0%A4%A')).toBe('')
    expect(contextOf(undefined)).toBe('')
    expect(contextOf(encodeURIComponent('x'.repeat(2000)))).toHaveLength(800)
  })
})
