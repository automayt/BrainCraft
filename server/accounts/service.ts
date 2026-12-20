/**
 * The accounts side of the HTTP API (with BRAINCRAFT_ACCOUNTS=1):
 *
 *   GET  /api/auth/me                 who's signed in, what they may do, how this server signs in
 *   POST /api/auth/setup              the first admin, on a fresh server
 *   POST /api/auth/login | logout     with an email and password
 *   POST /api/auth/password           change your password
 *   POST /api/auth/reset              set a password from a one-time link
 *   GET|POST /api/auth/tokens, DELETE /api/auth/tokens/:id     your API tokens (for scripts, MCP)
 *   GET  /api/people?q=               people and groups to share with
 *   /api/admin/users[/:id[/reset|/password]], /api/admin/groups[/:id]    admins: people and groups
 *   /api/team[/people[/:id[/reset]]]  group admins: the people in the groups they run
 *   GET  /api/admin/audit[/verify|/download]                    admins: the activity log (audit.ts)
 *
 * Signed-in browsers carry an HttpOnly session cookie; scripts send `Authorization: Bearer bct_…`.
 * Requests that change anything from a browser must send `X-BrainCraft: 1`, which pages on other
 * sites can't send without asking first (and they're refused), so they can't act for you.
 */

import type { IncomingMessage, ServerResponse } from 'node:http'
import { can, groupsAdminOf, groupsOf, looksAfter, permissionsOf } from './access'
import { type Actor, AUDIT_KINDS, type AuditInput, type AuditKind, AuditLog, type AuditTarget, changesOf, changeText } from './audit'
import { AccountStore, checkPassword, cleanAppName, cleanNotice, DEFAULT_APP_NAME, hashPassword, normalEmail, SESSION_MS, validEmail, weakPassword } from './store'
import { type AccountRole, type Group, isPermission, PERMISSIONS, type Permission, publicUser, type User } from './types'
import { VOICE_KEYS, VOICE_MAX, VOICE_MIN, type VoiceSettings } from '../speakers'

/** How the server tells voices apart in meetings, for admins to change (see useVoices). */
export interface VoicesHook {
  /** Whether it does: a speaker model and speech to text. */
  on: boolean
  /** How alike is alike when no admin has said (built in, or from the environment). */
  defaults: VoiceSettings
  /** Takes an admin's settings, from the next phrase on. */
  use: (s: Partial<VoiceSettings>) => void
  /** What the settings came to, fitted to the last meeting's sound (null: none yet, or they aren't fitted). */
  fitted?: () => { threshold: number; same: number } | null
}

/** What each voice setting is called in the activity log. */
const VOICE_WORDS: Record<keyof VoiceSettings, string> = { threshold: 'a phrase is someone’s at', same: 'two voices are one person at', recall: 'a remembered name is given at' }

export const COOKIE = 'braincraft_session'

/** How many groups one person (not an admin) may make. */
const MAX_OWN_GROUPS = 20

/** What a single sign-on provider adds to the service (see oidc.ts). */
export interface SsoProvider {
  /** The button's words, e.g. "Sign in with Okta". */
  label: string
  /** Where the provider sends people back to (to register with it). */
  redirectUri: string
  /** Starts a sign-in: the provider's address to send the browser to, and a cookie to remember it by. */
  start(returnTo: string): Promise<{ url: string; cookie: string }>
  /** Finishes one: who signed in, from the callback's query and the remembered cookie. */
  finish(query: URLSearchParams, cookie: string | undefined): Promise<SsoIdentity>
}

export interface SsoIdentity {
  issuer: string
  subject: string
  email?: string
  emailVerified: boolean
  name?: string
  groups: string[]
  returnTo: string
}

export interface AccountsOptions {
  dir: string
  /** Emails that are always admins (BRAINCRAFT_ADMINS). */
  admins?: string[]
  /** The server's public address (BRAINCRAFT_PUBLIC_URL), for links and cookies. */
  publicUrl?: string
  trustProxy?: boolean
  visitor?: (req: IncomingMessage) => string
  now?: () => number
  sso?: SsoProvider | null
  /** Sign-ins from these email domains only, when set. */
  allowedDomains?: string[]
  /** The app's name until an admin sets one (BRAINCRAFT_APP_NAME). */
  appName?: string
}

export const parseCookies = (header: string | undefined): Record<string, string> =>
  Object.fromEntries(
    (header ?? '')
      .split(';')
      .map((p) => p.trim().split('='))
      .filter((p) => p.length >= 2 && p[0])
      .map(([k, ...v]) => [k, decodeURIComponent(v.join('='))]),
  )

const json = (res: ServerResponse, status: number, body: unknown, headers: Record<string, string | string[]> = {}) => {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers })
  res.end(JSON.stringify(body))
}

/** At most `limit` tries per key per window. */
function limiter(limit: number, windowMs: number, now: () => number) {
  const use = new Map<string, { start: number; count: number }>()
  return (key: string): boolean => {
    const t = now()
    const u = use.get(key)
    if (!u || t - u.start > windowMs) {
      if (use.size > 10_000) for (const [k, x] of use) if (t - x.start > windowMs) use.delete(k)
      use.set(key, { start: t, count: 1 })
      return true
    }
    return ++u.count <= limit
  }
}

export class Accounts {
  store: AccountStore
  /** What admins changed, sign-ins and the like (see audit.ts). */
  audit: AuditLog
  sso: SsoProvider | null
  private o: Required<Omit<AccountsOptions, 'sso' | 'publicUrl' | 'appName'>> & { publicUrl?: string; appName?: string }
  /** Where its files live, and its clock. */
  dir: string
  now: () => number
  private loginByVisitor: (k: string) => boolean
  private loginByEmail: (k: string) => boolean
  private voices: VoicesHook | null = null

