/**
 * Talking to a BrainCraft server that has accounts (BRAINCRAFT_ACCOUNTS=1): who's signed in, what
 * they may do, and the calls behind the sign-in screen, the Access dialog and the admin screen.
 * The session is an HttpOnly cookie the browser carries; every call that changes something sends
 * `X-BrainCraft: 1`, which the server asks for so other sites can't act for you.
 */

export type Permission = 'boards.create' | 'boards.share' | 'boards.guest' | 'ai.use' | 'people.see' | 'groups.create'
export type Level = 'view' | 'edit' | 'manage'

export interface AccountUser {
  id: string
  email: string
  name: string
  role: 'admin' | 'user'
  groups: string[]
  sso: boolean
  password: boolean
  disabled?: boolean
  created: number
  lastSeen?: number
}

export interface AccountInfo {
  accounts: true
  /** The server has no admin yet: the first visitor creates one. */
  setup: boolean
  /** Single sign-on: the button's words. */
  sso?: { label: string }
  user: AccountUser | null
  permissions: Permission[]
  /** The groups they're a group admin of: they add people to them and look after their members. */
  groupAdmin?: { id: string; name: string }[]
  /** An admin's announcement for everyone signed in. */
  notice?: string
  /** The server keeps backups, so deleted boards can be put back (from /api/health). */
  backups?: boolean
}

export interface ServerBoard {
  id: string
  title: string
  kind?: 'wiki'
  updated: number
  level: Level
  owner: { id: string; name: string } | null
  /** A child board: the board it was divided from. */
  parent?: string
  /** Your category for it ("Webex meetings"): yours alone. */
  category?: string
  /** It has a guest link: anyone with that link can view it. */
  guest?: boolean
}

/** A mention of you (a comment, a description or a wiki page), or a comment after yours. */
export interface InboxPersonNews {
  kind: 'mention' | 'reply'
  id: string
  board: string
  title: string
  boardKind?: 'wiki'
  /** When it was written (none for a description). */
  at?: number
  by?: string
  excerpt: string
  item?: number
  /** The object's name. */
  label?: string
  /** The comment's id, when it's in one. */
  note?: string
  page?: string
  pageTitle?: string
}

/** Something in your inbox (see server/accounts/inbox.ts). */
export type InboxItem =
  | InboxPersonNews
  | { kind: 'share'; id: string; board: string; title: string; boardKind?: 'wiki'; at: number; by: string; level: Level }
  | { kind: 'request'; id: string; board: string; title: string; boardKind?: 'wiki'; at: number; by: string; email?: string; note?: string }
  /** Says no more than this: not which board, nor who. */
  | { kind: 'declined'; id: string; at: number }

/** Where an inbox entry leads: a board, and maybe a page or a comment on it. */
export type InboxPlace = { board: string; item?: number; note?: string; page?: string }

export interface Grant {
  who: 'user' | 'group'
  id: string
  level: Level
  name?: string
  email?: string
}

/** A board's guest link: anyone with it can view the board without an account. */
export interface GuestLinkInfo {
  made: number
  expires?: number
  /** Why it isn't working, when it isn't. */
  stopped?: string
  /** The rest only for those who manage the board: the link's key, who answers for it, and its use. */
  key?: string
  by?: string
  opens?: number
  last?: number
}

/** A guest link as admins see it, across the server. */
export interface GuestLinkRow extends GuestLinkInfo {
  id: string
  title: string
  kind?: 'wiki'
  owner: string | null
  by: string
  opens: number
}

export interface BoardAccessInfo {
  level: Level | null
  owner: { id: string; name: string; email: string } | null
  access: Grant[]
  guest?: GuestLinkInfo | null
  /** Whether you may turn a guest link on for this board. */
  canGuest?: boolean
  /** How long one can be made to last, in days. */
  guestDays?: number[]
}

