import { afterEach, describe, expect, it, vi } from 'vitest'
import { Editor } from '../editor/Editor'
import * as B from '../model/board'
import { emptyBoard } from '../model/board'
import { fakeMeasure } from '../model/test-helpers'
import type { Item } from '../model/types'
import { LiveSession, liveUrl } from './live'
import { Room } from './room'
import { guestFromHash, guestHash, ID_BLOCK, liveFromHash, type ClientMessage, type ServerMessage } from './protocol'

class FakeSocket {
  static OPEN = 1
  static last: FakeSocket | null = null
  readyState = 1
  sent: ClientMessage[] = []
  onopen: (() => void) | null = null
  onmessage: ((e: { data: string }) => void) | null = null
  onclose: ((e?: { code?: number }) => void) | null = null
  url: string
  constructor(url: string) {
    this.url = url
    FakeSocket.last = this
  }
  send(data: string) {
    this.sent.push(JSON.parse(data))
  }
  close() {}
  deliver(m: ServerMessage) {
    this.onmessage?.({ data: JSON.stringify(m) })
  }
}

const note = (id: number, text: string): Item => ({ id, kind: 'sticky', x: 0, y: 0, w: 100, h: 100, color: '#fff9b1', text, fontSize: 22 })

function session() {
  vi.stubGlobal('WebSocket', FakeSocket)
  const editor = new Editor(emptyBoard(), fakeMeasure)
  const live = new LiveSession(editor, 'https://bc.example/app/', { id: 'board123', key: 'k'.repeat(20) }, { name: 'Ana', color: '#1c7ed6' })
  const ws = FakeSocket.last!
  ws.deliver({ t: 'hello', board: { ...emptyBoard('Shared'), items: [note(1, 'Start')], nextId: 2 }, version: 3, you: { id: 'me', role: 'edit', idBase: ID_BLOCK }, peers: [] })
  return { editor, live, ws }
}

afterEach(() => vi.unstubAllGlobals())

describe('guest links', () => {
  const KEY = 'aB3_-'.repeat(6) + 'zz'
  it('are read from an address, with their server and whatever else follows', () => {
    expect(guestFromHash(`#guest=board123.${KEY}`)).toEqual({ id: 'board123', key: KEY, guest: true })
    expect(guestFromHash(`#guest=board123.${KEY}&page=p2&server=${encodeURIComponent('https://bc.example/app/')}`)).toEqual({ id: 'board123', key: KEY, guest: true, server: 'https://bc.example/app/' })
    // And written the same way back.
    const link = { id: 'board123', key: KEY, guest: true as const, server: 'https://bc.example/app/' }
    expect(guestFromHash(`#${guestHash(link)}`)).toEqual(link)
    expect(guestHash({ id: 'board123', key: KEY })).toBe(`guest=board123.${KEY}`)
  })

  it('are nothing else: not a key cut short, not another kind of link', () => {
    expect(guestFromHash('#guest=board123')).toBeNull()
    expect(guestFromHash('#guest=board123.short')).toBeNull()
    expect(guestFromHash(`#guest=board123.${KEY}<script>`)).toBeNull()
    expect(guestFromHash(`#live=board123.${KEY}`)).toBeNull()
    expect(guestFromHash(`#open=board123`)).toBeNull()
    // And a guest link is never taken for a link that lets its holder edit.
    expect(liveFromHash(`#guest=board123.${KEY}`)).toBeNull()
  })

  it('never send a wave or a word from the guest’s end', () => {
    vi.stubGlobal('WebSocket', FakeSocket)
    const editor = new Editor(emptyBoard(), fakeMeasure)
    const live = new LiveSession(editor, 'https://bc.example/', { id: 'board123', key: KEY, guest: true }, { name: 'Guest', color: '#1c7ed6' })
    const ws = FakeSocket.last!
    ws.onopen?.()
    ws.deliver({ t: 'hello', board: emptyBoard('Shared'), version: 1, you: { id: 'me', role: 'view', idBase: ID_BLOCK }, peers: [] })
    expect(live.state).toBe('live')
    const before = ws.sent.length
    expect(editor.sendSignal?.({ kind: 'emote', emoji: '👋' } as never)).toBe(false)
    expect(ws.sent.length).toBe(before)
    expect(editor.readOnly).toBe(true)
  })
})

