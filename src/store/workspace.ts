/**
 * The boards in this browser and the one being edited: switching, autosave, files and share links.
 * The editor only knows about one board; this is everything around it.
 */

import type { AiChange, Editor } from '../editor/Editor'
import { emptyBoard, getItem } from '../model/board'
import { blankBoard, getBody, getPage, pageText } from '../model/wiki'
import { wikiFromTemplate } from '../model/wikiTemplates'
import { GUIDE_TITLE, guideWiki, tourBoard } from './guide'
import { headings, parseMarkdown } from '../model/markdown'
import { type Place, openFromHash, openHash, placeFromParams, placeParams, resetTokenOf } from './deepLink'
import { fromJson, toJson, welcomeBoard } from '../model/serialize'
import type { Board, Id } from '../model/types'
import { boardOfFrame, frameMembers, withoutFrame } from '../model/subBoard'
import { boardAfter, childBoard, type Group } from '../model/divide'
import { type KV, openKV } from './kv'
import { LiveSession } from '../collab/live'
import { type Patch, diff } from '../collab/patch'
import { colorFor, guestFromHash, guestHash, type LiveLink, liveFromHash, liveHash } from '../collab/protocol'
import { catchUp } from '../model/catchup'
import { type BoardRef, type LinkTarget, namesOnBoard, objectLabel, type Person } from '../model/notes'
import { MAX_FILE_BYTES, formatSize, getFile, kindOf } from '../model/files'
import type { BoardFile } from '../model/types'
import { type FileStore, browserFiles, serverFiles } from './files'
import { type BoardMeta, Library, type LiveInfo, type VersionMeta } from './library'
import { type AccountInfo, call, can, fetchAccount, type InboxItem, type InboxPlace, type ServerBoard } from './account'
import { takeReturn } from './formLink'
import { boardRefs, type CrossLink, excerpt, LinkIndex } from './links'
import { decodeBoard, forSharing, sharedFromHash, shareUrl, withoutImages } from './share'
import { appName, fetchAppName, setAppName } from './brand'
import { applyOps, type Op } from '../api/ops'
import type { ElsewhereTarget } from '../ai/assistant'
import { layoutAll } from '../model/mindmap'

const CURRENT_KEY = 'braincraft:current'
/** Where boards lived before there was a library. */
const LEGACY_KEY = 'braincraft:board'
/** A copy of unsaved work written synchronously as the page closes, in case IndexedDB didn't finish. */
const RESCUE_KEY = 'braincraft:rescue'
const SAVE_DELAY = 500
const SERVER_KEY = 'braincraft:server'
/** Tabs of this app in the same browser talk on this channel. */
const TAB_CHANNEL = 'braincraft:tabs'
const TAB_DELAY = 30

/** Between tabs: changes to a board, a request for (and answer with) a board's latest state, or "the board list changed". */
type TabMessage =
  | { t: 'patch'; board: string; patches: Patch[]; from: string }
  | { t: 'want'; board: string; from: string }
  | { t: 'state'; board: string; data: Board; from: string; to: string }
  | { t: 'library'; from: string }
const NAME_KEY = 'braincraft:name'
const GUEST_KEY = 'braincraft:guest'
const SEEN_DELAY = 1500
const seenKey = (id: string) => `seen:${id}`
const COLOR_KEY = 'braincraft:color'

/** A new file's id: random, URL-safe. */
const randomId = () => {
  const b = new Uint8Array(12)
  crypto.getRandomValues(b)
  return btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}
/** The address of Your boards. */
export const HOME_HASH = '#home'
/** Where this browser keeps your categories for its own boards. */
const CATEGORIES_KEY = 'categories'
/** A category's name as it's kept (as the server does it): one line, at most 60 characters; null for none. */
export const cleanCategoryName = (v: string | null | undefined) => (v ?? '').replace(/\s+/g, ' ').trim().slice(0, 60) || null
/** How often the inbox is read anyway, in case its connection is down. */
const INBOX_EVERY_MS = 2 * 60_000
/** Several things new at once are read together. */
const INBOX_SETTLE_MS = 600

export const FILE_EXT = '.braincraft'

// The File System Access API (Chromium browsers); elsewhere files are downloaded and uploaded.
interface FileHandle {
  name: string
  getFile(): Promise<File>
  createWritable(): Promise<{ write(data: Blob | string): Promise<void>; close(): Promise<void> }>
  queryPermission?(o: { mode: 'readwrite' }): Promise<PermissionState>
  requestPermission?(o: { mode: 'readwrite' }): Promise<PermissionState>
}
interface PickerOptions {
  suggestedName?: string
  types?: { description: string; accept: Record<string, string[]> }[]
  multiple?: boolean
}
type FsWindow = Window & {
  showSaveFilePicker?: (o: PickerOptions) => Promise<FileHandle>
  showOpenFilePicker?: (o: PickerOptions) => Promise<FileHandle[]>
}
const PICKER_TYPES = [{ description: 'BrainCraft board', accept: { 'application/json': [FILE_EXT, '.json'] } }]
/** Opening also takes Excalidraw drawings, which go on the open board. */
const OPEN_TYPES = [{ description: 'BrainCraft board or Excalidraw drawing', accept: { 'application/json': [FILE_EXT, '.json', '.excalidraw'] } }]

const fsWindow = () => (typeof window === 'undefined' ? undefined : (window as FsWindow))

export function safeStorage(): Storage | null {
  try {
    return globalThis.localStorage ?? null
  } catch {
    return null
  }
}

function fileName(title: string) {
  const base = title.replace(/[^\w\- ]+/g, '').trim().replace(/\s+/g, '-') || 'board'
  return `${base}${FILE_EXT}`
}

const isAbort = (err: unknown) => (err as Error)?.name === 'AbortError'

export type SaveState = 'saved' | 'saving' | 'unsaved' | 'error'

/** Where a board's AI change history is kept. */
export const aiKey = (id: string) => `ai:${id}`

/** A wiki page as one saved version had it. */
export interface PageVersion {
  v: VersionMeta
  title: string
  text: string
  /** When those words were written, and by whom. */
  at: number
  by?: string
}

export class Workspace {
  readonly editor: Editor
  readonly library: Library
  /** The board being edited, or null while viewing a shared link. */
  boardId: string | null = null
  /** Every board in this browser, newest first (refreshed after changes). */
  boards: BoardMeta[] = []
  /** On a server with accounts: who's signed in (null: no accounts, or no server). */
  account: AccountInfo | null = null
  /** The boards the signed-in person can reach on that server. */
  serverBoards: ServerBoard[] = []
  /** What needs the signed-in person on that server, newest first (see Inbox.tsx). */
  inbox: InboxItem[] = []
  /** How much of it is new, and when they last looked. */
  inboxUnread = 0
  inboxSeen = 0
  private inboxLoaded = false
  private inboxSocket: WebSocket | null = null
  private inboxTimer: ReturnType<typeof setTimeout> | undefined
  /** A board a link led to that this person can't open: they're offered to ask for it. */
  noAccess: string | null = null
  /** A guest link was followed and it doesn't work (any more), for someone not signed in. */
  guestGone = false
  /** Your boards is showing: the address says so, and stays that way until it closes. */
  atHome = false
  /** Opened without an address to go to: start on Your boards, not the last board. */
  startHome = false
  /**
   * A choose-a-password link that was followed here (`#reset=…`): its one-time token. It's kept
   * here, not read from the address each time, and the address is left alone while it's set; the
   * address following the open board used to take the link away before a password could be typed.
   */
  resetToken: string | null = null
  /** Your categories for boards only in this browser, by their ids here. */
  categories: Record<string, string> = {}
  /** Who can open the open server board, to @mention (and which board, and when it was asked). */
  private boardPeople: { board: string; at: number; people: Person[] } | null = null
  private inboxEvery: ReturnType<typeof setInterval> | undefined
  saveState: SaveState = 'saved'
  /** The file the current board was opened from or saved to, when the browser can write files. */
  fileName: string | null = null

  /** The live session of the open board, when it's shared through a server. */
  live: LiveSession | null = null
  /** A BrainCraft server this app can use for live sessions (found at start), or null. */
  server: string | null = null

  private timer: ReturnType<typeof setTimeout> | undefined
  /** Unsaved work, and which board it belongs to (the open board can change before it's saved). */
  private pending: { id: string; board: Board } | null = null
  /** The save under way, if any. */
  private saving: Promise<void> | undefined
  /** Boards deleted in this tab: nothing saves them back. */
  private removed = new Set<string>()
  private listeners = new Set<() => void>()
  version = 0

  // Other tabs with the same board open stay in step through a BroadcastChannel.
  private channel: BroadcastChannel | null = null
  private tabId = Math.random().toString(36).slice(2)
  /** The board as this tab last told the other tabs (or heard from them). */
  private tabSynced: Board | null = null
  private tabTimer: ReturnType<typeof setTimeout> | undefined
  private savedTitle = ''
  private readonly linkIndex: LinkIndex

