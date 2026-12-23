import { describe, expect, it } from 'vitest'
import { addItem, emptyBoard, newItem } from './board'
import { cleanStickyChoice, nextStickyChoice, STICKY_CHOICES, STICKY_MIXED, STICKY_TURNS, stickyChoiceName, stickyColorFor } from './stickyColor'
import { stickyGrid } from './stickyGrid'
import { type Board, FILLS } from './types'

const YELLOW = FILLS[0][1]
const BLUE = FILLS[5][1]
const note = (b: Board, color?: string) => addItem(b, newItem('sticky', { x: 0, y: 0, w: 200, h: 200 }, color ? { color } : {}))[0]

describe('the colour of new sticky notes', () => {
  it('is a fill or a different one each time, and anything else is the usual yellow', () => {
    expect(cleanStickyChoice(BLUE)).toBe(BLUE)
    expect(cleanStickyChoice(STICKY_MIXED)).toBe(STICKY_MIXED)
    for (const odd of [null, undefined, '', 'blue', '#123456', '#1e1e24', 7, {}]) expect(cleanStickyChoice(odd)).toBe(YELLOW)
  })

  it('is the one picked, whatever is on the board', () => {
    expect(stickyColorFor(BLUE, emptyBoard())).toBe(BLUE)
    expect(stickyColorFor(BLUE, note(emptyBoard(), YELLOW))).toBe(BLUE)
    expect(stickyColorFor('nonsense', emptyBoard())).toBe(YELLOW)
  })

  it('taking turns, is the one after the newest note, round every colour', () => {
    let b = emptyBoard()
    const seen: string[] = []
    for (let k = 0; k < STICKY_TURNS.length + 2; k++) {
      const color = stickyColorFor(STICKY_MIXED, b)
      seen.push(color)
      b = note(b, color)
    }
    expect(seen.slice(0, STICKY_TURNS.length)).toEqual([...STICKY_TURNS])
    expect(new Set(seen.slice(0, STICKY_TURNS.length)).size).toBe(8)
    expect(seen.slice(STICKY_TURNS.length)).toEqual([STICKY_TURNS[0], STICKY_TURNS[1]])
    // Grey and white are there to pick, not taken in turn.
    expect(STICKY_TURNS).not.toContain(FILLS[8][1])
    expect(STICKY_TURNS).not.toContain(FILLS[9][1])
  })

  it('taking turns, starts over after a note in a colour of its own, and looks past what isn\u2019t a note', () => {
    expect(stickyColorFor(STICKY_MIXED, note(emptyBoard(), '#ffffff'))).toBe(STICKY_TURNS[0])
    expect(stickyColorFor(STICKY_MIXED, note(emptyBoard(), YELLOW.toUpperCase()))).toBe(STICKY_TURNS[1])
    const withShape = addItem(note(emptyBoard(), STICKY_TURNS[2]), newItem('rect', { x: 0, y: 0, w: 10, h: 10 }, { color: STICKY_TURNS[5] }))[0]
    expect(stickyColorFor(STICKY_MIXED, withShape)).toBe(STICKY_TURNS[3])
  })

  it('goes round every choice with N, and each has a name', () => {
    let choice = YELLOW
    const round: string[] = []
    for (let k = 0; k < STICKY_CHOICES.length; k++) {
      choice = nextStickyChoice(choice)
      round.push(choice)
    }
    expect(round.at(-1)).toBe(YELLOW)
    expect(round.at(-2)).toBe(STICKY_MIXED)
    expect(new Set(round).size).toBe(FILLS.length + 1)
    expect(nextStickyChoice('nonsense')).toBe(FILLS[1][1])
    expect(stickyChoiceName(BLUE)).toBe('Blue')
    expect(stickyChoiceName(STICKY_MIXED)).toBe('a different colour each time')
    expect(stickyChoiceName('nonsense')).toBe('Yellow')
  })

  it('colours a pasted list one note at a time', () => {
    const [plain] = stickyGrid(emptyBoard(), ['a', 'b'], { x: 0, y: 0 })
    expect(plain.items.map((i) => i.color)).toEqual([YELLOW, YELLOW])
    const [mixed] = stickyGrid(note(emptyBoard(), STICKY_TURNS[6]), ['a', 'b', 'c'], { x: 0, y: 0 }, (b) => stickyColorFor(STICKY_MIXED, b))
    expect(mixed.items.slice(1).map((i) => i.color)).toEqual([STICKY_TURNS[7], STICKY_TURNS[0], STICKY_TURNS[1]])
  })
})