describe('live sessions', () => {
  it('builds the socket address from the server and link', () => {
    expect(liveUrl('https://bc.example/app/', { id: 'abc123', key: 'k' })).toBe('wss://bc.example/app/api/boards/abc123/live?key=k')
    expect(liveUrl('http://localhost:8080', { id: 'abc123', key: 'k' })).toBe('ws://localhost:8080/api/boards/abc123/live?key=k')
  })

  it('loads the shared board and hands out ids from its own block', () => {
    const { editor, live } = session()
    expect(live.state).toBe('live')
    expect(editor.board.title).toBe('Shared')
    const [, id] = B.addItem(editor.board, note(0, 'x'))
    expect(id).toBe(ID_BLOCK)
  })

  it('sends local edits as patches', () => {
    const { editor, live, ws } = session()
    editor.edit((b) => B.updateItem(b, 1, (i) => ({ ...i, text: 'Mine' })))
    live.flush()
    const sent = ws.sent.filter((m) => m.t === 'patch')
    expect(sent).toHaveLength(1)
    expect(sent[0]).toMatchObject({ t: 'patch', seq: 1, patches: [{ k: 'item', id: 1 }] })
  })

  it('ignores others’ changes to objects it is still sending, until acknowledged', () => {
    const { editor, live, ws } = session()
    editor.edit((b) => B.updateItem(b, 1, (i) => ({ ...i, text: 'Mine' })))
    live.flush()
    ws.deliver({ t: 'patch', from: 'them', version: 4, patches: [{ k: 'item', id: 1, v: note(1, 'Theirs') }] })
    expect(B.getItem(editor.board, 1)!.text).toBe('Mine')
    ws.deliver({ t: 'ack', seq: 1, version: 5 })
    ws.deliver({ t: 'patch', from: 'them', version: 6, patches: [{ k: 'item', id: 1, v: note(1, 'Later') }] })
    expect(B.getItem(editor.board, 1)!.text).toBe('Later')
  })

  it('applies others’ changes without echoing them back', () => {
    const { editor, live, ws } = session()
    ws.deliver({ t: 'patch', from: 'them', version: 4, patches: [{ k: 'item', id: 99, v: note(99, 'New') }] })
    expect(B.getItem(editor.board, 99)!.text).toBe('New')
    live.flush()
    expect(ws.sent.filter((m) => m.t === 'patch')).toHaveLength(0)
    // Remote changes aren't on this person's undo stack.
    expect(editor.history.canUndo).toBe(false)
  })

  it('undo reverts only my own step', () => {
    const { editor, live, ws } = session()
    editor.edit((b) => B.updateItem(b, 1, (i) => ({ ...i, text: 'Mine' })))
    live.flush()
    ws.deliver({ t: 'ack', seq: 1, version: 4 })
    ws.deliver({ t: 'patch', from: 'them', version: 5, patches: [{ k: 'item', id: 50, v: note(50, 'Theirs') }] })
    editor.undo()
    expect(B.getItem(editor.board, 1)!.text).toBe('Start')
    expect(B.getItem(editor.board, 50)!.text).toBe('Theirs')
  })

  it('tracks people and follows their view', () => {
    const { editor, live, ws } = session()
    ws.deliver({ t: 'presence', peer: { id: 'p1', role: 'edit', name: 'Ben', color: '#2f9e44', cursor: { x: 5, y: 5 }, selection: [1], view: { x: 0, y: 0, w: 400, h: 300 } } })
    expect(editor.peers.get('p1')?.name).toBe('Ben')
    live.follow('p1')
    expect(live.following).toBe('p1')
    editor.pan(10, 10)
    expect(live.following).toBe('p1') // only the workspace wires manual camera moves to unfollow
    ws.deliver({ t: 'leave', id: 'p1' })
    expect(editor.peers.size).toBe(0)
    expect(live.following).toBeNull()
  })

  it('opens view-only links read-only', () => {
    vi.stubGlobal('WebSocket', FakeSocket)
    const editor = new Editor(emptyBoard(), fakeMeasure)
    new LiveSession(editor, 'https://bc.example/', { id: 'board123', key: 'v'.repeat(20) }, { name: 'Viv', color: '#000000' })
    FakeSocket.last!.deliver({ t: 'hello', board: emptyBoard('Shared'), version: 1, you: { id: 'v', role: 'view', idBase: 0 }, peers: [] })
    expect(editor.readOnly).toBe(true)
  })
})

