import { describe, expect, it } from 'vitest'
import { type KnownVoice, type UnnamedVoice, binLine, broughtInLine, changeLine, heardLine, likeLine, lookLine, looksOf, meetingLine, numbered, personLine, shown, stateFrom, unnamedLine, voiceOfPerson, voicesApi } from './voicesApi'

const UTC = { timeZone: 'UTC' }
const DEC12 = Date.UTC(2026, 11, 12, 14, 5)
const voice = (name: string, o: Partial<KnownVoice> = {}): KnownVoice => ({ id: name, name, heard: 40, created: DEC12, updated: DEC12, meetings: [{ id: 'm1', heard: 40, first: DEC12, at: DEC12, how: 'hand' }], ...o })

describe('what a server says of its voices', () => {
  it('is taken as it is when it’s whole', () => {
    const s = stateFrom({
      voices: [{ id: 'a1', name: 'Sam', heard: 12, created: 1, updated: 2, guessed: true, meetings: [{ id: 'm', heard: 12, first: 1, at: 2, how: 'guess', by: 'Jo', fits: 0.4, odd: true }], alike: [{ name: 'Sammy', score: 0.93, same: true }] }],
      bin: [{ id: 'b1', kind: 'joined', at: 3, by: 'Jo', name: 'Sammy', heard: 4, of: 'Sam', until: 9 }],
      changes: [{ at: 3, by: 'Jo', did: 'joined', name: 'Sammy', to: 'Sam' }],
      binDays: 30,
      can: { files: true, remove: true },
    })
    expect(s.voices).toEqual([{ id: 'a1', name: 'Sam', heard: 12, created: 1, updated: 2, guessed: true, meetings: [{ id: 'm', heard: 12, first: 1, at: 2, how: 'guess', by: 'Jo', fits: 0.4, odd: true }], alike: [{ name: 'Sammy', score: 0.93, same: true }] }])
    expect(s.bin).toEqual([{ id: 'b1', kind: 'joined', at: 3, by: 'Jo', name: 'Sammy', heard: 4, of: 'Sam', until: 9 }])
    expect(s.changes).toEqual([{ at: 3, by: 'Jo', did: 'joined', name: 'Sammy', to: 'Sam' }])
    expect(s.can).toEqual({ files: true, remove: true })
  })

  it('shows what it can of an answer that’s short of that, and nothing of one that makes no sense', () => {
    // A server from before voices were looked after: names and how much, nothing else.
    const old = stateFrom({ voices: [{ name: 'Sam', heard: 12, updated: 7 }, { heard: 3 }, 'x', null] })
    expect(old).toEqual({ voices: [{ id: 'Sam', name: 'Sam', heard: 12, created: 7, updated: 7, meetings: [] }], bin: [], changes: [], unnamed: [], binDays: 30, unnamedDays: 30, can: { files: false, remove: false } })
    for (const bad of [null, 'voices', 7, [], { voices: 'all', bin: {}, changes: 3, can: 'yes' }]) expect(stateFrom(bad).voices).toEqual([])
    const odd = stateFrom({ voices: [{ name: 'Sam', heard: 'lots', meetings: [{ id: 'm', how: 'magic', fits: 'well', odd: 'yes' }, { heard: 2 }], alike: [{ score: 1 }] }], bin: [{ id: 'b', name: 'X', kind: 'stolen' }, { name: 'no id' }] })
    expect(odd.voices[0]).toEqual({ id: 'Sam', name: 'Sam', heard: 0, created: 0, updated: 0, meetings: [{ id: 'm', heard: 0, first: 0, at: 0, how: 'more' }] })
    expect(odd.bin).toEqual([{ id: 'b', kind: 'forgot', at: 0, name: 'X', heard: 0, until: 0 }])
  })
})

