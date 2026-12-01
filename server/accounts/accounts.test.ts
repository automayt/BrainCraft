import { describe, expect, it } from 'vitest'
import { groupsOf, levelFor, permissionsOf, roleOf } from './access'
import { cookieOf, req, res, tempDir } from './fakes'
import { Voices } from '../speakers'
import { Accounts } from './service'
import { checkPassword, hashPassword } from './store'
import type { Group, User } from './types'

const user = (over: Partial<User> = {}): User => ({ id: 'u1', email: 'sam@x.org', name: 'Sam', role: 'user', groups: [], created: 0, ...over })
const groups: Group[] = [
  { id: 'everyone', name: 'Everyone', permissions: ['ai.use'], everyone: true },
  { id: 'planners', name: 'Planners', permissions: ['boards.create', 'boards.share'] },
  { id: 'staff', name: 'Staff', permissions: ['people.see'], ssoGroups: ['Staff-All'] },
]

describe('who may do what', () => {
  it('gives groups’ permissions together, everything to admins, nothing when turned off', () => {
    expect([...permissionsOf(user(), groups)]).toEqual(['ai.use'])
    expect([...permissionsOf(user({ groups: ['planners'] }), groups)].sort()).toEqual(['ai.use', 'boards.create', 'boards.share'])
    // A group from the sign-in provider counts, whatever its case.
    expect(groupsOf(user({ ssoGroups: ['staff-all'] }), groups).map((g) => g.id)).toEqual(['everyone', 'staff'])
    expect(permissionsOf(user({ role: 'admin' }), groups).size).toBe(5)
    expect(permissionsOf(user({ role: 'admin', disabled: true }), groups).size).toBe(0)
  })

  it('works out a board level: owner and admins manage, else the best grant; ownerless boards are admins’', () => {
    const board = { owner: 'owner1', access: [{ who: 'group' as const, id: 'planners', level: 'view' as const }, { who: 'user' as const, id: 'u1', level: 'edit' as const }] }
    expect(levelFor(user({ groups: ['planners'] }), groups, board)).toBe('edit')
    expect(levelFor(user({ id: 'u2', groups: ['planners'] }), groups, board)).toBe('view')
    expect(levelFor(user({ id: 'u3' }), groups, board)).toBeNull()
    expect(levelFor(user({ id: 'owner1' }), groups, board)).toBe('manage')
    expect(levelFor(user({ id: 'u9', role: 'admin' }), groups, {})).toBe('manage')
    expect(levelFor(user(), groups, { access: [{ who: 'user', id: 'u1', level: 'edit' }] })).toBeNull()
    expect(levelFor(user({ disabled: true }), groups, board)).toBeNull()
    expect([roleOf('view'), roleOf('edit'), roleOf('manage'), roleOf(null)]).toEqual(['view', 'edit', 'edit', null])
  })

  it('hashes passwords with a salt, and checks them', async () => {
    const h = await hashPassword('correct horse battery')
    expect(h).toMatch(/^scrypt\$/)
    expect(h).not.toBe(await hashPassword('correct horse battery'))
    expect(await checkPassword('correct horse battery', h)).toBe(true)
    expect(await checkPassword('wrong horse battery', h)).toBe(false)
    expect(await checkPassword('x', undefined)).toBe(false)
  })
})

async function call(a: Accounts, method: string, path: string, body?: unknown, headers: Record<string, string> = {}) {
  const r = res()
  const handled = await a.handle(req(method, headers), r, new URL(`http://localhost:8080${path}`), async () => (body === undefined ? '' : JSON.stringify(body)))
  expect(handled).toBe(true)
  return r.reply
}

