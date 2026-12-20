import { afterEach, describe, expect, it, vi } from 'vitest'
import { Editor } from '../editor/Editor'
import { addItem, emptyBoard, newItem } from '../model/board'
import { diff } from '../collab/patch'
import { fakeMeasure } from '../model/test-helpers'
import { MemoryKV } from './kv'
import { encodeBoard } from './share'
import { Workspace } from './workspace'

async function workspace(hash = '') {
  const kv = new MemoryKV()
  const editor = new Editor(emptyBoard(), fakeMeasure)
  const ws = await Workspace.start(editor, kv, hash)
  return { ws, editor, kv }
}

describe('workspace', () => {
  it('starts on the welcome board in an empty browser, with the guide and its tour beside it', async () => {
    const { ws, editor } = await workspace()
    expect(ws.boards.map((b) => b.title).sort()).toEqual(['BrainCraft guide', 'BrainCraft tour', 'Welcome to BrainCraft'])
    expect(ws.boards.find((b) => b.title === 'BrainCraft guide')!.kind).toBe('wiki')
    expect(editor.board.title).toBe('Welcome to BrainCraft')
    expect(ws.readOnly).toBe(false)
  })

  it('autosaves edits to the current board', async () => {
    const { ws, editor } = await workspace()
    editor.setTitle('Renamed')
    expect(ws.saveState).toBe('unsaved')
    await ws.flush()
    expect(ws.saveState).toBe('saved')
    expect((await ws.library.load(ws.boardId!))!.title).toBe('Renamed')
    expect(ws.boards[0].title).toBe('Renamed')
  })

  it('saves the open board before switching to another', async () => {
    const { ws, editor } = await workspace()
    const first = ws.boardId!
    editor.setTitle('Unsaved change')
    const second = await ws.newBoard(emptyBoard('Second'))
    expect(editor.board.title).toBe('Second')
    expect((await ws.library.load(first))!.title).toBe('Unsaved change')
    await ws.switchTo(first)
    expect(editor.board.title).toBe('Unsaved change')
    expect(ws.boards.map((b) => b.id)).toEqual(expect.arrayContaining([first, second]))
  })

  it('opens another board when the open one is deleted', async () => {
    const { ws } = await workspace()
    const first = ws.boardId!
    const second = await ws.newBoard(emptyBoard('Second'))
    await ws.remove(ws.boardId!)
    // Another board in the library opens (the guide's boards are there too).
    expect(ws.boardId).not.toBe(second)
    expect(ws.boards.map((b) => b.id)).toContain(ws.boardId)
    await ws.switchTo(first)
    await ws.remove(first)
    expect(ws.boards.map((b) => b.title).sort()).toEqual(['BrainCraft guide', 'BrainCraft tour'])
  })

  it('opens the guide, making it again only when it has gone', async () => {
    const { ws, editor } = await workspace()
    await ws.openGuide()
    expect(editor.board.title).toBe('BrainCraft guide')
    expect(ws.boards).toHaveLength(3)
    await ws.remove(ws.boardId!)
    await ws.openGuide()
    expect(editor.board.title).toBe('BrainCraft guide')
    expect(ws.boards.filter((b) => b.title === 'BrainCraft guide')).toHaveLength(1)
  })

  it('restores an old version as an undoable step and keeps what it replaced', async () => {
    const { ws, editor } = await workspace()
    await ws.saveVersion('Original')
    editor.setTitle('Changed')
    const original = (await ws.versions()).find((v) => v.name === 'Original')!
    await ws.restoreVersion(original)
    expect(editor.board.title).toBe('Welcome to BrainCraft')
    expect((await ws.versions()).some((v) => v.name?.startsWith('Before restoring'))).toBe(true)
    editor.undo()
    expect(editor.board.title).toBe('Changed')
  })

  it('follows one wiki page through the versions and puts an old one back', async () => {
    const { ws, editor } = await workspace()
    await ws.newWiki('Trip')
    const page = editor.board.pages![0].id
    const tick = () => new Promise((r) => setTimeout(r, 3))
    editor.setPageText(page, 'Flights')
    await ws.saveVersion('First')
    await tick()
    editor.setPageText(page, 'Flights\nHotel')
    await ws.saveVersion('Second')
    await tick()
    // A version where this page didn't change folds into the change before it.
    editor.addWikiPage({ title: 'Other' })
    await ws.saveVersion('Third')
    editor.setPageText(page, 'Train instead')
    const history = await ws.pageHistory(page)
    expect(history.map((h) => h.text)).toEqual(['Flights\nHotel', 'Flights'])
    expect(history.map((h) => h.v.name)).toEqual(['Third', 'First'])
    expect((await ws.versions())[0]).toMatchObject({ kind: 'wiki', items: 2 })
    editor.restorePageVersion(page, history[1].title, history[1].text, 'then')
    expect(editor.board.bodies!.find((b) => b.id === page)!.text).toBe('Flights')
    // The other page is untouched, and one undo brings the newer words back.
    expect(editor.board.pages!.some((p) => p.title === 'Other')).toBe(true)
    editor.undo()
    expect(editor.board.bodies!.find((b) => b.id === page)!.text).toBe('Train instead')
  })

  it('opens share links read-only and can keep a copy', async () => {
    const hash = `#view=${await encodeBoard(emptyBoard('From a friend'))}`
    const { ws, editor } = await workspace(hash)
    expect(ws.readOnly).toBe(true)
    expect(editor.readOnly).toBe(true)
    expect(editor.board.title).toBe('From a friend')
    editor.setTitle('Nope')
    expect(editor.board.title).toBe('From a friend')
    expect(ws.boards).toHaveLength(0)

    await ws.keepCopy()
    expect(ws.readOnly).toBe(false)
    editor.setTitle('Mine now')
    expect(editor.board.title).toBe('Mine now')
    expect(ws.boards).toHaveLength(1)
  })

  it('falls back to the library when a share link is damaged', async () => {
    const { ws } = await workspace('#view=not-a-board')
    expect(ws.readOnly).toBe(false)
    expect(ws.boards.map((b) => b.title)).toContain('Welcome to BrainCraft')
  })
})

