import { describe, expect, it } from 'vitest'
import { applyOps } from '../api/ops'
import { emptyBoard } from '../model/board'
import { toScreen } from '../model/camera'
import { STICKY_MIXED, STICKY_TURNS } from '../model/stickyColor'
import { fakeMeasure } from '../model/test-helpers'
import { FILLS } from '../model/types'
import { Editor } from './Editor'

const YELLOW = FILLS[0][1]
const BLUE = FILLS[5][1]
const PINK = FILLS[3][1]

function editor() {
  const e = new Editor(emptyBoard(), fakeMeasure)
  e.camera = { x: 0, y: 0, zoom: 1 }
  e.setViewport(1200, 800)
  return e
}

/** A note by double-click at a spot of its own, with words so it's kept. */
function write(e: Editor, text: string) {
  const n = e.board.items.length
  e.doubleClick({ x: 150 + (n % 4) * 260, y: 150 + Math.floor(n / 4) * 260 })
  e.setEditingText(text)
  e.editingKey('Escape', {})
  e.select([])
}

const colors = (e: Editor) => e.board.items.filter((i) => i.kind === 'sticky').map((i) => i.color)

describe('the colour of the notes a person adds', () => {
  it('is yellow until they pick another, then every way of adding a note uses it', () => {
    const e = editor()
    expect(e.stickyColor).toBe(YELLOW)
    write(e, 'first')
    expect(colors(e)).toEqual([YELLOW])

    e.setStickyColor(BLUE)
    write(e, 'by double-click')
    e.setTool('sticky')
    e.pointerDown({ x: 700, y: 500 }, 0, {})
    e.pointerUp({ x: 700, y: 500 })
    e.setEditingText('with the tool')
    e.editingKey('Escape', {})
    e.select([])
    e.setTool('sticky')
    e.keyDown('Enter', {})
    e.setEditingText('with Enter')
    e.editingKey('Escape', {})
    e.select([])
    e.pasteText('one pasted line')
    e.editingKey('Escape', {})
    e.pasteText('a list\nof three\nideas')
    expect(colors(e)).toEqual([YELLOW, BLUE, BLUE, BLUE, BLUE, BLUE, BLUE, BLUE])
  })

  it('doesn\u2019t colour what someone else\u2019s script or the assistant adds', () => {
    const e = editor()
    e.setStickyColor(BLUE)
    e.load(applyOps(e.board, [{ op: 'createNote', text: 'Theirs', at: { x: 0, y: 0 } }], { measure: fakeMeasure }).board)
    expect(colors(e)).toEqual([YELLOW])
  })

  it('takes a different colour each time, when that\u2019s the choice', () => {
    const e = editor()
    e.setStickyColor(STICKY_MIXED)
    write(e, 'one')
    write(e, 'two')
    // Left empty, a note is dropped: its colour isn't used up.
    e.doubleClick({ x: 900, y: 600 })
    e.editingKey('Escape', {})
    write(e, 'three')
    expect(colors(e)).toEqual([STICKY_TURNS[0], STICKY_TURNS[1], STICKY_TURNS[2]])
    e.select([])
    e.pasteText('a\nb\nc')
    expect(colors(e).slice(3)).toEqual([STICKY_TURNS[3], STICKY_TURNS[4], STICKY_TURNS[5]])
  })

  it('is the colour of a note made from a line dropped on the board, unless that continues another note', () => {
    const e = editor()
    e.load(applyOps(emptyBoard(), [{ op: 'createShape', shape: 'ellipse', text: 'Start', at: { x: 100, y: 100 }, w: 160, h: 80, color: 'green' }], { measure: fakeMeasure }).board)
    const oval = e.board.items[0]
    const dragFrom = (id: number, world: { x: number; y: number }) => {
      const from = e.board.items.find((i) => i.id === id)!
      e.finishEditing()
      e.select([id])
      e.pointerDown(toScreen(e.camera, { x: from.x + from.w + 18, y: from.y + from.h / 2 }), 0, {}, { kind: 'connect' })
      e.pointerMove(toScreen(e.camera, world))
      e.pointerUp(toScreen(e.camera, world))
    }
    e.setStickyColor(PINK)
    dragFrom(oval.id, { x: 600, y: 140 })
    e.keyDown('3', {}) // a sticky note
    e.setEditingText('Next')
    const first = e.board.items.at(-1)!
    expect(first).toMatchObject({ kind: 'sticky', color: PINK })
    // Another note from that one keeps its colour, whatever is picked now…
    e.setStickyColor(BLUE)
    dragFrom(first.id, { x: 1000, y: 140 })
    e.keyDown('Enter', {})
    e.setEditingText('Then')
    expect(e.board.items.at(-1)).toMatchObject({ kind: 'sticky', color: PINK })
    // …except taking turns, where every note is the next colour.
    e.setStickyColor(STICKY_MIXED)
    dragFrom(first.id, { x: 600, y: 600 })
    e.keyDown('Enter', {})
    expect(e.board.items.at(-1)).toMatchObject({ kind: 'sticky', color: STICKY_TURNS[(STICKY_TURNS.indexOf(PINK) + 1) % STICKY_TURNS.length] })
  })

  it('moves on with N once the note tool is picked, and says what it is now', () => {
    const e = editor()
    e.keyDown('n', {})
    expect(e.tool).toBe('sticky')
    expect(e.stickyColor).toBe(YELLOW)
    e.keyDown('n', {})
    expect(e.tool).toBe('sticky')
    expect(e.stickyColor).toBe(FILLS[1][1])
    expect(e.status).toBe('New sticky notes: orange')
    for (let k = 0; k < FILLS.length - 1; k++) e.keyDown('n', {})
    expect(e.stickyColor).toBe(STICKY_MIXED)
    expect(e.status).toBe('New sticky notes: a different colour each time')
    e.keyDown('n', {})
    expect(e.stickyColor).toBe(YELLOW)
  })

  it('takes only a real choice', () => {
    const e = editor()
    e.setStickyColor(BLUE)
    e.setStickyColor('#000000')
    expect(e.stickyColor).toBe(YELLOW)
  })
})