describe('live sessions when things go wrong', () => {
  const hello = (text: string): ServerMessage => ({
    t: 'hello',
    board: { ...emptyBoard('Shared'), items: [note(1, text)], nextId: 2 },
    version: 3,
    you: { id: 'me', role: 'edit', idBase: ID_BLOCK },
    peers: [],
  })

  it('sends an unconfirmed edit again after the connection drops', () => {
    vi.useFakeTimers()
    try {
      const { editor, live, ws } = session()
      editor.edit((b) => B.updateItem(b, 1, (i) => ({ ...i, text: 'Typed just before the drop' })))
      live.flush()
      ws.onclose!()
      vi.advanceTimersByTime(1000)
      const again = FakeSocket.last!
      expect(again).not.toBe(ws)
      // The server never got it.
      again.deliver(hello('Start'))
      live.flush()
      expect(B.getItem(editor.board, 1)!.text).toBe('Typed just before the drop')
      expect(again.sent.filter((m) => m.t === 'patch')).toMatchObject([{ patches: [{ k: 'item', id: 1 }] }])
    } finally {
      vi.useRealTimers()
    }
  })

  it('does not send a confirmed-looking edit again over a newer one by someone else', () => {
    vi.useFakeTimers()
    try {
      const { editor, live, ws } = session()
      editor.edit((b) => B.updateItem(b, 1, (i) => ({ ...i, text: 'Mine' })))
      live.flush()
      ws.onclose!()
      vi.advanceTimersByTime(1000)
      const again = FakeSocket.last!
      // The server took "Mine" (the ack was lost), then Bo changed the note.
      again.deliver(hello('Bo wrote this later'))
      live.flush()
      expect(B.getItem(editor.board, 1)!.text).toBe('Bo wrote this later')
      expect(again.sent.filter((m) => m.t === 'patch')).toHaveLength(0)
    } finally {
      vi.useRealTimers()
    }
  })

  it('sends two unconfirmed edits to one note again as the last one', () => {
    vi.useFakeTimers()
    try {
      const { editor, live, ws } = session()
      editor.edit((b) => B.updateItem(b, 1, (i) => ({ ...i, text: 'First' })))
      live.flush()
      editor.edit((b) => B.updateItem(b, 1, (i) => ({ ...i, text: 'Second' })))
      live.flush()
      ws.onclose!()
      vi.advanceTimersByTime(1000)
      const again = FakeSocket.last!
      again.deliver(hello('Start'))
      live.flush()
      expect(B.getItem(editor.board, 1)!.text).toBe('Second')
    } finally {
      vi.useRealTimers()
    }
  })

  it('splits a change full of pictures by size, and drops one the server closed on', () => {
    vi.useFakeTimers()
    try {
      const { editor, live, ws } = session()
      const big = 'data:image/png;base64,' + 'A'.repeat(3_000_000)
      editor.edit((b) => {
        for (let k = 0; k < 3; k++) b = B.addItem(b, { ...note(0, ''), kind: 'image', src: big } as Item)[0]
        return b
      })
      live.flush()
      const parts = ws.sent.filter((m) => m.t === 'patch')
      expect(parts.length).toBe(3)
      for (const p of parts) expect(JSON.stringify(p).length).toBeLessThan(5_000_000)
      // Too big for the server after all: it closes, and the same message isn't sent again.
      ws.onclose!({ code: 1009 })
      vi.advanceTimersByTime(1000)
      const again = FakeSocket.last!
      again.deliver(hello('Start'))
      live.flush()
      expect(again.sent.filter((m) => m.t === 'patch')).toHaveLength(0)
    } finally {
      vi.useRealTimers()
    }
  })

  it('reloads the board after the server refuses a change, and takes others’ edits again', () => {
    vi.useFakeTimers()
    try {
      const { editor, live, ws } = session()
      editor.edit((b) => B.updateItem(b, 1, (i) => ({ ...i, text: 'Refused' })))
      live.flush()
      let closed = false
      ws.close = () => {
        closed = true
        ws.onclose!()
      }
      ws.deliver({ t: 'error', message: 'Bad patch', seq: 1 })
      expect(closed).toBe(true)
      vi.advanceTimersByTime(1000)
      const again = FakeSocket.last!
      again.deliver(hello('Start'))
      live.flush()
      // The refused change isn't sent again, and the board is everyone's.
      expect(again.sent.filter((m) => m.t === 'patch')).toHaveLength(0)
      expect(B.getItem(editor.board, 1)!.text).toBe('Start')
      again.deliver({ t: 'patch', from: 'them', version: 4, patches: [{ k: 'item', id: 1, v: note(1, 'Theirs') }] })
      expect(B.getItem(editor.board, 1)!.text).toBe('Theirs')
    } finally {
      vi.useRealTimers()
    }
  })

  it('sends a very large change in parts the server accepts', () => {
    const { editor, live, ws } = session()
    editor.edit((b) => {
      for (let k = 0; k < 4500; k++) b = B.addItem(b, note(0, `n${k}`))[0]
      return b
    })
    live.flush()
    const parts = ws.sent.filter((m) => m.t === 'patch')
    expect(parts.length).toBeGreaterThan(1)
    for (const p of parts) expect(p.t === 'patch' && p.patches.length).toBeLessThanOrEqual(5000)
  })
})