  constructor(o: AccountsOptions) {
    this.o = { admins: [], trustProxy: false, visitor: (req) => req.socket.remoteAddress ?? '', now: Date.now, allowedDomains: [], ...o }
    this.o.admins = this.o.admins.map(normalEmail).filter(Boolean)
    this.dir = o.dir
    this.now = this.o.now
    this.store = new AccountStore(o.dir, this.o.now)
    this.audit = new AuditLog(o.dir, this.o.now)
    this.sso = o.sso ?? null
    this.loginByVisitor = limiter(30, 10 * 60_000, this.o.now)
    this.loginByEmail = limiter(10, 10 * 60_000, this.o.now)
  }

  /** The server's voices in meetings, which admins can tune: what they set before is used at once. */
  useVoices(hook: VoicesHook) {
    this.voices = hook
    hook.use(this.store.settings.voices ?? {})
  }

  // ----- who is asking ----------------------------------------------------------------------------------

  /** The signed-in user behind a request: their session cookie, or an API token. */
  userOf(req: IncomingMessage): User | null {
    const auth = req.headers.authorization
    if (auth?.startsWith('Bearer bct_')) return this.store.check(auth.slice(7).trim(), 'api') ?? null
    const u = this.store.check(parseCookies(req.headers.cookie)[COOKIE], 'session')
    if (u) this.store.seen(u)
    return u ?? null
  }

  /** A browser request that changes something must say it comes from the app (scripts with a token needn't). */
  fromApp(req: IncomingMessage): boolean {
    if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') return true
    if (req.headers.authorization?.startsWith('Bearer bct_')) return true
    return req.headers['x-braincraft'] === '1'
  }

  permissions = (u: User | null) => permissionsOf(u, this.store.groups)
  can = (u: User | null, p: Permission) => can(u, this.store.groups, p)

  // ----- the activity log ------------------------------------------------------------------------------

  /** Who someone is, as the log remembers them. */
  actor = (u: User): Actor => ({ id: u.id, name: u.name, email: u.email, ...(u.role === 'admin' ? { admin: true as const } : {}) })

  /** Notes something in the activity log, with who did it and from where. */
  /** What the app is called on this server: an admin's choice, else BRAINCRAFT_APP_NAME, else BrainCraft. */
  appName(): string {
    return this.store.settings.appName ?? this.o.appName ?? DEFAULT_APP_NAME
  }

  /** Where a request comes from, as the activity log notes it. */
  visitor = (req: IncomingMessage) => this.o.visitor(req)

  log(req: IncomingMessage | null, by: User | null, entry: Omit<AuditInput, 'by' | 'ip'>) {
    this.audit.record({ ...entry, by: by ? this.actor(by) : null, ...(req ? { ip: this.o.visitor(req) } : {}) })
  }

  userTarget = (u: User): AuditTarget => ({ kind: 'user', id: u.id, name: `${u.name} (${u.email})` })

  private groupName = (id: string) => this.store.groups.find((g) => g.id === id)?.name ?? id

  /** A person as the log compares them before and after a change. */
  private userView = (u: User) => ({ name: u.name, role: u.role, groups: u.groups.map(this.groupName), 'turned off': !!u.disabled })

  private groupView = (g: Group) => ({
    name: g.name,
    description: g.description ?? '',
    permissions: g.permissions.map((p) => PERMISSIONS.find((x) => x.id === p)?.label ?? p),
    'provider groups': g.ssoGroups ?? [],
    'group admins': (g.admins ?? []).map((id) => this.store.user(id)?.name ?? id),
    members: this.store.users.filter((u) => u.groups.includes(g.id)).map((u) => u.name),
  })

  /** The server's address as people reach it. */
  origin(req: IncomingMessage): string {
    if (this.o.publicUrl) return this.o.publicUrl.replace(/\/+$/, '')
    const proto = this.o.trustProxy && req.headers['x-forwarded-proto'] === 'https' ? 'https' : (req.socket as { encrypted?: boolean }).encrypted ? 'https' : 'http'
    const host = (this.o.trustProxy ? String(req.headers['x-forwarded-host'] ?? '') : '') || req.headers.host || 'localhost'
    return `${proto}://${host}`
  }

  private secure = (req: IncomingMessage) => this.origin(req).startsWith('https:')

  sessionCookie(req: IncomingMessage, secret: string | null): string {
    const attrs = ['Path=/', 'HttpOnly', 'SameSite=Lax', ...(this.secure(req) ? ['Secure'] : [])]
    return secret ? `${COOKIE}=${secret}; Max-Age=${Math.floor(SESSION_MS / 1000)}; ${attrs.join('; ')}` : `${COOKIE}=; Max-Age=0; ${attrs.join('; ')}`
  }

  /** Whether the server still needs its first admin. */
  get needsSetup() {
    return !this.store.users.some((u) => u.role === 'admin' && !u.disabled)
  }

  private isEnvAdmin = (email: string) => this.o.admins.includes(normalEmail(email))

  /** Anyone listed in BRAINCRAFT_ADMINS is an admin, whichever way they signed in. */
  private promote(u: User) {
    if (!this.isEnvAdmin(u.email) || u.role === 'admin') return
    this.store.updateUser(u.id, { role: 'admin' })
    this.log(null, null, { action: 'user.promote', target: this.userTarget(u), text: `${u.name} was made an admin (listed in BRAINCRAFT_ADMINS)` })
  }

  private allowedEmail(email: string) {
    if (!this.o.allowedDomains.length) return true
    const domain = email.split('@')[1]?.toLowerCase()
    return this.o.allowedDomains.some((d) => d.toLowerCase() === domain)
  }

  /** What the app needs to know about the person and the server. */
  me(req: IncomingMessage) {
    const u = this.userOf(req)
    return {
      accounts: true,
      setup: this.needsSetup,
      ...(this.sso ? { sso: { label: this.sso.label } } : {}),
      user: u ? publicUser(u) : null,
      permissions: [...this.permissions(u)],
      groupAdmin: this.runs(u),
      ...(u && this.store.settings.notice ? { notice: this.store.settings.notice } : {}),
    }
  }

