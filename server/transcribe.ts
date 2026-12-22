/**
 * Speech to text for talking to the assistant, in every browser (Firefox has no speech recognition
 * of its own): the app records a phrase and sends it here, and this passes it to an OpenAI-
 * compatible transcription endpoint, such as Whisper served by vLLM on your own machines, or a
 * hosted one.
 *
 *   POST /api/ai/transcribe?lang=en-US&voices=ID&people=3&phrase=17   body: the recording (audio/webm, audio/ogg, audio/mp4…)
 *   → { "text": "what was said", "voice": 2, "name": "Sam", "merged": [[3, 1]], "was": [["15", 2]], "meeting": "k3Xw…" }
 *
 * With a speaker-recognition model (speakers.ts) and `voices` naming the conversation, a WAV
 * recording also says which voice said it, as heard so far in that conversation; `people`, when
 * the app knows how many are in it, keeps it to that many voices. "merged" lists voices found to
 * be one person since the last reply: each later one went into the earlier. Someone new only counts
 * as a voice once they've been heard again, so their first phrase comes back with no voice; with
 * `phrase` (the app's own name for each phrase), "was" then says which earlier phrases that voice
 * had said, once it counts. "name" is who the voice
 * is, once it's been named, here or in an earlier meeting (VoiceBook remembers voices by name).
 * "meeting" is the short name the conversation's voices are remembered by: what a voice's meetings
 * are listed by, and what the voices nobody named in it are kept under.
 *
 *   POST /api/ai/voices?voices=ID   {"voice": 2, "name": "Sam"}   names a voice, and remembers it
 *                                   (with "guess": true, as a name worked out from what was said:
 *                                   remembered too, as one nobody has checked, and never in place of
 *                                   a name a person gave)
 *   GET /api/ai/voices                                            the voices remembered, and those heard in meetings that nobody named
 *                                                                 ({voices, bin, changes, unnamed}; see voiceBook.ts)
 *   GET /api/ai/voices?clip=ID                                    a sample of a voice to listen to (a few seconds, as audio/wav):
 *                                                                 the "sample" of a voice, of one of its meetings, or of an unnamed one.
 *                                                                 With accounts, for whoever ran the meeting it's from, and admins
 *   POST /api/ai/voices?unnamed=ID   {"name": "Sam"}              names a voice nobody named in its meeting: it's Sam's from then on
 *   DELETE /api/ai/voices?unnamed=ID                              stops keeping one (a noise, or nobody worth a name)
 *   DELETE /api/ai/voices?name=Sam                                forgets one (it can be put back for a month)
 *   DELETE /api/ai/voices?name=Sam&meeting=ID                     takes back what one meeting taught of one
 *   PATCH /api/ai/voices?name=Sam   {"name": "Samira"}            corrects a remembered name (another voice's name joins the two)
 *   PATCH /api/ai/voices?name=Sam   {"checked": true}             says a name the assistant worked out is right
 *   POST /api/ai/voices?back=ID                                   puts back something forgotten, joined or taken back
 *   DELETE /api/ai/voices?binned=ID                               deletes that for good (admins)
 *   GET, POST /api/ai/voices?file=1                               the voices as a file, and bringing one in (admins)
 *
 * Two headers (URI-encoded) are passed on as the endpoint's prompt, so each phrase is heard in
 * context: X-Transcribe-Context, what was said just before, and after it X-Transcribe-Terms, the
 * names and terms in use. Words the endpoint wasn't sure of come back marked "[unclear: …]" (with "unclear":
 * true).
 *
 * Speech to text given sound that isn't clear speech says something anyway: a phrase over and
 * over, a stock line, or what it was just given (the last line said, one of the terms). So a
 * phrase said over and over comes back said once, and an answer that only says what it was given,
 * or a short one it wasn't sure of, is asked for once more with nothing given: clear speech is
 * heard the same both times, and anything else is settled by the second hearing (see
 * src/ai/heardOnce.ts).
 *
 * Settings: BRAINCRAFT_TRANSCRIBE_URL (the endpoint's base, e.g. http://localhost:8000/v1),
 * BRAINCRAFT_TRANSCRIBE_MODEL (default whisper-1), BRAINCRAFT_TRANSCRIBE_KEY (if it needs one).
 * Who may use it is decided like the rest of the AI (signed in with "Use the AI", or the AI password).
 */

