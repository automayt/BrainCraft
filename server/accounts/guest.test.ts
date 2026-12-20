import type { IncomingMessage } from 'node:http'
import { describe, expect, it } from 'vitest'
import { Room, type Member, type RoomData } from '../../src/collab/room'
import type { ServerMessage } from '../../src/collab/protocol'
import { emptyBoard } from '../../src/model/board'
import { emptyWiki } from '../../src/model/wiki'
import { fakeMeasure } from '../../src/model/test-helpers'
import { AccountBoards, CLOSE_REMOVED, type RoomHost } from './boards'
import { cookieOf, req, res, tempDir } from './fakes'
import { Accounts } from './service'

const DAY = 24 * 3600_000

interface Guest {
  key: string
  by: string
  made: number
  expires?: number
  opens: number
  last?: number
  stopped?: string
}

/**
 * A server with accounts and a clock: an admin (Ann), Sam (in Team, which may make guest links and
 * share), and Lee (who may do neither). Its boards keep one file each, "f1".
 */
async function server() {
  let clock = Date.UTC(2026, 11, 1, 9)
  const accounts = new Accounts({ dir: tempDir(), now: () => clock })
  const rooms = new Map<string, Room>()
  let n = 0
  const host: RoomHost = {
    get: (id) => rooms.get(id) ?? null,
    create(board, owner) {
      const data: RoomData = { id: `board${++n}`, board, version: 0, editKey: 'k'.repeat(24), viewKey: 'v'.repeat(24), nextSlot: 1, created: 0, updated: n, owner, access: [] }
      const room = new Room(data, fakeMeasure)
      rooms.set(data.id, room)
      return room
    },
    remove: (id) => rooms.delete(id),
    ids: () => [...rooms.keys()],
    peek: (id) => rooms.get(id)?.data ?? null,
    loaded: (id) => rooms.get(id) ?? null,
    async files(_room, r, out, rest, canEdit) {
      if (rest[0] !== 'f1') return false
      if (r.method !== 'GET' && !canEdit) return out.writeHead(403).end(JSON.stringify({ error: 'view only' })), true
      return out.writeHead(200).end(JSON.stringify({ file: 'f1' })), true
    },
  }
  const boards = new AccountBoards(accounts, host)
  const call = async (method: string, path: string, cookie: string, body?: unknown, headers: Record<string, string> = {}) => {
    const r = res()
    const url = new URL(`http://localhost:8080${path}`)
    const body$ = async () => (body === undefined ? '' : JSON.stringify(body))
    if (!(await accounts.handle(req(method, { cookie, ...headers }), r, url, body$))) await boards.handle(req(method, { cookie, ...headers }), r, url, body$)
    return r.reply
  }
  const ann = cookieOf(await call('POST', '/api/auth/setup', '', { email: 'ann@x.org', name: 'Ann', password: 'a long password' }))
  accounts.store.groups.find((g) => g.everyone)!.permissions = ['boards.create', 'ai.use']
  const person = async (email: string, name: string, groups: string[] = []) => {
    const made = await call('POST', '/api/admin/users', ann, { email, name, groups })
    const cookie = cookieOf(await call('POST', '/api/auth/reset', '', { token: String(made.body.link).split('#reset=')[1], password: `${name} long password` }))
    return { cookie, id: (made.body.user as { id: string }).id }
  }
  const team = (await call('POST', '/api/admin/groups', ann, { name: 'Team', permissions: ['boards.share', 'boards.guest'] })).body.group as { id: string }
  const sam = await person('sam@x.org', 'Sam', [team.id])
  const lee = await person('lee@x.org', 'Lee')
  const id = String((await call('POST', '/api/boards', sam.cookie, { board: emptyBoard('Trip') })).body.id)
  const room = rooms.get(id)!
  /** A live connection asking with a guest link's key (and maybe a signed-in person's cookie). */
  const knock = (key: string | null, o: { cookie?: string; ip?: string; origin?: string } = {}) =>
    boards.socket(
      Object.assign(req('GET', { ...(o.cookie ? { cookie: o.cookie } : {}), ...(o.origin ? { origin: o.origin } : {}) }, o.ip), { url: `/api/boards/${id}/live${key === null ? '' : `?key=${key}`}` }) as IncomingMessage,
      room,
    )
  const guest = async (cookie: string, change?: unknown) => {
    const r = change === undefined ? await call('GET', `/api/boards/${id}/access`, cookie) : await call('PUT', `/api/boards/${id}/access`, cookie, { guest: change })
    return { status: r.status, error: r.body.error as string | undefined, guest: (r.body.guest ?? null) as Guest | null, canGuest: r.body.canGuest as boolean }
  }
  const log = async () => ((await call('GET', '/api/admin/audit', ann)).body.entries as { action: string; text: string; by: { name: string } | null; ip?: string }[]).filter((e) => e.action.startsWith('board.guest'))
  /** Someone in the room, as the server joins them. */
  const join = (who: NonNullable<ReturnType<typeof knock>>, name: string) => {
    const got: ServerMessage[] = []
    const closed: number[] = []
    const m: Omit<Member, 'presence'> = { id: name, role: who.role, send: (x) => got.push(x), close: (code) => closed.push(code), ...(who.user ? { user: { id: who.user.id, name: who.user.name } } : {}), ...(who.guest ? { guest: true as const } : {}), ...(who.guest ? {} : { manages: who.level === 'manage' }) }
    room.join(m)
    return { got, closed }
  }
  return { accounts, boards, rooms, room, id, call, ann, sam, lee, team, knock, guest, log, join, tick: (ms: number) => (clock += ms), now: () => clock }
}