describe('reconnecting to a real room', () => {
  /** A session talking to an in-memory room; each socket can drop what it sends. */
  function withRoom() {
    vi.useFakeTimers()
    vi.stubGlobal('WebSocket', FakeSocket)
    const room = new Room({ id: 'r', board: { ...emptyBoard('S'), items: [], nextId: 1 }, version: 0, editKey: 'e'.repeat(20), viewKey: 'v'.repeat(20), nextSlot: 1, created: 0, updated: 0 }, fakeMeasure)
    const editor = new Editor(emptyBoard(), fakeMeasure)
    const live = new LiveSession(editor, 'https://bc.example/', { id: 'r', key: 'e'.repeat(20) }, { name: 'Ana', color: '#1c7ed6' })
    let n = 0
    const connect = () => {
      const ws = FakeSocket.last!
      const id = `m${++n}`
      ws.send = (d: string) => {
        ws.sent.push(JSON.parse(d))
        if (!lost.has(ws)) room.receive(id, JSON.parse(d))
      }
      room.join({ id, role: 'edit', send: (m) => ws.deliver(m) })
      return ws
    }
    const lost = new Set<FakeSocket>()
    const reconnect = () => {
      FakeSocket.last!.onclose!({ code: 1006 })
      vi.advanceTimersByTime(1000)
      connect()
      live.flush()
    }
    connect()
    return { room, editor, live, lost, reconnect }
  }

  it('sends again an edit and a delete that were lost on the way (objects made here, keys in their own order)', () => {
    try {
      const { room, editor, live, lost, reconnect } = withRoom()
      let a = 0
      let b = 0
      editor.edit((x) => {
        ;[x, a] = B.addItem(x, B.newItem('sticky', { x: 0, y: 0, w: 100, h: 100 }, { text: 'one' }))
        ;[x, b] = B.addItem(x, B.newItem('sticky', { x: 200, y: 0, w: 100, h: 100 }, { text: 'doomed' }))
        return x
      })
      live.flush()
      expect(B.getItem(room.data.board, a)?.text).toBe('one')
      lost.add(FakeSocket.last!)
      editor.edit((x) => B.remove(B.updateItem(x, a, (i) => ({ ...i, text: 'two' })), new Set([b])))
      live.flush()
      reconnect()
      expect(B.getItem(room.data.board, a)?.text).toBe('two')
      expect(B.getItem(room.data.board, b)).toBeUndefined()
      expect(B.getItem(editor.board, a)?.text).toBe('two')
    } finally {
      vi.useRealTimers()
    }
  })

  it('keeps a picture too big to share on this screen, through a reconnect', () => {
    try {
      const { room, editor, live, reconnect } = withRoom()
      let id = 0
      editor.edit((x) => {
        ;[x, id] = B.addItem(x, { ...B.newItem('image', { x: 0, y: 0, w: 100, h: 100 }), src: 'data:image/png;base64,' + 'A'.repeat(17 * 1024 * 1024) })
        return x
      })
      live.flush()
      expect(B.getItem(room.data.board, id)).toBeUndefined()
      expect(editor.status).toMatch(/too big/)
      reconnect()
      expect(B.getItem(editor.board, id)).toBeDefined()
      expect(B.getItem(room.data.board, id)).toBeUndefined()
    } finally {
      vi.useRealTimers()
    }
  })
})