  /** Signs someone in on this response. */
  private signIn(req: IncomingMessage, res: ServerResponse, u: User, extra: Record<string, unknown> = {}) {
    const secret = this.store.issue(u.id, 'session')
    this.store.seen(u)
    json(res, 200, { ...this.meFor(u), ...extra }, { 'set-cookie': this.sessionCookie(req, secret) })
  }

  private meFor(u: User) {
    return { accounts: true, setup: this.needsSetup, ...(this.sso ? { sso: { label: this.sso.label } } : {}), user: publicUser(u), permissions: [...this.permissions(u)], groupAdmin: this.runs(u), ...(this.store.settings.notice ? { notice: this.store.settings.notice } : {}) }
  }

  /** The groups someone is a group admin of, by name. */
  private runs = (u: User | null) => groupsAdminOf(u, this.store.groups).map((g) => ({ id: g.id, name: g.name }))

  // ----- single sign-on --------------------------------------------------------------------------------

  /** Finds or makes the account for someone their provider vouches for. */
  ssoUser(id: SsoIdentity, req: IncomingMessage | null = null): User | string {
    const email = id.email && id.emailVerified ? normalEmail(id.email) : undefined
    let u = this.store.bySso(id.issuer, id.subject)
    // A verified email links an account made by an admin (or a password one) the first time.
    if (!u && email) {
      const byEmail = this.store.byEmail(email)
      if (byEmail && !byEmail.sso) {
        u = this.store.updateUser(byEmail.id, { sso: { issuer: id.issuer, subject: id.subject } })
        if (u) this.log(req, u, { action: 'sso.linked', target: this.userTarget(u), text: `${u.name}’s account was linked to single sign-on by their verified email` })
      } else if (byEmail) return 'That email belongs to an account linked to another sign-in'
    }
    if (u?.disabled) return 'This account is turned off. Ask an admin.'
    if (!u) {
      // Some providers (Microsoft Entra ID, often) send an email without saying it's verified. It can
      // still name a new account, which is tied to the provider's identity, not to the email; but
      // only a verified email links an existing account, passes the allowed domains, or makes an admin.
      const given = id.email && validEmail(id.email) ? normalEmail(id.email) : undefined
      if (!given) return 'Your sign-in provider didn’t share an email, so no account could be made'
      if (this.o.allowedDomains.length && !(email && this.allowedEmail(email)))
        return email ? 'Accounts from that email domain aren’t allowed here' : 'Your sign-in provider didn’t confirm your email, and this server only takes some email domains'
      if (this.store.byEmail(given)) return 'That email belongs to an account already; your sign-in provider didn’t confirm it, so ask an admin'
      u = this.store.addUser({ email: given, name: id.name?.trim().slice(0, 80) || given.split('@')[0], role: 'user', sso: { issuer: id.issuer, subject: id.subject } })
      this.log(req, u, { action: 'sso.new-account', target: this.userTarget(u), text: `${u.name} (${u.email}) got an account by signing in with single sign-on${email ? '' : ' (email not confirmed by the provider)'}` })
    }
    this.store.updateUser(u.id, { ssoGroups: id.groups.slice(0, 200), ...(id.name ? { name: id.name.trim().slice(0, 80) } : {}) })
    // BRAINCRAFT_ADMINS counts only an email the provider vouches for.
    if (email && email === u.email) this.promote(u)
    return u
  }

  // ----- routes ----------------------------------------------------------------------------------------