export interface Group {
  id: string
  name: string
  description?: string
  permissions: Permission[]
  ssoGroups?: string[]
  /** Its group admins' ids. */
  admins?: string[]
  /** Who made it, when someone with "Make groups" did. */
  createdBy?: string
  everyone?: true
}

/** A person in groups a group admin runs, as they see them. */
export interface TeamPerson {
  id: string
  name: string
  email: string
  /** Which of the group admin's groups they're in (not their other groups). */
  groups: string[]
  /** Of those, the ones their sign-in provider puts them in (not for the group admin to change). */
  fromSignIn?: string[]
  sso: boolean
  password: boolean
  disabled?: boolean
  lastSeen?: number
  admin?: true
  /** Only in the group admin's groups, so theirs to look after: password links, turning off. */
  yours: boolean
}

/** What a group admin sees: their groups and the people in them. */
export interface TeamGroup {
  id: string
  name: string
  description?: string
  /** What it may do, in words. */
  permissions: string[]
  /** They made it (with "Make groups"), so they may rename it, remove it and set what it may do. */
  made?: true
  may?: Permission[]
}

export interface TeamData {
  groups: TeamGroup[]
  /** They may make groups, letting them do any of `grantable` (what they may do themselves). */
  canMake?: true
  grantable?: { id: Permission; label: string; hint: string }[]
  people: TeamPerson[]
  /** After making a group: its id. */
  made?: string
  /** After adding someone: their name, a set-your-password link for a new account, or that they had one. */
  added?: string
  link?: string
  existing?: true
}

export interface AdminData {
  users: AccountUser[]
  groups: Group[]
  permissions: { id: Permission; label: string; hint: string }[]
  envAdmins: string[]
  link?: string
}

/** One entry in the server's activity log. */
export interface AuditEntry {
  n: number
  at: number
  action: string
  by: { id: string; name: string; email: string; admin?: true } | null
  ip?: string
  target?: { kind: string; id: string; name?: string }
  text: string
  changes?: Record<string, [string, string]>
}

export type AuditKind = 'people' | 'signin' | 'boards' | 'security' | 'settings'

export class ApiError extends Error {
  status: number
  constructor(message: string, status: number) {
    super(message)
    this.status = status
  }
}

const join = (server: string, path: string) => new URL(path, server.endsWith('/') ? server : `${server}/`).href

/**
 * A call to the server's API as the signed-in person; the reply's JSON, or an ApiError with its
 * words. The session cookie goes along to the server this app came from; to another server only for
 * account calls (`withCookie`), since a server without accounts doesn't accept them from elsewhere.
 */
export async function call<T = Record<string, unknown>>(server: string, path: string, method = 'GET', body?: unknown, withCookie = true): Promise<T> {
  let res: Response
  try {
    res = await fetch(join(server, path), {
      method,
      credentials: withCookie ? 'include' : 'same-origin',
      headers: { 'x-braincraft': '1', ...(body !== undefined ? { 'content-type': 'application/json' } : {}) },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    })
  } catch (err) {
    throw new ApiError(`Couldn’t reach the server (${(err as Error).message})`, 0)
  }
  const data = (await res.json().catch(() => ({}))) as T & { error?: string }
  if (!res.ok) throw new ApiError(data.error ?? `The server said ${res.status}`, res.status)
  return data
}

/** Who's signed in on a server with accounts; null when the server has none (or can't be reached). */
export async function fetchAccount(server: string | null): Promise<AccountInfo | null> {
  if (!server) return null
  try {
    const health = await fetch(join(server, 'api/health')).then((r) => r.json() as Promise<{ accounts?: boolean; backups?: boolean }>)
    if (!health.accounts) return null
    return { ...(await call<AccountInfo>(server, 'api/auth/me')), backups: !!health.backups }
  } catch {
    return null
  }
}

export const can = (a: AccountInfo | null, p: Permission) => !!a?.permissions.includes(p)

export const LEVEL_LABEL: Record<Level, string> = { view: 'Can view', edit: 'Can edit', manage: 'Can manage' }