describe('signing in', () => {
  it('sets up the first admin once, then signs in and out with a password', async () => {
    const a = new Accounts({ dir: tempDir() })
    expect((await call(a, 'GET', '/api/auth/me')).body).toMatchObject({ accounts: true, setup: true, user: null })
    expect((await call(a, 'POST', '/api/auth/setup', { email: 'a@x.org', password: 'short' })).status).toBe(400)
    const setup = await call(a, 'POST', '/api/auth/setup', { email: 'Ann@X.org', name: 'Ann', password: 'a long password' })
    expect(setup.status).toBe(200)
    expect(setup.body).toMatchObject({ user: { email: 'ann@x.org', role: 'admin' }, setup: false })
    const cookie = cookieOf(setup)
    expect(setup.headers['set-cookie']).toMatch(/HttpOnly; SameSite=Lax/)
    expect((await call(a, 'POST', '/api/auth/setup', { email: 'b@x.org', password: 'a long password' })).status).toBe(409)
    expect((await call(a, 'GET', '/api/auth/me', undefined, { cookie })).body).toMatchObject({ user: { name: 'Ann' } })
    expect((await call(a, 'POST', '/api/auth/login', { email: 'ann@x.org', password: 'nope nope nope' })).status).toBe(401)
    const again = await call(a, 'POST', '/api/auth/login', { email: 'ann@x.org', password: 'a long password' })
    expect(again.status).toBe(200)
    await call(a, 'POST', '/api/auth/logout', undefined, { cookie })
    expect((await call(a, 'GET', '/api/auth/me', undefined, { cookie })).body).toMatchObject({ user: null })
  })

  it('refuses changes without the app’s header, and too many wrong passwords', async () => {
    const a = new Accounts({ dir: tempDir() })
    const r = res()
    await a.handle(req('POST', { 'x-braincraft': '' }), r, new URL('http://localhost/api/auth/setup'), async () => '{}')
    expect((await r.reply).status).toBe(403)
    await call(a, 'POST', '/api/auth/setup', { email: 'ann@x.org', password: 'a long password' })
    for (let k = 0; k < 10; k++) await call(a, 'POST', '/api/auth/login', { email: 'ann@x.org', password: 'wrong wrong wrong' })
    expect((await call(a, 'POST', '/api/auth/login', { email: 'ann@x.org', password: 'a long password' })).status).toBe(429)
  })

  it('makes BRAINCRAFT_ADMINS admins, and only they may set the server up', async () => {
    const a = new Accounts({ dir: tempDir(), admins: ['boss@x.org'] })
    expect((await call(a, 'POST', '/api/auth/setup', { email: 'other@x.org', password: 'a long password' })).status).toBe(403)
    expect((await call(a, 'POST', '/api/auth/setup', { email: 'boss@x.org', password: 'a long password' })).body).toMatchObject({ user: { role: 'admin' } })
  })
})