describe('samples, and the voices nobody named', () => {
  it('takes a sample’s name where there is one, and only a name', () => {
    const s = stateFrom({
      voices: [
        { id: 'a1', name: 'Sam', heard: 12, created: 1, updated: 2, sample: 'clipSam-0001', meetings: [{ id: 'm', heard: 12, first: 1, at: 2, how: 'hand', sample: 'clipSam-0001' }, { id: 'n', heard: 2, first: 3, at: 4, how: 'more', sample: '../../voices.json' }] },
        { id: 'a2', name: 'Lee', heard: 3, created: 1, updated: 2, sample: 7 },
      ],
      bin: [{ id: 'b1', kind: 'forgot', at: 3, name: 'Jo', heard: 4, until: 9, sample: 'clipJo-00001' }],
    })
    expect(s.voices[0].sample).toBe('clipSam-0001')
    expect(s.voices[0].meetings.map((m) => m.sample)).toEqual(['clipSam-0001', undefined])
    expect('sample' in s.voices[1]).toBe(false)
    expect(s.bin[0].sample).toBe('clipJo-00001')
  })

  it('lists the voices nobody named, leaving out what makes no sense', () => {
    const s = stateFrom({
      unnamed: [
        { id: 'h1', meeting: 'abcDEF1234', n: 4, called: 'Voice 4', heard: 31, first: 5, at: 9, by: 'Jo', sample: 'clip-voice-4', like: { name: 'Sam', score: 0.71, same: false }, until: 99 },
        { id: 'h2', meeting: 'abcDEF1234', n: 2, heard: 3, at: 8, like: { score: 1 } },
        { id: 'h3', meeting: 'abcDEF1234', n: 0 },
        { meeting: 'abcDEF1234', n: 1 },
        'x',
      ],
      unnamedDays: 14,
    })
    expect(s.unnamed).toEqual([
      { id: 'h1', meeting: 'abcDEF1234', n: 4, called: 'Voice 4', heard: 31, first: 5, at: 9, by: 'Jo', sample: 'clip-voice-4', like: { name: 'Sam', score: 0.71, same: false }, until: 99 },
      // Called by its number when the server doesn't say, and first heard when it was last, at the least.
      { id: 'h2', meeting: 'abcDEF1234', n: 2, called: 'Voice 2', heard: 3, first: 8, at: 8, until: 0 },
    ])
    expect(s.unnamedDays).toBe(14)
  })

  const held = (o: Partial<UnnamedVoice> = {}): UnnamedVoice => ({ id: 'h1', meeting: 'mtg-one-01', n: 4, called: 'Voice 4', heard: 31, first: DEC12, at: DEC12 + 60_000, until: DEC12 + 30 * 86_400_000, ...o })

  it('says where one was heard and how long it’s kept', () => {
    expect(unnamedLine(held({ by: 'Jo' }), UTC)).toBe('Heard 31 times in Jo’s meeting on 12 Dec 2026, 14:05. Kept until 11 Jan 2027.')
    expect(unnamedLine(held({ heard: 1 }), UTC)).toBe('Heard 1 time in a meeting on 12 Dec 2026, 14:05. Kept until 11 Jan 2027.')
  })

  it('says who one sounds like, and what the meeting called it', () => {
    expect(likeLine(held())).toBe('')
    expect(likeLine(held({ like: { name: 'Sam', score: 0.9, same: true } }))).toBe('Sounds like Sam.')
    expect(likeLine(held({ like: { name: 'Sam', score: 0.7, same: false } }))).toBe('Sounds a little like Sam, but not enough to be taken for them.')
    expect(likeLine(held({ called: 'Priya' }))).toBe('The assistant worked out “Priya” from what was said, and nobody has checked it.')
    expect(likeLine(held({ called: 'Priya', like: { name: 'Sam', score: 0.9, same: true } }))).toBe('Sounds like Sam. The assistant worked out “Priya” from what was said.')
    // Called what it sounds like: said once.
    expect(likeLine(held({ called: 'sam', like: { name: 'Sam', score: 0.7, same: false } }))).toBe('Sounds a little like Sam, but not enough to be taken for them.')
  })

  it('knows a voice with only a number for a name', () => {
    expect(['Voice 4', ' voice 12 ', 'VOICE 1'].every(numbered)).toBe(true)
    expect(['Sam', 'Voice', 'Voice four', 'The call', 'Voice 4 again'].some(numbered)).toBe(false)
  })

  describe('whose voice someone in a meeting is', () => {
    const sam = voice('Sam', { sample: 'clipSam-late', meetings: [{ id: 'mtg-one-01', heard: 20, first: 1, at: 2, how: 'hand', sample: 'clipSam-here' }, { id: 'mtg-two-02', heard: 20, first: 3, at: 4, how: 'more', sample: 'clipSam-late' }] })
    const lee = voice('Lee', { sample: 'clipLee-0001', meetings: [{ id: 'mtg-two-02', heard: 9, first: 3, at: 4, how: 'hand', sample: 'clipLee-0001' }] })
    const priya = voice('Priya', { guessed: true, meetings: [{ id: 'mtg-one-01', heard: 6, first: 1, at: 2, how: 'guess' }] })
    const state = {
      voices: [sam, lee, priya],
      unnamed: [held({ sample: 'clip-voice-4' }), held({ id: 'h2', n: 5, called: 'lee', sample: 'clipLee-here', like: { name: 'Lee', score: 0.7, same: false } }), held({ id: 'h3', meeting: 'mtg-two-02', n: 4, sample: 'clip-other-4' })],
    }
    const here = ['mtg-one-01']

    it('is the remembered voice as it sounded in this meeting', () => {
      expect(voiceOfPerson(state, here, 'sam')).toEqual({ known: sam, here: sam.meetings[0], sample: 'clipSam-here' })
      // A meeting carried on was heard in more than one conversation.
      expect(voiceOfPerson(state, ['mtg-zero-00', 'mtg-two-02'], 'Sam').sample).toBe('clipSam-late')
    })

    it('is this meeting’s unnamed voice, never another meeting’s of the same number', () => {
      expect(voiceOfPerson(state, here, 'Voice 4')).toEqual({ unnamed: state.unnamed[0], sample: 'clip-voice-4' })
      expect(voiceOfPerson(state, ['mtg-two-02'], 'Voice 4').unnamed).toBe(state.unnamed[2])
      expect(voiceOfPerson(state, ['mtg-none-99'], 'Voice 4')).toEqual({})
      // A remembered voice somebody called "Voice 4" isn't who the meeting's Voice 4 is.
      expect(voiceOfPerson({ voices: [voice('Voice 4', { sample: 'clip-wrong-00' })], unnamed: [] }, here, 'Voice 4')).toEqual({})
    })

    it('is who a numbered voice has been named since, when that was done somewhere else', () => {
      const ann = voice('Ann', { sample: 'clipAnn-here', meetings: [{ id: 'mtg-one-01', heard: 8, first: 1, at: 2, how: 'hand', sample: 'clipAnn-here', voices: [7, 9] }] })
      const all = { ...state, voices: [...state.voices, ann] }
      expect(voiceOfPerson(all, here, 'Voice 7')).toEqual({ known: ann, here: ann.meetings[0], sample: 'clipAnn-here' })
      expect(voiceOfPerson(all, here, 'voice 9').known).toBe(ann)
      // Not another meeting's voice 7, and not one still waiting for a name.
      expect(voiceOfPerson(all, ['mtg-two-02'], 'Voice 7')).toEqual({})
      const waiting = { ...all, unnamed: [held({ id: 'h7', n: 7, called: 'Voice 7' })] }
      expect(voiceOfPerson(waiting, here, 'Voice 7').known).toBeUndefined()
      expect(personLine('Voice 7', voiceOfPerson(all, here, 'Voice 7'), { kept: true })).toBe('The server knows this voice as Ann: it was named in Remembered voices, and this meeting’s notes still say Voice 7.')
      // A server that doesn't say which voices, or says nonsense.
      expect(stateFrom({ voices: [{ name: 'Ann', heard: 1, meetings: [{ id: 'm', heard: 1, voices: [7, 'x', 0, 2.5] }, { id: 'n', heard: 1, voices: 'all' }] }] }).voices[0].meetings.map((m) => m.voices)).toEqual([[7], undefined])
    })

    it('is both when the server didn’t take the voice for the one it remembers by that name', () => {
      const v = voiceOfPerson(state, here, 'Lee')
      expect(v.known).toBe(lee)
      expect(v.unnamed).toBe(state.unnamed[1])
      expect(v.here).toBeUndefined()
      // What's listened to is how they sounded here.
      expect(v.sample).toBe('clipLee-here')
      expect(v.elsewhere).toBeUndefined()
    })

    it('falls back to how the remembered voice sounds elsewhere, and says so', () => {
      expect(voiceOfPerson(state, ['mtg-one-01'], 'Lee', ).unnamed).toBeDefined()
      expect(voiceOfPerson({ ...state, unnamed: [] }, here, 'Lee')).toEqual({ known: lee, sample: 'clipLee-0001', elsewhere: true })
      // A meeting from before samples were kept: nothing says where it was heard.
      expect(voiceOfPerson(state, [], 'Sam')).toEqual({ known: sam, sample: 'clipSam-late', elsewhere: true })
      expect(voiceOfPerson(state, here, 'Priya')).toEqual({ known: priya, here: priya.meetings[0] })
      expect(voiceOfPerson(state, here, 'Nobody')).toEqual({})
    })

    it('says what the server knows of them', () => {
      const line = (p: string, meetings = here) => personLine(p, voiceOfPerson(state, meetings, p), { kept: meetings.length > 0, ...UTC })
      expect(line('Sam')).toBe('The server knows this voice. Heard 40 times in 2 meetings, last on 12 Dec 2026.')
      expect(line('Voice 4')).toBe('Not known to the server yet: once named here, they’re known in every meeting after.')
      expect(line('Lee')).toBe('The server hasn’t taken this voice for the Lee it remembers: the name was worked out from what was said. It sounds a little like Lee, but not enough to be taken for them.')
      expect(line('Sam', ['mtg-none-99'])).toBe('The server remembers a voice called Sam, though not from this meeting.')
      expect(line('Sam', [])).toBe('The server remembers a voice called Sam.')
      expect(line('Nobody')).toBe('')
      const unsure = { unnamed: held({ called: 'Ann', like: { name: 'Sam', score: 0.9, same: true } }) }
      expect(personLine('Ann', unsure, { kept: true })).toBe('The server hasn’t taken this voice for Ann: the name was worked out from what was said. It sounds like Sam.')
      expect(personLine('Voice 4', { unnamed: held({ like: { name: 'Sam', score: 0.9, same: true } }) }, { kept: true })).toBe('Not known to the server yet: once named here, they’re known in every meeting after. Sounds like Sam.')
    })
  })
})