describe('guest links', () => {
  it('are turned on by a manager who may make them, and only they see the link', async () => {
    const s = await server()
    expect(await s.guest(s.sam.cookie)).toMatchObject({ guest: null, canGuest: true })
    const on = await s.guest(s.sam.cookie, { on: true })
    expect(on.status).toBe(200)
    expect(on.guest).toMatchObject({ by: 'Sam', opens: 0, made: s.now(), expires: s.now() + 7 * DAY })
    expect(on.guest!.key).toMatch(/^[\w-]{32}$/)
    expect(on.guest!.stopped).toBeUndefined()
    // Someone who can only view the board is told there is one, never what it is.
    await s.call('PUT', `/api/boards/${s.id}/access`, s.sam.cookie, { access: [{ who: 'user', id: s.lee.id, level: 'view' }] })
    const seen = await s.guest(s.lee.cookie)
    expect(seen.guest).toEqual({ made: s.now(), expires: s.now() + 7 * DAY })
    expect(seen.canGuest).toBe(false)
    expect(JSON.stringify(seen)).not.toContain(on.guest!.key)
    // And can't change it.
    expect((await s.guest(s.lee.cookie, { on: false })).status).toBe(403)
    expect((await s.log()).map((e) => e.text)).toEqual(['Sam made a guest link to “Trip”: anyone with it can view the board without an account, until 2026-12-08 09:00 UTC'])
  })

  it('need "Make guest links", even from someone who manages the board', async () => {
    const s = await server()
    await s.call('PUT', `/api/boards/${s.id}/access`, s.sam.cookie, { access: [{ who: 'user', id: s.lee.id, level: 'manage' }] })
    expect(await s.guest(s.lee.cookie)).toMatchObject({ guest: null, canGuest: false })
    const no = await s.guest(s.lee.cookie, { on: true })
    expect(no.status).toBe(403)
    expect(no.error).toMatch(/can’t make guest links/)
    expect(s.room.data.guest).toBeUndefined()
    // Turning one off takes only managing the board.
    await s.guest(s.sam.cookie, { on: true })
    expect((await s.guest(s.lee.cookie, { on: false })).status).toBe(200)
    expect(s.room.data.guest).toBeUndefined()
    // An admin may do everything.
    expect((await s.guest(s.ann, { on: true })).guest).toMatchObject({ by: 'Ann' })
  })

  it('take only the lengths offered', async () => {
    const s = await server()
    for (const days of [0, 2, 365, '7', -1]) expect((await s.guest(s.sam.cookie, { on: true, days })).status).toBe(400)
    expect((await s.guest(s.sam.cookie, { on: 'yes' })).status).toBe(400)
    expect(s.room.data.guest).toBeUndefined()
    expect((await s.guest(s.sam.cookie, { on: true, days: 30 })).guest!.expires).toBe(s.now() + 30 * DAY)
    expect((await s.guest(s.sam.cookie, { on: true, days: null })).guest!.expires).toBeUndefined()
    expect((await s.log()).at(0)!.text).toBe('Sam changed the guest link to “Trip”: it works until it’s turned off')
  })

  it('let anyone with the key watch, and nobody without it', async () => {
    const s = await server()
    const key = (await s.guest(s.sam.cookie, { on: true })).guest!.key
    expect(s.knock(key)).toEqual({ role: 'view', guest: true })
    expect(s.knock(`${key.slice(0, -1)}${key.endsWith('A') ? 'B' : 'A'}`)).toBeNull()
    expect(s.knock(key.slice(0, 20))).toBeNull()
    expect(s.knock('v'.repeat(24))).toBeNull()
    expect(s.knock(null)).toBeNull()
    // From the server's own pages only.
    expect(s.knock(key, { origin: 'https://elsewhere.example' })).toBeNull()
    // No board has a link until one is turned on.
    const other = String((await s.call('POST', '/api/boards', s.sam.cookie, { board: emptyBoard('Other') })).body.id)
    expect(s.boards.guestKey(s.rooms.get(other)!.data, key)).toBe(false)
    expect(s.boards.guestKey(s.rooms.get(other)!.data, '')).toBe(false)
  })

  it('open nothing else: the board’s routes still ask for a sign-in', async () => {
    const s = await server()
    const key = (await s.guest(s.sam.cookie, { on: true })).guest!.key
    const bearer = { authorization: `Bearer ${key}` }
    expect((await s.call('GET', `/api/boards/${s.id}`, '', undefined, bearer)).status).toBe(401)
    expect((await s.call('GET', `/api/boards/${s.id}/access`, '', undefined, bearer)).status).toBe(401)
    expect((await s.call('GET', `/api/boards/${s.id}/objects`, '', undefined, bearer)).status).toBe(401)
    expect((await s.call('POST', `/api/boards/${s.id}/ops`, '', { ops: [] }, bearer)).status).toBe(401)
    expect((await s.call('GET', '/api/boards', '', undefined, bearer)).status).toBe(401)
    // Its files can be read, and only read.
    expect((await s.call('GET', `/api/boards/${s.id}/files/f1`, '', undefined, bearer)).body).toEqual({ file: 'f1' })
    expect((await s.call('PUT', `/api/boards/${s.id}/files/f1`, '', undefined, bearer)).status).toBe(401)
    expect((await s.call('DELETE', `/api/boards/${s.id}/files/f1`, '', undefined, bearer)).status).toBe(401)
    expect((await s.call('GET', `/api/boards/${s.id}/files/f1`, '', undefined, { authorization: 'Bearer wrong-key-wrong-key-wrong-key-00' })).status).toBe(401)
    expect((await s.call('GET', `/api/boards/${s.id}/files/f1`, '')).status).toBe(401)
    // A file that isn't there is just that.
    expect((await s.call('GET', `/api/boards/${s.id}/files/nope`, '', undefined, bearer)).status).toBe(404)
    // Whether the link still works can be asked, with the same answer for a wrong key as for no such board.
    const wrong = { authorization: `Bearer ${'x'.repeat(32)}` }
    expect((await s.call('GET', `/api/boards/${s.id}/guest`, '', undefined, bearer)).body).toEqual({ ok: true })
    const refused = await s.call('GET', `/api/boards/${s.id}/guest`, '', undefined, wrong)
    expect(refused.status).toBe(404)
    expect(await s.call('GET', '/api/boards/nosuchboard/guest', '', undefined, bearer)).toEqual(refused)
    expect((await s.call('GET', `/api/boards/${s.id}/guest`, '')).status).toBe(401)
    // Off: the files close too.
    await s.guest(s.sam.cookie, { on: false })
    expect((await s.call('GET', `/api/boards/${s.id}/files/f1`, '', undefined, bearer)).status).toBe(401)
    expect((await s.call('GET', `/api/boards/${s.id}/guest`, '', undefined, bearer)).status).toBe(404)
  })

  it('only ever view: a guest is "Guest", sends no emotes and changes nothing', async () => {
    const s = await server()
    const key = (await s.guest(s.sam.cookie, { on: true })).guest!.key
    const sam = s.join(s.boards.socket(req('GET', { cookie: s.sam.cookie }), s.room)!, 'sam')
    const g = s.join(s.knock(key)!, 'g')
    expect(g.got[0]).toMatchObject({ t: 'hello', you: { role: 'view', idBase: 0 } })
    s.room.receive('g', { t: 'presence', presence: { name: 'Ann', color: '#112233', cursor: null, selection: [], view: null } })
    expect(sam.got.at(-1)).toMatchObject({ t: 'presence', peer: { name: 'Guest', guest: true, role: 'view' } })
    expect((sam.got.at(-1) as { peer: { user?: string } }).peer.user).toBeUndefined()
    const before = sam.got.length
    s.room.receive('g', { t: 'signal', signal: { kind: 'chat', text: 'hello' } })
    s.room.receive('g', { t: 'signal', signal: { kind: 'emote', emoji: '👍', at: { x: 0, y: 0 } } })
    s.room.receive('g', { t: 'patch', seq: 1, patches: [] })
    expect(sam.got.length).toBe(before)
    expect(g.got.at(-1)).toMatchObject({ t: 'error', message: 'This link can only view the board' })
    expect(s.room.data.version).toBe(0)
  })

  it('give someone signed in no more than a view either, under their own name', async () => {
    const s = await server()
    const key = (await s.guest(s.sam.cookie, { on: true })).guest!.key
    // Lee has no access; Sam owns the board. By the guest link, both only watch.
    expect(s.knock(key, { cookie: s.lee.cookie })).toMatchObject({ role: 'view', guest: true, user: { name: 'Lee' } })
    const asGuest = s.knock(key, { cookie: s.sam.cookie })!
    expect(asGuest).toMatchObject({ role: 'view', guest: true })
    expect(asGuest.level).toBeUndefined()
    const sam = s.join(s.boards.socket(req('GET', { cookie: s.sam.cookie }), s.room)!, 'sam')
    s.join(s.knock(key, { cookie: s.lee.cookie })!, 'lee')
    s.room.receive('lee', { t: 'presence', presence: { name: 'Nobody', color: '#112233', cursor: null, selection: [], view: null } })
    expect(sam.got.at(-1)).toMatchObject({ peer: { name: 'Lee', guest: true, user: s.lee.id } })
    // A wrong key isn't made up for by being signed in.
    expect(s.knock('x'.repeat(32), { cookie: s.sam.cookie })).toBeNull()
  })

  it('stop when turned off, and a new link ends the old one', async () => {
    const s = await server()
    const first = (await s.guest(s.sam.cookie, { on: true })).guest!.key
    const g = s.join(s.knock(first)!, 'g')
    const sam = s.join(s.boards.socket(req('GET', { cookie: s.sam.cookie }), s.room)!, 'sam')
    const next = (await s.guest(s.sam.cookie, { on: true, renew: true })).guest!
    expect(next.key).not.toBe(first)
    expect(next.opens).toBe(0)
    expect(g.closed).toEqual([CLOSE_REMOVED])
    expect(sam.closed).toEqual([])
    expect(s.knock(first)).toBeNull()
    const g2 = s.join(s.knock(next.key)!, 'g2')
    expect((await s.guest(s.sam.cookie, { on: false })).guest).toBeNull()
    expect(g2.closed).toEqual([CLOSE_REMOVED])
    expect(sam.closed).toEqual([])
    expect(s.knock(next.key)).toBeNull()
    // Off twice is off once.
    await s.guest(s.sam.cookie, { on: false })
    expect((await s.log()).filter((e) => e.action === 'board.guest-link').map((e) => e.text.replace(/ until .*/, ''))).toEqual([
      'Sam turned off the guest link to “Trip”',
      'Sam made a new guest link to “Trip” (the old one stopped working); it works',
      'Sam made a guest link to “Trip”: anyone with it can view the board without an account,',
    ])
    // Turned on again, it's a different link.
    expect((await s.guest(s.sam.cookie, { on: true })).guest!.key).not.toBe(next.key)
  })

  it('run out, letting go of whoever is watching, and can be given longer', async () => {
    const s = await server()
    const key = (await s.guest(s.sam.cookie, { on: true, days: 1 })).guest!.key
    const g = s.join(s.knock(key)!, 'g')
    s.tick(DAY - 1000)
    s.boards.recheckGuests()
    expect(g.closed).toEqual([])
    expect(s.knock(key)).not.toBeNull()
    s.tick(1000)
    expect(s.knock(key)).toBeNull()
    s.boards.recheckGuests()
    expect(g.closed).toEqual([CLOSE_REMOVED])
    expect((await s.guest(s.sam.cookie)).guest).toMatchObject({ stopped: 'It has run out', key })
    // The same link, working again.
    const longer = await s.guest(s.sam.cookie, { on: true, days: 7 })
    expect(longer.guest).toMatchObject({ key, expires: s.now() + 7 * DAY })
    expect(longer.guest!.stopped).toBeUndefined()
    expect(s.knock(key)).not.toBeNull()
  })

  it('keep their end date when a new link is made, or get a week when that has passed', async () => {
    const s = await server()
    const first = (await s.guest(s.sam.cookie, { on: true, days: 30 })).guest!
    s.tick(3 * DAY)
    const second = (await s.guest(s.sam.cookie, { on: true, renew: true })).guest!
    expect(second.key).not.toBe(first.key)
    // A new address, not a longer life.
    expect(second.expires).toBe(first.expires)
    expect(second.opens).toBe(0)
    // One with no end date stays so.
    const open = (await s.guest(s.sam.cookie, { on: true, days: null })).guest!
    expect(open.expires).toBeUndefined()
    expect((await s.guest(s.sam.cookie, { on: true, renew: true })).guest!.expires).toBeUndefined()
    // One that had run out: the new link works, for a week.
    await s.guest(s.sam.cookie, { on: true, days: 1 })
    s.tick(2 * DAY)
    const late = (await s.guest(s.sam.cookie, { on: true, renew: true })).guest!
    expect(late.expires).toBe(s.now() + 7 * DAY)
    expect(late.stopped).toBeUndefined()
    expect(s.knock(late.key)).not.toBeNull()
  })

  it('never outlive the rights of whoever answers for them', async () => {
    const s = await server()
    const key = (await s.guest(s.sam.cookie, { on: true, days: null })).guest!.key
    const g = s.join(s.knock(key)!, 'g')
    // The group loses "Make guest links".
    await s.call('PATCH', `/api/admin/groups/${s.team.id}`, s.ann, { permissions: ['boards.share'] })
    s.boards.recheckAll()
    expect(g.closed).toEqual([CLOSE_REMOVED])
    expect(s.knock(key)).toBeNull()
    expect((await s.guest(s.ann)).guest!.stopped).toBe('Sam can no longer make guest links')
    await s.call('PATCH', `/api/admin/groups/${s.team.id}`, s.ann, { permissions: ['boards.share', 'boards.guest'] })
    expect(s.knock(key)).not.toBeNull()
    // The board goes to someone else: Sam no longer manages it.
    await s.call('PUT', `/api/boards/${s.id}/access`, s.ann, { owner: s.lee.id })
    expect(s.knock(key)).toBeNull()
    expect((await s.guest(s.ann)).guest!.stopped).toBe('Sam no longer manages this board')
    await s.call('PUT', `/api/boards/${s.id}/access`, s.ann, { owner: s.sam.id })
    expect(s.knock(key)).not.toBeNull()
    // Sam's account is turned off.
    const g2 = s.join(s.knock(key)!, 'g2')
    await s.call('PATCH', `/api/admin/users/${s.sam.id}`, s.ann, { disabled: true })
    s.boards.recheckAll()
    expect(g2.closed).toEqual([CLOSE_REMOVED])
    expect(s.knock(key)).toBeNull()
    expect((await s.guest(s.ann)).guest!.stopped).toBe('Sam is no longer on this server')
    // Someone else who may takes it on: the same link, theirs to answer for now.
    const taken = await s.guest(s.ann, { on: true })
    expect(taken.guest).toMatchObject({ key, by: 'Ann' })
    expect(taken.guest!.stopped).toBeUndefined()
    expect(s.knock(key)).not.toBeNull()
  })

  it('count each opening, and note it in the activity log once an hour per visitor', async () => {
    const s = await server()
    const key = (await s.guest(s.sam.cookie, { on: true })).guest!.key
    s.knock(key, { ip: '10.0.0.1' })
    s.tick(60_000)
    s.knock(key, { ip: '10.0.0.1' })
    s.knock(key, { ip: '10.0.0.2' })
    s.knock(key, { cookie: s.lee.cookie, ip: '10.0.0.1' })
    s.knock('wrong'.repeat(7), { ip: '10.0.0.3' })
    expect((await s.guest(s.sam.cookie)).guest).toMatchObject({ opens: 4, last: s.now() })
    const opens = (await s.log()).filter((e) => e.action === 'board.guest-open')
    expect(opens.map((e) => [e.text, e.by?.name ?? null, e.ip])).toEqual([
      ['Lee opened “Trip” by its guest link', 'Lee', '10.0.0.1'],
      ['Someone without an account opened “Trip” by its guest link', null, '10.0.0.2'],
      ['Someone without an account opened “Trip” by its guest link', null, '10.0.0.1'],
    ])
    s.tick(3600_000)
    s.knock(key, { ip: '10.0.0.1' })
    expect((await s.log()).filter((e) => e.action === 'board.guest-open')).toHaveLength(4)
  })

  it('are listed for admins across the server, and flagged in a manager’s list of boards', async () => {
    const s = await server()
    const wiki = String((await s.call('POST', '/api/boards', s.sam.cookie, { board: emptyWiki('Handbook') })).body.id)
    await s.call('POST', '/api/boards', s.sam.cookie, { board: emptyBoard('Private') })
    await s.guest(s.sam.cookie, { on: true, days: 1 })
    s.knock(s.room.data.guest!.key)
    s.tick(DAY)
    expect((await s.call('PUT', `/api/boards/${wiki}/access`, s.sam.cookie, { guest: { on: true, days: null } })).body.guest).toMatchObject({ by: 'Sam' })
    expect((await s.log()).at(0)!.text).toBe('Sam made a guest link to “Handbook”: anyone with it can view the wiki without an account, until it’s turned off')
    expect(s.boards.guestLinks()).toEqual([
      { id: wiki, title: 'Handbook', kind: 'wiki', owner: 'Sam', by: 'Sam', made: s.now(), opens: 0 },
      { id: s.id, title: 'Trip', owner: 'Sam', by: 'Sam', made: s.now() - DAY, expires: s.now(), opens: 1, last: s.now() - DAY, stopped: 'It has run out' },
    ])
    expect(JSON.stringify(s.boards.guestLinks())).not.toContain(s.room.data.guest!.key)
    const listed = (await s.call('GET', '/api/boards', s.sam.cookie)).body.boards as { title: string; guest?: boolean }[]
    expect(listed.filter((b) => b.guest).map((b) => b.title).sort()).toEqual(['Handbook', 'Trip'])
    await s.call('PUT', `/api/boards/${wiki}/access`, s.ann, { guest: { on: false } })
    expect(s.boards.guestLinks().map((l) => l.title)).toEqual(['Trip'])
  })
})