import type { IncomingMessage, ServerResponse } from 'node:http'
import { type Words, doubtful, isStock, saidBefore, settled, withoutLoops } from '../src/ai/heardOnce'
import type { AiGate } from './aiProxy'
import { type Embedder, type VoiceBook, type Voices, cleanName, selfAlike, wavSamples } from './speakers'
import { BIN_DAYS, HELD_DAYS, type SampleOwner } from './voiceBook'
import { CLIP_ID, type SampleStore } from './voiceSamples'

export interface TranscribeOptions {
  baseUrl: string
  model: string
  apiKey?: string
  gate: AiGate
  /** The biggest recording taken (bytes). */
  maxBytes?: number
  timeoutMs?: number
  /** How long before a dropped connection is tried once more (ms). */
  retryMs?: number
  fetch?: typeof fetch
  /** Who said what: the speaker-recognition model, the voices heard, and whose conversation it is. */
  voices?: {
    embedder: Embedder
    voices: Voices
    who: (req: IncomingMessage) => string
    book?: VoiceBook | null
    /** Where a sample of each voice is kept, to listen to; without it there are none. */
    samples?: SampleStore | null
    /**
     * Who's asking, when the server knows people by account: their name (written beside what they
     * change), their account (a sample from a meeting they ran is theirs to hear), and whether
     * they're an admin. Without it, whoever may use the assistant may do it all.
     */
    person?: (req: IncomingMessage) => { name?: string; id?: string; admin: boolean }
  }
}

/** The biggest file of voices taken in (bytes). */
const VOICES_FILE_MOST = 24 * 1024 * 1024

const json = (res: ServerResponse, status: number, body: unknown) => {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
  res.end(JSON.stringify(body))
}

/** File names the endpoint knows the format by. */
const EXT: Record<string, string> = { 'audio/webm': 'webm', 'video/webm': 'webm', 'audio/ogg': 'ogg', 'audio/mp4': 'mp4', 'audio/mpeg': 'mp3', 'audio/wav': 'wav', 'audio/x-wav': 'wav', 'audio/aac': 'aac' }

class TooBig extends Error {}

/** The request's body, or TooBig past `limit` (read to its end either way, so the answer arrives). */
function readRaw(req: IncomingMessage, limit: number): Promise<Buffer> {
  return new Promise((ok, fail) => {
    const declared = Number(req.headers['content-length'])
    let size = 0
    const chunks: Buffer[] = []
    req.on('data', (c: Buffer) => {
      size += c.length
      if (size <= limit) chunks.push(c)
    })
    req.on('end', () => (size > limit || declared > limit ? fail(new TooBig()) : ok(Buffer.concat(chunks))))
    req.on('error', fail)
  })
}

/**
 * The context the app sent for a phrase (URI-encoded, as headers carry only plain text), at most
 * `max` characters: the last of what was said, or (`start`) the first of a list of terms.
 */
export function contextOf(header: string | string[] | undefined, max = 800, start = false): string {
  const raw = Array.isArray(header) ? header[0] : header
  if (!raw || max <= 0) return ''
  try {
    const text = decodeURIComponent(raw).replace(/[\u0000-\u001f]+/g, ' ').trim()
    return (start ? text.slice(0, max) : text.slice(-max)).trim()
  } catch {
    return ''
  }
}

/**
 * What was said before, to give speech to text; nothing when it came out as a run of words with
 * no stops or commas. Speech to text writes the way its prompt is written, so one stretch that
 * came out that way ("hello everybody good to see y'all um it's me again") would be handed back
 * and copied for the rest of the meeting: tried on a phrase, that prompt gave it back all in small
 * letters without a stop, and no prompt gave it written properly.
 */
