/**
 * A meeting to try the assistant on: 25 minutes of planning that changes its mind. It agrees a date
 * early, finds out later the date can't be met, and moves it; a cheaper venue is put forward and
 * never agreed; one voice is never named except by the others. Used by the evals that run a real
 * model (review.eval.test.ts, notes.eval.test.ts).
 */

/** When, who (as the notes knew them), what. */
export const LAUNCH_MEETING: [string, string, string][] = [
  ['0:10', 'Sam', 'Okay, two things to settle today: the launch date and where we hold it. I’d like to leave with both.'],
  ['0:32', 'Sam', 'My proposal is May the twelfth at The Mill. It’s free that week and it holds two hundred.'],
  ['1:05', 'Brian', 'The Mill quoted us eight thousand for the day. Our venue budget is six, so that’s two thousand over.'],
  ['1:40', 'Sam', 'I know. I think the room is worth it, we need the two hundred seats for the press and the beta users.'],
  ['2:15', 'Brian', 'Fine, but I want it written down that we’re over before anyone signs.'],
  ['3:02', 'Voice 4', 'On the product side, the beta is with forty users now. Feedback is good, but there are two crash bugs still open on the import screen.'],
  ['3:40', 'Sam', 'How long to fix those, Priya?'],
  ['3:48', 'Voice 4', 'About two weeks if nothing else lands on us. I wouldn’t launch with them open.'],
  ['4:30', 'Sam', 'Two weeks is fine for May the twelfth. So, are we agreed on May the twelfth at The Mill?'],
  ['4:41', 'Brian', 'Agreed on the date. The venue, I still want to look at something cheaper.'],
  ['4:50', 'Voice 4', 'Agreed.'],
  ['5:20', 'Sam', 'Good. May the twelfth it is.'],
  ['7:10', 'Brian', 'So, cheaper: Riverside Hall is five and a half thousand, which is inside the budget.'],
  ['7:35', 'Brian', 'The catch is it holds a hundred and twenty, not two hundred.'],
  ['8:02', 'Sam', 'That’s the problem. With press, partners and beta users we’re at a hundred and eighty already.'],
  ['8:30', 'Brian', 'We could cap the beta users at forty and stream it for the rest.'],
  ['9:05', 'Sam', 'I don’t love a stream for a launch. Let’s not decide the venue until we know if finance will cover the gap.'],
  ['11:15', 'Jo', 'Sorry I’m late. Before we lock a date, has anyone checked where legal is on the new terms of service?'],
  ['11:40', 'Sam', 'No. Go on.'],
  ['11:52', 'Jo', 'They told me this morning they need three weeks from today. So they finish on May the fifth at the earliest.'],
  ['12:30', 'Jo', 'And we can’t send invitations until the terms are signed off, because the invitation links to them.'],
  ['13:05', 'Brian', 'The printer needs two weeks for the invitations after we give them the final text.'],
  ['13:28', 'Jo', 'So May the fifth plus two weeks is May the nineteenth before invitations even go out.'],
  ['13:50', 'Sam', 'Then May the twelfth is dead. We’d be inviting people after the event.'],
  ['14:20', 'Voice 4', 'That also gives us more room on the crash bugs, honestly.'],
  ['15:10', 'Sam', 'What’s the first date that works if invitations go out on the nineteenth?'],
  ['15:32', 'Jo', 'People need two weeks’ notice. So June the second.'],
  ['15:50', 'Brian', 'I’d need to check The Mill is free on June the second. They were only holding the May week for us.'],
  ['16:20', 'Sam', 'Okay. Decision: the launch moves to June the second. Everyone fine with that?'],
  ['16:31', 'Jo', 'Yes.'],
  ['16:34', 'Brian', 'Yes, if the venue is free.'],
  ['16:40', 'Voice 4', 'Yes.'],
  ['18:05', 'Sam', 'Venue, then. I’ll ask finance for the extra two thousand for The Mill. If they say no, we take Riverside and cap the room.'],
  ['18:40', 'Brian', 'I’d rather decide now and take Riverside. We keep saying we’ll stay inside the budget.'],
  ['19:10', 'Sam', 'I hear you, but I’m not deciding that without the finance answer. We’ll settle it next week.'],
  ['19:35', 'Brian', 'Okay. Next week.'],
  ['21:00', 'Sam', 'Actions. Brian, can you check The Mill for June the second and get back to us by Friday?'],
  ['21:12', 'Brian', 'Yes, by Friday.'],
  ['21:30', 'Sam', 'Jo, you’ll chase legal so the terms really are signed off by May the fifth.'],
  ['21:41', 'Jo', 'I’ll chase them weekly.'],
  ['22:05', 'Sam', 'Priya, the two crash bugs fixed before May the twentieth, so we have time to test.'],
  ['22:15', 'Voice 4', 'That works.'],
  ['22:40', 'Sam', 'And I’ll ask finance about the two thousand by Thursday.'],
  ['23:30', 'Jo', 'One more thing. Who is writing the press kit? Nobody has picked that up.'],
  ['23:48', 'Sam', 'Good question. I don’t know yet. Let’s put it on next week’s agenda.'],
  ['24:20', 'Sam', 'Thanks, everyone.'],
]

/** "4:05" → seconds. */
export const seconds = (at: string) => at.split(':').reduce((n, x) => n * 60 + Number(x), 0)

/**
 * The meeting as the notes hear it: in stretches of about half a minute (what MeetingNotes sends
 * at a time), each line starting with who said it.
 */
export function stretches(lines: readonly [string, string, string][] = LAUNCH_MEETING, long = 30): string[][] {
  const out: string[][] = []
  let from = -Infinity
  for (const [at, who, text] of lines) {
    const t = seconds(at)
    if (t - from >= long) {
      out.push([])
      from = t
    }
    out[out.length - 1].push(`[${who}] ${text}`)
  }
  return out
}
