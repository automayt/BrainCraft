/**
 * A meeting's review with a real model: a planning meeting that changes its mind. It agrees a
 * date early, finds out later the date can't be met, and moves it; a cheaper venue is put forward
 * and never agreed; one voice is never named except by the others. Notes taken as it went would
 * say "May 12". A review that has made sense of the whole meeting says June 2, and why.
 *
 * Skipped unless something to ask is named. Either a BrainCraft server with a command-line agent
 * (as for brief.eval.test.ts):
 *
 *   BRAINCRAFT_EVAL_SERVER=http://localhost:4193 BRAINCRAFT_EVAL_AGENT=claude npx vitest run src/ai/review.eval.test.ts --silent=false
 *
 * or an OpenAI-compatible model server, asked directly:
 *
 *   BRAINCRAFT_EVAL_OPENAI=http://localhost:8000/v1 BRAINCRAFT_EVAL_MODEL=my-model npx vitest run src/ai/review.eval.test.ts --silent=false
 *
 * (BRAINCRAFT_EVAL_KEY for its key, when it wants one.) It prints the review, to read and to
 * compare one model with another. Slow and uses the model for real, so it isn't part of `npm run check`.
 */

import { describe, expect, it } from 'vitest'
import { correctSpeakers, overviewText, parseReview } from '../model/meetingReview'
import { MEETING_REVIEW } from './assistant'
import { type Backend, CommandBackend, OpenAiBackend } from './backends'
import { LAUNCH_MEETING } from './launchMeeting.testing'
import { askWhole } from './once'

const server = process.env.BRAINCRAFT_EVAL_SERVER
const openai = process.env.BRAINCRAFT_EVAL_OPENAI
const model = process.env.BRAINCRAFT_EVAL_MODEL ?? ''

const backend = (): Backend =>
  openai
    ? new OpenAiBackend({ base: openai, apiKey: process.env.BRAINCRAFT_EVAL_KEY, headers: {}, model, textTools: false, label: 'eval' })
    : new CommandBackend({ base: server!, agent: process.env.BRAINCRAFT_EVAL_AGENT ?? 'custom', label: 'eval' })

const SAID = LAUNCH_MEETING

const TRANSCRIPT = `[The meeting “Launch planning”, on 2026-04-14, 25 min. Those named in it: Sam, Brian, Jo.]\n\n${SAID.map(([at, who, text]) => `[${at}] ${who}: ${text}`).join('\n')}`

describe.skipIf(!server && !openai)('a meeting’s review with a real model', () => {
  it('makes sense of the whole meeting: what changed, what’s open, who does what', async () => {
    const began = Date.now()
    const reply = await askWhole(backend(), MEETING_REVIEW, TRANSCRIPT)
    const r = parseReview(reply.text)
    console.log(`THE REVIEW (${Math.round((Date.now() - began) / 1000)} s${reply.cut ? ', cut off' : ''})\n${reply.text}\n\nTHE OVERVIEW\n${overviewText({ title: r.title ?? 'Launch planning', length: '25 min', people: ['Sam', 'Brian', 'Jo', 'Priya'], outcomes: r.outcomes, summary: r.summary })}`)
    expect(reply.cut).toBe(false)
    const of = (k: string) => r.outcomes.filter((o) => o.kind === k)
    const MAY12 = /may (the )?(12|twelfth)|12(th)? (of )?may/i
    const JUNE2 = /june (the )?(2|second)\b|2(nd)? (of )?june|06-02/i

    // The summary: there is one, it's prose, and it has the meeting's turn in it (the date moved, and to when).
    expect(r.summary).toBeTruthy()
    expect(r.summary!.split(/[.!?]\s/).length).toBeGreaterThanOrEqual(2)
    expect(r.summary!.length).toBeLessThan(1200)
    expect(r.summary!).toMatch(JUNE2)
    expect(r.summary!).toMatch(/legal|terms|invitation/i)
    // ...and what's still open: the venue.
    expect(r.summary!).toMatch(/venue|mill|riverside|finance|budget/i)

    // What was agreed in the end, not what was agreed first.
    expect(of('decision').some((o) => JUNE2.test(o.text))).toBe(true)
    for (const o of of('decision').filter((x) => MAY12.test(x.text))) expect(o.text).toMatch(JUNE2)
    // The cheaper venue was put forward, never agreed.
    expect(of('decision').some((o) => /riverside/i.test(o.text) && !/if|unless|otherwise|fallback/i.test(o.text))).toBe(false)

    // Who does what, by when.
    const actions = of('action')
    expect(actions.length).toBeGreaterThanOrEqual(4)
    expect(actions.find((a) => /mill|venue/i.test(a.text))?.who).toBe('Brian')
    expect(actions.find((a) => /legal|terms/i.test(a.text))?.who).toBe('Jo')
    expect(actions.find((a) => /crash|bug/i.test(a.text))?.who).toBe('Priya')
    expect(actions.find((a) => /finance/i.test(a.text))?.who).toBe('Sam')
    // What nobody picked up.
    expect(of('question').some((o) => /press kit/i.test(o.text))).toBe(true)

    // The voice the others called Priya.
    const fixed = correctSpeakers(SAID.map(([, who]) => ({ at: 0, who })), r)
    expect(fixed.renames).toContainEqual({ from: 'Voice 4', to: 'Priya' })

    // Ideas from the start of the meeting and from its end.
    expect(r.ideas.length).toBeGreaterThanOrEqual(12)
    expect(r.ideas.some((i) => i.at < 5 * 60_000)).toBe(true)
    expect(r.ideas.some((i) => i.at > 18 * 60_000)).toBe(true)
  }, 900_000)
})