describe('tabs', () => {
  const settle = () => new Promise((r) => setTimeout(r, 120))

  it('keeps two tabs on the same board in step, both ways', async () => {
    const kv = new MemoryKV()
    const a = await Workspace.start(new Editor(emptyBoard(), fakeMeasure), kv, '')
    const b = await Workspace.start(new Editor(emptyBoard(), fakeMeasure), kv, '')
    await b.switchTo(a.boardId!)
    await settle()
    a.editor.setTitle('Edited in tab A')
    await settle()
    expect(b.editor.board.title).toBe('Edited in tab A')
    const first = b.editor.board.items[0].id
    b.editor.updateItem(first, (i) => ({ ...i, text: 'From B' }))
    await settle()
    expect(a.editor.board.items.find((i) => i.id === first)!.text).toBe('From B')
    // Each tab's undo stays its own.
    expect(b.editor.history.canUndo).toBe(true)
    a.dispose()
    b.dispose()
  })

  it('never hands out an id another tab just used', async () => {
    const kv = new MemoryKV()
    const a = await Workspace.start(new Editor(emptyBoard(), fakeMeasure), kv, '')
    const b = await Workspace.start(new Editor(emptyBoard(), fakeMeasure), kv, '')
    await b.switchTo(a.boardId!)
    await settle()
    a.editor.addImage('data:image/png;base64,AA==', 10, 10, { x: 0, y: 0 })
    await settle()
    b.editor.addImage('data:image/png;base64,AA==', 10, 10, { x: 50, y: 0 })
    await settle()
    const ids = a.editor.board.items.map((i) => i.id)
    expect(new Set(ids).size).toBe(ids.length)
    expect(a.editor.board.items).toHaveLength(b.editor.board.items.length)
    a.dispose()
    b.dispose()
  })

  it('catches a newly opened tab up on changes not saved yet', async () => {
    const kv = new MemoryKV()
    const a = await Workspace.start(new Editor(emptyBoard(), fakeMeasure), kv, '')
    a.editor.setTitle('Not saved yet')
    const b = await Workspace.start(new Editor(emptyBoard(), fakeMeasure), kv, '')
    await b.switchTo(a.boardId!)
    await settle()
    expect(b.editor.board.title).toBe('Not saved yet')
    a.dispose()
    b.dispose()
  })

  it('refreshes the board list when another tab adds a board', async () => {
    const kv = new MemoryKV()
    const a = await Workspace.start(new Editor(emptyBoard(), fakeMeasure), kv, '')
    const b = await Workspace.start(new Editor(emptyBoard(), fakeMeasure), kv, '')
    await a.newBoard(emptyBoard('Made in A'))
    await settle()
    expect(b.boards.map((x) => x.title)).toContain('Made in A')
    a.dispose()
    b.dispose()
  })
})