  private constructor(editor: Editor, library: Library) {
    this.editor = editor
    this.library = library
    this.linkIndex = new LinkIndex(library)
    editor.onBoardChange = (b) => this.changed(b)
    // Reactions and votes need a name before the person gives one: a stable guest name per browser.
    const storage = safeStorage()
    let guest = storage?.getItem(GUEST_KEY)
    if (!guest) {
      guest = `Guest ${Math.floor(1000 + Math.random() * 9000)}`
      storage?.setItem(GUEST_KEY, guest)
    }
    editor.guestName = guest
    if (!editor.author) editor.author = storage?.getItem(NAME_KEY) ?? storage?.getItem('braincraft:author') ?? ''
    editor.myColor = this.me.color
    // Once the news is read (or dismissed), the board counts as seen.
    editor.onCatchUpDone = () => this.markSeen(true)
    if (typeof document !== 'undefined')
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') void this.checkCatchUp()
        else this.markSeen(true)
      })
    editor.onAiHistory = (h) => {
      // The latest 50 AI changes per board, so each can still be undone after a reload.
      if (this.boardId) void this.library.kv.set(aiKey(this.boardId), h.slice(-50))
    }
    if (typeof BroadcastChannel !== 'undefined') {
      this.channel = new BroadcastChannel(TAB_CHANNEL)
      this.channel.onmessage = (e: MessageEvent<TabMessage>) => this.fromTab(e.data)
    }
  }

  // ----- other tabs ----------------------------------------------------------------

  /** Stops listening to other tabs (tests; the app lives as long as its tab). */
  dispose() {
    clearTimeout(this.tabTimer)
    this.channel?.close()
    this.channel = null
  }

  private post(m: TabMessage) {
    this.channel?.postMessage(m)
  }

  /** Tells other tabs the list of boards changed (new, deleted, renamed…). */
  private libraryChanged() {
    this.post({ t: 'library', from: this.tabId })
  }

  /** Sends this tab's changes to the open board to other tabs, soon. Live sessions sync through the server instead. */
  private tabChanged() {
    if (!this.boardId || this.live || this.tabTimer !== undefined) return
    this.tabTimer = setTimeout(() => this.sendToTabs(), TAB_DELAY)
  }

  private sendToTabs() {
    clearTimeout(this.tabTimer)
    this.tabTimer = undefined
    if (!this.boardId || this.live || !this.tabSynced) return
    const patches = diff(this.tabSynced, this.editor.board)
    this.tabSynced = this.editor.board
    if (patches.length) this.post({ t: 'patch', board: this.boardId, patches, from: this.tabId })
  }

  private fromTab(m: TabMessage) {
    if (!m || m.from === this.tabId) return
    if (m.t === 'library') {
      void this.refresh().then(() => {
        // The board open here was deleted in another tab.
        if (this.boardId && !this.boards.some((b) => b.id === this.boardId) && this.boards.length) void this.switchTo(this.boards[0].id)
      })
      return
    }
    if (m.board !== this.boardId || this.live) return
    if (m.t === 'want') {
      this.sendToTabs()
      this.post({ t: 'state', board: m.board, data: this.editor.board, from: this.tabId, to: m.from })
      return
    }
    if (m.t === 'state' && m.to !== this.tabId) return
    // Ours go out first, then theirs are applied on top.
    this.sendToTabs()
    const patches = m.t === 'patch' ? m.patches : diff(this.editor.board, m.data)
    if (!patches.length) return
    this.editor.applyRemote(patches, { sharedIds: true })
    this.tabSynced = this.editor.board
  }

  /** Opens the library and loads the right board: a shared link, the last board, or the welcome board. */
  static async start(editor: Editor, kv?: KV, hash = typeof location === 'undefined' ? '' : location.hash): Promise<Workspace> {
    const ws = new Workspace(editor, new Library(kv ?? (await openKV())))
    ws.resetToken = resetTokenOf(hash)
    await ws.recover()
    ws.server = await findServer()
    // What the app is called on this server.
    const named = await fetchAppName(ws.server)
    if (named !== null) setAppName(named)
    ws.account = await fetchAccount(ws.server)
    if (ws.account?.user) await ws.signedIn(ws.account)
    if (await ws.openHash(hash)) return ws
    // Why a link didn't open, still shown once the last board is back.
    const said = ws.editor.status
    const first = !(await ws.library.list()).length
    await ws.openLast()
    // With no address to go to, start on Your boards, unless this is a first visit: the welcome board is the start.
    if (!ws.noAccess && (!hash.replace(/^#/, '') || hash === HOME_HASH)) ws.startHome = hash === HOME_HASH || !!ws.account || !first
    if (said) {
      // A live board's first sync loads it again, clearing the status: say it after that.
      await ws.live?.whenSynced()
      ws.editor.setStatus(said)
    }
    return ws
  }

  /**
   * Opens what a link's hash points at: a live session (and maybe a page or object in it), a
   * snapshot, or a place on a board in this browser. Returns whether it opened anything.
   */
  /** Opening what the address says (a link, Back or Forward): the address isn't updated meanwhile. */
  private openingAddress = 0

  async openHash(hash: string): Promise<boolean> {
    this.openingAddress++
    try {
      return await this.openHashNow(hash)
    } finally {
      this.openingAddress--
    }
  }

  private async openHashNow(hash: string): Promise<boolean> {
    const guest = guestFromHash(hash)
    const guestServer = guest?.server ?? this.server
    if (guest && guestServer) {
      const place = placeFromParams(new URLSearchParams(hash.replace(/^#/, '')))
      const at = this.liveInfo
      // Back and Forward between a wiki's pages: the same link, another place in it.
      const here = !!at?.guest && at.id === guest.id && at.key === guest.key && !!this.live && this.live.state !== 'denied'
      // Signed in, and it's shared with you anyway: opened as yourself, with what you may do
      // (also when signing in from the guest's view of it).
      if (this.account?.user && guestServer === this.server) {
        if (!here && !this.serverBoards.some((b) => b.id === guest.id)) await this.loadServerBoards()
        const remote = this.serverBoards.find((b) => b.id === guest.id)
        if (remote) {
          await this.openServerBoard(remote)
          // The copy kept for the guest's view has had its day.
          const old = await this.library.findGuest(guestServer, guest.id)
          if (old && old.id !== this.boardId) {
            await this.library.remove(old.id)
            await this.refresh()
          }
          await this.live?.whenSynced()
          await this.openLink(place)
          if (typeof history !== 'undefined') history.replaceState(null, '', location.pathname + location.search)
          return true
        }
      }
      // Refused, and nobody signed in: there's only that to say, not their last board.
      if (!here && !(await this.joinGuest(guest, guestServer))) return this.guestGone
      if (place.page !== undefined || place.item !== undefined) await this.openLink(place)
      return true
    }
    if (guest) this.editor.setStatus('That guest link needs its server, which isn’t reachable from here')
    const live = liveFromHash(hash)
    if (live) {
      const server = live.server ?? this.server
      if (server) {
        await this.joinLive(live, server)
        // The page shows as soon as the session brings it (until then, the wiki's first page).
        const place = placeFromParams(new URLSearchParams(hash.replace(/^#/, '')))
        if (place.page !== undefined) this.editor.openPage(place.page, place.heading ?? null)
        return true
      }
      this.editor.setStatus('That live link needs its BrainCraft server, which isn’t reachable from here')
    }
    const shared = sharedFromHash(hash)
    if (shared) {
      try {
        this.view(await decodeBoard(shared))
        await this.refresh()
        return true
      } catch {
        this.editor.setStatus('That share link is damaged or incomplete — opening your boards instead')
      }
    }
    const open = openFromHash(hash)
    if (open) {
      if (!this.boards.length) await this.refresh()
      // Signed in to a server: a board there that's shared with you opens live.
      if (this.account?.user && !this.findBoard(open.board!) && this.liveInfo?.id !== open.board) {
        if (!this.serverBoards.some((b) => b.id === open.board)) await this.loadServerBoards()
        const remote = this.serverBoards.find((b) => b.id === open.board)
        if (remote) {
          await this.openServerBoard(remote)
          await this.live?.whenSynced()
          await this.openLink({ ...open, board: undefined })
          this.clearShareHash()
          return true
        }
        this.noAccess = open.board!
        this.clearShareHash()
        return false
      }
      if (!this.findBoard(open.board!) && this.liveInfo?.id !== open.board) {
        this.editor.setStatus('That link is to a board that isn’t in this browser. Ask a friend for the live link.')
        return false
      }
      await this.openLink(open)
      this.clearShareHash()
      return true
    }
    return false
  }

  /** A web link to the open board, or a place on it, for anyone who has it in their browser. */
  webLink(place: Place = {}): string | null {
    const key = this.linkKey
    if (!key || typeof location === 'undefined') return null
    // Here by a guest link: that's the link there is to copy, to the same place.
    if (this.liveInfo?.guest) return this.guestUrl(this.liveInfo.key, place)
    const url = new URL(location.href)
    url.hash = openHash(key, place)
    return url.toString()
  }

  /** A web link to a page or object on any board in this browser, for anyone who has that board. */
  linkTo(to: LinkTarget): string | null {
    if (!to.board || typeof location === 'undefined') return null
    const url = new URL(location.href)
    url.hash = openHash(to.board, { page: to.page, heading: to.heading, item: to.item })
    return url.toString()
  }

  /** The live session's view or edit link, opening at a place (a page, a heading, an object). */
  inviteLink(role: 'edit' | 'view', place: Place = {}): string | null {
    const link = this.liveLink(role)
    const rest = placeParams(place)
    return link && rest ? `${link}&${rest}` : link
  }

  /** What a page card shows for a page: where it is, its title and its opening words. */
  async pagePreview(to: { board: string; page: string }): Promise<{ site: string; title: string; description: string } | null> {
    const b = await this.readBoard(to.board)
    const page = b && getPage(b, to.page)
    if (!b || !page) return null
    return { site: `📘 ${b.title || 'Wiki'}`, title: `${page.icon ? `${page.icon} ` : ''}${page.title || 'Untitled'}`, description: excerpt(b, page.id, 160) }
  }

  /** Drops a card for a wiki page on the board, from a pasted page link. */
  async addPageCard(to: LinkTarget, url: string) {
    if (!to.board || to.page === undefined) return
    const page = { board: to.board, page: to.page }
    const preview = await this.pagePreview(page)
    this.editor.addPageCard(page, url, preview ?? { site: '📘 Wiki page', title: 'A page that isn’t in this browser' })
  }

  /** Brings page cards on the open board up to date with their pages (titles and opening words). */
  async refreshPageCards() {
    // In a live session every friend would rewrite the cards from their own copy of the wiki.
    if (this.live) return
    const board = this.boardId
    for (const item of this.editor.board.items) {
      if (!item.page || !item.link) continue
      const preview = await this.pagePreview(item.page)
      // Stop if another board opened meanwhile: ids are only unique within one board.
      if (this.boardId !== board || this.live) return
      const now = getItem(this.editor.board, item.id)
      if (!now?.page || !now.link || now.page !== item.page) continue
      if (preview && (preview.title !== now.link.title || preview.description !== now.link.description || preview.site !== now.link.site)) this.editor.fillLink(item.id, preview)
    }
  }

  /** What to call a link to `to` when it's pasted: the page's or object's name. */
  async labelFor(to: LinkTarget): Promise<string> {
    const b = to.board && !this.selfKeys.includes(to.board) ? await this.readBoard(to.board) : this.editor.board
    const meta = to.board ? this.findBoard(to.board) : undefined
    if (b && to.page !== undefined) {
      const page = getPage(b, to.page)
      const heading = to.heading ? headings(parseMarkdown(pageText(b, to.page))).find((h) => h.slug === to.heading)?.text : undefined
      return `${page?.title || 'Untitled'}${heading ? ` › ${heading}` : ''}`
    }
    if (b && to.item !== undefined) {
      const item = getItem(b, to.item)
      return item ? objectLabel(item) : 'Object'
    }
    return meta?.title ?? b?.title ?? 'Board'
  }

  // ----- change notification (for React's useSyncExternalStore) -------------------

  subscribe = (fn: () => void) => {
    this.listeners.add(fn)
    return () => this.listeners.delete(fn)
  }

  getVersion = () => this.version

  private emit() {
    this.version++
    for (const fn of this.listeners) fn()
  }

  get readOnly() {
    return this.boardId === null
  }

  /** Nothing here can be changed: a snapshot link, or a live session joined with the view link. */
  /**
   * Whether this person manages the open board: on a server with accounts, its owner, a manager or
   * an admin; anywhere else nobody does (protected pages are a guard anyone who can edit may lift).
   */
  get managesBoard(): boolean {
    const live = this.liveInfo
    if (!live?.account) return false
    return this.serverBoards.find((b) => b.id === live.id)?.level === 'manage'
  }

  /**
   * Here by a guest link without being signed in, on a server with accounts: the board (or the
   * word that the link no longer works) and nothing else of the app.
   */
  get guestView(): boolean {
    return !!this.account && !this.account.user && (!!this.liveInfo?.guest || this.guestGone)
  }

  get viewOnly() {
    return this.readOnly || this.liveInfo?.role === 'view'
  }

  get persistent() {
    return this.library.kv.persistent
  }

  get canWriteFiles() {
    return !!fsWindow()?.showSaveFilePicker
  }

  // ----- loading -----------------------------------------------------------------

  private async openLast() {
    const storage = safeStorage()
    const last = storage?.getItem(CURRENT_KEY)
    // A board opened by guest link doesn't come back by itself: only its link opens it.
    const lastMeta = last ? await this.library.meta(last) : undefined
    if (last && lastMeta && !lastMeta.live?.guest) return this.switchTo(last)
    const boards = (await this.library.list()).filter((b) => !b.live?.guest)
    if (boards.length) return this.switchTo(boards[0].id)
    // First visit, or a browser that used the single-board version: bring that board over.
    let first = welcomeBoard(appName())
    const legacy = storage?.getItem(LEGACY_KEY)
    if (legacy) {
      try {
        first = fromJson(legacy)
      } catch {
        // Unreadable: start with the welcome board.
      }
    }
    // A first visit also gets the guide, waiting in Your boards (made first, so the welcome board is the newest).
    if (!legacy) await this.makeGuide().catch(() => undefined)
    const id = await this.library.create(first)
    storage?.removeItem(LEGACY_KEY)
    await this.switchTo(id)
  }

  /** Makes the guide wiki and the tour board it shows pictures of; the guide's id. */
  private async makeGuide(): Promise<string> {
    const tour = tourBoard(this.editor.measure)
    const tourId = await this.library.create(tour.board)
    return this.library.create(guideWiki(tourId, tour, Date.now(), this.editor.me))
  }

  /** Opens the built-in guide, making it (and its tour board) if this browser hasn't got it. */
  async openGuide() {
    await this.flush()
    const have = (await this.library.list()).find((b) => b.kind === 'wiki' && b.title === GUIDE_TITLE)
    const id = have?.id ?? (await this.makeGuide())
    if (!have) this.libraryChanged()
    await this.switchTo(id)
  }

  /** Writes back unsaved work rescued from the last page close. */
  private async recover() {
    const storage = safeStorage()
    const raw = storage?.getItem(RESCUE_KEY)
    if (!raw) return
    storage?.removeItem(RESCUE_KEY)
    try {
      const { id, json } = JSON.parse(raw) as { id: string; json: string }
      if (await this.library.meta(id)) await this.library.save(id, fromJson(json))
    } catch {
      // Nothing usable to recover.
    }
  }

  async refresh() {
    this.boards = await this.library.list()
    this.categories = (await this.library.kv.get<Record<string, string>>(CATEGORIES_KEY)) ?? {}
    this.emit()
  }

  // ----- categories ------------------------------------------------------------------

  /**
   * Puts a board in one of your categories (null: none). A board on the server keeps it there, with
   * your account, so it follows you; a board only in this browser keeps it here.
   */
  async setCategory(at: { local?: string; server?: string }, category: string | null) {
    const name = cleanCategoryName(category)
    const meta = at.local ? this.boards.find((m) => m.id === at.local) : undefined
    const remote = at.server ?? (meta?.live?.account && meta.live.server === this.server ? meta.live.id : undefined)
    if (remote && this.server && this.account?.user) {
      try {
        await call(this.server, `api/boards/${encodeURIComponent(remote)}/category`, 'PUT', { category: name })
      } catch (err) {
        this.editor.setStatus(`Couldn’t file it: ${(err as Error).message}`)
        return
      }
      await this.loadServerBoards()
      return
    }
    if (!at.local) return
    const next = { ...this.categories }
    if (name) next[at.local] = name
    else delete next[at.local]
    await this.saveCategories(next)
  }

  /** Renames one of your categories, wherever its boards are; null takes them all out of it. */
  async renameCategory(from: string, to: string | null) {
    const name = cleanCategoryName(to)
    if (this.server && this.account?.user) {
      try {
        await call(this.server, 'api/categories/rename', 'POST', { from, to: name })
      } catch (err) {
        this.editor.setStatus(`Couldn’t rename it: ${(err as Error).message}`)
        return
      }
      await this.loadServerBoards()
    }
    const next: Record<string, string> = {}
    for (const [id, c] of Object.entries(this.categories)) {
      if (c !== from) next[id] = c
      else if (name) next[id] = name
    }
    await this.saveCategories(next)
  }

  private async saveCategories(next: Record<string, string>) {
    this.categories = next
    await this.library.kv.set(CATEGORIES_KEY, next)
    this.emit()
  }

  async switchTo(id: string) {
    await this.flush()
    // What you just did on the board you're leaving isn't news when you come back.
    this.markSeen(true)
    const stored = await this.library.load(id)
    if (!stored) {
      this.editor.setStatus('That board could not be opened')
      return
    }
    // By guest link: only what the server sends now is shown, never the copy from last time.
    const board = (await this.library.meta(id))?.live?.guest ? emptyBoard('') : stored
    const file = await this.handle(id)
    // From here to the load nothing waits: a change in between would be saved to the new board
    // with the old board's content.
    this.closeLive()
    this.boardId = id
    this.editor.readOnly = false
    safeStorage()?.setItem(CURRENT_KEY, id)
    this.fileName = file?.name ?? null
    this.loadQuietly(board)
    // Before the next wait, so an edit made during it still goes to other tabs.
    this.tabSynced = this.editor.board
    this.editor.aiHistory = (await this.library.kv.get<AiChange[]>(aiKey(id))) ?? []
    this.savedTitle = board.title
    // Another tab may have this board open with changes not saved yet.
    this.post({ t: 'want', board: id, from: this.tabId })
    this.saveState = 'saved'
    this.clearShareHash()
    await this.library.markOpened(id)
    const meta = await this.library.meta(id)
    if (meta?.live) this.connectLive(meta.live)
    else void this.checkCatchUp()
    await this.refresh()
    // Page cards catch up with pages edited since this board was last open.
    if (!this.editor.readOnly) void this.refreshPageCards()
  }

  /** Loads into the editor without the load itself counting as a change to save. */
  private loadQuietly(board: Board, status = '') {
    const hook = this.editor.onBoardChange
    this.editor.onBoardChange = null
    this.editor.load(board, status)
    this.editor.onBoardChange = hook
  }

  /** Shows a board read-only, outside the library (a shared link). */
  view(board: Board) {
    this.closeLive()
    this.tabSynced = null
    this.boardId = null
    this.editor.readOnly = true
    this.loadQuietly(board, 'Viewing a shared board — read-only')
    this.emit()
  }

  async newBoard(board: Board = emptyBoard()) {
    await this.flush()
    const id = await this.library.create(board)
    this.libraryChanged()
    await this.switchTo(id)
    // Signed in to a server with accounts: new boards live there, yours.
    if (this.boardsOnServer) {
      await this.startLive().catch((err: unknown) => this.editor.setStatus(`Couldn’t put the board on the server: ${(err as Error).message}`))
      await this.loadServerBoards()
    }
    return id
  }

  /**
   * Makes a new board without leaving this one: on the server when signed in to one with accounts
   * (yours), otherwise in this browser. Returns its id here and the key links to it use.
   */
  async createAside(board: Board): Promise<{ local: string; key: string }> {
    if (this.boardsOnServer && this.server) {
      const { id } = await call<{ id: string }>(this.server, 'api/boards', 'POST', { board }, true)
      const local = await this.library.create(board)
      await this.library.setLive(local, { server: this.server, id, key: '', role: 'edit', account: true })
      this.libraryChanged()
      await this.loadServerBoards()
      await this.refresh()
      return { local, key: id }
    }
    // A board shared by link: the new one is shared on the same server too, so friends can open it
    // from its card (the server gives each of them the rights they have here; see childKey).
    const live = this.liveInfo
    if (live && !live.account) {
      const made = await call<{ id: string; editKey: string; viewKey: string }>(live.server, 'api/boards', 'POST', { board }, false)
      const local = await this.library.create(board)
      await this.library.setLive(local, { server: live.server, id: made.id, key: made.editKey, role: 'edit', viewKey: made.viewKey })
      this.libraryChanged()
      await this.refresh()
      return { local, key: made.id }
    }
    const local = await this.library.create(board)
    this.libraryChanged()
    await this.refresh()
    return { local, key: local }
  }

  /**
   * A child board of the open shared board that isn't in this browser yet: the server gives the key
   * for the rights this browser has here, and it joins. False when it isn't one.
   */
  private async joinChild(key: string): Promise<boolean> {
    const live = this.liveInfo
    if (!live || live.account || !/^[\w-]{6,64}$/.test(key)) return false
    try {
      const base = live.server.endsWith('/') ? live.server : `${live.server}/`
      const res = await fetch(new URL(`api/boards/${encodeURIComponent(key)}/key?parent=${encodeURIComponent(live.id)}`, base), { headers: { authorization: `Bearer ${live.key}` } })
      if (!res.ok) return false
      const got = (await res.json()) as { id?: unknown; key?: unknown }
      if (typeof got.id !== 'string' || typeof got.key !== 'string') return false
      await this.joinLive({ id: got.id, key: got.key }, live.server)
      return true
    } catch {
      return false
    }
  }

  /** Moves a frame and everything in it to a board of its own, leaving a card here that opens it. */
  async moveFrameToBoard(frameId: Id) {
    const here = this.linkKey
    const parent = here ? { key: here, title: this.editor.board.title } : undefined
    const before = this.editor.board
    const part = boardOfFrame(before, frameId, parent)
    if (!part || this.editor.readOnly) return
    const members = frameMembers(before, frameId)
    try {
      const { key } = await this.createAside(parent ? { ...part, parent } : part)
      // Changed here while the new board was being made (a friend dropped something in, or edited
      // something there): it stays here too, rather than be lost.
      const now = this.editor.board
      const still = frameMembers(now, frameId)
      const changed = still.size !== members.size || [...members].some((id) => !still.has(id) || getItem(now, id) !== getItem(before, id))
      if (changed) return this.editor.setStatus(`“${part.title}” changed while it was being moved, so it stays here too. Its board has it as it was.`)
      this.editor.edit((b) => withoutFrame(b, frameId, key)?.board ?? b)
      this.editor.setStatus(`Moved “${part.title}” to a board of its own. The card in its place opens it.`)
    } catch (err) {
      this.editor.setStatus(`Couldn’t make the new board: ${(err as Error).message}`)
    }
  }

  /**
   * Divides the open board: each group becomes a child board (on the server when signed in to one),
   * and a card here opens it. One undo step here; the child boards stay in Your boards. Returns how
   * many were made.
   */
  async divideBoard(groups: Group[]): Promise<{ made: number; cards: Id[]; kept: string[] }> {
    if (this.editor.readOnly || !groups.length) return { made: 0, cards: [], kept: [] }
    const here = this.linkKey
    const before = this.editor.board
    const parent = here ? { key: here, title: before.title || 'Untitled board' } : undefined
    const keys: (string | null)[] = []
    for (const g of groups) {
      // The board as it was when dividing started, so every child board is from the same moment.
      const child = childBoard(before, g, parent)
      if (child.items.length <= (parent ? 1 : 0)) {
        keys.push(null)
        continue
      }
      try {
        keys.push((await this.createAside(child)).key)
      } catch (err) {
        keys.push(null)
        this.editor.setStatus(`Couldn’t make “${g.title}”: ${(err as Error).message}`)
      }
    }
    // A group changed here while its board was being made (a friend edited something in it) stays
    // here too, rather than be lost: its child board has it as it was.
    const now = this.editor.board
    const kept: string[] = []
    groups.forEach((g, k) => {
      if (keys[k] !== null && g.units.some((u) => u.ids.some((id) => getItem(now, id) !== getItem(before, id)))) {
        kept.push(g.title)
        keys[k] = null
      }
    })
    const made = keys.filter((k) => k !== null).length
    let cards: Id[] = []
    if (made)
      this.editor.edit((b) => {
        const out = boardAfter(b, groups, keys)
        cards = out.cards
        return out.board
      })
    return { made, cards, kept }
  }

  /**
   * Applies operations to another board or wiki (by its link key), or makes a new one with them
   * (for the assistant's changes elsewhere). A shared board is changed on its server, so everyone in
   * it sees the change; a board only in this browser is changed here. Returns the board's id in this
   * browser, to open it.
   */
  async applyElsewhere(target: ElsewhereTarget, ops: Op[]): Promise<string> {
    const measure = this.editor.measure
    if (target.create) {
      const board = layoutAll(applyOps(blankBoard(target.create.kind, target.create.title), ops, { measure }).board, measure)
      return (await this.createAside(board)).local
    }
    const meta = target.board ? this.findBoard(target.board) : undefined
    if (!meta) throw new Error('That board isn’t in this browser')
    if (meta.id === this.boardId) throw new Error('That’s the open board')
    if (meta.live) {
      const live = meta.live
      const res = await fetch(new URL(`api/boards/${encodeURIComponent(live.id)}/ops`, live.server.endsWith('/') ? live.server : `${live.server}/`), {
        method: 'POST',
        credentials: live.account ? 'include' : 'omit',
        headers: { 'x-braincraft': '1', 'content-type': 'application/json', ...(live.account ? {} : { authorization: `Bearer ${live.key}` }) },
        body: JSON.stringify({ ops }),
      })
      if (!res.ok) throw new Error(((await res.json().catch(() => ({}))) as { error?: string }).error ?? `The server said ${res.status}`)
      this.readBoards.delete(meta.id)
      return meta.id
    }
    const board = await this.library.load(meta.id)
    if (!board) throw new Error('That board couldn’t be read')
    await this.library.save(meta.id, layoutAll(applyOps(board, ops, { measure }).board, measure))
    this.readBoards.delete(meta.id)
    this.libraryChanged()
    await this.refresh()
    return meta.id
  }

  /** Starts a new wiki (pages in a tree) and opens it. */
  newWiki(title?: string, template = 'wiki') {
    return this.newBoard(wikiFromTemplate(template, title))
  }

  /** Saves a shared board into this browser's library and opens it for editing. */
  async keepCopy() {
    const b = this.editor.board
    await this.newBoard({ ...b, title: b.title || 'Shared board' })
    this.editor.setStatus('Saved a copy to your boards')
  }

  async duplicate(id: string) {
    await this.flush()
    const copy = await this.library.duplicate(id)
    this.libraryChanged()
    await this.refresh()
    return copy
  }

  /**
   * Deletes a board from the server with accounts, for everyone (admins and its manager can put it
   * back from Recently deleted when backups are on), and this browser's copy with it.
   */
  async removeFromServer(serverId: string, localId?: string) {
    if (!this.server) return
    try {
      await call(this.server, `api/boards/${encodeURIComponent(serverId)}`, 'DELETE')
    } catch (err) {
      this.editor.setStatus(`Couldn’t delete it: ${(err as Error).message}`)
      return
    }
    if (this.liveInfo?.id === serverId) await this.leaveLive()
    if (localId) await this.remove(localId)
    await this.loadServerBoards()
    await this.refresh()
    this.editor.setStatus(this.account?.backups ? 'Deleted for everyone. It can be put back from Recently deleted for 90 days' : 'Deleted from the server for everyone')
  }

  async remove(id: string) {
    // Unsaved work on a deleted board goes with it (and never lands on another board).
    this.removed.add(id)
    if (this.pending?.id === id) {
      clearTimeout(this.timer)
      this.pending = null
    }
    // A save already under way finishes first, so it can't write the board back afterwards.
    await this.saving
    await this.library.remove(id)
    this.libraryChanged()
    if (id === this.boardId) {
      this.boardId = null
      const rest = await this.library.list()
      if (rest.length) await this.switchTo(rest[0].id)
      else await this.newBoard(welcomeBoard(appName()))
    } else await this.refresh()
  }

  /**
   * Renames a board: `id` in this browser (if it's here) and, for one on a server with accounts,
   * `serverId` there, for everyone (the open board renames through its live session).
   */
  async rename(id: string | undefined, title: string, serverId?: string) {
    if (id && id === this.boardId) return this.editor.setTitle(title)
    if (serverId && this.server && this.account?.user) {
      try {
        await call(this.server, `api/boards/${encodeURIComponent(serverId)}/ops`, 'POST', { ops: [{ op: 'renameBoard', title }] })
      } catch (err) {
        this.editor.setStatus(`Couldn’t rename it on the server: ${(err as Error).message}`)
        return
      }
    }
    if (id) await this.library.rename(id, title)
    if (serverId) await this.loadServerBoards()
    await this.refresh()
  }

  // ----- autosave ----------------------------------------------------------------

  private changed(b: Board) {
    this.live?.localChanged()
    this.tabChanged()
    this.markSeen()
    if (this.readOnly || !this.boardId || this.removed.has(this.boardId)) return
    this.pending = { id: this.boardId, board: b }
    this.saveState = 'unsaved'
    clearTimeout(this.timer)
    this.timer = setTimeout(() => void this.flush(), SAVE_DELAY)
    this.emit()
  }

  /** Writes any unsaved change now. */
  async flush() {
    clearTimeout(this.timer)
    if (!this.pending) return
    const { id, board: b } = this.pending
    this.pending = null
    if (this.removed.has(id)) return
    this.saveState = 'saving'
    try {
      const saving = this.library.save(id, b)
      this.saving = saving.catch(() => {})
      await saving
      this.saveState = this.pending ? 'unsaved' : 'saved'
      this.boards = await this.library.list()
      // A renamed board shows its new name in other tabs' board lists.
      if (b.title !== this.savedTitle) {
        this.savedTitle = b.title
        this.libraryChanged()
      }
    } catch {
      this.saveState = 'error'
      this.editor.setStatus('Could not save in this browser — save to a file to keep your work')
    }
    this.emit()
  }

  /** Called as the page closes: IndexedDB may not finish, so leave a synchronous copy too. */
  rescue() {
    if (!this.pending) return
    try {
      safeStorage()?.setItem(RESCUE_KEY, JSON.stringify({ id: this.pending.id, json: toJson(this.pending.board) }))
    } catch {
      // Too big for localStorage; the IndexedDB write may still land.
    }
    void this.flush()
  }

  // ----- versions ----------------------------------------------------------------

  versions(): Promise<VersionMeta[]> {
    return this.boardId ? this.library.versions(this.boardId) : Promise.resolve([])
  }

  async saveVersion(name: string) {
    if (!this.boardId) return
    await this.flush()
    // Saved by hand, so never listed as an autosave.
    await this.library.addVersion(this.boardId, this.editor.board, name.trim() || 'Saved version')
    this.editor.setStatus(name.trim() ? `Saved version “${name.trim()}”` : 'Saved a version')
  }

  /** Puts an old version back as one undoable step. */
  async restoreVersion(v: VersionMeta) {
    if (!this.boardId) return
    const old = await this.library.loadVersion(this.boardId, v.at)
    if (!old) return
    await this.flush()
    // Keep what's being replaced, so restoring is never a one-way door.
    await this.library.addVersion(this.boardId, this.editor.board, `Before restoring ${new Date(v.at).toLocaleString()}`)
    // The page history carries on through a restore (versions don't keep it); a version left
    // without its page is dropped when the wiki is next read.
    const now = this.editor.board.revs
    this.editor.replaceBoard(now ? { ...old, revs: now } : old, `Restored the version from ${new Date(v.at).toLocaleString()} — Ctrl Z to undo`)
    this.editor.savePagesAfterRestore(`The wiki went back to ${new Date(v.at).toLocaleString()}`)
  }

  /**
   * One wiki page through the saved versions, newest first: each time its title or words changed,
   * when and by whom (versions where the page stayed the same are folded into the change before).
   */
  async pageHistory(pageId: string, before = Infinity): Promise<PageVersion[]> {
    if (!this.boardId) return []
    const out: PageVersion[] = []
    for (const v of await this.library.versions(this.boardId)) {
      // Only the ones older than `before` (the page's first saved version), without reading the rest.
      if (v.at >= before) continue
      const b = await this.library.loadVersion(this.boardId, v.at)
      const page = b && getPage(b, pageId)
      if (!b || !page) continue
      const body = getBody(b, pageId)
      const entry: PageVersion = { v, title: page.title, text: body?.text ?? '', at: body?.at ?? v.at, ...(body?.by ? { by: body.by } : {}) }
      const newer = out.at(-1)
      // The same words in an older version: the change happened then, so that's the one to show.
      if (newer && newer.text === entry.text && newer.title === entry.title) out[out.length - 1] = { ...entry, v: newer.v.name ? newer.v : v }
      else out.push(entry)
    }
    return out
  }

  async deleteVersion(v: VersionMeta) {
    if (this.boardId) await this.library.deleteVersion(this.boardId, v.at)
  }

  previewVersion(v: VersionMeta) {
    return this.boardId ? this.library.loadVersion(this.boardId, v.at) : Promise.resolve(null)
  }

  // ----- files -------------------------------------------------------------------

  private async handle(id: string): Promise<FileHandle | null> {
    try {
      return (await this.library.kv.get<FileHandle>(`handle:${id}`)) ?? null
    } catch {
      return null
    }
  }

  private async rememberHandle(id: string, h: FileHandle) {
    try {
      await this.library.kv.set(`handle:${id}`, h)
    } catch {
      // Memory storage can't hold file handles; the file still saves this time.
    }
    if (id === this.boardId) this.fileName = h.name
  }

  /** Saves to the board's file, asking where the first time (or downloads a copy where browsers can't write files). */
  async saveFile(saveAs = false) {
    const b = this.editor.board
    const id = this.boardId
    const picker = fsWindow()?.showSaveFilePicker
    if (!picker) return this.download()
    try {
      let h = !saveAs && id ? await this.handle(id) : null
      if (h?.queryPermission && (await h.queryPermission({ mode: 'readwrite' })) !== 'granted') {
        if ((await h.requestPermission?.({ mode: 'readwrite' })) !== 'granted') h = null
      }
      h ??= await picker({ suggestedName: fileName(b.title), types: PICKER_TYPES })
      const w = await h.createWritable()
      await w.write(toJson(b))
      await w.close()
      if (id) await this.rememberHandle(id, h)
      this.editor.setStatus(`Saved to ${h.name}`)
      this.emit()
    } catch (err) {
      if (!isAbort(err)) this.editor.setStatus(`Could not save the file: ${(err as Error).message}`)
    }
  }

  download() {
    const b = this.editor.board
    const name = fileName(b.title)
    const url = URL.createObjectURL(new Blob([toJson(b)], { type: 'application/json' }))
    const a = document.createElement('a')
    a.href = url
    a.download = name
    a.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
    this.editor.setStatus(`Downloaded ${name}`)
  }

  /** Asks for a board file with the system picker; false when the browser has none (use an <input>). */
  async pickFile(): Promise<boolean> {
    const picker = fsWindow()?.showOpenFilePicker
    if (!picker) return false
    try {
      const [h] = await picker({ types: OPEN_TYPES })
      await this.openFile(await h.getFile(), h)
    } catch (err) {
      if (!isAbort(err)) this.editor.setStatus(`Could not open the file: ${(err as Error).message}`)
    }
    return true
  }

  /** Opens a board file as a new board in the library; an Excalidraw drawing goes on the open board. */
  async openFile(file: File, handle?: FileHandle) {
    if (/\.excalidraw$/i.test(file.name)) {
      const { addDrawingFiles } = await import('../ui/excalidraw/addDrawing')
      return addDrawingFiles(this.editor, [file])
    }
    try {
      const board = fromJson(await file.text())
      const id = await this.newBoard(board)
      if (handle) await this.rememberHandle(id, handle)
      this.editor.setStatus(`Opened ${file.name}`)
    } catch (err) {
      this.editor.setStatus(`Could not open ${file.name}: ${(err as Error).message}`)
    }
  }

  // ----- wiki-links ---------------------------------------------------------------

  /** The keys links to the open board may use: its id here and its live-session id. */
  get selfKeys(): string[] {
    const live = this.liveInfo?.id
    return [...(this.boardId ? [this.boardId] : []), ...(live ? [live] : [])]
  }

  /** The other boards in this browser, as [[ links name them. */
  get otherBoards(): BoardRef[] {
    return boardRefs(this.boards.filter((m) => m.id !== this.boardId))
  }

  /** The board in this browser a link key points at. */
  findBoard(key: string): BoardMeta | undefined {
    return this.boards.find((m) => m.id === key || m.live?.id === key)
  }

  /** Follows a link: opens its board when it's another one, then shows its object. */
  async openLink(to: LinkTarget): Promise<void> {
    // A guest link opens one board or wiki: links out of it lead nowhere for a guest.
    if (to.board && !this.selfKeys.includes(to.board) && this.guestView) {
      this.editor.setStatus('That’s on another board, which this guest link doesn’t open')
      return
    }
    if (to.board && !this.selfKeys.includes(to.board) && !this.findBoard(to.board) && this.account?.user) {
      // A board on the server that's shared with you, not yet in this browser.
      if (!this.serverBoards.some((b) => b.id === to.board)) await this.loadServerBoards()
      const remote = this.serverBoards.find((b) => b.id === to.board)
      if (!remote) {
        this.noAccess = to.board
        this.emit()
        return
      }
      await this.openServerBoard(remote)
      await this.live?.whenSynced()
      return this.openLink({ ...to, board: undefined })
    }
    if (to.board && !this.selfKeys.includes(to.board)) {
      const meta = this.findBoard(to.board)
      // A child board of this shared board: joined through it.
      if (!meta && (await this.joinChild(to.board))) {
        await this.live?.whenSynced()
        return this.openLink({ ...to, board: undefined })
      }
      if (!meta) {
        this.editor.setStatus('That board isn’t in this browser. Ask a friend for its link.')
        return
      }
      await this.switchTo(meta.id)
    }
    if (to.page !== undefined) {
      const page = getPage(this.editor.board, to.page)
      if (page && !page.trashed) this.editor.openPage(to.page, to.heading ?? null)
      else this.editor.setStatus(page ? 'That page is in the trash' : 'That page was deleted')
      return
    }
    if (to.item === undefined) return
    if (getItem(this.editor.board, to.item)) this.editor.focusObject(to.item)
    else this.editor.setStatus('That object was deleted')
  }

  private readBoards = new Map<string, { updated: number; board: Board }>()

  /**
   * Another board (or wiki) in this browser, by its link key: read once and kept until it changes.
   * For page previews and page cards; the open board is the editor's own.
   */
  async readBoard(key: string): Promise<Board | null> {
    const meta = this.findBoard(key)
    if (!meta) return null
    if (meta.id === this.boardId) return this.editor.board
    const hit = this.readBoards.get(meta.id)
    if (hit && hit.updated === meta.updated) return hit.board
    const board = await this.library.load(meta.id)
    if (board) {
      // A few recent boards, not every one read this session (pictures and all).
      this.readBoards.delete(meta.id)
      this.readBoards.set(meta.id, { updated: meta.updated, board })
      while (this.readBoards.size > 12) this.readBoards.delete(this.readBoards.keys().next().value!)
    }
    return board
  }

  /** The key other boards and links use for the open one (its live id when shared). */
  get linkKey(): string | null {
    return this.liveInfo?.id ?? this.boardId
  }

  /** Comments and descriptions on other boards in this browser that link here. */
  linksHere(): Promise<CrossLink[]> {
    return this.linkIndex.to(this.selfKeys, this.boards, this.boardId)
  }

  // ----- live sessions ----------------------------------------------------------

  get liveInfo(): LiveInfo | undefined {
    return this.boards.find((b) => b.id === this.boardId)?.live
  }

  /** Your name and colour as others see them. */
  get me() {
    const storage = safeStorage()
    const name = this.editor.author || storage?.getItem(NAME_KEY) || 'Guest'
    let color = storage?.getItem(COLOR_KEY)
    if (!color) {
      color = colorFor(`${name}${Math.random()}`)
      storage?.setItem(COLOR_KEY, color)
    }
    return { name, color }
  }

  setName(name: string) {
    const n = name.trim().slice(0, 40)
    safeStorage()?.setItem(NAME_KEY, n)
    this.editor.setAuthor(n)
    this.live?.setMe(this.me)
    this.emit()
  }

  private connectLive(info: LiveInfo) {
    // Reassigned below as the server tells us our role.
    // eslint-disable-next-line no-param-reassign
    const session = new LiveSession(this.editor, info.server, { id: info.id, key: info.key, ...(info.guest ? { guest: true as const } : {}) }, this.me)
    session.onChange = () => {
      // The server decides the role; remember it so the right links are offered.
      const id = this.boardId
      if (id && session.state === 'live' && info.role !== session.role) {
        info = { ...info, role: session.role }
        void this.library.setLive(id, info).then(() => this.refresh())
      }
      // A guest link that's refused, or goes quiet: gone if the server says so.
      if (info.guest && this.live === session) {
        if (session.state === 'denied') void this.guestEnded(info)
        else if (session.state === 'offline') void this.checkGuest(info)
      }
      this.emit()
    }
    this.editor.onPointer = (p) => session.pointer(p)
    this.editor.onUserCamera = () => session.following && session.follow(null)
    // Selection and view changes go out with presence.
    const unsubscribe = this.editor.subscribe(() => session.sendPresence())
    const close = session.close.bind(session)
    session.close = () => {
      unsubscribe()
      this.editor.onPointer = null
      this.editor.onUserCamera = null
      close()
    }
    // Coming back to a live board: what did the others do meanwhile?
    session.onSynced = () => void this.checkCatchUp()
    this.live = session
    this.emit()
  }

  // ----- since you were here ---------------------------------------------------------

  private seenTimer: ReturnType<typeof setTimeout> | undefined

  /** Remembers the board as seen now (soon, or right away). */
  markSeen(now = false) {
    clearTimeout(this.seenTimer)
    const id = this.boardId
    // While there's unread news, keep the old snapshot; nothing counts as seen while hidden.
    if (!id || this.editor.catchUp || (typeof document !== 'undefined' && document.visibilityState === 'hidden' && !now)) return
    const save = () => {
      if (this.boardId === id && !this.editor.catchUp) void this.library.kv.set(seenKey(id), { board: { ...this.editor.board, revs: undefined }, at: Date.now() })
    }
    if (now) save()
    else this.seenTimer = setTimeout(save, SEEN_DELAY)
  }

  /** Compares the board with how this person last saw it, and offers the news. */
  async checkCatchUp() {
    const id = this.boardId
    if (!id || this.editor.catchUp) return
    const seen = await this.library.kv.get<{ board: Board; at: number }>(seenKey(id))
    if (this.boardId !== id) return
    const news = seen ? catchUp(seen.board, this.editor.board, seen.at) : null
    if (news) this.editor.setCatchUp({ ...news, before: seen!.board })
    else this.markSeen(true)
  }

  private closeLive() {
    if (!this.live) return
    this.live.flush()
    this.live.close()
    this.live = null
    this.editor.readOnly = false
  }

  // ----- accounts --------------------------------------------------------------------

  /** Someone signed in (or was already): their name on everything, and the server's boards listed. */
  async signedIn(info: AccountInfo) {
    // Signed in from a shared form's link: back to the form.
    const back = info.user ? takeReturn() : null
    if (back) return void location.assign(back)
    // What the server said about itself before signing in (backups) carries over.
    this.account = { ...(this.account?.backups !== undefined ? { backups: this.account.backups } : {}), ...info }
    if (info.user) {
      this.editor.setAuthor(info.user.name, info.user.id)
      this.live?.setMe(this.me)
    }
    await this.loadServerBoards()
    this.emit()
    if (info.user) {
      void this.loadInbox()
      this.listenForInbox()
      // Should the connection be down: now and then, and on coming back to the tab.
      if (this.inboxEvery === undefined && typeof window !== 'undefined') {
        this.inboxEvery = setInterval(() => void this.loadInbox(), INBOX_EVERY_MS)
        window.addEventListener('focus', () => void this.loadInbox())
      }
    }
  }

  /** A choose-a-password link followed in a tab that's already open. Returns whether the hash was one. */
  followReset(hash: string): boolean {
    const token = resetTokenOf(hash)
    if (!token) return false
    this.resetToken = token
    this.emit()
    return true
  }

  /** The choose-a-password link is used up, or put aside: out of the address, which follows the board again. */
  endReset() {
    if (!this.resetToken) return
    this.resetToken = null
    if (typeof location !== 'undefined' && typeof history !== 'undefined' && resetTokenOf(location.hash)) history.replaceState(null, '', location.pathname + location.search)
    this.emit()
  }

  // ----- the inbox -------------------------------------------------------------------

  /** What needs the signed-in person, newest first. */
  async loadInbox() {
    if (!this.server || !this.account?.user) return
    try {
      const r = await call<{ items: InboxItem[]; unread: number; seen: number }>(this.server, 'api/inbox')
      const more = r.unread > this.inboxUnread
      this.inbox = r.items
      this.inboxUnread = r.unread
      this.inboxSeen = r.seen
      // Heard about it while on a board: a word, and the badge on Your boards.
      if (more && this.inboxLoaded && !this.atHome) this.editor.setStatus('Something new in your inbox')
      this.inboxLoaded = true
      // A board shared just now belongs on the list too.
      if (more) await this.loadServerBoards()
      this.emit()
      // The board they asked for and were waiting on: in they go.
      const waiting = this.noAccess
      if (waiting && r.items.some((i) => i.kind === 'share' && i.board === waiting)) {
        this.noAccess = null
        await this.openPlace({ board: waiting })
      }
    } catch {
      // Kept as it was; the next try may reach the server.
    }
  }

  /** Holds a connection that says when there's something new, so it shows without a reload. */
  private listenForInbox(wait = 1000) {
    if (!this.server || typeof WebSocket === 'undefined' || this.inboxSocket) return
    const url = new URL('api/inbox/live', this.server.endsWith('/') ? this.server : `${this.server}/`)
    url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:'
    let socket: WebSocket
    try {
      socket = new WebSocket(url)
    } catch {
      return
    }
    this.inboxSocket = socket
    let opened = false
    socket.onopen = () => {
      opened = true
      // Whatever happened while it was down.
      void this.loadInbox()
    }
    socket.onmessage = () => {
      clearTimeout(this.inboxTimer)
      this.inboxTimer = setTimeout(() => void this.loadInbox(), INBOX_SETTLE_MS)
    }
    socket.onclose = () => {
      this.inboxSocket = null
      if (!this.account?.user) return
      setTimeout(() => this.listenForInbox(opened ? 1000 : Math.min(wait * 2, 60_000)), wait)
    }
  }

  /** Looked at: what's there stops counting as new (requests count until they're answered). */
  markInboxSeen() {
    if (!this.server || !this.account?.user) return
    this.inboxSeen = Date.now()
    this.inboxUnread = this.inbox.filter((i) => i.kind === 'request').length
    this.emit()
    void call(this.server, 'api/inbox/seen', 'POST', {}).catch(() => {})
  }

  /** Answers a request for access; what went wrong, or null. */
  async answerRequest(id: string, answer: 'view' | 'edit' | 'no'): Promise<string | null> {
    if (!this.server) return 'This isn’t connected to a server'
    try {
      await call(this.server, `api/inbox/requests/${encodeURIComponent(id)}`, 'POST', { answer })
      await this.loadInbox()
      return null
    } catch (err) {
      return (err as Error).message
    }
  }

  /** Asks for a board this person can't open; what went wrong, or null. */
  async askForAccess(board: string, note: string): Promise<string | null> {
    if (!this.server) return 'This isn’t connected to a server'
    try {
      await call(this.server, `api/boards/${encodeURIComponent(board)}/ask`, 'POST', { note })
      return null
    } catch (err) {
      return (err as Error).message
    }
  }

  async openInboxItem(i: InboxItem) {
    if (i.kind !== 'declined') await this.openPlace(i)
  }

  /** Opens a board on the server (joining it live), then the comment's object or the page. */
  async openPlace(m: InboxPlace) {
    // A board shared since the list was read is asked for again.
    if (!this.serverBoards.some((b) => b.id === m.board)) await this.loadServerBoards()
    const remote = this.serverBoards.find((b) => b.id === m.board)
    if (!remote) {
      this.editor.setStatus('That board isn’t shared with you any more')
      return
    }
    if (this.liveInfo?.id !== m.board) {
      await this.openServerBoard(remote)
      await this.live?.whenSynced()
    } else if (this.live?.state === 'denied') {
      // Taken off this board earlier, and let back on.
      this.live.rejoin()
      await this.live.whenSynced()
    }
    if (m.page !== undefined) return this.openLink({ page: m.page })
    if (m.item === undefined) return
    await this.openLink({ item: m.item })
    if (m.note && getItem(this.editor.board, m.item)) this.editor.toggleNotes(true)
  }

  /**
   * Everyone who can be @mentioned on the open board: on a server with accounts, the people who
   * can open it; anyone here now; and names seen on it (comment and page writers). Not me.
   */
  get peopleToMention(): Person[] {
    const out: Person[] = []
    const live = this.liveInfo
    if (live?.account && this.boardPeople?.board === live.id) out.push(...this.boardPeople.people)
    for (const p of this.editor.peers.values()) if (p.user || p.name !== 'Guest') out.push({ ...(p.user ? { id: p.user } : {}), name: p.name, hint: 'Here now' })
    for (const name of namesOnBoard(this.editor.board)) out.push({ name, hint: 'Wrote on this board' })
    const me = this.editor.mentionMe
    return out.filter((p) => (p.id ? p.id !== me.id : p.name.trim().toLowerCase() !== me.name.toLowerCase()))
  }

  /** Asks the server who can open the open board, at most once a minute. */
  async loadBoardPeople() {
    const live = this.liveInfo
    if (!this.server || !live?.account || !this.account?.user) return
    const had = this.boardPeople?.board === live.id ? this.boardPeople : null
    if (had && Date.now() - had.at < 60_000) return
    this.boardPeople = { board: live.id, at: Date.now(), people: had?.people ?? [] }
    try {
      const { people } = await call<{ people: { id: string; name: string; email?: string }[] }>(this.server, `api/boards/${encodeURIComponent(live.id)}/people`)
      this.boardPeople = { board: live.id, at: Date.now(), people: people.map((p) => ({ id: p.id, name: p.name, ...(p.email ? { hint: p.email } : {}) })) }
      this.emit()
    } catch {
      // Mentions by name still work.
    }
  }

  async signOut() {
    if (this.server) await call(this.server, 'api/auth/logout', 'POST').catch(() => {})
    const at = this.liveInfo
    this.closeLive()
    this.account = this.account ? { ...this.account, user: null, permissions: [] } : null
    this.editor.userId = ''
    this.serverBoards = []
    // A board that was open by guest link stays open by it.
    if (at?.guest) this.connectLive(at)
    this.emit()
  }

  /** The app was renamed (by an admin, here): everything showing its name shows the new one. */
  setAppName(name: string) {
    setAppName(name)
    this.emit()
  }

  /** An admin changed the announcement: shown here at once, everywhere else on the next visit. */
  setNotice(notice: string) {
    if (!this.account) return
    this.account = { ...this.account, notice: notice || undefined }
    this.emit()
  }

  /** The boards the signed-in person can reach on the server. */
  async loadServerBoards() {
    if (!this.server || !this.account?.user) return
    try {
      this.serverBoards = (await call<{ boards: ServerBoard[] }>(this.server, 'api/boards')).boards
    } catch {
      this.serverBoards = []
    }
    this.emit()
  }

  /** Opens a board from the server: this browser keeps a copy and joins it live. */
  async openServerBoard(remote: ServerBoard) {
    if (!this.server) return
    const known = await this.library.findLive(this.server, remote.id)
    let id = known?.id
    if (!id) {
      id = await this.library.create(emptyBoard(remote.title))
      await this.library.setLive(id, { server: this.server, id: remote.id, key: '', role: remote.level === 'view' ? 'view' : 'edit', account: true })
      this.libraryChanged()
    }
    await this.switchTo(id)
  }

  /** Whether new boards go to the server (a server with accounts, and permission to make them). */
  get boardsOnServer() {
    return !!this.account?.user && can(this.account, 'boards.create')
  }

  /** Shares the open board through the server: anyone with the edit or view link joins live. */
  async startLive(server = this.server): Promise<LiveInfo | null> {
    if (!server || !this.boardId) return null
    if (this.liveInfo) return this.liveInfo
    await this.flush()
    // On a server with accounts the board becomes yours there (no keys); otherwise it gets two links.
    const { id, editKey, viewKey } = await call<{ id: string; editKey?: string; viewKey?: string }>(server, 'api/boards', 'POST', { board: this.editor.board }, !!this.account)
    const info: LiveInfo = { server, id, key: editKey ?? '', role: 'edit', ...(viewKey ? { viewKey } : {}), ...(this.account ? { account: true } : {}) }
    await this.library.setLive(this.boardId, info)
    this.libraryChanged()
    await this.refresh()
    this.connectLive(info)
    void this.uploadLocalFiles(info)
    return info
  }

  // ----- files ----------------------------------------------------------------------

  /** Where the open board's files go: its server when it's shared, else this browser. */
  get fileStore(): FileStore | null {
    const live = this.liveInfo
    if (live) return serverFiles(live)
    return this.boardId ? browserFiles(this.library.kv, this.boardId) : null
  }

  /** Where one file's bytes are (a file added before the board was shared may be in this browser only). */
  private storeOf(f: BoardFile): FileStore | null {
    if (f.local) return this.boardId ? browserFiles(this.library.kv, this.boardId) : null
    return this.fileStore
  }

  /** Adds files to the open board: keeps their bytes, reads their words, and lists them. Returns their ids. */
  async addFiles(list: readonly File[]): Promise<string[]> {
    const store = this.fileStore
    if (!store || this.viewOnly) {
      this.editor.setStatus('Files can only be added to a board you can change')
      return []
    }
    const { extract, canRead, plainWords } = await import('../files/extract')
    const made: string[] = []
    for (const file of list) {
      if (file.size > MAX_FILE_BYTES) {
        this.editor.setStatus(`${file.name} is too big (${formatSize(file.size)}; up to ${formatSize(MAX_FILE_BYTES)})`)
        continue
      }
      const id = randomId()
      const type = file.type || 'application/octet-stream'
      try {
        let text = ''
        let pages: number | undefined
        if (canRead(file.name, type)) {
          this.editor.setStatus(`Reading ${file.name}…`)
          const got = await extract(file.name, type, new Uint8Array(await file.arrayBuffer()))
          text = got.markdown
          pages = got.pages
        }
        this.editor.setStatus(`Keeping ${file.name}…`)
        await store.put(id, file, type, text)
        const by = this.editor.author.trim()
        const excerpt = plainWords(text)
        this.editor.addFile({
          id,
          name: file.name.slice(0, 200),
          type,
          size: file.size,
          at: Date.now(),
          ...(by ? { by } : {}),
          ...(text.trim() ? { chars: text.length } : {}),
          ...(pages ? { pages } : {}),
          ...(excerpt ? { excerpt } : {}),
          ...(store.where === 'browser' ? { local: true as const } : {}),
        })
        made.push(id)
        this.editor.setStatus(
          kindOf(file.name, type) === 'image' || !canRead(file.name, type)
            ? `Added ${file.name}`
            : text.trim()
              ? `Added ${file.name}`
              : `Added ${file.name}, but no words could be read from it (a scanned PDF, perhaps)`,
        )
      } catch (err) {
        this.editor.setStatus(`Couldn’t add ${file.name}: ${(err as Error).message}`)
      }
    }
    return made
  }

  /** Keeps a file made here (a meeting's replay) with the open board: its id, or null when it can't be kept. */
  async keepMadeFile(name: string, type: string, data: Blob): Promise<string | null> {
    const store = this.fileStore
    if (!store || this.viewOnly) return null
    const id = randomId()
    try {
      await store.put(id, data, type, '')
    } catch {
      return null
    }
    const by = this.editor.author.trim()
    this.editor.addFile({ id, name: name.slice(0, 200), type, size: data.size, at: Date.now(), ...(by ? { by } : {}), ...(store.where === 'browser' ? { local: true as const } : {}) })
    return id
  }

  /** A file's bytes, or null when they aren't reachable from here. */
  async fileBlob(f: BoardFile): Promise<Blob | null> {
    return (await this.storeOf(f)?.get(f.id).catch(() => null)) ?? null
  }

  /** A file's words (as Markdown), or null. */
  async fileText(f: BoardFile): Promise<string | null> {
    return (await this.storeOf(f)?.text(f.id).catch(() => null)) ?? null
  }

  /** Makes a wiki page (or a page with sub-pages, for a long one) from a file's words, and opens it. */
  async pageFromFile(id: string, parent?: string): Promise<string> {
    const f = getFile(this.editor.board, id)
    if (!f) return ''
    const text = await this.fileText(f)
    if (text === null) {
      this.editor.setStatus(f.local ? 'That file is only in the browser that added it' : 'Couldn’t read that file’s words')
      return ''
    }
    const { wikiPagesFor } = await import('../files/toWiki')
    const title = /^# (.+)$/m.exec(text)?.[1]
    const plan = wikiPagesFor({ name: f.name, kind: kindOf(f.name, f.type), pages: f.pages, at: f.at, by: f.by }, text, title && text.trimStart().startsWith('# ') ? title : undefined)
    return this.editor.addPagesFromPlan(plan, f.id, parent)
  }

  /** Deletes a file for good: its details and its bytes. */
  async deleteFile(id: string) {
    const f = getFile(this.editor.board, id)
    if (!f) return
    await this.storeOf(f)
      ?.remove(f.id)
      .catch(() => {})
    this.editor.removeFile(id)
  }

  /** Files added before the board was shared go up to its server, so everyone there can open them. */
  private async uploadLocalFiles(info: LiveInfo) {
    if (!this.boardId) return
    const here = browserFiles(this.library.kv, this.boardId)
    const there = serverFiles(info)
    for (const f of this.editor.board.files ?? []) {
      if (!f.local) continue
      try {
        const blob = await here.get(f.id)
        if (!blob) continue
        await there.put(f.id, blob, f.type, (await here.text(f.id)) ?? '')
        this.editor.updateFile(f.id, (x) => {
          const next = { ...x }
          delete next.local
          return next
        })
      } catch (err) {
        this.editor.setStatus(`Couldn’t put ${f.name} on the server: ${(err as Error).message}`)
      }
    }
  }

  /** Stops sharing from this browser: the board here becomes a normal board again. */
  async leaveLive() {
    if (!this.boardId) return
    this.closeLive()
    await this.library.setLive(this.boardId, undefined)
    await this.refresh()
  }

  // ----- guest links ------------------------------------------------------------------
  //
  // On a server with accounts, a board's managers can hand out a link that opens it to view for
  // anyone, signed in or not. The board comes over the live connection each time; the copy this
  // browser keeps while it's open is emptied before the next visit and removed when the link stops.

  private guestWaiters: (() => void)[] = []
  private guestChecked = 0

  /** Opens a guest link; false when it doesn't work. */
  async joinGuest(link: LiveLink, server: string): Promise<boolean> {
    this.guestGone = false
    const known = await this.library.findGuest(server, link.id)
    const id = known?.id ?? (await this.library.create(emptyBoard('')))
    // Never what was here last time: only what the server sends now.
    if (known) await this.library.save(id, emptyBoard(''))
    await this.library.setLive(id, { server, id: link.id, key: link.key, role: 'view', guest: true })
    await this.switchTo(id)
    const session = this.live
    if (!session) return false
    // Until the board is here, or the link is refused.
    await Promise.race([session.whenSynced(), new Promise<void>((done) => this.guestWaiters.push(done))])
    return this.live === session && session.state !== 'denied'
  }

  /** A guest link stopped working: nothing of the board stays on screen or in this browser. */
  private async guestEnded(info: LiveInfo) {
    const id = this.boardId
    if (!id || this.liveInfo?.id !== info.id || !this.liveInfo.guest) return
    this.view(emptyBoard(''))
    this.editor.setStatus('')
    await this.library.remove(id)
    await this.refresh()
    // Signed in: they can ask for the board. Otherwise there's only the news.
    if (this.account?.user) this.noAccess = info.id
    else this.guestGone = true
    for (const done of this.guestWaiters.splice(0)) done()
    this.emit()
  }

  /** While a guest session can't reconnect: asks whether the link still works (a turned-off link looks like being offline). */
  private async checkGuest(info: LiveInfo) {
    const now = Date.now()
    if (now - this.guestChecked < 5000) return
    this.guestChecked = now
    try {
      const res = await fetch(new URL(`api/boards/${encodeURIComponent(info.id)}/guest`, info.server.endsWith('/') ? info.server : `${info.server}/`), {
        credentials: 'omit',
        headers: { 'x-braincraft': '1', authorization: `Bearer ${info.key}` },
      })
      if (res.status === 404) await this.guestEnded(info)
    } catch {
      // Really offline: the session keeps trying.
    }
  }

  /** The guest link for the open board (and maybe a page of it), from its key, as the Access dialog hands it out. */
  guestUrl(key: string, place: Place = {}): string | null {
    const live = this.liveInfo
    if (!live || typeof location === 'undefined') return null
    const url = new URL(location.href)
    const elsewhere = !live.server.startsWith(location.origin)
    const rest = placeParams(place)
    url.hash = `${guestHash({ id: live.id, key, ...(elsewhere ? { server: live.server } : {}) })}${rest ? `&${rest}` : ''}`
    return url.toString()
  }

  /** Opens a live link: the board joins your library (or reopens if you've been here before). */
  async joinLive(link: LiveLink, server: string) {
    const known = await this.library.findLive(server, link.id)
    let id = known?.id
    if (!id) {
      id = await this.library.create(emptyBoard('Shared board'))
      await this.library.setLive(id, { server, id: link.id, key: link.key, role: 'edit' })
    } else if (known?.live && known.live.key !== link.key && known.live.viewKey !== link.key) {
      const live = known.live
      // Someone who can edit keeps their edit key when they open a view link (it becomes the
      // view link this browser offers); a view-only visitor tries the new key, keeping the old one.
      await this.library.setLive(id, live.role === 'edit' ? { ...live, viewKey: link.key } : { ...live, key: link.key, role: 'edit', viewKey: live.key })
    }
    await this.switchTo(id)
  }

  /** A link that joins this board's live session, with edit or view rights. */
  liveLink(role: 'edit' | 'view'): string | null {
    const info = this.liveInfo
    if (!info) return null
    const key = role === 'edit' ? (info.role === 'edit' ? info.key : null) : (info.viewKey ?? (info.role === 'view' ? info.key : null))
    if (!key) return null
    const url = new URL(typeof location === 'undefined' ? 'https://braincraft.invalid/' : location.href)
    const sameOrigin = typeof location !== 'undefined' && info.server.startsWith(location.origin)
    url.hash = liveHash({ id: info.id, key, ...(sameOrigin ? {} : { server: info.server }) })
    return url.toString()
  }

  /** Remembers a server address to use for live sessions (for apps hosted elsewhere). */
  async useServer(address: string): Promise<boolean> {
    const s = address.trim().replace(/\/+$/, '') + '/'
    if (!(await isServer(s))) return false
    safeStorage()?.setItem(SERVER_KEY, s)
    this.server = s
    this.emit()
    return true
  }

  // ----- sharing -----------------------------------------------------------------

  /** A read-only link holding the whole board (as this person sees it: others' hidden brainstorm notes stay blank). */
  async shareLink(opts: { images: boolean }): Promise<string> {
    const view = forSharing(this.editor.viewBoard)
    const b = opts.images ? view : withoutImages(view)
    const base = typeof location === 'undefined' ? 'https://braincraft.invalid/' : location.href
    return shareUrl(b, base)
  }

  /** Takes a share or live link out of the address bar once opened: they carry keys. */
  private clearShareHash() {
    if (typeof location !== 'undefined' && (sharedFromHash(location.hash) || liveFromHash(location.hash))) {
      history.replaceState(null, '', location.pathname + location.search)
    }
  }

  /**
   * The address bar follows what's open: `#open=KEY` for a board, `&page=ID` for a wiki's page. It
   * can be bookmarked or copied, and Back and Forward go between boards and pages (the app opens
   * the address when it changes). Never a live session's key. A new board or page is a new entry
   * in the browser's history; the same place again (an object or heading on it) replaces it, and so
   * does everything when `replace` (an address that couldn't be opened goes back to what's open).
   */
  syncAddress(replace = false) {
    if (typeof location === 'undefined' || typeof history === 'undefined' || this.atHome) return
    // A choose-a-password link stays in the address until it's used: a reload gets back to it.
    if (this.resetToken) return
    const key = this.linkKey
    if (!key || sharedFromHash(location.hash) || liveFromHash(location.hash)) return
    if (this.openingAddress) return
    const page = this.editor.board.kind === 'wiki' ? (this.editor.page ?? undefined) : undefined
    // A guest's address is their link (it's how they get back in), with the wiki page they're on.
    const guest = this.liveInfo?.guest ? this.liveInfo : null
    if (guest) {
      const want = new URL(this.guestUrl(guest.key, page !== undefined ? { page } : {}) ?? location.href).hash
      if (location.hash === want) return
      const was = guestFromHash(location.hash)
      const wasPage = placeFromParams(new URLSearchParams(location.hash.replace(/^#/, ''))).page
      const there = location.pathname + location.search + want
      if (!was || was.id !== guest.id || wasPage === page || wasPage === undefined || replace) history.replaceState(null, '', there)
      else history.pushState(null, '', there)
      return
    }
    const want = `#${openHash(key, page !== undefined ? { page } : {})}`
    if (location.hash === want) return
    const was = openFromHash(location.hash)
    const same = was && this.selfKeys.includes(was.board!) && was.page === page
    const url = location.pathname + location.search + want
    if ((!was && location.hash !== HOME_HASH) || same || replace) history.replaceState(null, '', url)
    else history.pushState(null, '', url)
  }
}

async function isServer(base: string): Promise<boolean> {
  try {
    const ctrl = new AbortController()
    const t = setTimeout(() => ctrl.abort(), 2500)
    const res = await fetch(new URL('api/health', base), { signal: ctrl.signal })
    clearTimeout(t)
    return res.ok && ((await res.json()) as { name?: string }).name === 'braincraft'
  } catch {
    return false
  }
}

/** The server this app came from (when served by the BrainCraft server), or one set by hand. */
async function findServer(): Promise<string | null> {
  if (typeof location === 'undefined' || typeof fetch === 'undefined') return null
  const here = new URL('./', location.href).href
  if (location.protocol.startsWith('http') && (await isServer(here))) return here
  const saved = safeStorage()?.getItem(SERVER_KEY)
  return saved && (await isServer(saved)) ? saved : null
}
