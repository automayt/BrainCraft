import { describe, expect, it } from 'vitest'
import { type KnownVoice, binLine, broughtInLine, changeLine, heardLine, lookLine, looksOf, meetingLine, shown, stateFrom, voicesApi } from './voicesApi'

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
    expect(old).toEqual({ voices: [{ id: 'Sam', name: 'Sam', heard: 12, created: 7, updated: 7, meetings: [] }], bin: [], changes: [], binDays: 30, can: { files: false, remove: false } })
    for (const bad of [null, 'voices', 7, [], { voices: 'all', bin: {}, changes: 3, can: 'yes' }]) expect(stateFrom(bad).voices).toEqual([])
    const odd = stateFrom({ voices: [{ name: 'Sam', heard: 'lots', meetings: [{ id: 'm', how: 'magic', fits: 'well', odd: 'yes' }, { heard: 2 }], alike: [{ score: 1 }] }], bin: [{ id: 'b', name: 'X', kind: 'stolen' }, { name: 'no id' }] })
    expect(odd.voices[0]).toEqual({ id: 'Sam', name: 'Sam', heard: 0, created: 0, updated: 0, meetings: [{ id: 'm', heard: 0, first: 0, at: 0, how: 'more' }] })
    expect(odd.bin).toEqual([{ id: 'b', kind: 'forgot', at: 0, name: 'X', heard: 0, until: 0 }])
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