  /** Handles an accounts route; false when the path isn't one of them. */
  async handle(req: IncomingMessage, res: ServerResponse, url: URL, body: () => Promise<string>): Promise<boolean> {
    const parts = url.pathname.split('/').filter(Boolean)
    if (parts[1] !== 'auth' && parts[1] !== 'admin' && parts[1] !== 'people' && parts[1] !== 'team') return false
    if (!this.fromApp(req)) return json(res, 403, { error: 'Missing the X-BrainCraft header' }), true
    const read = async (): Promise<Record<string, unknown>> => {
      try {
        const v = JSON.parse((await body()) || '{}') as unknown
        return v && typeof v === 'object' ? (v as Record<string, unknown>) : {}
      } catch {
        return {}
      }
    }
    const me = this.userOf(req)
    const path = parts.slice(1).join('/')
    const m = req.method ?? 'GET'

    if (path === 'auth/me' && m === 'GET') return json(res, 200, this.me(req)), true

    if (path === 'auth/setup' && m === 'POST') {
      if (!this.needsSetup) return json(res, 409, { error: 'This server already has an admin' }), true
      const b = await read()
      if (!validEmail(b.email)) return json(res, 400, { error: 'Enter an email address' }), true
      if (this.o.admins.length && !this.isEnvAdmin(b.email)) return json(res, 403, { error: 'This server’s admins are set by its owner (BRAINCRAFT_ADMINS); use one of those emails' }), true
      const weak = weakPassword(b.password)
      if (weak) return json(res, 400, { error: weak }), true
      const existing = this.store.byEmail(b.email)
      const u = existing
        ? this.store.updateUser(existing.id, { role: 'admin', password: await hashPassword(String(b.password)), disabled: undefined })!
        : this.store.addUser({ email: b.email, name: String(b.name ?? '').trim().slice(0, 80) || b.email.split('@')[0], role: 'admin', password: await hashPassword(String(b.password)) })
      this.log(req, u, { action: 'server.setup', target: { kind: 'server', id: 'server' }, text: `${u.name} (${u.email}) set up the server as its first admin` })
      return this.signIn(req, res, u), true
    }

    if (path === 'auth/login' && m === 'POST') {
      const b = await read()
      const email = typeof b.email === 'string' ? normalEmail(b.email) : ''
      if (!this.loginByVisitor(this.o.visitor(req)) || !this.loginByEmail(email)) return json(res, 429, { error: 'Too many tries. Wait a few minutes and try again.' }), true
      const u = email ? this.store.byEmail(email) : undefined
      // The same answer for an unknown email and a wrong password.
      const ok = typeof b.password === 'string' && (await checkPassword(b.password, u?.password))
      if (!u || !ok) {
        // An email typed in full is noted; anything else might be a password typed in the wrong box.
        const text = u ? `Wrong password for ${u.email}` : `Sign-in with an unknown email${validEmail(email) ? ` (${email})` : ''}`
        this.log(req, null, { action: 'signin.failed', ...(u ? { target: this.userTarget(u) } : {}), text })
        return json(res, 401, { error: 'That email and password don’t match' }), true
      }
      if (u.disabled) {
        this.log(req, null, { action: 'signin.failed', target: this.userTarget(u), text: `${u.name} tried to sign in, but their account is turned off` })
        return json(res, 403, { error: 'This account is turned off. Ask an admin.' }), true
      }
      this.promote(u)
      this.log(req, u, { action: 'signin', target: this.userTarget(u), text: `${u.name} signed in with a password` })
      return this.signIn(req, res, u), true
    }

    if (path === 'auth/logout' && m === 'POST') {
      const secret = parseCookies(req.headers.cookie)[COOKIE]
      const who = this.store.check(secret, 'session')
      if (who) this.log(req, who, { action: 'signout', target: this.userTarget(who), text: `${who.name} signed out` })
      if (secret) this.store.revoke(secret)
      return json(res, 200, { ok: true }, { 'set-cookie': this.sessionCookie(req, null) }), true
    }

    if (path === 'auth/reset' && m === 'POST') {
      const b = await read()
      const weak = weakPassword(b.password)
      if (weak) return json(res, 400, { error: weak }), true
      const u = typeof b.token === 'string' ? this.store.spend(b.token, 'reset') : undefined
      if (!u) return json(res, 400, { error: 'That link has expired or was already used. Ask an admin for a new one.' }), true
      this.store.updateUser(u.id, { password: await hashPassword(String(b.password)) })
      this.store.revokeAll(u.id, ['session'])
      this.log(req, u, { action: 'password.reset', target: this.userTarget(u), text: `${u.name} chose a new password from a set-your-password link` })
      return this.signIn(req, res, u), true
    }

    if (path === 'auth/sso/start' && m === 'GET') {
      if (!this.sso) return json(res, 404, { error: 'Single sign-on isn’t set up on this server' }), true
      const back = url.searchParams.get('return') ?? '/'
      const { url: to, cookie } = await this.sso.start(back.startsWith('/') && !back.startsWith('//') ? back : '/')
      res.writeHead(302, { location: to, 'set-cookie': cookie, 'cache-control': 'no-store' })
      return res.end(), true
    }

    if (path === 'auth/sso/callback' && m === 'GET') {
      if (!this.sso) return json(res, 404, { error: 'Single sign-on isn’t set up on this server' }), true
      const fail = (msg: string) => {
        this.log(req, null, { action: 'signin.failed', text: `Single sign-on failed: ${msg}` })
        res.writeHead(302, { location: `/#signin-error=${encodeURIComponent(msg)}`, 'cache-control': 'no-store' })
        res.end()
      }
      let id: SsoIdentity
      try {
        id = await this.sso.finish(url.searchParams, parseCookies(req.headers.cookie)['braincraft_sso'])
      } catch (err) {
        return fail(`Sign-in failed: ${(err as Error).message}`), true
      }
      const u = this.ssoUser(id, req)
      if (typeof u === 'string') return fail(u), true
      this.log(req, u, { action: 'signin', target: this.userTarget(u), text: `${u.name} signed in with single sign-on` })
      const secret = this.store.issue(u.id, 'session')
      res.writeHead(302, {
        location: id.returnTo,
        'set-cookie': [this.sessionCookie(req, secret), 'braincraft_sso=; Path=/api/auth; Max-Age=0; HttpOnly; SameSite=Lax'],
        'cache-control': 'no-store',
      })
      return res.end(), true
    }

    // Everything below needs someone signed in.
    if (!me) return json(res, 401, { error: 'Sign in first' }), true

    if (path === 'auth/password' && m === 'POST') {
      const b = await read()
      if (me.password && !(typeof b.current === 'string' && (await checkPassword(b.current, me.password)))) return json(res, 403, { error: 'Your current password isn’t right' }), true
      const weak = weakPassword(b.password)
      if (weak) return json(res, 400, { error: weak }), true
      this.store.updateUser(me.id, { password: await hashPassword(String(b.password)) })
      this.log(req, me, { action: 'password.change', target: this.userTarget(me), text: `${me.name} changed their password` })
      return json(res, 200, { ok: true }), true
    }

    if (path === 'auth/tokens') {
      if (m === 'GET') return json(res, 200, { tokens: this.store.apiTokens(me.id) }), true
      if (m === 'POST') {
        const b = await read()
        const name = typeof b.name === 'string' && b.name.trim() ? b.name.trim().slice(0, 80) : 'API token'
        const token = this.store.issue(me.id, 'api', name)
        this.log(req, me, { action: 'token.create', target: { kind: 'token', id: this.store.apiTokens(me.id).at(-1)?.id ?? '', name }, text: `${me.name} made an API token “${name}”` })
        return json(res, 201, { token, tokens: this.store.apiTokens(me.id) }), true
      }
    }
    if (parts[1] === 'auth' && parts[2] === 'tokens' && parts[3] && m === 'DELETE') {
      const t = this.store.apiTokens(me.id).find((x) => x.id === parts[3])
      if (t && this.store.revokeApiToken(me.id, t.id)) this.log(req, me, { action: 'token.revoke', target: { kind: 'token', id: t.id, name: t.name }, text: `${me.name} revoked their API token “${t.name}”` })
      return json(res, t ? 200 : 404, { tokens: this.store.apiTokens(me.id) }), true
    }

    if (path === 'people' && m === 'GET') {
      const q = (url.searchParams.get('q') ?? '').trim().toLowerCase()
      // Without "see everyone", only an exact email finds someone (so sharing still works).
      if (!this.can(me, 'people.see')) {
        const u = validEmail(q) ? this.store.byEmail(q) : undefined
        return json(res, 200, { people: u && !u.disabled ? [{ id: u.id, name: u.name, email: u.email }] : [], groups: [] }), true
      }
      const match = (s: string) => !q || s.toLowerCase().includes(q)
      return (
        json(res, 200, {
          people: this.store.users
            .filter((u) => !u.disabled && (match(u.name) || match(u.email)))
            .slice(0, 50)
            .map((u) => ({ id: u.id, name: u.name, email: u.email })),
          groups: this.store.groups.filter((g) => match(g.name)).map((g) => ({ id: g.id, name: g.name })),
        }),
        true
      )
    }

    if (parts[1] === 'team') {
      if (!groupsAdminOf(me, this.store.groups).length && !this.can(me, 'groups.create')) return json(res, 403, { error: 'Only group admins can do that' }), true
      return this.team(req, res, parts.slice(2), m, me, read), true
    }

    if (parts[1] === 'admin') {
      if (me.role !== 'admin') return json(res, 403, { error: 'Only admins can do that' }), true
      return this.admin(req, res, url, parts.slice(2), m, me, read), true
    }
    return json(res, 404, { error: 'Not found' }), true
  }