describe('asking the server', () => {
  const server = (answer: (url: URL, init: RequestInit) => [number, unknown]) => {
    const asked: { method: string; path: string; body?: unknown; headers: Record<string, string> }[] = []
    const fetcher = (async (url: URL, init: RequestInit) => {
      asked.push({ method: init.method ?? 'GET', path: `${url.pathname}${url.search}`, ...(typeof init.body === 'string' ? { body: JSON.parse(init.body) as unknown } : init.body ? { body: init.body } : {}), headers: init.headers as Record<string, string> })
      const [status, body] = answer(url, init)
      return new Response(JSON.stringify(body), { status })
    }) as unknown as typeof fetch
    return { asked, api: voicesApi('https://bc.test/sub', 'pw', fetcher) }
  }

  it('asks for each thing the way the server takes it', async () => {
    const { api, asked } = server((url) => [200, url.searchParams.get('back') ? { back: 'Sam' } : { binned: 'b7', name: 'Priya', joined: true, voices: [] }])
    await api.list()
    expect(await api.forget('Sam & Co')).toEqual({ binned: 'b7' })
    expect(await api.takeBack('Sam', 'm-1')).toEqual({ binned: 'b7' })
    expect(await api.rename('Sam', 'priya')).toEqual({ name: 'Priya', joined: true, binned: 'b7' })
    await api.check('Sam')
    expect(await api.back('b7')).toBe('Sam')
    await api.purge('b7')
    expect(asked.map((a) => `${a.method} ${a.path}${a.body ? ` ${JSON.stringify(a.body)}` : ''}`)).toEqual([
      'GET /sub/api/ai/voices',
      'DELETE /sub/api/ai/voices?name=Sam%20%26%20Co',
      'DELETE /sub/api/ai/voices?name=Sam&meeting=m-1',
      'PATCH /sub/api/ai/voices?name=Sam {"name":"priya"}',
      'PATCH /sub/api/ai/voices?name=Sam {"checked":true}',
      'POST /sub/api/ai/voices?back=b7',
      'DELETE /sub/api/ai/voices?binned=b7',
    ])
    expect(asked.every((a) => a.headers['x-braincraft'] === '1' && a.headers['x-braincraft-ai-password'] === 'pw')).toBe(true)
  })

  it('says why in the server’s own words when it’s refused', async () => {
    const { api } = server(() => [403, { error: 'Only an admin of this server can do that' }])
    await expect(api.purge('b7')).rejects.toThrow('Only an admin of this server can do that')
    await expect(api.file()).rejects.toThrow('Only an admin of this server can do that')
    await expect(server(() => [500, 'oops']).api.list()).rejects.toThrow('The server answered 500')
  })

  it('fetches a sample as sound, and names or lets go of a voice nobody named', async () => {
    const asked: string[] = []
    const fetcher = (async (url: URL, init: RequestInit) => {
      asked.push(`${init.method ?? 'GET'} ${url.pathname}${url.search}${typeof init.body === 'string' ? ` ${init.body}` : ''}`)
      if (url.searchParams.get('clip') === 'gone-sample') return new Response(JSON.stringify({ error: 'That sample isn’t kept any more' }), { status: 404 })
      if (url.searchParams.get('clip')) return new Response(new Blob(['RIFFsound'], { type: 'audio/wav' }), { status: 200 })
      return new Response(JSON.stringify(init.method === 'POST' ? { named: 'Samira' } : { ok: true }), { status: 200 })
    }) as unknown as typeof fetch
    const api = voicesApi('https://bc.test/sub/', undefined, fetcher)
    expect(await (await api.sample('clip Sam/1')).text()).toBe('RIFFsound')
    await expect(api.sample('gone-sample')).rejects.toThrow('That sample isn’t kept any more')
    // The name the server gives it (how it's written for the voice it joined) is the one used.
    expect(await api.nameUnnamed('h 1', 'samira')).toBe('Samira')
    await api.dropUnnamed('h1')
    expect(asked).toEqual(['GET /sub/api/ai/voices?clip=clip%20Sam%2F1', 'GET /sub/api/ai/voices?clip=gone-sample', 'POST /sub/api/ai/voices?unnamed=h%201 {"name":"samira"}', 'DELETE /sub/api/ai/voices?unnamed=h1'])
  })

  it('brings a file in, and takes only names from the answer', async () => {
    const { api, asked } = server(() => [200, { added: ['Lee', 7], known: 'none', unfit: ['Sam'] }])
    expect(await api.bringIn(new Blob(['{}']))).toEqual({ added: ['Lee'], known: [], unfit: ['Sam'] })
    expect(asked[0]).toMatchObject({ method: 'POST', path: '/sub/api/ai/voices?file=1' })
  })
})