describe('since you were here', () => {
  it('offers what changed while this person was away, then counts it as seen', async () => {
    const kv = new MemoryKV()
    const ws = await Workspace.start(new Editor(emptyBoard(), fakeMeasure), kv, '')
    ws.markSeen(true)
    await new Promise((r) => setTimeout(r, 10))
    // Someone else's change arrives (another tab, a live session…).
    const [b] = addItem(ws.editor.board, newItem('sticky', { x: 0, y: 0, w: 100, h: 100 }, { text: 'From Sam' }))
    ws.editor.applyRemote(diff(ws.editor.board, b))
    await ws.checkCatchUp()
    expect(ws.editor.catchUp?.added).toHaveLength(1)
    ws.editor.dismissCatchUp()
    await new Promise((r) => setTimeout(r, 10))
    expect(ws.editor.catchUp).toBeNull()
    await ws.checkCatchUp()
    expect(ws.editor.catchUp).toBeNull()
    ws.dispose()
  })

  it('does not count your own last edit as news after switching boards and back', async () => {
    const kv = new MemoryKV()
    const ws = await Workspace.start(new Editor(emptyBoard(), fakeMeasure), kv, '')
    const first = ws.boardId!
    ws.markSeen(true)
    await new Promise((r) => setTimeout(r, 10))
    ws.editor.addNote(ws.editor.board.items[0].id, 'Written just before leaving')
    await ws.newBoard(emptyBoard('Elsewhere'))
    await ws.switchTo(first)
    expect(ws.editor.catchUp).toBeNull()
    ws.dispose()
  })
})

describe('wiki-links', () => {
  it('opens a linked board and shows its object, and finds links back', async () => {
    const { ws, editor } = await workspace()
    const home = ws.boardId!
    const [withSticky, sticky] = addItem(emptyBoard('Garage'), newItem('sticky', { x: 0, y: 0, w: 100, h: 100 }, { text: 'Jack' }))
    const garage = await ws.newBoard(withSticky)
    await ws.switchTo(home)
    const target = editor.board.items[0].id
    editor.addNote(target, `See [[Jack]](board:${garage}#${sticky})`)
    await ws.flush()
    await ws.openLink({ board: garage, item: sticky })
    expect(ws.boardId).toBe(garage)
    expect([...editor.selection]).toEqual([sticky])
    const here = await ws.linksHere()
    expect(here.map((l) => [l.boardId, l.from, l.to.item, l.text])).toEqual([[home, target, sticky, 'See Jack']])
    ws.dispose()
  })
})

