/**
 * MeetingNotes with a real model: the notes taken, a stretch at a time, on a meeting that changes
 * its mind (see launchMeeting.testing.ts). Notes that only jot down what was said end with "Launch
 * on May 12" still standing beside "Launch moves to June 2", and a line for every remark. Notes
 * that make sense of it say where things stand and why, and are far fewer than the lines said.
 *
 * Skipped unless a BrainCraft server with a command-line agent is named, as for the other evals:
 *
 *   BRAINCRAFT_EVAL_SERVER=http://localhost:4193 BRAINCRAFT_EVAL_AGENT=custom npx vitest run src/ai/notes.eval.test.ts --silent=false
 *
 * It prints the notes, to read and to compare one model (or one wording of the instructions) with
 * another. Slow and uses the model for real, so it isn't part of `npm run check`.
 */

import { describe, expect, it } from 'vitest'
import { applyPatches } from '../collab/patch'
import { emptyBoard } from '../model/board'
import { layoutAll } from '../model/mindmap'
import { fakeMeasure } from '../model/test-helpers'
import type { Board, Item } from '../model/types'
import { Assistant, type Proposal } from './assistant'
import { CommandBackend } from './backends'
import { LAUNCH_MEETING, stretches } from './launchMeeting.testing'

const server = process.env.BRAINCRAFT_EVAL_SERVER
const agent = process.env.BRAINCRAFT_EVAL_AGENT ?? 'custom'

/** Takes the meeting's notes as MeetingNotes does: the board at the end, and what the notes said as they went. */
async function meet() {
  let board: Board = emptyBoard('Launch')
  const said: string[] = []
  const a = new Assistant(new CommandBackend({ base: server!, agent, label: 'eval' }), { board: () => board, measure: fakeMeasure, selection: () => [] })
  for (const stretch of stretches()) {
    let reply = ''
    await a.send(
      stretch.join('\n'),
      {
        text: (d) => (reply += d),
        status: () => {},
        proposal: () => {},
        apply: (p: Proposal) => {
          let next = applyPatches(board, p.patches)
          for (const x of p.patches) if ((x.k === 'item' || x.k === 'conn') && x.v && x.id >= next.nextId) next = { ...next, nextId: x.id + 1 }
          board = layoutAll(next, fakeMeasure)
          return true
        },
      },
      undefined,
      [],
      'meeting',
    )
    said.push(reply.trim().replace(/\s+/g, ' '))
  }
  return { board, said }
}

/** The mind maps as an outline, and each note with how deep it is. */
function outline(b: Board): { text: string; notes: Item[] } {
  const minds = b.items.filter((i) => i.kind === 'mind')
  const kids = (id: number) => minds.filter((i) => i.parent === id)
  const lines: string[] = []
  const notes: Item[] = []
  const walk = (i: Item, depth: number) => {
    lines.push(`${'  '.repeat(depth)}- ${i.text.replace(/\s+/g, ' ')}${i.assignees?.length ? `  (${i.assignees.join(', ')})` : ''}`)
    const under = kids(i.id)
    // A note is an idea with nothing under it: the rest are what the notes are grouped by.
    if (!under.length && depth > 0) notes.push(i)
    for (const k of under) walk(k, depth + 1)
  }
  for (const root of minds.filter((i) => i.parent === undefined)) walk(root, 0)
  return { text: lines.join('\n'), notes }
}

const tables = (b: Board) =>
  b.items
    .filter((i) => i.table)
    .map((i) => `${i.text || 'Table'}\n${i.table!.rows.map((r) => `  | ${i.table!.columns.map((c) => (r.cells[c.id] ?? '').replace(/\s+/g, ' ')).join(' | ')} |`).join('\n')}`)
    .join('\n')

const WORD = /[a-z0-9’']+/g
const STOP = new Set('the a an and or of to in on at is it that this for we i you they be are was so with as by not our us do have has if but'.split(' '))
const words = (s: string) => (s.toLowerCase().match(WORD) ?? []).filter((w) => !STOP.has(w))

/** How much of a note is one line of the meeting over again: the share of its words found in the line most like it. */
function echoes(note: string): number {
  const mine = words(note)
  if (mine.length < 3) return 0
  let best = 0
  for (const [, , said] of LAUNCH_MEETING) {
    const theirs = new Set(words(said))
    best = Math.max(best, mine.filter((w) => theirs.has(w)).length / mine.length)
  }
  return best
}

const MAY12 = /may (the )?(12|twelfth)|12(th)? (of )?may/i
const JUNE2 = /june (the )?(2|second)\b|2(nd)? (of )?june/i

describe.skipIf(!server)('a meeting’s notes with a real model', () => {
  it('makes sense of what’s said, rather than writing it down line by line', async () => {
    const began = Date.now()
    const { board, said } = await meet()
    const { text, notes } = outline(board)
    const lengths = notes.map((n) => words(n.text).length)
    const echo = notes.map((n) => echoes(n.text))
    const copied = echo.filter((e) => e >= 0.8).length
    const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0)
    console.log(
      `THE NOTES (${Math.round((Date.now() - began) / 1000)} s, ${stretches().length} stretches, ${LAUNCH_MEETING.length} lines said)\n${text}\n\n${tables(board)}\n\n` +
        `notes: ${notes.length}; words a note: ${mean(lengths).toFixed(1)}; mostly one line over again: ${copied} of ${notes.length} (${Math.round((copied / Math.max(1, notes.length)) * 100)}%); mean likeness to a line: ${mean(echo).toFixed(2)}\n\n` +
        `SAID AS IT WENT\n- ${said.join('\n- ')}`,
    )
    const all = board.items.flatMap((i) => [i.text, ...(i.table?.rows ?? []).map((r) => Object.values(r.cells).join(' | '))]).filter((t) => t.trim())

    // Fewer notes than lines said: thoughts are put together, not each remark kept.
    expect(notes.length).toBeGreaterThanOrEqual(8)
    expect(notes.length).toBeLessThanOrEqual(Math.round(LAUNCH_MEETING.length * 0.6))
    // Few of them are a line of the meeting over again.
    expect(copied / notes.length).toBeLessThan(0.25)
    // Where the date stands, in the map: June 2, with why. No note still says May 12 as if it stood.
    const map = notes.map((n) => n.text)
    expect(map.some((t) => JUNE2.test(t))).toBe(true)
    expect(map.some((t) => /legal|terms|invitation/i.test(t) && /may|june|date|launch/i.test(t))).toBe(true)
    for (const t of map.filter((x) => MAY12.test(x))) expect(t).toMatch(/june|drop|dead|out|no longer|not |was |moved|ruled|can’t|cannot|can't|instead|until|before/i)
    // And in the table: the decision is June 2, and May 12 isn't left as one.
    const decisions = board.items.flatMap((i) => (i.table?.rows ?? []).map((r) => Object.values(r.cells))).filter((cells) => cells.some((c) => /^decision$/i.test(c.trim())))
    expect(decisions.some((cells) => cells.some((c) => JUNE2.test(c)))).toBe(true)
    // (A row saying May 12 was dropped is a true one: what mustn't be there is May 12 as the date.)
    for (const cells of decisions.filter((cs) => cs.some((c) => MAY12.test(c)))) expect(cells.join(' ')).toMatch(/june|drop|dead|no longer|moved|replac|revers|ruled out|can’t|cannot|can't/i)
    // The venue: still open, said as a matter between two positions, not only as the remarks made.
    expect(all.some((t) => /riverside/i.test(t))).toBe(true)
    expect(all.some((t) => /finance/i.test(t))).toBe(true)
  }, 2_400_000)
})