describe('which voices want looking at', () => {
  const sam = voice('Sam', { alike: [{ name: 'Sammy', score: 0.93, same: true }] })
  const sammy = voice('Sammy', { heard: 4, alike: [{ name: 'Sam', score: 0.93, same: true }], updated: DEC12 + 5 })
  const lee = voice('Lee', { guessed: true, heard: 90, updated: DEC12 + 9 })
  const priya = voice('Priya', { alike: [{ name: 'Lee', score: 0.82, same: false }], heard: 200 })
  const mixed = voice('Brian', { meetings: [{ id: 'a', heard: 30, first: 1, at: 2, how: 'hand' }, { id: 'b', heard: 10, first: 3, at: 4, how: 'hand', fits: 0.3, odd: true }] })
  const fine = voice('Jo')

  it('says why, the most pressing first', () => {
    expect(looksOf(sam)).toEqual(['same'])
    expect(looksOf(sammy)).toEqual(['same', 'little'])
    expect(looksOf(lee)).toEqual(['unchecked'])
    expect(looksOf(priya)).toEqual(['near'])
    expect(looksOf(mixed)).toEqual(['mixed'])
    expect(looksOf(fine)).toEqual([])
  })

  it('sums it up in a sentence, counting a pair once', () => {
    expect(lookLine([sam, sammy, lee, priya, mixed, fine])).toBe('To look at: 1 voice with a meeting that sounds like someone else, 1 pair that sounds like one person, and 1 name the assistant worked out that nobody has checked.')
    expect(lookLine([sam, sammy])).toBe('To look at: 1 pair that sounds like one person.')
    expect(lookLine([lee, voice('Odd', { guessed: true })])).toBe('To look at: 2 names the assistant worked out that nobody has checked.')
    expect(lookLine([fine, priya])).toBe('')
  })

  it('finds, orders and narrows the list', () => {
    const all = [sam, sammy, lee, priya, mixed, fine]
    expect(shown(all).map((v) => v.name)).toEqual(['Brian', 'Jo', 'Lee', 'Priya', 'Sam', 'Sammy'])
    expect(shown(all, { find: ' SAM ' }).map((v) => v.name)).toEqual(['Sam', 'Sammy'])
    expect(shown(all, { sort: 'heard' }).map((v) => v.name)).toEqual(['Priya', 'Lee', 'Brian', 'Jo', 'Sam', 'Sammy'])
    expect(shown(all, { sort: 'recent' }).map((v) => v.name).slice(0, 2)).toEqual(['Lee', 'Sammy'])
    expect(shown(all, { onlyLook: true }).map((v) => v.name)).toEqual(['Brian', 'Lee', 'Priya', 'Sam', 'Sammy'])
    expect(shown(all, { onlyLook: true, find: 'jo' })).toEqual([])
    // The list given isn't put in another order.
    expect(all[0]).toBe(sam)
  })
})

