import { describe, expect, it } from 'vitest'
import { askedLast } from '../ui/Flowstate'
import { applyOps } from '../api/ops'
import { emptyBoard } from '../model/board'
import { IDEAS_TITLE, agendaOf, ideasOf } from '../model/meeting'
import { fakeMeasure } from '../model/test-helpers'
import { MEETING_AGENDA, MEETING_NOTE, MEETING_REVIEW } from './assistant'
import { parseReview } from '../model/meetingReview'

describe('the agenda and the ideas to bring up, as the assistant is asked for them', () => {
  it('are asked for by the names and columns they’re read by', () => {
    for (const prompt of [MEETING_AGENDA, MEETING_NOTE]) {
      expect(prompt).toContain(`"${IDEAS_TITLE}"`)
      expect(prompt).toContain('Idea, Why and Raised')
    }
    expect(MEETING_AGENDA).toContain('Item, Why now and Covered')
    // Tables made the way they're asked for read back as the agenda and the ideas.
    const { board } = applyOps(
      emptyBoard(),
      [
        { op: 'createTable', title: 'Agenda', columns: ['Item', 'Why now', 'Covered'], rows: [['Venue', 'Left from last time', '✓']] },
        { op: 'createTable', title: IDEAS_TITLE, columns: ['Idea', 'Why', 'Raised'], rows: [['Who signs off the budget?', 'Nobody was named', '']] },
      ],
      { measure: fakeMeasure },
    )
    expect(agendaOf(board, board.items.map((i) => i.id)).map((a) => [a.text, a.covered])).toEqual([['Venue', true]])
    expect(ideasOf(board).map((i) => [i.text, i.why, i.raised])).toEqual([['Who signs off the budget?', 'Nobody was named', false]])
  })

  it('asks for notes that make sense of what’s said, and say how things stand', () => {
    // What the talk amounts to, put together: not a line for each thing said.
    expect(MEETING_NOTE).toContain('what the talk amounts to, not what was said')
    expect(MEETING_NOTE).toContain('Remarks that build one thought are one note')
    expect(MEETING_NOTE).toContain('Never a note for each remark')
    // What was noted is changed as the meeting goes on, and nothing untrue is left standing.
    expect(MEETING_NOTE).toContain('look at what you\'ve already noted')
    expect(MEETING_NOTE).toContain('nothing is left saying what\'s no longer so')
    expect(MEETING_NOTE).toContain('a decision that\'s overturned gives way to the one that replaces it')
    // Nothing a reader needs is dropped for brevity.
    expect(MEETING_NOTE).toContain('every decision, action, open question and risk')
    // The old wording asked for every point, which read as "write it all down".
    expect(MEETING_NOTE).not.toContain('Take thorough notes')
  })

  it('say the ideas are kept from meeting to meeting, and never taken off the list', () => {
    expect(MEETING_NOTE).toContain('Never take a row out of it or clear a tick')
    expect(MEETING_NOTE).toContain('kept from meeting to meeting')
    expect(MEETING_AGENDA).toContain('make no second one')
  })
})

describe('the review of a meeting, as the assistant is asked for it', () => {
  it('asks for the form the review is read in', () => {
    for (const part of ['Title:', 'Speakers:', 'Outcomes:', 'Ideas:', 'Notes:', 'Summary:', 'Voice 2 = Sam', '12:30 = Brian', '| 1 |']) expect(MEETING_REVIEW).toContain(part)
    // Proposals are kept apart from what was agreed, and only what's clear names a voice.
    expect(MEETING_REVIEW).toContain('a Decision is only what was agreed')
    expect(MEETING_REVIEW).toContain('never guess')
    // Each section has one job. The ideas are who raised what, when: points put together, and history left as it was.
    expect(MEETING_REVIEW).toContain('who brought what to the meeting, for its timeline')
    expect(MEETING_REVIEW).toContain('Put together what belongs together')
    expect(MEETING_REVIEW).toContain('far fewer ideas than lines said')
    expect(MEETING_REVIEW).toContain('stays as it was made')
    expect(MEETING_REVIEW).not.toContain('every complete idea people put forward')
    // The notes are how things stood at the end, by subject: the mind map is made from them.
    expect(MEETING_REVIEW).toContain('as things stood when it ended')
    expect(MEETING_REVIEW).toContain('Go subject by subject, not through the meeting in order')
    expect(MEETING_REVIEW).toContain('appears only inside the note on what replaced it')
    expect(MEETING_REVIEW).toContain('no note contradicts another')
    // The figures the notes rest on are kept, as notes that show at the fullest detail.
    expect(MEETING_REVIEW).toContain('no number, name or date a reader would need is lost')
    expect(MEETING_REVIEW.indexOf('\nNotes:\n')).toBeGreaterThan(MEETING_REVIEW.indexOf('\nIdeas:\n'))
    expect(MEETING_REVIEW.indexOf('\nSummary:\n')).toBeGreaterThan(MEETING_REVIEW.indexOf('\nNotes:\n'))
    // The summary makes sense of the whole meeting, and isn't the lists over again.
    expect(MEETING_REVIEW).toContain('for someone who wasn\'t there')
    expect(MEETING_REVIEW).toContain('its start as much as its end')
    expect(MEETING_REVIEW).toContain('don\'t list them again')
    // Written last: after the ideas in the form.
    expect(MEETING_REVIEW.indexOf('\nSummary:\n')).toBeGreaterThan(MEETING_REVIEW.indexOf('\nIdeas:\n'))
  })

  it('reads back the example it gives', () => {
    const example = MEETING_REVIEW.slice(MEETING_REVIEW.indexOf('Title:'), MEETING_REVIEW.indexOf('\n\nSpeakers:'))
    const r = parseReview(example)
    expect(r.title).toBe('a few words saying what the meeting was about')
    expect(r.renames).toEqual([{ from: 'Voice 2', to: 'Sam' }])
    expect(r.lineWho).toEqual([{ at: 750_000, who: 'Brian' }])
    expect(r.outcomes.map((o) => o.kind)).toEqual(['update', 'decision', 'proposal', 'action', 'blocker', 'question'])
    expect(r.ideas).toEqual([{ at: 245_000, who: 'Brian', path: ['Launch', 'Venue'], weight: 1, text: 'Three venues downtown are all under budget' }])
    expect(r.notes).toEqual([{ at: 980_000, who: 'Sam', path: ['Launch', 'Date'], weight: 1, text: 'The launch moved from May 12 to June 2, because invitations couldn\'t go out in time' }])
    expect(r.summary).toBe('three to six sentences making sense of the meeting for someone who wasn\'t there')
  })
})

describe('the question a guide asks', () => {
  it('is the last question in its latest words', () => {
    const turns = [
      { role: 'assistant', text: 'What are we planning?' },
      { role: 'user', text: 'A trip' },
      { role: 'assistant', text: 'Added **the trip**. Two questions on the map.\nWho is going? And when do you leave?' },
    ]
    expect(askedLast(turns)).toBe('And when do you leave?')
  })

  it('looks past a last line without one', () => {
    expect(askedLast([{ role: 'assistant', text: 'Is it for kids?\nAdded three ideas.' }])).toBe('Is it for kids?')
  })

  it('is nothing when nothing was asked', () => {
    expect(askedLast([{ role: 'assistant', text: 'Added the venue.' }])).toBeNull()
    expect(askedLast([])).toBeNull()
  })
})