describe('admins', () => {
  async function admin() {
    const a = new Accounts({ dir: tempDir() })
    const cookie = cookieOf(await call(a, 'POST', '/api/auth/setup', { email: 'ann@x.org', name: 'Ann', password: 'a long password' }))
    return { a, cookie }
  }

  it('add people with a set-your-password link, put them in groups, and turn them off', async () => {
    const { a, cookie } = await admin()
    const g = await call(a, 'POST', '/api/admin/groups', { name: 'Planners', permissions: ['boards.create', 'nonsense'] }, { cookie })
    const group = g.body.group as Group
    expect(group.permissions).toEqual(['boards.create'])
    const added = await call(a, 'POST', '/api/admin/users', { email: 'sam@x.org', name: 'Sam', groups: [group.id, 'unknown'] }, { cookie })
    expect(added.status).toBe(201)
    expect(added.body.user).toMatchObject({ email: 'sam@x.org', groups: [group.id], password: false })
    const link = String(added.body.link)
    expect(link).toMatch(/^http:\/\/localhost:8080\/#reset=/)
    // Sam follows the link and chooses a password: signed in.
    const reset = await call(a, 'POST', '/api/auth/reset', { token: link.split('#reset=')[1], password: 'sams long password' })
    expect(reset.body).toMatchObject({ user: { name: 'Sam' }, permissions: expect.arrayContaining(['boards.create']) })
    const sam = cookieOf(reset)
    // The link works once.
    expect((await call(a, 'POST', '/api/auth/reset', { token: link.split('#reset=')[1], password: 'another long one' })).status).toBe(400)
    // Sam isn't an admin.
    expect((await call(a, 'GET', '/api/admin/users', undefined, { cookie: sam })).status).toBe(403)
    // Turned off: signed out everywhere.
    const samId = (added.body.user as { id: string }).id
    await call(a, 'PATCH', `/api/admin/users/${samId}`, { disabled: true }, { cookie })
    expect((await call(a, 'GET', '/api/auth/me', undefined, { cookie: sam })).body).toMatchObject({ user: null })
    expect((await call(a, 'POST', '/api/auth/login', { email: 'sam@x.org', password: 'sams long password' })).status).toBe(403)
  })

  it('set a password for someone: they’re signed out, their links stop working, and it’s never logged', async () => {
    const { a, cookie } = await admin()
    const added = await call(a, 'POST', '/api/admin/users', { email: 'sam@x.org', name: 'Sam' }, { cookie })
    const samId = (added.body.user as { id: string }).id
    const first = String(added.body.link).split('#reset=')[1]
    const sam = cookieOf(await call(a, 'POST', '/api/auth/reset', { token: first, password: 'sams long password' }))
    // A link made for Sam, not yet used.
    const waiting = String((await call(a, 'POST', `/api/admin/users/${samId}/reset`, undefined, { cookie })).body.link).split('#reset=')[1]
    // Too short is refused, and changes nothing.
    expect((await call(a, 'POST', `/api/admin/users/${samId}/password`, { password: 'short' }, { cookie })).status).toBe(400)
    expect((await call(a, 'POST', `/api/admin/users/${samId}/password`, {}, { cookie })).status).toBe(400)
    expect((await call(a, 'GET', '/api/auth/me', undefined, { cookie: sam })).body).toMatchObject({ user: { name: 'Sam' } })
    // Only admins.
    expect((await call(a, 'POST', `/api/admin/users/${samId}/password`, { password: 'sam sets his own way' }, { cookie: sam })).status).toBe(403)
    expect((await call(a, 'POST', `/api/admin/users/${samId}/password`, { password: 'nobody signed in here' })).status).toBe(401)
    // Set: the list comes back, saying Sam has a password.
    const set = await call(a, 'POST', `/api/admin/users/${samId}/password`, { password: 'given by the admin 1' }, { cookie })
    expect(set.status).toBe(200)
    expect((set.body.users as { id: string; password: boolean }[]).find((u) => u.id === samId)).toMatchObject({ password: true })
    expect(JSON.stringify(set.body)).not.toContain('given by the admin 1')
    // Sam is signed out; the old password and the waiting link no longer work; the new password does.
    expect((await call(a, 'GET', '/api/auth/me', undefined, { cookie: sam })).body).toMatchObject({ user: null })
    expect((await call(a, 'POST', '/api/auth/login', { email: 'sam@x.org', password: 'sams long password' })).status).toBe(401)
    expect((await call(a, 'POST', '/api/auth/reset', { token: waiting, password: 'from the old link 123' })).status).toBe(400)
    expect((await call(a, 'POST', '/api/auth/login', { email: 'sam@x.org', password: 'given by the admin 1' })).status).toBe(200)
    // Someone who isn't there.
    expect((await call(a, 'POST', '/api/admin/users/nobody/password', { password: 'given by the admin 1' }, { cookie })).status).toBe(404)
    // The log says who set whose, and never the password.
    const log = (await call(a, 'GET', '/api/admin/audit', undefined, { cookie })).body.entries as { action: string; text: string }[]
    expect(log.find((e) => e.action === 'password.set')?.text).toBe('Ann set a password for Sam')
    expect(JSON.stringify(log)).not.toContain('given by the admin 1')
  })

  it('set their own password from the admin screen and stay signed in', async () => {
    const { a, cookie } = await admin()
    const me = (await call(a, 'GET', '/api/auth/me', undefined, { cookie })).body.user as { id: string }
    expect((await call(a, 'POST', `/api/admin/users/${me.id}/password`, { password: 'anns new long password' }, { cookie })).status).toBe(200)
    expect((await call(a, 'GET', '/api/auth/me', undefined, { cookie })).body).toMatchObject({ user: { name: 'Ann' } })
    expect((await call(a, 'POST', '/api/auth/login', { email: 'ann@x.org', password: 'a long password' })).status).toBe(401)
    expect((await call(a, 'POST', '/api/auth/login', { email: 'ann@x.org', password: 'anns new long password' })).status).toBe(200)
  })

  it('keep at least one admin, and can’t remove themselves', async () => {
    const { a, cookie } = await admin()
    const me = (await call(a, 'GET', '/api/auth/me', undefined, { cookie })).body.user as { id: string }
    expect((await call(a, 'PATCH', `/api/admin/users/${me.id}`, { role: 'user' }, { cookie })).status).toBe(409)
    expect((await call(a, 'DELETE', `/api/admin/users/${me.id}`, undefined, { cookie })).status).toBe(409)
    expect((await call(a, 'DELETE', '/api/admin/groups/everyone', undefined, { cookie })).status).toBe(409)
  })

  it('hand out API tokens that scripts sign in with', async () => {
    const { a, cookie } = await admin()
    const made = await call(a, 'POST', '/api/auth/tokens', { name: 'My script' }, { cookie })
    const token = String(made.body.token)
    expect(token).toMatch(/^bct_/)
    const viaToken = await call(a, 'GET', '/api/auth/me', undefined, { authorization: `Bearer ${token}` })
    expect(viaToken.body).toMatchObject({ user: { name: 'Ann' } })
    const id = (made.body.tokens as { id: string }[])[0].id
    await call(a, 'DELETE', `/api/auth/tokens/${id}`, undefined, { cookie })
    expect((await call(a, 'GET', '/api/auth/me', undefined, { authorization: `Bearer ${token}` })).body).toMatchObject({ user: null })
  })

  it('name the app for everyone, and only admins can', async () => {
    const dir = tempDir()
    const a = new Accounts({ dir })
    const cookie = cookieOf(await call(a, 'POST', '/api/auth/setup', { email: 'ann@x.org', name: 'Ann', password: 'a long password' }))
    expect(a.appName()).toBe('BrainCraft')
    expect((await call(a, 'GET', '/api/admin/settings', undefined, { cookie })).body).toEqual({ appName: '', defaultName: 'BrainCraft', notice: '', voices: null })
    // Tidied: one line, no markup characters, at most 40 long.
    const put = await call(a, 'PUT', '/api/admin/settings', { appName: '  Acme <b>Notes</b>\n  ' }, { cookie })
    expect(put.body).toMatchObject({ appName: 'Acme bNotes/b' })
    expect(a.appName()).toBe('Acme bNotes/b')
    await call(a, 'PUT', '/api/admin/settings', { appName: 'x'.repeat(60) }, { cookie })
    expect(a.appName()).toHaveLength(40)
    await call(a, 'PUT', '/api/admin/settings', { appName: 'Acme Notes' }, { cookie })
    expect((await call(a, 'PUT', '/api/admin/settings', { appName: 7 }, { cookie })).status).toBe(400)
    // Kept across a restart, and written in the activity log.
    expect(new Accounts({ dir }).appName()).toBe('Acme Notes')
    const log = (await call(a, 'GET', '/api/admin/audit', undefined, { cookie })).body.entries as { action: string; text: string }[]
    expect(log.find((e) => e.action === 'settings.change')?.text).toMatch(/renamed the app from .* to “Acme Notes”/)
    // Nobody else can change it, or even look.
    const made = await call(a, 'POST', '/api/admin/users', { email: 'sam@x.org', name: 'Sam' }, { cookie })
    const sam = cookieOf(await call(a, 'POST', '/api/auth/reset', { token: String(made.body.link).split('#reset=')[1], password: 'sams long password' }))
    expect((await call(a, 'PUT', '/api/admin/settings', { appName: 'Mine' }, { cookie: sam })).status).toBe(403)
    expect((await call(a, 'GET', '/api/admin/settings', undefined, { cookie: sam })).status).toBe(403)
    // Empty goes back to the server's own default (BRAINCRAFT_APP_NAME, when set).
    const b = new Accounts({ dir, appName: 'Team Wiki' })
    expect(b.appName()).toBe('Acme Notes')
    await call(b, 'PUT', '/api/admin/settings', { appName: '' }, { cookie })
    expect(b.appName()).toBe('Team Wiki')
  })

  it('show an announcement to everyone signed in, set by admins', async () => {
    const dir = tempDir()
    const a = new Accounts({ dir })
    const cookie = cookieOf(await call(a, 'POST', '/api/auth/setup', { email: 'ann@x.org', name: 'Ann', password: 'a long password' }))
    expect((await call(a, 'GET', '/api/auth/me', undefined, { cookie })).body.notice).toBeUndefined()
    // One line of plain text; the app's name stays as it was.
    await call(a, 'PUT', '/api/admin/settings', { appName: 'Acme' }, { cookie })
    const put = await call(a, 'PUT', '/api/admin/settings', { notice: '  Server restarts\n at 6pm  ' }, { cookie })
    expect(put.body).toMatchObject({ appName: 'Acme', notice: 'Server restarts at 6pm' })
    expect((await call(a, 'GET', '/api/auth/me', undefined, { cookie })).body.notice).toBe('Server restarts at 6pm')
    // Only signed-in people see it, and it's kept across a restart.
    expect((await call(a, 'GET', '/api/auth/me')).body.notice).toBeUndefined()
    expect(new Accounts({ dir }).store.settings.notice).toBe('Server restarts at 6pm')
    expect((await call(a, 'PUT', '/api/admin/settings', { notice: 3 }, { cookie })).status).toBe(400)
    await call(a, 'PUT', '/api/admin/settings', { notice: '' }, { cookie })
    expect((await call(a, 'GET', '/api/auth/me', undefined, { cookie })).body.notice).toBeUndefined()
    const log = (await call(a, 'GET', '/api/admin/audit', undefined, { cookie })).body.entries as { text: string }[]
    expect(log.map((e) => e.text)).toEqual(expect.arrayContaining([expect.stringMatching(/set the announcement/), expect.stringMatching(/took the announcement down/)]))
  })

  it('let admins tune how voices are told apart in meetings, from the next phrase on', async () => {
    const dir = tempDir()
    const a = new Accounts({ dir })
    const voices = new Voices({ threshold: 0.7 })
    a.useVoices({ on: true, defaults: voices.defaults(), use: (s) => voices.use(s) })
    const cookie = cookieOf(await call(a, 'POST', '/api/auth/setup', { email: 'ann@x.org', name: 'Ann', password: 'a long password' }))
    const shown = (await call(a, 'GET', '/api/admin/settings', undefined, { cookie })).body.voices
    // The server's own: from its environment where set, built in otherwise.
    expect(shown).toEqual({ on: true, defaults: { threshold: 0.7, same: 0.87, recall: 0.9 }, threshold: 0.7, same: 0.87, recall: 0.9, min: 0.3, max: 0.99, fitted: null })
    // What they came to in the last meeting, fitted to its sound, when the server says.
    const fitting = new Accounts({ dir: tempDir() })
    fitting.useVoices({ on: true, defaults: voices.defaults(), use: () => {}, fitted: () => ({ threshold: 0.87, same: 0.93 }) })
    const admin = cookieOf(await call(fitting, 'POST', '/api/auth/setup', { email: 'ann@x.org', name: 'Ann', password: 'a long password' }))
    expect((await call(fitting, 'GET', '/api/admin/settings', undefined, { cookie: admin })).body.voices).toMatchObject({ fitted: { threshold: 0.87, same: 0.93 } })
    const put = await call(a, 'PUT', '/api/admin/settings', { voices: { threshold: 0.764, recall: 0.92 } }, { cookie })
    expect(put.body.voices).toMatchObject({ threshold: 0.76, same: 0.87, recall: 0.92 })
    expect(voices.settings()).toEqual({ threshold: 0.76, same: 0.87, recall: 0.92 })
    // Out of range, or not a number: refused, and nothing changes.
    for (const bad of [{ threshold: 0.1 }, { same: 1.5 }, { recall: '0.8' }, 'loud', [0.8]])
      expect((await call(a, 'PUT', '/api/admin/settings', { voices: bad }, { cookie })).status).toBe(400)
    expect(voices.settings().threshold).toBe(0.76)
    // Kept across a restart, and used at once.
    const again = new Voices({ threshold: 0.7 })
    new Accounts({ dir }).useVoices({ on: true, defaults: again.defaults(), use: (s) => again.use(s) })
    expect(again.settings()).toEqual({ threshold: 0.76, same: 0.87, recall: 0.92 })
    // Back to the server's own, one or all.
    await call(a, 'PUT', '/api/admin/settings', { voices: { threshold: null, recall: null } }, { cookie })
    expect(voices.settings()).toEqual({ threshold: 0.7, same: 0.87, recall: 0.9 })
    expect(a.store.settings.voices).toBeUndefined()
    // In the activity log, in words.
    const log = (await call(a, 'GET', '/api/admin/audit', undefined, { cookie })).body.entries as { text: string }[]
    expect(log.map((e) => e.text)).toContain('Ann changed how voices are told apart: a phrase is someone’s at 0.76, a remembered name is given at 0.92')
    // Only admins.
    const made = await call(a, 'POST', '/api/admin/users', { email: 'sam@x.org', name: 'Sam' }, { cookie })
    const sam = cookieOf(await call(a, 'POST', '/api/auth/reset', { token: String(made.body.link).split('#reset=')[1], password: 'sams long password' }))
    expect((await call(a, 'PUT', '/api/admin/settings', { voices: { threshold: 0.5 } }, { cookie: sam })).status).toBe(403)
  })

  it('lets everyone share and find people on a new server', async () => {
    const { a } = await admin()
    expect(a.store.groups.find((g) => g.everyone)?.permissions).toEqual(['boards.create', 'boards.share', 'people.see', 'ai.use'])
  })

  it('let people find others only by exact email without “See everyone”', async () => {
    const { a, cookie } = await admin()
    a.store.groups.find((g) => g.everyone)!.permissions = ['boards.create', 'ai.use']
    const link = String((await call(a, 'POST', '/api/admin/users', { email: 'sam@x.org', name: 'Sam' }, { cookie })).body.link)
    const sam = cookieOf(await call(a, 'POST', '/api/auth/reset', { token: link.split('#reset=')[1], password: 'sams long password' }))
    expect((await call(a, 'GET', '/api/people?q=an', undefined, { cookie: sam })).body).toEqual({ people: [], groups: [] })
    expect(((await call(a, 'GET', '/api/people?q=ann@x.org', undefined, { cookie: sam })).body.people as unknown[]).length).toBe(1)
    expect(((await call(a, 'GET', '/api/people?q=an', undefined, { cookie })).body.people as unknown[]).length).toBe(1)
  })
})

describe('single sign-on accounts and email', () => {
  const who = (email: string, emailVerified: boolean, subject = email) => ({ issuer: 'https://idp', subject, email, emailVerified, name: email.split('@')[0], groups: [], returnTo: '/' })

  it('makes an account from an email the provider didn’t confirm, but only a confirmed one links, passes domains or makes an admin', () => {
    const a = new Accounts({ dir: tempDir(), admins: ['boss@x.org'] })
    // Not confirmed (Microsoft Entra often doesn't say): still an account, tied to the provider's identity.
    const sam = a.ssoUser(who('sam@x.org', false))
    expect(typeof sam === 'string' ? sam : sam.email).toBe('sam@x.org')
    // Not confirmed and someone else's: no account, no linking.
    const made = a.store.addUser({ email: 'lee@x.org', name: 'Lee', role: 'user' })
    expect(a.ssoUser(who('lee@x.org', false, 'other'))).toMatch(/belongs to an account already/)
    expect(a.store.user(made.id)!.sso).toBeUndefined()
    // Not confirmed: an admin's email doesn't make an admin…
    const fake = a.ssoUser(who('boss@x.org', false, 'fake-boss'))
    expect(typeof fake === 'string' ? fake : fake.role).toBe('user')
    // …a confirmed one does.
    const a2 = new Accounts({ dir: tempDir(), admins: ['boss@x.org'] })
    const boss = a2.ssoUser(who('boss@x.org', true))
    expect(typeof boss === 'string' ? boss : boss.role).toBe('admin')
    // Allowed domains need a confirmed email.
    const a3 = new Accounts({ dir: tempDir(), allowedDomains: ['x.org'] })
    expect(a3.ssoUser(who('kim@x.org', false))).toMatch(/didn’t confirm your email/)
    expect(a3.ssoUser(who('kim@y.org', true))).toMatch(/domain aren’t allowed/)
    expect(typeof a3.ssoUser(who('kim@x.org', true))).not.toBe('string')
  })
})