export function wellWritten(before: string): string {
  const words = before.split(/\s+/).filter(Boolean).length
  // (A language written without spaces has few "words": left as it is.)
  if (words < 12) return before
  const marks = (before.match(/[.!?…,;:。！？，、]/g) ?? []).length
  return marks * 15 < words ? '' : before
}

/** The prompt speech to text takes in is short: the terms and what was said share this many characters. */
const PROMPT_MAX = 800
const TERMS_MAX = 300

/** What speech to text makes of silence and noise when it has to say something. */
const MADE_UP = /^\W*(thanks? (you )?(so much )?for watching|please subscribe|subtitles? by|transcribed by|amara\.org|♪+)\W*$/i

/**
 * The words from a transcription endpoint's answer. A phrase it said over and over is said once.
 * With its stretches (verbose_json), those it was likely making up over silence are left out, and
 * those it wasn't sure of are marked "[unclear: …]" so the notes don't take them for what was said.
 */
export function readTranscript(out: unknown): { text: string; unclear: boolean } {
  const { text, unclear } = readWords(out)
  return { text, unclear }
}

/** The same, with how sure it was of its least sure stretch, where the endpoint says. */
export function readWords(out: unknown): Words {
  const o = (out ?? {}) as { text?: unknown; segments?: unknown }
  const whole = typeof o.text === 'string' ? o.text.trim() : ''
  if (!Array.isArray(o.segments) || !o.segments.length) {
    const once = withoutLoops(whole).text
    return { text: MADE_UP.test(once) ? '' : once, unclear: false }
  }
  const kept: string[] = []
  let least: number | undefined
  for (const s of o.segments as { text?: unknown; avg_logprob?: unknown; no_speech_prob?: unknown; compression_ratio?: unknown }[]) {
    const said = typeof s?.text === 'string' ? s.text.trim() : ''
    if (!said || MADE_UP.test(said)) continue
    const { text: t, looped } = withoutLoops(said)
    const sure = typeof s.avg_logprob === 'number' ? s.avg_logprob : 0
    const silent = typeof s.no_speech_prob === 'number' ? s.no_speech_prob : 0
    const loops = typeof s.compression_ratio === 'number' ? s.compression_ratio : 1
    // Most likely silence it put words to.
    if (silent > 0.6 && sure < -0.7) continue
    // A stock line ("Thank you.") it wasn't sure of, or over what may have been silence. Said
    // clearly it comes back far surer (about -0.2); over a room's noise, about -0.8 to -0.9, and
    // without any sign of silence, so how sure it was is what tells them apart.
    if (isStock(t) && (silent > 0.4 || sure < -0.6)) continue
    // Going round in some way other than one phrase over and over (that was folded to one saying).
    if (sure < -1 || (loops > 2.4 && !looped)) kept.push(`[unclear: ${t.replace(/[[\]]/g, '')}]`)
    else kept.push(t)
    if (typeof s.avg_logprob === 'number') least = Math.min(least ?? 0, s.avg_logprob)
  }
  // The same thing in one stretch after another is a loop too.
  const text = withoutLoops(kept.join(' ').replace(/\s+/g, ' ').trim()).text
  return { text, unclear: /\[unclear: /.test(text), ...(least !== undefined ? { sure: least } : {}) }
}

export class Transcriber {
  /** Asks for how sure it was of each stretch, until the endpoint says it can't. */
  private detailed = true
  private o:Required<Omit<TranscribeOptions, 'apiKey' | 'voices'>> & Pick<TranscribeOptions, 'apiKey' | 'voices'>

  constructor(o: TranscribeOptions) {
    this.o = { maxBytes: 15 * 1024 * 1024, timeoutMs: 60_000, retryMs: 400, fetch: globalThis.fetch.bind(globalThis), ...o, baseUrl: o.baseUrl.replace(/\/+$/, '') }
  }

  async handle(req: IncomingMessage, res: ServerResponse, url: URL) {
    if (req.method !== 'POST') return json(res, 405, { error: 'Method not allowed' })
    const no = this.o.gate.check(req)
    if (no) return json(res, no.status, { error: no.error })
    const type = String(req.headers['content-type'] ?? '').split(';')[0].trim().toLowerCase()
    const ext = EXT[type]
    if (!ext) return json(res, 415, { error: 'Send the recording as audio (webm, ogg, mp4, mp3 or wav)' })
    let audio: Buffer
    try {
      audio = await readRaw(req, this.o.maxBytes)
    } catch (err) {
      if (err instanceof TooBig) return json(res, 413, { error: 'That recording is too long' })
      throw err
    }
    if (audio.length < 100) return json(res, 400, { error: 'The recording is empty' })
    // "en-US" → "en": the language the speaker set, so short phrases aren't misheard as another.
    const lang = /^([a-z]{2,3})(?:[-_][A-Za-z]{2,4})?$/.exec(url.searchParams.get('lang') ?? '')?.[1]
    // The words in use (names, terms on the board) and what was said just before: each phrase is
    // heard on its own, and without these, names and terms come out garbled.
    const terms = contextOf(req.headers['x-transcribe-terms'], TERMS_MAX, true)
    const before = wellWritten(contextOf(req.headers['x-transcribe-context'], PROMPT_MAX - terms.length))
    // What was said first, then the terms, nearest the speech: tried on one sentence cut 36 ways,
    // a term was spelled right 29 times this way round, about half the time the other way, and
    // hardly ever with no terms at all.
    const stop = (s: string) => (s && !/[.!?…]$/.test(s) ? `${s}.` : s)
    const both = [terms ? stop(before) : before, stop(terms)].filter(Boolean).join(' ')
    const ask = (format: 'verbose_json' | 'json', prompt = both) => {
      const form = new FormData()
      form.append('file', new Blob([new Uint8Array(audio)], { type }), `speech.${ext}`)
      form.append('model', this.o.model)
      form.append('response_format', format)
      form.append('temperature', '0')
      if (lang) form.append('language', lang)
      if (prompt) form.append('prompt', prompt)
      return this.o.fetch(`${this.o.baseUrl}/audio/transcriptions`, {
        method: 'POST',
        headers: this.o.apiKey ? { authorization: `Bearer ${this.o.apiKey}` } : {},
        body: form,
        signal: AbortSignal.timeout(this.o.timeoutMs),
      })
    }
    let r: Response
    // How sure it was of each stretch comes with the detailed answer, when the endpoint gives one.
    const asked = ask(this.detailed ? 'verbose_json' : 'json')
    // While the words are worked out elsewhere: whose voice it is.
    const heard = this.voiceOf(req, url, audio)
    try {
      // A connection that dropped (not one that took too long) is tried once more: 52 minutes into
      // an hour's recording, one "fetch failed" ended the reading of it.
      r = await asked.catch(async (err: Error) => {
        if (err.name === 'TimeoutError' || err.name === 'AbortError') throw err
        await new Promise((ok) => setTimeout(ok, this.o.retryMs))
        return ask(this.detailed ? 'verbose_json' : 'json')
      })
      if (!r.ok && this.detailed && (r.status === 400 || r.status === 422)) {
        this.detailed = false
        r = await ask('json')
      }
    } catch (err) {
      return json(res, 502, { error: `Couldn’t reach the transcription server (${(err as Error).message})` })
    }
    if (!r.ok) {
      const said = await r.text().catch(() => '')
      return json(res, 502, { error: `The transcription server said ${r.status}${said ? `: ${said.slice(0, 200)}` : ''}` })
    }
    let words = readWords(await r.json().catch(() => ({})))
    // It may only be saying what it was given (the last line said, or one of the terms), as it
    // does over sound that isn't clear speech; and a short answer it wasn't sure of is what a
    // noise gets as readily as a few mumbled words. Either is heard once more with nothing given:
    // clear speech comes out the same both times.
    const echoed = saidBefore(words.text, before) || saidBefore(words.text, terms)
    if (both && words.text && (echoed || doubtful(words))) {
      const plain = await ask(this.detailed ? 'verbose_json' : 'json', '')
        .then((p) => (p.ok ? (p.json() as Promise<unknown>) : null))
        .catch(() => null)
      // Couldn't ask again: what it said stands.
      if (plain) words = settled(words, readWords(plain), echoed)
    }
    return json(res, 200, {
      text: words.text,
      ...(words.unclear ? { unclear: true } : {}),
      ...(heard?.voice ? { voice: heard.voice } : {}),
      ...(heard?.name ? { name: heard.name } : {}),
      ...(heard?.merged.length ? { merged: heard.merged } : {}),
      ...(heard?.placed.length ? { was: heard.placed } : {}),
      ...(heard?.meeting ? { meeting: heard.meeting } : {}),
    })
  }

  private dimsKnown: number | null | undefined

  /** How many numbers this server's voiceprints have (a voice made by another model has another count); null when it can't say. */
  private dims(): number | null {
    if (this.dimsKnown !== undefined) return this.dimsKnown
    try {
      // Two seconds of a made-up sound: enough for a voiceprint, whatever it's of.
      const sound = Float32Array.from({ length: 32_000 }, (_, k) => Math.sin(k * 0.05) * 0.2 + Math.sin(k * 0.31) * 0.1)
      this.dimsKnown = this.o.voices?.embedder.embed(sound, 16_000)?.length ?? null
    } catch {
      this.dimsKnown = null
    }
    return this.dimsKnown
  }

  /** The voices remembered by name: naming one in a conversation, and looking after them all (see voiceBook.ts). */
  async voicesRoute(req: IncomingMessage, res: ServerResponse, url: URL) {
    const v = this.o.voices
    if (!v) return json(res, 404, { error: 'This server doesn’t tell voices apart (see BRAINCRAFT_SPEAKER_MODEL)' })
    const no = this.o.gate.check(req)
    if (no) return json(res, no.status, { error: no.error })
    const book = v.book
    const me = v.person?.(req) ?? { admin: true }
    const q = (k: string) => url.searchParams.get(k) ?? ''
    const none = (name: string) => json(res, 404, { error: `No voice called “${name}” is remembered` })
    const admins = () => json(res, 403, { error: 'Only an admin of this server can do that' })
    // A sample is a few seconds of a meeting: for whoever ran it, and for admins.
    const mine = (owner: SampleOwner) => me.admin || (!!me.id && owner.byId === me.id)
    const theirs = () => json(res, 403, { error: 'That’s from someone else’s meeting: whoever ran it can, and so can an admin' })
    const gone = () => json(res, 404, { error: 'That voice isn’t kept any more: it was named, or a month went by' })
    if (req.method === 'GET' && q('clip')) {
      const owner = CLIP_ID.test(q('clip')) ? book?.sampleOwner(q('clip')) : null
      if (!owner) return json(res, 404, { error: 'That sample isn’t kept any more' })
      if (!mine(owner)) return theirs()
      const wav = v.samples?.get(q('clip'))
      if (!wav) return json(res, 404, { error: 'That sample isn’t kept any more' })
      res.writeHead(200, { 'content-type': 'audio/wav', 'content-length': wav.length, 'cache-control': 'private, no-store', 'x-content-type-options': 'nosniff' })
      return res.end(wav)
    }
    if (req.method === 'GET') {
      if (q('file')) {
        // The voices as a file: what people sound like, so it's an admin's to take away.
        if (!me.admin) return admins()
        res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'content-disposition': 'attachment; filename="braincraft-voices.json"' })
        return res.end(JSON.stringify(book?.exported() ?? { braincraft: 'voices', version: 2, dims: null, voices: [] }))
      }
      const bars = v.voices.settings()
      return json(res, 200, {
        voices: book?.list({ threshold: bars.threshold, same: bars.same, recall: bars.recall }, mine) ?? [],
        bin: book?.binList(mine) ?? [],
        changes: book?.changes() ?? [],
        // Voices nobody named are listed to whoever may listen to them: there's nothing else to tell them by.
        unnamed: book?.heldList({ same: bars.same, recall: bars.recall }, mine, true) ?? [],
        binDays: BIN_DAYS,
        unnamedDays: HELD_DAYS,
        can: { files: me.admin, remove: me.admin },
      })
    }
    if (req.method === 'DELETE') {
      if (q('binned')) {
        if (!me.admin) return admins()
        return book?.purge(q('binned'), me.name) ? json(res, 200, { deleted: q('binned') }) : json(res, 404, { error: 'That’s no longer there to delete' })
      }
      if (q('unnamed')) {
        const held = book?.heldBy(q('unnamed'))
        if (!held) return gone()
        if (!mine(held)) return theirs()
        book?.dropHeld(q('unnamed'))
        return json(res, 200, { dropped: q('unnamed') })
      }
      const name = cleanName(q('name'))
      if (!name) return json(res, 400, { error: 'Say which voice to forget (?name=)' })
      if (q('meeting')) {
        // What one meeting taught of a voice, taken back.
        if (!book?.takeBack(name, q('meeting'), me.name)) return json(res, 404, { error: `“${name}” isn’t remembered from that meeting` })
        return json(res, 200, { tookBack: name, binned: book.binList()[0]?.id })
      }
      return book?.forget(name, me.name) ? json(res, 200, { forgot: name, binned: book.binList()[0]?.id }) : none(name)
    }
    if (req.method === 'PATCH') {
      // A remembered voice's name corrected: ?name=Old with {"name": "New"}; or said to be right: {"checked": true}.
      const from = cleanName(q('name'))
      let to = ''
      let checked = false
      try {
        const body = JSON.parse((await readRaw(req, 2048)).toString('utf8') || '{}') as { name?: unknown; checked?: unknown }
        to = typeof body.name === 'string' ? cleanName(body.name) : ''
        checked = body.checked === true
      } catch {
        to = ''
      }
      if (from && checked && !to) return book?.check(from, me.name) ? json(res, 200, { checked: from }) : none(from)
      if (!from || !to) return json(res, 400, { error: 'Send ?name=Old with {"name": "New"}' })
      // A name another remembered voice has: the two become one.
      const joined = !!book?.list().some((x) => x.name.toLowerCase() === to.toLowerCase() && x.name.toLowerCase() !== from.toLowerCase())
      if (!book?.rename(from, to, me.name)) return none(from)
      return json(res, 200, { renamed: from, name: book.nameNow(to), ...(joined ? { joined: true, binned: book.binList()[0]?.id } : {}) })
    }
    if (req.method === 'POST' && q('back')) {
      // Something forgotten, joined or taken back, put back as it was.
      const name = book?.restore(q('back'), me.name)
      return name ? json(res, 200, { back: name }) : json(res, 404, { error: 'That’s no longer there to put back' })
    }
    if (req.method === 'POST' && q('unnamed')) {
      // A voice nobody named in its meeting, named now: what was heard of it there is that person's.
      const held = book?.heldBy(q('unnamed'))
      if (!book || !held) return gone()
      if (!mine(held)) return theirs()
      let name = ''
      try {
        const body = JSON.parse((await readRaw(req, 2048)).toString('utf8') || '{}') as { name?: unknown }
        name = typeof body.name === 'string' ? cleanName(body.name) : ''
      } catch {
        name = ''
      }
      if (!name || /^voice \d+$/i.test(name)) return json(res, 400, { error: 'Send {"name": "Sam"}' })
      // A meeting still going (or not long over) knows the voice by its new name too.
      if (v.voices.nameIn(held.meeting, held.n, name)) return json(res, 200, { named: book.nameNow(name) })
      const now = book.nameHeld(q('unnamed'), name, me.name)
      return now ? json(res, 200, { named: now }) : json(res, 400, { error: `That voice can’t be ${name}’s: theirs was made with another speaker model` })
    }
    if (req.method === 'POST' && q('file')) {
      if (!me.admin) return admins()
      let data: unknown
      try {
        data = JSON.parse((await readRaw(req, VOICES_FILE_MOST)).toString('utf8'))
      } catch (err) {
        return json(res, err instanceof TooBig ? 413 : 400, { error: err instanceof TooBig ? 'That file is too big to be a file of voices' : 'That isn’t a file of voices from BrainCraft' })
      }
      const got = book?.bringIn(data, me.name, this.dims())
      return got ? json(res, 200, got) : json(res, 400, { error: 'That isn’t a file of voices from BrainCraft' })
    }
    if (req.method !== 'POST') return json(res, 405, { error: 'Method not allowed' })
    const talk = url.searchParams.get('voices') ?? ''
    if (!/^[\w-]{6,40}$/.test(talk)) return json(res, 400, { error: 'Say which conversation (?voices=)' })
    let body: { voice?: unknown; name?: unknown; guess?: unknown; same?: unknown }
    try {
      body = JSON.parse((await readRaw(req, 2048)).toString('utf8') || '{}') as typeof body
    } catch {
      return json(res, 400, { error: 'Send {"voice": 2, "name": "Sam"}' })
    }
    const n = Number(body.voice)
    const conversation = `${v.who(req)} ${talk}`
    if (body.same !== undefined) {
      // Two voices are one person: {"voice": 3, "same": 1} says voice 3 is voice 1.
      const into = Number(body.same)
      if (!Number.isInteger(n) || n < 1 || !Number.isInteger(into) || into < 1 || n === into) return json(res, 400, { error: 'Send {"voice": 3, "same": 1}' })
      if (!v.voices.combine(conversation, n, into)) return json(res, 404, { error: 'One of those voices isn’t in this conversation (any more)' })
      return json(res, 200, { voice: into, was: n, name: v.voices.nameOf(conversation, into) })
    }
    const name = typeof body.name === 'string' ? cleanName(body.name) : ''
    if (!Number.isInteger(n) || n < 1 || !name) return json(res, 400, { error: 'Send {"voice": 2, "name": "Sam"}' })
    if (!v.voices.name(conversation, n, name, body.guess === true)) return json(res, 404, { error: 'That voice isn’t in this conversation (any more)' })
    // What it's called now: a name worked out doesn't replace one a person gave.
    return json(res, 200, { voice: n, name: v.voices.nameOf(conversation, n) ?? name })
  }

  /** Which voice said a recording, in the conversation the app named (null when it can't tell), and voices since found to be one. */
  private voiceOf(req: IncomingMessage, url: URL, audio: Buffer): { voice: number | null; name: string | null; merged: [number, number][]; placed: [string, number][]; meeting: string | null } | null {
    const v = this.o.voices
    const talk = url.searchParams.get('voices')
    if (!v || !talk || !/^[\w-]{6,40}$/.test(talk)) return null
    const sound = wavSamples(audio)
    if (!sound) return null
    const conversation = `${v.who(req)} ${talk}`
    const people = /^\d{1,2}$/.test(url.searchParams.get('people') ?? '') ? Number(url.searchParams.get('people')) : null
    const phrase = /^[\w-]{1,24}$/.test(url.searchParams.get('phrase') ?? '') ? url.searchParams.get('phrase')! : undefined
    try {
      const print = v.embedder.embed(sound.samples, sound.rate)
      // How alike the phrase is to itself, when it's long enough: what how alike is alike is fitted to.
      const me = v.person?.(req)
      const voice = print ? v.voices.place(conversation, print, sound.samples.length / sound.rate, people, phrase, selfAlike(v.embedder, sound.samples, sound.rate), me?.name, { ...(me?.id ? { byId: me.id } : {}), sound }) : null
      return { voice, name: voice ? v.voices.nameOf(conversation, voice) : null, merged: v.voices.merged(conversation), placed: v.voices.placed(conversation), meeting: v.voices.sourceOf(conversation) }
    } catch {
      return null
    }
  }
}