describe('autosave races', () => {
  it('saves an edit made while switching onto the board it was made on', async () => {
    const { ws, editor } = await workspace()
    const a = ws.boardId!
    const b = await ws.newBoard(emptyBoard('B'))
    await ws.switchTo(a)
    // Switch away, and edit A before the switch lands (a live or tab change can do this).
    const going = ws.switchTo(b)
    const [withNote] = addItem(editor.board, newItem('sticky', { x: 0, y: 0, w: 10, h: 10 }, { text: 'late edit on A' }))
    editor.applyRemote(diff(editor.board, withNote))
    await going
    await ws.flush()
    expect((await ws.library.load(b))!.items.some((i) => i.text === 'late edit on A')).toBe(false)
    ws.dispose()
  })

  it('never saves the old board over the new one while the switch reads from storage', async () => {
    const { ws, editor, kv } = await workspace()
    const a = ws.boardId!
    const b = await ws.newBoard(emptyBoard('B'))
    await ws.switchTo(a)
    editor.setTitle('Board A')
    await ws.flush()
    // Hold the switch at its storage read, and change the board (as another tab or a friend can).
    let release = () => {}
    const get = kv.get.bind(kv)
    kv.get = (async (key: string) => {
      if (key === `handle:${b}`) await new Promise<void>((r) => (release = r))
      return get(key)
    }) as typeof kv.get
    const going = ws.switchTo(b)
    await new Promise((r) => setTimeout(r, 0))
    const [withNote] = addItem(editor.board, newItem('sticky', { x: 0, y: 0, w: 10, h: 10 }, { text: 'on A' }))
    editor.applyRemote(diff(editor.board, withNote))
    release()
    await going
    await ws.flush()
    expect((await ws.library.load(b))!.title).toBe('B')
    ws.dispose()
  })

  it('a save under way doesn’t bring back a board deleted meanwhile', async () => {
    const { ws, editor } = await workspace()
    await ws.newBoard(emptyBoard('Keep'))
    const doomed = await ws.newBoard(emptyBoard('Doomed'))
    editor.setTitle('Doomed, edited')
    const saving = ws.flush()
    await ws.remove(doomed)
    await saving
    // And an edit arriving before the next board opens isn't saved anywhere either.
    expect(await ws.library.load(doomed)).toBeFalsy()
    expect((await ws.library.list()).some((m) => m.id === doomed)).toBe(false)
    ws.dispose()
  })

  it('never writes a deleted board over another one', async () => {
    const { ws, editor } = await workspace()
    const keep = await ws.newBoard(emptyBoard('Keep'))
    const doomed = await ws.newBoard(emptyBoard('Doomed'))
    editor.setTitle('Doomed, edited')
    await ws.remove(doomed)
    await ws.flush()
    expect((await ws.library.load(keep))!.title).toBe('Keep')
    ws.rescue()
    await ws.flush()
    expect((await ws.library.load(keep))!.title).toBe('Keep')
    ws.dispose()
  })
})

describe('a choose-a-password link', () => {
  const TOKEN = 'abcDEF123_-abcDEF123_-abcDEF123'
  /** A stand-in for the browser's address bar, put in place once the workspace has started. */
  function address(hash: string) {
    const at = { hash, pathname: '/', search: '' }
    const set = (_s: unknown, _t: string, url: string) => void (at.hash = url.includes('#') ? url.slice(url.indexOf('#')) : '')
    vi.stubGlobal('location', at)
    vi.stubGlobal('history', { replaceState: set, pushState: set })
    return at
  }
  afterEach(() => vi.unstubAllGlobals())

  it('stays, with its address, while the address would follow the open board', async () => {
    const { ws, editor } = await workspace(`#reset=${TOKEN}`)
    const at = address(`#reset=${TOKEN}`)
    expect(ws.resetToken).toBe(TOKEN)
    // A board is open behind the page, and the address follows what's open: not while the link is here.
    expect(ws.linkKey).toBeTruthy()
    ws.syncAddress()
    editor.setTitle('Something changes')
    ws.syncAddress()
    expect(at.hash).toBe(`#reset=${TOKEN}`)
    expect(ws.resetToken).toBe(TOKEN)
    ws.dispose()
  })

  it('goes from the address once used or put aside, and the address follows the board again', async () => {
    const { ws } = await workspace(`#reset=${TOKEN}`)
    const at = address(`#reset=${TOKEN}`)
    let told = 0
    ws.subscribe(() => told++)
    ws.endReset()
    expect(ws.resetToken).toBeNull()
    expect(at.hash).toBe('')
    expect(told).toBe(1)
    ws.syncAddress()
    expect(at.hash).toBe(`#open=${ws.linkKey}`)
    // Nothing to end twice.
    ws.endReset()
    expect(told).toBe(1)
    ws.dispose()
  })

  it('is picked up when pasted into an open tab, and nothing else is', async () => {
    const { ws } = await workspace('')
    const at = address('')
    expect(ws.resetToken).toBeNull()
    expect(ws.followReset('#open=abc')).toBe(false)
    expect(ws.followReset('#reset=short')).toBe(false)
    expect(ws.resetToken).toBeNull()
    at.hash = `#reset=${TOKEN}`
    expect(ws.followReset(at.hash)).toBe(true)
    expect(ws.resetToken).toBe(TOKEN)
    ws.syncAddress()
    expect(at.hash).toBe(`#reset=${TOKEN}`)
    ws.dispose()
  })
})