  /**
   * What a group admin sees and does: the groups they run and the people in them. They add people
   * (new accounts, or existing ones by email) to those groups and take them out again; for people
   * only in their groups, they also make set-your-password links and turn accounts off and on.
   * Nothing about other groups, permissions or the rest of the server.
   *
   * With "Make groups", anyone can start groups here and runs them as their group admin. A group
   * they made they may also rename, remove, and let do what they may do themselves (never more).
   */
  private async team(req: IncomingMessage, res: ServerResponse, p: string[], m: string, me: User, read: () => Promise<Record<string, unknown>>) {
    const s = this.store
    let mine = groupsAdminOf(me, s.groups)
    let ids = new Set(mine.map((g) => g.id))
    const names = (gs: string[]) => gs.map(this.groupName).join(', ')
    const inMine = (u: User) => groupsOf(u, s.groups).some((g) => ids.has(g.id))
    const label = (x: Permission) => PERMISSIONS.find((y) => y.id === x)?.label ?? x
    const held = this.permissions(me)
    const view = () => ({
      groups: mine.map((g) => ({
        id: g.id,
        name: g.name,
        ...(g.description ? { description: g.description } : {}),
        permissions: g.permissions.map(label),
        // Theirs to rename, remove and set what it may do (the ids, to tick).
        ...(g.createdBy === me.id ? { made: true, may: g.permissions } : {}),
      })),
      // What a group they make may be let do: what they may do themselves.
      ...(held.has('groups.create') ? { canMake: true, grantable: PERMISSIONS.filter((x) => held.has(x.id)) } : {}),
      people: s.users.filter(inMine).map((u) => {
        const via = groupsOf(u, s.groups).filter((g) => ids.has(g.id) && !u.groups.includes(g.id))
        return {
          id: u.id,
          name: u.name,
          email: u.email,
          // Only the groups this group admin runs: the rest are none of their business.
          groups: u.groups.filter((g) => ids.has(g)),
          ...(via.length ? { fromSignIn: via.map((g) => g.id) } : {}),
          sso: !!u.sso,
          password: !!u.password,
          ...(u.disabled ? { disabled: true } : {}),
          ...(u.lastSeen ? { lastSeen: u.lastSeen } : {}),
          ...(u.role === 'admin' ? { admin: true } : {}),
          yours: looksAfter(me, u, s.groups),
        }
      }),
    })
    const link = (u: User) => `${this.origin(req)}/#reset=${s.issue(u.id, 'reset')}`
    const chosen = (raw: unknown) => (Array.isArray(raw) ? [...new Set(raw.filter((g): g is string => typeof g === 'string' && ids.has(g)))] : [])

    if (!p[0] && m === 'GET') return json(res, 200, view())

    if (p[0] === 'groups') {
      // A group may only be let do what its maker may do. Something an admin added that they can't
      // do themselves stays as it is: it's not theirs to give or take away.
      const allowed = (raw: unknown, had: Permission[] = []) => {
        const want = new Set(Array.isArray(raw) ? raw.filter(isPermission) : had)
        return PERMISSIONS.map((x) => x.id).filter((x) => (held.has(x) ? want.has(x) : had.includes(x)))
      }
      const refresh = () => {
        mine = groupsAdminOf(me, s.groups)
        ids = new Set(mine.map((g) => g.id))
      }
      if (!p[1] && m === 'POST') {
        if (!held.has('groups.create')) return json(res, 403, { error: 'You can’t make groups on this server' })
        if (s.groups.filter((g) => g.createdBy === me.id).length >= MAX_OWN_GROUPS) return json(res, 409, { error: `You’ve made ${MAX_OWN_GROUPS} groups, the most anyone can. Remove one first.` })
        const b = await read()
        const name = typeof b.name === 'string' ? b.name.trim() : ''
        if (!name) return json(res, 400, { error: 'Give the group a name' })
        const g = s.addGroup({ name, description: typeof b.description === 'string' ? b.description.trim() : undefined, permissions: allowed(b.permissions), admins: [me.id], createdBy: me.id })
        // Its maker is in it too.
        s.updateUser(me.id, { groups: [...me.groups, g.id] })
        const v = this.groupView(g)
        this.log(req, me, {
          action: 'group.add',
          target: { kind: 'group', id: g.id, name: g.name },
          changes: changesOf({}, v),
          text: `${me.name} made the group ${g.name}: may ${v.permissions.join(', ') || 'do nothing extra'}`,
        })
        refresh()
        return json(res, 201, { made: g.id, ...view() })
      }
      const g = mine.find((x) => x.id === p[1])
      if (!g) return json(res, 404, { error: 'No such group of yours' })
      if (g.createdBy !== me.id) return json(res, 403, { error: 'An admin made this group, so only an admin can change it' })
      if (!p[2] && m === 'PATCH') {
        const b = await read()
        const before = this.groupView(g)
        s.updateGroup(g.id, {
          ...(typeof b.name === 'string' && b.name.trim() ? { name: b.name } : {}),
          ...(typeof b.description === 'string' ? { description: b.description.trim() || undefined } : {}),
          ...(Array.isArray(b.permissions) ? { permissions: allowed(b.permissions, g.permissions) } : {}),
        })
        const changes = changesOf(before, this.groupView(g))
        if (Object.keys(changes).length) this.log(req, me, { action: 'group.change', target: { kind: 'group', id: g.id, name: g.name }, changes, text: `${me.name} changed the group ${before.name}: ${changeText(changes)}` })
        return json(res, 200, view())
      }
      if (!p[2] && m === 'DELETE') {
        const v = this.groupView(g)
        s.removeGroup(g.id)
        this.log(req, me, { action: 'group.remove', target: { kind: 'group', id: g.id, name: g.name }, text: `${me.name} removed the group ${g.name}${v.members.length ? ` (members: ${v.members.join(', ')})` : ''}` })
        refresh()
        return json(res, 200, view())
      }
      return json(res, 405, { error: 'Method not allowed' })
    }

    if (p[0] !== 'people') return json(res, 404, { error: 'Not found' })

    if (!p[1] && m === 'POST') {
      const b = await read()
      if (!validEmail(b.email)) return json(res, 400, { error: 'Enter an email address' })
      const groups = chosen(b.groups)
      if (!groups.length) return json(res, 400, { error: 'Choose at least one of your groups for them' })
      const existing = s.byEmail(b.email)
      if (existing) {
        // Someone with an account already: they join the groups, and that's all a group admin learns.
        const add = groups.filter((g) => !existing.groups.includes(g))
        if (add.length) {
          const before = this.userView(existing)
          s.updateUser(existing.id, { groups: [...existing.groups, ...add] })
          this.log(req, me, { action: 'user.change', target: this.userTarget(existing), changes: changesOf(before, this.userView(existing)), text: `${me.name} (group admin) added ${existing.name} to ${names(add)}` })
        }
        return json(res, 200, { added: existing.name, existing: true, ...view() })
      }
      // Someone listed as an admin is an admin's to set up: a group admin never gets their password link.
      if (this.isEnvAdmin(b.email)) return json(res, 403, { error: 'That person is set up as an admin on this server, so an admin adds them' })
      const u = s.addUser({ email: b.email, name: String(b.name ?? '').trim().slice(0, 80) || b.email.split('@')[0], role: 'user', groups, createdBy: me.id })
      this.log(req, me, { action: 'user.add', target: this.userTarget(u), text: `${me.name} (group admin) added ${u.name} (${u.email}), in ${names(groups)}` })
      return json(res, 201, { added: u.name, link: link(u), ...view() })
    }

    const u = p[1] ? s.user(p[1]) : undefined
    if (!u || !inMine(u)) return json(res, 404, { error: 'No such person in your groups' })
    const yours = looksAfter(me, u, s.groups)

    if (p[2] === 'reset' && m === 'POST') {
      if (!yours) return json(res, 403, { error: 'You didn’t add their account, or they’re in other groups too, so an admin makes their password link' })
      if (u.sso) return json(res, 409, { error: 'They sign in with single sign-on, so they don’t need a password' })
      this.log(req, me, { action: 'user.reset-link', target: this.userTarget(u), text: `${me.name} (group admin) made a set-your-password link for ${u.name}` })
      return json(res, 200, { link: link(u) })
    }

    if (!p[2] && m === 'PATCH') {
      const b = await read()
      const patch: Partial<User> = {}
      // Their place in this group admin's groups changes; any other groups stay as they are.
      if (Array.isArray(b.groups)) patch.groups = [...u.groups.filter((g) => !ids.has(g)), ...chosen(b.groups)]
      if (typeof b.disabled === 'boolean') {
        if (!yours) return json(res, 403, { error: 'You didn’t add their account, or they’re in other groups too, so only an admin can turn it off' })
        patch.disabled = b.disabled || undefined
      }
      const before = this.userView(u)
      s.updateUser(u.id, patch)
      if (patch.disabled) s.revokeAll(u.id)
      const changes = changesOf(before, this.userView(u))
      if (Object.keys(changes).length) this.log(req, me, { action: 'user.change', target: this.userTarget(u), changes, text: `${me.name} (group admin) changed ${u.name}: ${changeText(changes)}` })
      return json(res, 200, view())
    }
    return json(res, 405, { error: 'Method not allowed' })
  }