describe('putting it into words', () => {
  it('says how much is remembered of a voice', () => {
    expect(heardLine(voice('Sam', { heard: 1234, meetings: [1, 2, 3].map((k) => ({ id: `m${k}`, heard: 1, first: 1, at: 1, how: 'more' as const })) }), UTC)).toBe('Heard 1,234 times in 3 meetings, last on 12 Dec 2026.')
    expect(heardLine(voice('Sam', { heard: 1 }), UTC)).toBe('Heard 1 time in 1 meeting, last on 12 Dec 2026.')
    expect(heardLine(voice('Sam', { meetings: [{ id: 'earlier', heard: 40, first: 1, at: 2, how: 'hand' }] }), UTC)).toBe('Heard 40 times in earlier meetings, last on 12 Dec 2026.')
    // From a server that doesn't say where.
    expect(heardLine(voice('Sam', { meetings: [], updated: 0 }), UTC)).toBe('Heard 40 times, last on some time ago.')
  })

  it('says where and how a voice was heard in a meeting', () => {
    expect(meetingLine({ id: 'm', heard: 38, first: DEC12, at: DEC12 + 38 * 60_000, how: 'hand', by: 'Jo' }, UTC)).toBe('12 Dec 2026, 14:05 to 14:43, Jo’s meeting: heard 38 times. Named there.')
    expect(meetingLine({ id: 'm', heard: 1, first: DEC12, at: DEC12 + 5000, how: 'guess', by: 'Charles' }, UTC)).toBe('12 Dec 2026, 14:05, Charles’ meeting: heard 1 time. The assistant worked the name out there.')
    // Past midnight: only when it began.
    expect(meetingLine({ id: 'm', heard: 9, first: DEC12, at: DEC12 + 11 * 3_600_000, how: 'more' }, UTC)).toBe('12 Dec 2026, 14:05: heard 9 times. Known there from before.')
    expect(meetingLine({ id: 'earlier', heard: 300, first: 1, at: DEC12, how: 'hand' }, UTC)).toBe('Earlier meetings, up to 12 Dec 2026: heard 300 times.')
  })

  it('says what’s in the bin and until when', () => {
    const until = DEC12 + 30 * 86_400_000
    expect(binLine({ id: 'b', kind: 'forgot', at: DEC12, by: 'Jo', name: 'Sam', heard: 9, until }, UTC)).toBe('Forgotten by Jo on 12 Dec 2026. Kept until 11 Jan 2027.')
    expect(binLine({ id: 'b', kind: 'joined', at: DEC12, name: 'Sammy', heard: 9, of: 'Sam', until }, UTC)).toBe('Joined into Sam on 12 Dec 2026. Kept until 11 Jan 2027.')
    expect(binLine({ id: 'b', kind: 'part', at: DEC12, name: 'Sam', heard: 1, of: 'Sam', until }, UTC)).toBe('One meeting (heard 1 time) taken back on 12 Dec 2026. Kept until 11 Jan 2027.')
    expect(binLine({ id: 'b', kind: 'part', at: DEC12, name: 'Sam', heard: 4, of: 'Samira', until }, UTC)).toBe('One meeting (heard 4 times) taken back from Samira on 12 Dec 2026. Kept until 11 Jan 2027.')
  })

  it('says who changed what, or just what on a server without accounts', () => {
    const line = (did: string, by?: string, to?: string) => changeLine({ at: 1, did, name: 'Sam', ...(by ? { by } : {}), ...(to ? { to } : {}) })
    expect(line('renamed', 'Jo', 'Samira')).toBe('Jo renamed Sam to Samira')
    expect(line('renamed', undefined, 'Samira')).toBe('Sam was renamed to Samira')
    expect(line('joined', undefined, 'Priya')).toBe('Sam was joined into Priya')
    expect(line('worked out', 'Jo')).toBe('The assistant worked out a voice was Sam, in Jo’s meeting')
    expect(line('worked out')).toBe('The assistant worked out a voice was Sam')
    expect(['named', 'confirmed', 'forgot', 'took back', 'put back', 'deleted', 'brought in', 'something new'].map((d) => line(d))).toEqual([
      'A voice was named Sam',
      'Sam was said to be the right name',
      'Sam was forgotten',
      'A meeting was taken back from Sam',
      'Sam was put back',
      'Sam was deleted for good',
      'Sam was brought in from a file',
      'Sam was changed',
    ])
    expect(line('forgot', 'Jo')).toBe('Jo forgot Sam')
  })

  it('says what bringing a file in came to', () => {
    expect(broughtInLine({ added: ['Lee'], known: ['Sam', 'Priya'], unfit: [] })).toBe('Brought in Lee. Already remembered here, and left as they are: Sam, Priya.')
    expect(broughtInLine({ added: [], known: [], unfit: ['A', 'B', 'C', 'D', 'E', 'F'] })).toBe('Nothing new was brought in. Made with another speaker model, so they’d mean nothing here: A, B, C and 3 more.')
  })
})