describe('live links', () => {
  it('keeps the edit key when someone who can edit opens the view link', async () => {
    const { ws } = await workspace()
    const server = 'https://bc.example/'
    await ws.joinLive({ id: 'room1', key: 'edit-key-1234567890' }, server)
    await ws.joinLive({ id: 'room1', key: 'view-key-1234567890' }, server)
    const known = await ws.library.findLive(server, 'room1')
    expect(known?.live).toMatchObject({ key: 'edit-key-1234567890', role: 'edit', viewKey: 'view-key-1234567890' })
    ws.dispose()
  })
})

describe('guest links', () => {
  /** The server's end of a live session, as far as a guest needs one. */
  class FakeSocket {
    static OPEN = 1
    static all: FakeSocket[] = []
    readyState = 1
    sent: unknown[] = []
    onopen: (() => void) | null = null
    onmessage: ((e: { data: string }) => void) | null = null
    onclose: ((e?: { code?: number }) => void) | null = null
    url: string
    constructor(url: string) {
      this.url = url
      // Only this test's sessions: an earlier test's may still be trying to reconnect.
      if (url.includes(KEY)) FakeSocket.all.push(this)
    }
    send(data: string) {
      this.sent.push(JSON.parse(data))
    }
    close() {}
    hello(title: string) {
      const board = { ...emptyBoard(title), items: [{ id: 1, kind: 'sticky', x: 0, y: 0, w: 100, h: 100, color: '#fff9b1', text: 'Seen by a guest', fontSize: 22 }], nextId: 2 }
      this.onopen?.()
      this.onmessage?.({ data: JSON.stringify({ t: 'hello', board, version: 1, you: { id: 'g1', role: 'view', idBase: 1000 }, peers: [] }) })
    }
  }
  const KEY = 'gK3y_'.repeat(6) + 'ab'
  const SERVER = 'https://bc.example/'
  const LINK = `#guest=guestroom1.${KEY}&server=${encodeURIComponent(SERVER)}`
  /** A server with accounts, and nobody signed in here. */
  const nobody = { accounts: true, setup: false, user: null, permissions: [] } as never
  const socket = () => vi.waitFor(() => expect(FakeSocket.all.length).toBeGreaterThan(0)).then(() => FakeSocket.all.at(-1)!)
  async function guest() {
    FakeSocket.all = []
    vi.stubGlobal('WebSocket', FakeSocket)
    const made = await workspace()
    made.ws.account = nobody
    return made
  }
  afterEach(() => vi.unstubAllGlobals())

  it('open the board to look at, by the link’s key, with nothing else of the app around it', async () => {
    const { ws, editor } = await guest()
    expect(ws.guestView).toBe(false)
    const opening = ws.openHash(LINK)
    const s = await socket()
    expect(s.url).toBe(`wss://bc.example/api/boards/guestroom1/live?key=${KEY}`)
    s.hello('Trip plan')
    expect(await opening).toBe(true)
    expect(editor.board.title).toBe('Trip plan')
    expect(editor.readOnly).toBe(true)
    expect(ws.liveInfo).toMatchObject({ id: 'guestroom1', key: KEY, role: 'view', guest: true })
    expect(ws.guestView).toBe(true)
    expect(ws.guestGone).toBe(false)
    // A guest can't send a wave or a word, only look.
    expect(editor.sendSignal?.({ kind: 'emote', emoji: '👋' } as never)).toBe(false)
    ws.dispose()
  })

  it('say the link doesn’t work when the server refuses it, and keep nothing of the board', async () => {
    const { ws, editor } = await guest()
    const opening = ws.openHash(LINK)
    const s = await socket()
    s.hello('Trip plan')
    await opening
    const local = ws.boardId!
    // Turned off while they were looking.
    s.onclose?.({ code: 4403 })
    await vi.waitFor(() => expect(ws.guestGone).toBe(true))
    expect(editor.board.items).toEqual([])
    expect(editor.board.title).toBe('')
    expect(await ws.library.load(local)).toBeNull()
    expect(await ws.library.findGuest(SERVER, 'guestroom1')).toBeUndefined()
    // Still the guest's screen, saying so: not a sign-in wall and not their last board.
    expect(ws.guestView).toBe(true)
    ws.dispose()
  })

  it('never show what the board held last time, before the server answers', async () => {
    const { ws, editor, kv } = await guest()
    const opening = ws.openHash(LINK)
    ;(await socket()).hello('Trip plan')
    await opening
    await ws.flush()
    ws.dispose()
    // Next visit: the same browser, the same link, and the server hasn't answered yet.
    FakeSocket.all = []
    const again = new Editor(emptyBoard(), fakeMeasure)
    const ws2 = await Workspace.start(again, kv, '')
    ws2.account = nobody
    // A guest's copy isn't the board to come back to.
    expect(ws2.liveInfo?.guest).toBeFalsy()
    const reopening = ws2.openHash(LINK)
    await socket()
    await vi.waitFor(() => expect(ws2.liveInfo?.guest).toBe(true))
    expect(again.board.items).toEqual([])
    FakeSocket.all.at(-1)!.hello('Trip plan, since')
    await reopening
    expect(again.board.title).toBe('Trip plan, since')
    expect(editor.board.title).toBe('Trip plan')
    ws2.dispose()
  })

  it('keep the guest link as the address, with the wiki page that’s open', async () => {
    const { ws, editor } = await guest()
    const at = { hash: LINK, pathname: '/', search: '', origin: 'https://other.example', href: `https://other.example/${LINK}` }
    const set = (_s: unknown, _t: string, url: string) => void (at.hash = url.includes('#') ? url.slice(url.indexOf('#')) : '')
    vi.stubGlobal('location', at)
    vi.stubGlobal('history', { replaceState: set, pushState: set })
    const opening = ws.openHash(LINK)
    ;(await socket()).hello('Trip plan')
    await opening
    ws.syncAddress()
    expect(at.hash).toBe(LINK)
    // The link a guest copies is the one they came by, never a link that needs an account.
    expect(ws.webLink()).toBe(`https://other.example/${LINK}`)
    // Somewhere this link doesn't reach.
    await ws.openLink({ board: 'another-board' })
    expect(editor.status).toMatch(/another board/)
    ws.dispose()
  })
})