  private async admin(req: IncomingMessage, res: ServerResponse, url: URL, p: string[], m: string, me: User, read: () => Promise<Record<string, unknown>>) {
    const s = this.store
    const all = () => ({ users: s.users.map(publicUser), groups: s.groups, permissions: PERMISSIONS, envAdmins: this.o.admins })
    const link = (u: User) => `${this.origin(req)}/#reset=${s.issue(u.id, 'reset')}`
    const admins = () => s.users.filter((u) => u.role === 'admin' && !u.disabled)

    if (p[0] === 'settings' && !p[1]) {
      const voices = () => {
        const v = this.voices
        if (!v) return null
        return { on: v.on, defaults: v.defaults, ...v.defaults, ...s.settings.voices, min: VOICE_MIN, max: VOICE_MAX, fitted: v.fitted?.() ?? null }
      }
      const shown = () => ({ appName: s.settings.appName ?? '', defaultName: this.o.appName ?? DEFAULT_APP_NAME, notice: s.settings.notice ?? '', voices: voices() })
      if (m === 'GET') return json(res, 200, shown())
      if (m === 'PUT') {
        const b = await read()
        if (b.appName !== undefined && typeof b.appName !== 'string') return json(res, 400, { error: 'The name must be text' })
        if (b.notice !== undefined && typeof b.notice !== 'string') return json(res, 400, { error: 'The announcement must be text' })
        if (b.voices !== undefined) {
          const asked = b.voices as Record<string, unknown> | null
          if (!asked || typeof asked !== 'object' || Array.isArray(asked)) return json(res, 400, { error: 'Say how alike voices must be' })
          // A number sets one; null or nothing goes back to the server's own.
          for (const k of VOICE_KEYS)
            if (k in asked && asked[k] !== null && (typeof asked[k] !== 'number' || !Number.isFinite(asked[k]) || (asked[k] as number) < VOICE_MIN || (asked[k] as number) > VOICE_MAX))
              return json(res, 400, { error: `Each must be between ${VOICE_MIN} and ${VOICE_MAX}` })
          const was = voices()
          const next: Partial<VoiceSettings> = { ...s.settings.voices }
          for (const k of VOICE_KEYS)
            if (k in asked) {
              const value = asked[k] as number | null
              if (value === null || Math.round(value * 100) / 100 === this.voices?.defaults[k]) delete next[k]
              else next[k] = Math.round(value * 100) / 100
            }
          if (Object.keys(next).length) s.settings.voices = next
          else delete s.settings.voices
          this.voices?.use(next)
          const now = voices()
          const changes: Record<string, [string, string]> = {}
          if (was && now) for (const k of VOICE_KEYS) if (was[k] !== now[k]) changes[`voices.${k}`] = [String(was[k]), String(now[k])]
          if (Object.keys(changes).length)
            this.log(req, me, {
              action: 'settings.change',
              changes,
              text: `${me.name} changed how voices are told apart: ${VOICE_KEYS.filter((k) => `voices.${k}` in changes)
                .map((k) => `${VOICE_WORDS[k]} ${now![k]}`)
                .join(', ')}`,
            })
        }
        const before = this.appName()
        if ('appName' in b) {
          const name = cleanAppName(b.appName)
          if (name) s.settings.appName = name
          else delete s.settings.appName
        }
        if ('notice' in b) {
          const was = s.settings.notice
          const notice = cleanNotice(b.notice)
          if (notice) s.settings.notice = notice
          else delete s.settings.notice
          if (notice !== was)
            this.log(req, me, {
              action: 'settings.change',
              changes: { notice: [was ?? '', notice ?? ''] },
              text: notice ? `${me.name} set the announcement: “${notice}”` : `${me.name} took the announcement down`,
            })
        }
        s.saveSettings()
        const after = this.appName()
        if (after !== before)
          this.log(req, me, {
            action: 'settings.change',
            changes: { appName: [before, after] },
            text: `${me.name} renamed the app from “${before}” to “${after}”`,
          })
        return json(res, 200, shown())
      }
      return json(res, 405, { error: 'Method not allowed' })
    }

    if (p[0] === 'users') {
      if (!p[1] && m === 'GET') return json(res, 200, all())
      if (!p[1] && m === 'POST') {
        const b = await read()
        if (!validEmail(b.email)) return json(res, 400, { error: 'Enter an email address' })
        if (s.byEmail(b.email)) return json(res, 409, { error: 'Someone already has that email' })
        const role: AccountRole = b.role === 'admin' ? 'admin' : 'user'
        const weak = b.password !== undefined && b.password !== '' ? weakPassword(b.password) : null
        if (weak) return json(res, 400, { error: weak })
        const u = s.addUser({
          email: b.email,
          name: String(b.name ?? '').trim().slice(0, 80) || b.email.split('@')[0],
          role,
          groups: Array.isArray(b.groups) ? b.groups.filter((g): g is string => typeof g === 'string') : [],
          ...(typeof b.password === 'string' && b.password ? { password: await hashPassword(b.password) } : {}),
        })
        const groups = u.groups.map(this.groupName)
        this.log(req, me, {
          action: 'user.add',
          target: this.userTarget(u),
          text: `${me.name} added ${u.name} (${u.email}) as ${u.role === 'admin' ? 'an admin' : 'a user'}${groups.length ? `, in ${groups.join(', ')}` : ''}`,
        })
        this.promote(u)
        // Without a password (and without single sign-on), a link for them to choose one.
        return json(res, 201, { user: publicUser(u), ...(u.password ? {} : { link: link(u) }), ...all() })
      }
      const u = s.user(p[1])
      if (!u) return json(res, 404, { error: 'No such person' })
      if (p[2] === 'reset' && m === 'POST') {
        this.log(req, me, { action: 'user.reset-link', target: this.userTarget(u), text: `${me.name} made a set-your-password link for ${u.name}` })
        return json(res, 200, { link: link(u) })
      }
      if (p[2] === 'password' && m === 'POST') {
        // An admin sets it, for when a link won't do (someone on the phone, a link that won't open).
        const b = await read()
        const weak = weakPassword(b.password)
        if (weak) return json(res, 400, { error: weak })
        s.updateUser(u.id, { password: await hashPassword(String(b.password)) })
        // Whoever was signed in as them is signed out, and links made for them to choose a password
        // stop working. An admin setting their own stays signed in.
        s.revokeAll(u.id, u.id === me.id ? ['reset'] : ['session', 'reset'])
        this.log(req, me, { action: 'password.set', target: this.userTarget(u), text: u.id === me.id ? `${me.name} set their own password from the admin screen` : `${me.name} set a password for ${u.name}` })
        return json(res, 200, all())
      }
      if (p[2]) return json(res, 404, { error: 'Not found' })
      if (m === 'PATCH') {
        const b = await read()
        const patch: Partial<User> = {}
        if (typeof b.name === 'string') patch.name = b.name.trim().slice(0, 80) || u.name
        if (b.role === 'admin' || b.role === 'user') patch.role = b.role
        if (Array.isArray(b.groups)) patch.groups = b.groups.filter((g): g is string => typeof g === 'string')
        if (typeof b.disabled === 'boolean') patch.disabled = b.disabled || undefined
        const losing = (patch.role === 'user' || patch.disabled) && u.role === 'admin'
        if (losing && this.isEnvAdmin(u.email)) return json(res, 409, { error: 'This person is an admin because the server’s owner said so (BRAINCRAFT_ADMINS)' })
        if (losing && admins().length <= 1) return json(res, 409, { error: 'The server needs at least one admin' })
        const before = this.userView(u)
        s.updateUser(u.id, patch)
        if (patch.disabled) s.revokeAll(u.id)
        const changes = changesOf(before, this.userView(u))
        if (Object.keys(changes).length) this.log(req, me, { action: 'user.change', target: this.userTarget(u), changes, text: `${me.name} changed ${u.name}: ${changeText(changes)}` })
        return json(res, 200, all())
      }
      if (m === 'DELETE') {
        if (u.id === me.id) return json(res, 409, { error: 'You can’t remove yourself' })
        if (u.role === 'admin' && admins().length <= 1) return json(res, 409, { error: 'The server needs at least one admin' })
        s.removeUser(u.id)
        this.log(req, me, { action: 'user.remove', target: this.userTarget(u), text: `${me.name} removed ${u.name} (${u.email})` })
        return json(res, 200, all())
      }
    }

    if (p[0] === 'groups') {
      if (!p[1] && m === 'GET') return json(res, 200, all())
      const fields = (b: Record<string, unknown>): Partial<Group> => ({
        ...(typeof b.name === 'string' ? { name: b.name } : {}),
        ...(typeof b.description === 'string' ? { description: b.description } : {}),
        ...(Array.isArray(b.permissions) ? { permissions: b.permissions as Permission[] } : {}),
        ...(Array.isArray(b.ssoGroups) ? { ssoGroups: b.ssoGroups.filter((x): x is string => typeof x === 'string') } : {}),
        ...(Array.isArray(b.admins) ? { admins: b.admins.filter((x): x is string => typeof x === 'string' && !!s.user(x)) } : {}),
      })
      if (!p[1] && m === 'POST') {
        const b = await read()
        const g = s.addGroup({ name: '', permissions: [], ...fields(b) } as Omit<Group, 'id'>)
        // Members can be given with the group.
        if (Array.isArray(b.members)) for (const uid of b.members) if (typeof uid === 'string' && s.user(uid)) s.updateUser(uid, { groups: [...s.user(uid)!.groups, g.id] })
        const view = this.groupView(g)
        this.log(req, me, {
          action: 'group.add',
          target: { kind: 'group', id: g.id, name: g.name },
          changes: changesOf({}, view),
          text: `${me.name} made the group ${g.name}: may ${view.permissions.join(', ') || 'do nothing extra'}${view.members.length ? `; members ${view.members.join(', ')}` : ''}`,
        })
        return json(res, 201, { group: g, ...all() })
      }
      const g = s.groups.find((x) => x.id === p[1])
      if (!g) return json(res, 404, { error: 'No such group' })
      if (m === 'PATCH') {
        const b = await read()
        const before = this.groupView(g)
        s.updateGroup(g.id, fields(b))
        if (Array.isArray(b.members) && !g.everyone) {
          const want = new Set(b.members.filter((x): x is string => typeof x === 'string'))
          for (const u of s.users) {
            const has = u.groups.includes(g.id)
            if (want.has(u.id) && !has) s.updateUser(u.id, { groups: [...u.groups, g.id] })
            if (!want.has(u.id) && has) s.updateUser(u.id, { groups: u.groups.filter((x) => x !== g.id) })
          }
        }
        const changes = changesOf(before, this.groupView(g))
        if (Object.keys(changes).length) this.log(req, me, { action: 'group.change', target: { kind: 'group', id: g.id, name: g.name }, changes, text: `${me.name} changed the group ${before.name}: ${changeText(changes)}` })
        return json(res, 200, all())
      }
      if (m === 'DELETE') {
        const view = this.groupView(g)
        if (!s.removeGroup(g.id)) return json(res, 409, { error: 'Everyone can’t be removed' })
        this.log(req, me, { action: 'group.remove', target: { kind: 'group', id: g.id, name: g.name }, text: `${me.name} removed the group ${g.name}${view.members.length ? ` (members: ${view.members.join(', ')})` : ''}` })
        return json(res, 200, all())
      }
    }

    if (p[0] === 'audit' && m === 'GET') {
      if (!p[1]) {
        const q = url.searchParams
        const before = Number(q.get('before'))
        const kind = q.get('kind') as AuditKind | null
        return json(
          res,
          200,
          this.audit.query({
            ...(before > 0 ? { before } : {}),
            limit: Math.min(200, Number(q.get('limit')) || 100),
            ...(kind && AUDIT_KINDS.includes(kind) ? { kind } : {}),
            admins: q.get('admins') === '1',
            q: (q.get('q') ?? '').slice(0, 200),
          }),
        )
      }
      if (p[1] === 'verify') return json(res, 200, this.audit.verify())
      if (p[1] === 'download') {
        this.log(req, me, { action: 'audit.download', text: `${me.name} downloaded the activity log` })
        const day = new Date(this.o.now()).toISOString().slice(0, 10)
        res.writeHead(200, { 'content-type': 'application/x-ndjson; charset=utf-8', 'content-disposition': `attachment; filename="braincraft-activity-${day}.jsonl"`, 'cache-control': 'no-store' })
        return res.end(this.audit.all())
      }
    }
    return json(res, 404, { error: 'Not found' })
  }
}
