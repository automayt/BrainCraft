/**
 * The colour of the sticky notes a person adds: one they picked, like a pad of notes in the
 * hand, or a different one each time. The choice is theirs (it's kept in their browser, not on
 * the board), so in a session each person can write in a colour of their own.
 */

import { type Board, FILLS } from './types'

/** One of the fills, or `STICKY_MIXED` for a different colour each time. */
export type StickyChoice = string

export const STICKY_MIXED = 'mixed'

/** The colours taken in turn: the fills with a colour to them (grey and white are there to pick). */
export const STICKY_TURNS: readonly string[] = FILLS.slice(0, 8).map(([, color]) => color)

const USUAL = FILLS[0][1]

/** A choice as kept or handed in: anything that isn't one is the usual yellow. */
export const cleanStickyChoice = (x: unknown): StickyChoice => (x === STICKY_MIXED || FILLS.some(([, color]) => color === x) ? (x as string) : USUAL)

/** What a choice is called: "Blue", or "a different colour each time". */
export const stickyChoiceName = (choice: StickyChoice): string =>
  choice === STICKY_MIXED ? 'a different colour each time' : (FILLS.find(([, color]) => color === choice)?.[0] ?? FILLS[0][0])

/** Every choice, in the order the pad shows them: each fill, then a different one each time. */
export const STICKY_CHOICES: readonly StickyChoice[] = [...FILLS.map(([, color]) => color), STICKY_MIXED]

/** The choice after this one, and round again. */
export function nextStickyChoice(choice: StickyChoice): StickyChoice {
  return STICKY_CHOICES[(STICKY_CHOICES.indexOf(cleanStickyChoice(choice)) + 1) % STICKY_CHOICES.length]
}

/**
 * The colour of the next note added to `b`. Taking turns, that's the one after the note on top
 * (the last one added, unless something was brought forward): so a note that was dropped
 * because it was left empty doesn't use a colour up, and it carries on after a reload.
 */
export function stickyColorFor(choice: StickyChoice, b: Board): string {
  if (choice !== STICKY_MIXED) return cleanStickyChoice(choice)
  for (let k = b.items.length - 1; k >= 0; k--) {
    const i = b.items[k]
    if (i.kind !== 'sticky') continue
    return STICKY_TURNS[(STICKY_TURNS.indexOf(i.color.toLowerCase()) + 1) % STICKY_TURNS.length]
  }
  return STICKY_TURNS[0]
}