describe('the assistant’s changes elsewhere', () => {
  it('makes a new wiki without leaving the open board, and adds pages to one in this browser', async () => {
    const { ws, editor } = await workspace()
    const open = ws.boardId
    const made = await ws.applyElsewhere({ create: { kind: 'wiki', title: 'Ideas wiki' } }, [{ op: 'createPage', title: 'Checkout ideas', text: '- Faster checkout' }])
    // Still on the board it was asked from.
    expect(ws.boardId).toBe(open)
    expect(editor.board.title).toBe('Welcome to BrainCraft')
    const wiki = (await ws.library.load(made))!
    expect(wiki.kind).toBe('wiki')
    expect(wiki.pages!.map((p) => p.title)).toEqual(['Checkout ideas'])
    // Then a page added to it by its key, and the board's list knows it.
    await ws.applyElsewhere({ board: made }, [{ op: 'createPage', title: 'Saved carts' }])
    expect((await ws.library.load(made))!.pages!.map((p) => p.title)).toEqual(['Checkout ideas', 'Saved carts'])
    expect(ws.boards.find((b) => b.id === made)!.title).toBe('Ideas wiki')
    // The open board is never changed this way.
    await expect(ws.applyElsewhere({ board: open! }, [{ op: 'createNote', text: 'x' }])).rejects.toThrow(/open board/)
    // Bad operations change nothing.
    await expect(ws.applyElsewhere({ board: made }, [{ op: 'createNote', text: 'x' }])).rejects.toThrow()
    expect((await ws.library.load(made))!.pages).toHaveLength(2)
  })
})

