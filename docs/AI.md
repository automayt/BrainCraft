# The AI assistant

Press **Ctrl J** (or **Ask AI**, top right) to chat with an AI model about the
board you're looking at: Claude, a model on your own OpenAI-compatible server
(such as vLLM), or a command-line agent (`claude -p`, `codex exec`) run by
your BrainCraft server.

- It reads the board before answering and knows what you've selected, so
  "these", "this" and "it" mean your selection.
- Objects it mentions are links: click one to fly to it. So are the wiki
  pages and boards it mentions.
- **Point it at things:** in your question, type **@** for an object or
  **[[** for a wiki page or another board. Whatever you link is read and sent
  along with the question, so the assistant has it without looking it up.
- **Your other boards and wikis:** it can list them and read any of them
  (the ones in this browser), not just the open one.
- **Between boards and wikis:** ask it to "make a wiki article from this
  board", "add this to the Trip wiki" or "turn this page into a board", and it
  proposes the change for that other board or wiki, or a new one. The card
  says where it goes; **Apply** (or **Make the wiki**) does it without leaving
  the board you're on, and **Open the wiki** takes you there. A page written
  from a board links back to it and can show its objects. Changes to a shared
  board or wiki go through its server, so everyone in it sees them; undo
  them there (a wiki keeps every page's history).
- **Files:** in a wiki, it can list the files kept with it and read their
  words (PDFs, documents, slides, spreadsheets). **Ask AI about it** in
  **📎 Files** starts it off.
- It never changes the board on its own. It **proposes** changes, which
  appear on the board as a preview: new and changed objects are outlined in
  green, removed ones are crossed out in red. Hover a proposal card to see
  it again. **Apply** makes it one undo step; **Discard** drops it.
- **History** lists every applied change. Each has its own **Undo** and
  **Redo**, which take back just that change even after you've made other
  edits. The history is saved with the board (the latest 50 changes).
- **A brief for the board.** Tell it what the board (or wiki) is for, once:
  ☰ → **Brief for the assistant…**, **Brief** at the top of the panel, or
  Ctrl K → Brief. Write it in your own words: what belongs here and what
  doesn't, names and abbreviations worth knowing, how you like things
  written. The assistant is given it with its own instructions in everything
  it does on that board, from its next turn: answering, building as you talk,
  and taking a meeting's notes (see [MeetingNotes](#meetingnotes)).
  - It's optional, up to 4,000 characters, and kept with the board: it goes
    wherever the board goes (a file, a copy, a live session), and a part of
    the board made into a child board takes it along.
  - Anyone who can change the board can change its brief; people who can only
    look can read it. Changing it is an ordinary change: Ctrl Z undoes it, and
    version history has it.
  - What you ask for wins: the brief is what the board is about, and someone
    asking for something else is there in person.
  - The assistant doesn't change the brief itself. It also can't be used to
    change how the assistant works, only what the board is about.
- **It builds things the way you would by hand.** It grows a mind map idea
  by idea under the idea you name, adds steps to a flowchart, and changes a
  Kanban board, table or timeline in place, so everything stays laid out,
  coloured by branch and tidy (see [Building things properly](#building-things-properly)).
- One-click actions sit above the message box: Summarise, Find gaps and
  Decision log always, plus Cluster into themes, Make a mind map and Make a
  flowchart when something is selected.
- **Sketch to board:** select a pen drawing or a photo and press **Make into
  objects** (or right-click → Turn sketch into a board). The picture is sent to
  Claude, which proposes flowcharts, mind maps, notes, tables or Kanban boards
  beside it, as a preview.
- Other parts of the app can ask the assistant too: the "Since you were
  here" banner's **Summarise with AI** opens the panel and asks.
- **One conversation, everywhere.** It follows you between boards and
  wikis: plan on a board, open the wiki, say "now write that up", and it
  knows what "that" is. Each message tells it where you are and when you've
  moved; the chat marks each move with the board's or wiki's name. A change
  made on another board shows **Open the board** instead of Apply or Undo,
  which happen there. **History** (the undo list) stays per board.
- **Kept between visits.** On a server with accounts it's kept with your
  account, privately, so it follows you to another computer; otherwise in
  this browser. Pictures aren't kept, and a change still waiting to be
  applied comes back discarded. **New chat** starts over and forgets the
  kept copy.
- **Long conversations stay light,** without pauses. The boards and wikis
  are the memory, so old copies of what it read (board snapshots, pages,
  files, pictures) are left out first, in batches so most requests start the
  same way and the model server can reuse its work. Only if that isn't
  enough is the oldest part summarised, in the background, keeping the last
  dozen exchanges word for word.
- **A request never outgrows the model.** A summary can fail, come back
  empty or fall behind, so two things hold without one:
  - A spoken turn (Flowstate, MeetingNotes, Guided) sends the board and its
    instructions along. Only the latest turn keeps them: hours of a meeting
    carry one copy of the board, not one for every stretch.
  - A conversation over the most it may hold loses its oldest exchanges
    outright, with a line in their place saying so. If the model's server
    still says it was sent too much ("maximum context length", "prompt is
    too long"), the conversation is cut to a good deal less, asked again,
    and held to that size for that model from then on. No error is shown
    for it (at most **Making room…** for a moment).
  - A request that fails leaves its words unanswered, and what's said next
    joins them, so a model server that was down for a while gets what it
    missed in one go when it's back. Before, each of those brought its own
    copy of the board, the pile was never cut, and one failure in a long
    meeting made every request after it fail too.
  - A conversation that was already stuck this way gets going again by
    itself the next time it's used.

This is separate from [connecting an outside AI assistant over MCP](MCP.md),
which suits Claude Desktop, Claude Code or Cursor. Both use the same tools
and [operations](API.md).

When a request fails, the panel says why and offers **Try again**, which asks
the same question once more without repeating it in the conversation. A
request that says nothing for ten minutes is dropped as too slow. Press
**Stop** to end one yourself.

## Talking to it

Press **🎙 Talk** and just talk, as you would to a person at the whiteboard.
Nothing needs sending: at each pause, what you said goes to the assistant,
which shapes the board as you speak. Open a new board and say "let's plan the
launch: there's the website, the press release and the party", and it picks
the form (a mind map for ideas around a topic, a flowchart for steps and
decisions, notes, a table, a Kanban board or a timeline), then keeps building
on it as you go on: "add a budget under the party", "no, make that a
flowchart", "move the press release first".

- Talking changes the board straight away, without a preview, so it can
  keep up. Every change is still listed under **History**, to undo. Each
  turn is a single request to the model: it says in a few words what it's
  doing, makes the change, and is done.
- What you said while it was working waits, and goes as one turn when it's
  done. **Go now** sends it without waiting for the pause.
- **Stop talking** ends it (what you were saying still goes).
- In a meeting it can tell who said what, when the server has a speaker
  model: see [Who said what, in a meeting](#who-said-what-in-a-meeting). To
  have it take a meeting's notes rather than build what you ask, see
  [MeetingNotes](#meetingnotes).
- The microphone needs the page on https or on this computer (localhost); see
  [HTTPS.md](HTTPS.md).

### Flowstate

**Flowstate** (Ctrl Shift F, **Flowstate** in the panel, **Or talk it
through** on a blank board, or Ctrl K → Flowstate) is talking with nothing
else on screen: the app's bars, tools and panels fade away and the board has the
window to itself. Just talk.

- The assistant's few words float at the top middle as it writes them ("Mind
  map of the launch, three branches.") and fade once they've been read; the
  last couple stay, smaller, for context. Dots there mean it's working.
- What you're saying shows faintly at the bottom. Below it, a soft light in
  the brand colours glows along the bottom edge: it breathes slowly while
  it's listening and rises gently as your voice comes in, the only sign
  it's hearing you.
- The board changes as you go: it makes a mind map when you describe one,
  then adds, replaces, removes and rearranges as you carry on ("actually,
  replace the party with a launch dinner"). The camera keeps the whole board
  in view while it's readable, below the words at the top, and goes to what
  changed once the board outgrows the screen.
- The board still works by hand: drag, type and delete as usual, and the
  next turn builds on your version. Ctrl Z undoes the last change.
- **Space** mutes: tap it to mute and tap again to listen, or hold it to
  mute just while it's held (to say something to someone in the room).
  Muting starts the moment you press, and what you'd said before it still
  goes. While muted, the light goes down and a quiet line says so. (In
  Flowstate, pan with the middle button or a scroll; Space is for muting.)
  When talking in the panel, **Mute** is in the talking bar.
- **Esc** ends it, and **Ctrl J** goes from it straight to the assistant
  panel, where the whole conversation is, with an **Undo** on every change.
  Moving the mouse shows a **Leave Flowstate** button at the top right.
- It stays in the window. For full screen, move the mouse and press **Full
  screen** beside **Leave Flowstate**; leaving full screen carries on in the
  window. In full screen, Firefox and Safari keep the first Esc for leaving
  full screen, so a second Esc leaves Flowstate; Chrome and Edge let one Esc
  do both.
- Say it the way you'd say it to a person: "a mind map called
  infrastructure", "add Jason and Brian off that", "under Jason, workstations
  and desktops", "rename monitoring to monitoring and alerts". Each line
  becomes its own idea in the right place, never more words crammed into one
  box (see [Building things properly](#building-things-properly)).

### MeetingNotes

**MeetingNotes** (**MeetingNotes** in the panel, **Or take notes in a
meeting** on a blank board, or Ctrl K → MeetingNotes) is Flowstate for a
meeting: you're talking to other people, not to the assistant, and it takes
the notes on the board as the meeting goes.

- It notes what the talk amounts to, not what was said: the point being
  made, with its reason or what follows from it, in words of its own that
  someone who wasn't there would understand. Remarks that build one thought
  are one note; a question and its answer are one note, written as the
  answer; a back-and-forth is one note saying each side's position and where
  it was left. Never a note for each remark, "yeah", half a sentence, or
  words speech to text wasn't sure of.
- The notes say how things stand now. What's said later changes what was
  noted earlier rather than sitting beside it: when the meeting changes its
  mind, the note says what stands and why it changed, and nothing is left
  saying what's no longer so (in the mind map or in the table). Every
  decision, action, open question and risk is kept, with the numbers, names
  and dates it rests on.
- It keeps shaping them:
  - the notes themselves are a mind map, with the meeting's subject in the
    middle, a branch for each main concept, topics within those, and the
    points under them, grouped by meaning. It's as deep as the subject goes:
    something gone into at length is divided further, and something small
    isn't. A branch with more than about seven points is split into topics;
  - what people describe gets drawn as soon as there's enough of it, and
    redrawn as they go on: the steps of a process as a flowchart, who sends
    what to whom as a sequence diagram, dates and phases as a timeline,
    options as a table;
  - decisions, proposals, action items, blockers and open questions go in
    one **Decisions and actions** table, with who and when; a Decision is
    only what was agreed, and what was only put forward is a Proposal.
- With voices told apart (below), each point carries who said it.
- **What's on topic.** With a [brief for the board](#the-ai-assistant), the
  notes keep to what it says the meeting is about: what bears on it is noted,
  and talk that's plainly about something else (small talk, another project)
  is left out, unless someone asks the notes to take it down ("robot, note
  that…"). The agenda, the ideas to bring up and the review afterwards go by
  it too, and it's where to give names and abbreviations so they're written
  right. **Brief** on the sign at the top left opens it during a meeting
  (**Add a brief** when the board has none); a change counts from the notes'
  next turn. Without a brief, everything said is noted, as before.
- **An agenda first.** On a board with things on it, the assistant starts by
  suggesting an agenda: the things on the board most worth the meeting's
  time, by its own estimate of their priority (open questions, undecided or
  waiting items, work that's stuck, things due soon, risks, what has the most
  votes). When the board has an earlier meeting, the agenda starts with what
  it left unfinished (actions, blockers, open questions, proposals not yet
  agreed), marked "Left from last time". It goes on the board as an
  **Agenda** table, and shows at the top left while you meet; each item gets
  its tick once it's been talked about, or when you click it there.
- **Ideas to bring up.** Under the agenda is a second list: follow-ups worth
  raising at this meeting that nobody has raised yet. The assistant suggests
  some with the agenda (a follow-up to something on the board, a question
  nobody has answered) and adds more as the meeting goes: a question left
  hanging, an owner or a date nobody named, a risk that follows from what was
  agreed. Hover one for why.
  - An idea is ticked once it's been talked about, by the assistant or by
    clicking it. Click again to take the tick away.
  - It's a table on the board too, titled **Ideas to bring up**, with the
    columns Idea, Why and Raised. Add your own there, or change them.
  - **Ideas outlive the meeting.** When it ends, those that were raised go
    (they're in the notes), and the rest are kept in the meeting's frame,
    along the top. The next meeting on the board starts with them under its
    agenda, and when it ends the list moves to its frame. An idea stays, from
    meeting to meeting, until it's been raised; when none are left, so is no
    list.
  - The assistant only ever adds ideas and ticks them. It can't take one off
    the list or clear a tick, whatever it writes; a locked list it leaves
    alone altogether.
- **Talking to the robot.** Anyone can tell the notes what to do mid-meeting,
  by calling the assistant (robot, assistant, BrainCraft) or with a
  note-taking phrase: "robot, note that the budget is fifty thousand",
  "action item for Brian: book the venue", "strike that", "park this" (it
  goes under a **Parked** branch), "make that a timeline". It does it on the
  board without answering out loud.
- A sign at the top left shows it's listening and for how long. With voices
  told apart, it also has **People**: say how many are in the meeting and it
  never splits them into more voices than that.
- It sends what's said in longer stretches than Flowstate (at a pause of a
  couple of seconds, or every half minute), so each turn has enough to make
  sense of.
- It keeps the sound that comes out of the computer's speakers (the others
  on a call), where talking to the assistant takes it away as an echo.
- **Hearing the call too.** On a call, **Hear the call too** on the sign at
  the top left takes the call's own sound as well as the room, from one of:
  - **a share** (Chrome and Edge): the call's tab with **Also share tab
    audio** ticked, or your whole screen with **Share system audio** ticked;
  - **an input that carries the computer's sound** (every browser, Firefox
    too): an audio interface's loopback, Windows' Stereo Mix, or a virtual
    cable. Those that look like one are listed first. It suits a call in its
    own app, and asks nothing each time.

  The last one used is offered first next time. The microphone then keeps to
  your own voice: other voices and noise reduced where the browser or
  computer can (voice isolation; on a Mac, the Voice Isolation mic mode, and
  Voice Focus on Windows computers that have it, do this for every app), and
  the call taken back out of it (echo removal, next). What the microphone
  hears is put down as yours, by your name, and only the call's voices are
  told apart. Stopping the share, or unplugging the input, goes back to the
  microphone alone.

  You and the call are two people from the first line, whether or not the
  server tells voices apart. Where it doesn't, everyone at the other end is
  one voice, **The call**, until it has a name: click it in the **Voices**
  strip, or just say who you're talking to ("robot, the other person is
  Sam") and the notes name it.

  Either one can be turned off on its own in that menu, once the call is
  heard (with the server's speech to text): **Your microphone**, to say
  something that isn't for the notes while the call goes on being written
  down, or **The call**, to keep only what you say. The sign shows which is
  off, and Space still mutes both at once. With the call off, echo removal
  goes on taking its sound out of your microphone.

  The same menu says how it's going: how many lines were heard from you and
  from the call, and how many were left out as the call in your microphone
  or as the same line over and over. If nothing has been heard from the call
  after a while, or nothing from you while the call's lines keep being taken
  out of your microphone, it says so, with what to try, and the sign shows
  **check**.

  When more than one voice is coming through your microphone and the call
  isn't heard, the sign suggests hearing the call too. It asks once: **Not on
  a call**, or opening the menu, puts it away for good in that browser.

  Where the browser isn't allowed to record the screen (on a Mac that is set
  app by app, and an administrator can lock it for the browser alone), share
  the call's tab rather than the screen: join the call in a browser tab, and
  pick that tab with **Also share tab audio** ticked. A tab is shared from
  inside the browser, so it shouldn't need that permission.
- **Echo removal.** On speakers, the call also reaches your microphone, and
  would be written down a second time as yours. Echo removal takes it back
  out. It's a tick box at the foot of the **Hear the call too** menu (and,
  once the call is heard, under **Hearing the call from…**). It's on unless
  you turn it off, and the browser remembers your choice. It needs the
  call's own sound to compare with, so it does nothing until the call is
  heard too.
  - The browser cancels the echo of what the browser itself plays (a call in
    one of its tabs). It knows nothing of a call in its own app.
  - With the server's speech to text, BrainCraft takes the rest out itself
    before anything is sent: each phrase from the microphone is compared with
    what the call was playing just then. A phrase that was only the call is
    dropped (it's heard from the call), and where the call ran under your
    voice it's taken away and your words kept. Nothing is taken out until the
    call has plainly been found in the microphone, which keeps your own voice
    from being mistaken for it. So speakers are fine, without headphones.
  - With the browser's own recognition (Chrome), the microphone and the call
    are heard as one, and only the browser's echo cancelling applies.
  - Off, your microphone is heard as it is: the browser isn't asked to cancel
    echo, and nothing is taken out here. On speakers, what the call says is
    then written down again as yours. Turn it off if your own words go
    missing, or when something else already takes the call out of your
    microphone. It can be switched during a meeting.
  - Whatever gets past that is caught by its words. A line from your
    microphone that says what the call was saying at that moment (all of a
    short one, most of a longer one) was the call: it's left out, or taken
    back if it was written down first. Saying the same thing back a few
    seconds later is yours, and so is anything you say over the call. And a
    microphone phrase with the call in it that speech to text couldn't make
    out is left out rather than written as "[unclear: …]".

  Headphones are still surest: then nothing from the call reaches the
  microphone at all.
- **The view stays still.** What the notes add glows briefly where it is
  (a still outline instead, when the computer is set to reduce motion); the
  board only moves by itself when none of the notes are in view yet.
- **Your changes stay yours.** The notes never change what was on the board
  before the meeting, anything locked, or anything someone in the meeting
  changed by hand: they build on it instead, and say so. Every change the
  assistant makes is in its **History**, to take back, and Ctrl Z undoes it.
- **Esc** (or **End meeting**) ends it, and asks what the meeting should
  leave on the board, each ticked at first (it remembers your choice):
  - **Idea collage:** the ideas placed as they fit best, as flowcharts,
    sequence diagrams and timelines;
  - **Kanban:** an **Actions** board with a card for each action item, saying
    who, with its due date when one was said;
  - **Notes:** an overview of what the meeting came to, the decisions and
    actions table, and a mind map of the ideas;
  - **Speaker timeline:** a row for each person, their ideas in the order
    they were said, coloured by topic, with a key to the colours.

  Meanwhile what was still being said goes in. Then everything the meeting
  made goes into one frame with the transcript, and MeetingNotes closes: you
  can carry on. Pressing Esc again (**Leave now**) skips the question and
  keeps everything.
- **The review.** Once the frame is made, the assistant reads the whole
  transcript again, in the background (the frame's **Review** button says
  **Reviewing…** meanwhile), and writes the meeting down once: who really
  spoke; the points people made (with when each was first raised, whose it
  is, what it's about and how much it matters), put together from what was
  said about them rather than a line for each remark; the meeting's **notes**,
  which say subject by subject how things stood when it ended (what was
  decided and why, each side's position where people disagreed, what's still
  open and what it waits on, with anything overturned along the way only as
  part of what replaced it); and what the meeting came to. The notes taken
  while the meeting went on are a working copy: these are the ones kept.
  They cover the whole meeting, its last third as carefully as its first,
  grouped under the few big subjects it was about: there's no fixed number
  of them, but something with only a note or two goes under the subject it's
  nearest to rather than being one of its own. Every view in the frame is made
  from that one record, so they agree:
  - **Overview:** a note that opens with a **summary**, a few sentences
    making sense of the whole meeting for someone who wasn't there (what it
    set out to settle, where it got to and why, what's still disputed or
    open), then the key updates, what was decided, what was proposed but not
    agreed, each action with its owner ("owner not agreed" when nobody took
    it) and due date, blockers and open questions;
  - the **Decisions and actions** table and the **Actions** board, from the
    same outcomes;
  - the **mind map**, made from those notes (it replaces the one made as
    the meeting went), grouped by concept and topic, and as deep as the
    meeting went into each: a matter gone into at length is divided into its
    parts and theirs, down to seven levels, and one that was only touched on
    is a branch with a note or two. A fact or figure hangs from the note it
    rests on. A note is a sentence or two, so it's laid out wider than an
    idea (a line of about sixty-five letters), with who said it on its
    corner. A small map reads left to right like an outline; one of more
    than forty notes spreads to both sides of its middle (fold a branch with
    its − button, or /);
  - the **speaker timeline**, made from the points people made: who raised
    what, and when, including what was later overturned.

  The frame is named for what the meeting was about and laid out: the
  overview, transcript, decisions and actions along the top, then the
  timeline, the mind map, and everything else the meeting made. Anything you
  changed by hand or locked (during the meeting or since) is left as it is,
  and the status says which views were kept. **Review again** on the frame
  does it all again, updating the same objects rather than adding copies
  (a meeting reviewed before summaries gets its summary this way).

  Reviewing again leaves everything where you've put it since. Each view is
  made again from the corner it had; one that comes out bigger moves what lay
  under it down, or what lay beside it along, just far enough to be clear of
  it, and the frame grows to hold it. A view made for the first time goes
  under what was there. What's locked doesn't move, and nor does anything you
  had already laid over a view.

  The review is one question, read once and waited for, so it's worth the
  most capable model you have even when the notes during the meeting run on a
  fast one. When the server offers more than one choice, the assistant's
  settings have **Review meetings with**: pick another of the server's models
  or agents there, and only reviews go to it. A review gets all the room the
  model's server has, and one that still runs out is carried on from where it
  stopped, rather than losing the end of the meeting; if it can't finish, the
  status says so (see [models that think before they
  answer](#models-that-think-before-they-answer)).

  A review takes a minute or several, and you'll have looked away by the time
  it ends, so how it ended stays at the bottom of the board until you close
  it. When it worked, that says what it made ("Reviewed “Q3 launch”: the
  overview, the mind map and the speaker timeline are made from it now; left
  the Actions board as you changed it"). When it didn't, it says why: what
  the model's server said went wrong, or, after asking a second time, what
  the model wrote instead of a review (how much, and how it began). Nothing
  on the board changes in that case; **Review** on the frame asks again, and
  the review that works lays the frame out as the first would have, still
  leaving alone what you changed by hand during the meeting.

  The review is built to come out usable on a smaller model too:

  - The form it's asked for shows the shape of each line with slots
    (`<who>`, `<subject> > <topic>`) and nothing that could pass for
    something said. A form with a made-up idea and note in it had a smaller
    model write those down as the meeting's own; any line that comes back
    with a slot still in it is taken out.
  - A line whose dividers were mixed up (`3:40 | Jo > Models > 1 | …`) is
    read by its shape. An outcome that only says there was none ("No
    blockers were raised") is left out.
  - A review that leaves most of a long meeting out (fewer than one idea or
    note for every four minutes, or nothing from half of it) isn't the end
    of it: the meeting is gone through again in parts of about ten minutes,
    each told the subjects named so far, and their ideas and notes go with
    the first review's title, outcomes and summary. The message at the end
    says so ("Gone through in 6 parts, because the model's first answer left
    most of the meeting out"), and says when the model still wrote little.
    A meeting under a quarter of an hour is never done this way.
  - A meeting whose whole transcript is more than the model can read at
    once (its server says so) is gone through in the same ten-minute parts
    from the start, each giving its outcomes as well. The title and the
    summary are then written from what the parts came to, which is far
    shorter than what was said. The message says "Gone through in 40 parts,
    because the meeting is more than the model can read at once".
  - **The mind map of a long meeting is written on its own.** One answer
    about hours of talk holds a few notes for each subject whatever was
    said, and a map made from those is the same small shape for an
    afternoon's training as for a short call. So a meeting with half an hour
    of talk or more (and a shorter one whose review wrote fewer notes than
    one for every three minutes) is gone through again in ten-minute parts
    for its notes alone: a note for each
    thing worth knowing, each on a branch as deep as the talk went. Every
    part is told the main matters so far, so the parts build one map (told
    every branch, a smaller model files what's new under whichever it saw
    most of). When that leaves more than nine branches around the middle,
    one more answer puts them under a few main matters, and the branches of
    a note or two that it passes over go together under **Also covered**.
    The form's own words written down as a name ("Main matter > Wikis") are
    left out. Who said what, the outcomes and the
    summary stay as the review had them. The message says "Its mind map was
    written a part of the meeting at a time (30 parts)", and says when the
    model still wrote few notes.
  - **Notes taken as the meeting went on aren't thrown away for a smaller
    map.** When they hold more than three times what the review wrote (and
    at least sixty ideas), they stay, and the review's map goes beside them.
- **Detail.** The frame has a menu for each: **Map** and **Timeline** show
  the mind map and the speaker timeline at **Important** (only what matters
  most), **Normal** or **Verbose** (everything, with the facts and figures).
  The map starts with everything, unless that is more than 500 notes: then
  it opens a level down (the message says so), and the Map menu shows the
  rest. A long meeting's timeline starts at Important. The transcript always keeps every word.
- **Where an idea came from.** Each idea in the mind map and timeline says
  who said it, when, and their words (in its description, Alt C); select it
  and **▶ From 4:05** plays the meeting back from that moment.
- **The transcript** is always kept, as a note in the frame: what people
  said and nothing else, every line with when and who said it, in its
  comments (Alt C). Lines cut at a pause mid-sentence are joined back up.
  Words speech to text wasn't sure of are marked "[unclear: …]". What the
  assistant did along the way is kept apart, in the meeting's record.
- What was on the board before stays as it was, outside the frame. Several
  meetings on one board each get a frame of their own.
- **Space** mutes, as in Flowstate.

**From a recording.** **From a recording…** in the panel (or Ctrl K →
MeetingNotes from a recording) takes the notes from a meeting that's already
happened: choose its audio or video (mp3, m4a, wav, webm, mp4…). The browser
reads its sound and cuts it into phrases at the pauses; each goes to the
server's speech to text like a phrase heard through the microphone, voices and
all, only as fast as the notes keep up. The sign shows how far through it is;
Space pauses. When it's all been read, you're asked what to keep, as at the
end of a meeting. It needs the server's speech to text. A phrase whose answer
doesn't come is asked for again (twice more, a little longer apart each
time), and the server tries a dropped connection to speech to text once more
itself, so one hiccup doesn't end the reading of a long recording.

A recording of more than twenty minutes is read a stretch at a time, so its
length doesn't matter: a browser decodes a sound file whole, and a few hours
of sound is more than a tab is given (the file then "can't be read", or the
tab closes). The app finds the sound's frames in the file itself (m4a, mp4
and mov with AAC sound, mp3, wav), hands the browser five minutes of them at
a time, each with a few frames before it that are then dropped so the join
can't be heard, and keeps only the stretches it's working on. Only the sound
is read from a video, never the picture. It looks through the whole recording
once before it starts, to learn how loud speech is in it (the sign says
"Reading… 40%"; a few seconds for each hour), then hears it from the start. A
shorter recording, or one in another kind of file (webm, ogg, flac), is
decoded whole as before; a long one of those says it's too long, and to save
it as an m4a, mp3 or wav.

**Carrying a meeting on.** A meeting that ended can go on, the next day or
after a break: select its frame and press **Continue** (or Ctrl K → Continue
this meeting). MeetingNotes starts again as the same meeting:

- The sign says **MeetingNotes, carried on**, and its clock goes on from
  where the meeting stopped, so every new line's time follows the earlier
  ones.
- The notes go on in the frame: in its mind map and its decisions table, with
  anything new drawn beside them. The overview, speaker timeline, Actions
  board and transcript are left as they are until the end, when they're made
  again from the whole meeting.
- Anything in the frame you changed by hand since the meeting ended stays
  yours, as in any meeting.
- There's no second agenda. The ideas to bring up go on as ever.
- When it ends, what was said is added to the same transcript and the same
  record, what the notes made is brought into the same frame (which grows to
  hold it), and the whole meeting is reviewed again, so the overview,
  decisions, actions, mind map and timeline cover both parts.
- Played back, it runs through both, with "The meeting carried on" where it
  did.

A meeting whose review is still running can be carried on once that's done.

**Watching it again.** A meeting's frame keeps its record: select the frame
and press **▶ Replay** (or Ctrl K → Replay this meeting). The board
goes back to how it was when the meeting started and grows again turn by turn,
with what was said appearing at the bottom as it was said and what the
assistant noted at the top. Play and pause (Space), drag to any moment, and
speed it up (8× at first, up to 32×); Esc closes it. The record is kept as a
file with the board (in its files), so everyone with the board can watch it.

**Hearing it right.** Each phrase goes to speech to text with the names and
terms in use on the board (people's names, and words written as names of
things, such as product names and acronyms) and what was said just before,
so names and terms come out spelled as you write them. A pause of about a
second ends a phrase in a meeting (a breath mid-sentence doesn't), and what
speech to text makes up over silence ("Thanks for watching!") is left out.

The terms help a good deal, though not every time, and they go last, nearest
the speech, where they help most: one sentence with "Kubernetes" in it, cut
36 slightly different ways, came back spelled right 29 times with the term
given last, about half the time with it given first, and 2 times in 24 with
no terms at all. Words shown while they're still being said get the terms
too.

Speech to text also writes the way what it's given is written. Now and then
a stretch comes back as a run of words in small letters with no stops, and
handed on as "what was said just before" it would be copied for the rest of
the meeting (tried on one phrase: given such a run it answered in one, given
nothing it wrote the phrase properly). So what was said before is left out
of what the next phrase is given whenever it reads like that; the terms
still go.

**Hearing it once.** Given a noise, a breath, or what's left of a call in the
microphone, speech to text doesn't say nothing: it says the last line again,
or one of the board's terms, or one phrase over and over, or a stock line. So:

- a phrase said over and over in one answer is written once;
- an answer that only says what it was given (the line said just before, or
  one of the terms) is heard a second time with nothing given. Clear speech
  comes out the same both times, and stands, spelled as the board writes it.
  When the second hearing is nothing, or a stock line ("Thank you.", "We'll
  be right back."), there was nothing to hear. Anything else is what was
  said;
- a short answer speech to text wasn't sure of is heard a second time the
  same way: the same again and it stands; a stock line or nothing and it's
  dropped; something else and it's kept as "[unclear: …]";
- a stock line on its own is believed only when speech to text was sure of
  it;
- the same line a third time running, from the same place, is left out.

How sure it was comes from the endpoint, where it says (`verbose_json`). Tried
against Whisper with a room's noise and a call too faint to make out, each
told the line before: it said that line again, or "WMS." (a term), "You",
"Thank you." and "We'll be right back.", and never signalled silence. All of
them now come back as nothing, while the same line really said again is kept.

A speech-to-text server that leaves out the stretches with nobody speaking
before it listens (voice activity detection) spares most of this: it has
nothing to make words up over.

### Guided

**Guided** (**Guide me** in the panel, **Or be asked questions** on a blank
board, or Ctrl K → Guided) is Flowstate turned round: the assistant asks the
questions. It starts with one (on an empty board, what you'd like to think
through), shows the question it's asking large at the top, and as you answer:

- puts what you said on the board, as when you talk to it;
- maps the questions worth answering next as ideas ending in "?", marked
  *undecided*, under what they're about; once you've answered one, it's
  marked *done* with your answer under it;
- asks about what's missing, unclear, risky or taken for granted: who it's
  for, what happens if…, how you'll know it worked, what comes first.

Ask it for something instead and it does it, then carries on asking. Esc (or
**Stop**) leaves.

### Who said what, in a meeting

With a speaker-recognition model on the server, BrainCraft tells voices apart
while you talk, so in a meeting the assistant knows who said what and puts
each person's ideas down as theirs.

- Each phrase is matched to the voices heard so far in that conversation:
  Voice 1, Voice 2 and so on, in the order people first speak. A new voice
  counts once it's been heard twice, so a cough or two people at once don't
  make one; until then the phrase is "not sure who".
- Once a new voice counts, what they said first is theirs too: the
  transcript has it under their name, and the assistant is told whose it was
  ("“That works for me” was said by Voice 2"), so a point noted from
  someone's first words gets their name. When a second voice is first
  heard, the assistant is told whose the lines before it were, each new
  speaker's first words included.
- Voices that turn out to sound alike are put together, keeping the earlier
  number (and any name either was given), and the assistant is told.
- Once a second voice is heard, a **Voices** strip appears (in Flowstate,
  above the words at the bottom; in the panel, in the talking bar). Click a
  voice to name it ("Sam"). The assistant hears the name, uses it from then on,
  and changes the voice to the name on what it already made.
- **One person heard as two voices.** Click either voice: beside the name
  box are the other voices, under **or the same person as**. Pick one, and
  the voice you clicked is that person: everything it said is theirs, on the
  board and in the transcript, and from then on the server takes what it
  hears in either sound as them (it keeps both sounds, so they aren't split
  again the next time they speak from across the room or on another
  microphone). The one you pick keeps its name; without one it takes the
  other's. Typing a name another voice already has does the same.
- **A voice with a name is remembered.** The server keeps what it sounds like
  under that name, and from then on knows that voice in every meeting, named
  from the start: the voice is who someone is. It learns them better each
  time they're heard. Naming a voice again with another name takes back what
  was taught to the old one. The assistant's settings list the voices the
  server knows, each with **Forget**.
- **A few seconds of each voice are kept to listen to.** For every voice
  that counts in a meeting, the server keeps one short sample (up to six
  seconds: its clearest stretch), so a name can be put to it afterwards by
  ear. A voice nobody named ("Voice 4", or a name the assistant worked out
  that the server didn't take for the person it remembers) waits 30 days
  from when it was last heard, with its sample, to be named.
- The assistant gets each line with who said it ("[Sam] let's move it to
  May"), and puts the person on the idea, shown as the people an idea is
  assigned to. It goes by who said the line.
- **Worked out from what's said.** When the conversation makes it clear who a
  voice is (someone says "thanks, Sam" and Voice 2 answers, or someone
  introduces themselves), the assistant names that voice. At the end, the
  review reads the whole transcript and names voices and lines it can tell
  from what's around them, everywhere in the meeting. Only a name is taken
  for one, and only one that was heard: said by someone in the meeting, or
  someone's already. Where a model writes that it isn't sure in the name's
  place ("Not confirmed", "Sam? No, leaving as is"), or gives a name nobody
  said, nothing is renamed, and a voice it names twice keeps the first.
- **A name it works out is remembered too**, so the next meeting starts out
  knowing who's who and there's nothing to work out again. It's kept as a
  name nobody has checked:
  - In the Voices strip it has a dashed outline and a **?**. Click it and
    press Enter to say it's right, or type the right name.
  - It never replaces a name a person gave, or one the voice already had
    from an earlier meeting.
  - Where the name is already someone's remembered voice, it's only added to
    it when the two sound like one person, so a wrong guess can't spoil what
    the server knows of them.
  - If it was wrong and the voice turns up as that name in a later meeting,
    naming the voice by hand moves everything remembered under the wrong
    name to the right one.
  - **Remembered voices** marks these "worked out, not checked", with
    **It's right** to say so.
  - To remember only voices people name, set
    `BRAINCRAFT_SPEAKER_REMEMBER=named` on the server.
- **A board's voices: People.** **People** on a meeting's frame (or Ctrl K
  → People and voices in this meeting; with nothing selected, the board's
  latest meeting) lists every voice of that meeting, named or not:
  - Each has **▶** to hear how they sounded there, how many things they
    said with one of them quoted, and what the server knows: it knows the
    voice, it hasn't been named yet, or the name was worked out and not
    checked.
  - Renaming one changes the name on everything in the frame, in the
    transcript and in the meeting's record, and a voice the server remembers
    is known by the new name from then on.
  - **Naming a "Voice 4" here teaches the server too**: that voice is known
    by the name in every meeting after, as if it had been named while the
    meeting was going. When it sounds like someone remembered, **It's Sam**
    says so in one press; **It's right** confirms a worked-out name.
  - When one person was heard as two there, pick who they are under **Same
    person as** (or give one the other's name): everything either said is
    theirs, and the speaker timeline and mind map are made again with one
    of them, not two.
  - **Remembered voices…** underneath opens the full list showing only this
    meeting's voices; opened from Ctrl K on a board with meetings, it offers
    **Show only those** heard on the board.
  - Naming a waiting voice in **Remembered voices** puts the name on the
    open board's meeting too, when that's where it was heard. Named from
    another board (or from **Admin… → Voices**), the meeting still says
    "Voice 4": People then shows **named Sam since** beside it, with
    **It's Sam** to bring the notes up to date.
  - A sample is part of a meeting's sound, so only whoever ran the meeting
    (and admins) can play it or see the voices nobody named in it. A meeting
    recorded before samples were kept has none: its names can still be
    corrected, and naming a "Voice 4" there changes the board only.
- **Remembered voices** (Ctrl K → Remembered voices, or the assistant's
  settings, or the link under People; for admins it is also
  **Admin… → Voices**, beside **Meetings**, where how alike two voices must
  sound is set). A voice with a name is known in every
  meeting on the server, on every board, for everyone who uses it, so this
  is where one is put right after the meeting it came from:
  - Each voice says how often it's been heard, in how many meetings, and
    when last. **Meetings** lists them: when, whose meeting (with accounts),
    and whether the voice was named there, worked out there or known from
    before.
  - **▶** beside a voice plays its latest sample, and each meeting under
    **Meetings** has its own, so the one that sounds like somebody else is
    found by ear before it's taken back.
  - **Heard in meetings, not named yet** lists the voices waiting for a
    name, each with its sample, whose meeting it was, and who it sounds
    like. **Name…** remembers it (an existing name adds it to that person's
    voice, as one more of their meetings), **It's Sam** when it sounds like
    someone, and **Nobody** stops keeping a noise or a passer-by.
  - **Take back** removes what one meeting taught and keeps the rest. That's
    the cure when someone else was given a person's name in one meeting: the
    two sounds together are like neither, and the person stops being known.
    The meeting that sounds least like the rest is pointed out when it's too
    unlike them to be the same voice.
  - **Rename** corrects a name everywhere from the next thing said. A name
    another voice already has is never taken by a slip: you're asked whether
    to join the two.
  - **Same person as…** joins two voices into one. Voices that sound like
    one person under two names are pointed out, with **Join them** beside.
  - **Forget** makes someone a new voice again in the next meeting.
  - Whatever is forgotten, joined or taken back is kept for 30 days and can
    be put back as it was (**Undo** straight away, or **Put back** in the
    list underneath). A name someone else has by then isn't taken from
    them: the voice comes back as "Sam (put back)".
  - **What's changed lately** says what was done, and by whom on a server
    with accounts.
  - **Save a copy** and **Bring in a copy** (admins, on a server with
    accounts) keep the voices as a file, or take them to another server that
    uses the same speaker model. Bringing one in adds the voices the server
    doesn't know and leaves the rest alone. The file holds what people sound
    like, so treat it as you would any record of a person. Only admins
    delete from the 30-day list for good.
  - A meeting still going keeps up: a voice renamed here is that name in
    it, and one forgotten here isn't remembered again just because the
    meeting goes on hearing it.
  - Samples are files beside the voices file (`voice-samples/` in the data
    folder), deleted with what they belong to: when a voice is deleted for
    good, when the 30 days run out, or when a better sample of the same
    meeting replaces one. A saved copy of the voices doesn't carry them.
    `BRAINCRAFT_SPEAKER_SAMPLES=off` keeps none.
- Talking on your own, nothing changes: one voice is just you.
- It needs to hear everyone: a laptop in a meeting room, or a call on the
  computer's speakers. With headphones on a call, use **Hear the call too**,
  so the call's voices are heard as well as yours.
- In MeetingNotes, setting **People** keeps it to that many voices, the
  surest way to stop one person turning into two.
- Short phrases ("yeah, and the budget") are the hardest to place: one under
  about a second never starts a new voice, and goes to the nearest one already
  heard. Two people talking over each other land on whoever's louder.

**Turning it on (server):** the model runs inside the BrainCraft server, on
the processor, through the sherpa-onnx library; there's nothing else to run.

1. `npm install` installs the library (`sherpa-onnx-node`, an optional
   dependency, with ready-built files for Windows, Linux and macOS).
2. Download a speaker-recognition model from the sherpa-onnx project's GitHub
   releases (the "speaker-recongition-models" release; its spelling), for
   example `wespeaker_en_voxceleb_resnet34_LM.onnx` (about 26 MB).
3. Set `BRAINCRAFT_SPEAKER_MODEL` to that file and restart. The log says if it
   couldn't be loaded; `/api/health` says `"voices": true` when it's on.

It works alongside speech to text (`BRAINCRAFT_TRANSCRIBE_URL`), which it needs.
`BRAINCRAFT_SPEAKER_THRESHOLD` (default 0.72) is how alike a phrase must be
to a voice to count as it: raise it if different people are taken for one,
lower it if one person keeps turning into several. A speaker model rates
everyone fairly alike: with the model above, two different people's phrases
score about 0.5 and two of the same person's about 0.78, through a call's
sound too, so the default sits between. A different model may need its own
setting. (Until it was measured, the default was 0.35, and almost everyone
was heard as one person; if you set it low then, leave it unset now.)

With accounts, admins can change this in the app instead: **Admin →
Meetings** has a slider for each of how alike a phrase must be to be
someone's, how alike two voices must grow to be put together as one person
(default 0.87), and how alike a voice must be to someone remembered from an
earlier meeting to be given their name (default 0.9). They apply from the
next phrase, are kept across restarts, go in the activity log, and **Use the
server's own** goes back to the environment's or built-in values.

**Where remembered voices are kept.** `voices.json` in the server's data
folder holds every remembered voice (what it sounds like, meeting by
meeting), what's been forgotten in the last 30 days, and the latest changes.
The server looks after it so that a bad day doesn't lose anyone:

- It's written whole to a second file and swapped in, so a crash mid-write
  leaves the old one.
- Once a day, before writing, the file as it was is copied to
  `voices.backup.json` beside it.
- A file it can't read is never written over. It's set aside as
  `voices.unreadable-<when>.json`, the log says so, and voices are
  remembered afresh until you put it right (the backup is the place to look).
- The file says which speaker model made it. Voiceprints from one model mean
  nothing to another, so after `BRAINCRAFT_SPEAKER_MODEL` changes the old
  file is set aside under the old model's name, and picked up again if you
  go back to that model.
- A file from before meetings were kept apart is read as it is (each voice's
  history becomes one "earlier meetings"), and a copy of it stays as
  `voices.before-meetings.json`.

**Fitted to each meeting's sound.** Those numbers are for ordinary sound, a
voice close to its own microphone. People heard through one microphone, one
room or one call's mix all sound more alike to the model, because they share
the sound they came through: in an hour's panel streamed as a single mix, six
different people scored 0.60 to 0.87 against each other, most of them above
the defaults, and nearly the whole hour was heard as one voice. What holds
steady is the proportion: how unlike two people are, against how unlike one
voice is from itself. So in each meeting the server measures the second (the
first three seconds of a phrase against its last three, for phrases long
enough to have both) and moves the first two settings by it. In that panel a
voice was about 0.78 alike to itself, the settings came to 0.87 and 0.93,
and the same recording came out as the host and three of the guests apart,
with nothing of one person given to another. It needs nothing set:

- A meeting starts strict, or where the last meeting ended up, and goes by
  its own sound from its third long phrase. Strict first, because two people
  heard as one can't be taken apart again, while one person heard as two is
  put together when the voices grow alike (or by hand, below).
- The sliders still do what they say: raising one makes that meeting's bar
  higher too. Admin → Meetings shows what they came to in the last meeting.
  If you raised them to get round the problem above, put them back to the
  server's own.
- `BRAINCRAFT_SPEAKER_FIT=off` turns the fitting off, and the settings are
  then used as they are.

What it can't do: someone who speaks once, however long, isn't a voice until
they're heard again (their first phrase is then given to them); and talk over
other sound (a video being played, music) sounds like someone else to the
model, so it may come out as a voice of its own.

### Building things properly

Spoken turns change the board straight away, so what the assistant makes has
to be right the first time. It builds with the same pieces you use by hand:

| To change | It uses | So that |
| --- | --- | --- |
| A mind map | `createMindMap` (even with just the topic), then `addIdeas` under the idea you name, `moveIdea`, or `setMindMap` to reorganise the whole map | Every idea is its own node, hanging off its parent, coloured by branch and laid out automatically |
| A flowchart | `createFlowchart`, then `addSteps` after a step (one call per branch of a decision, labelled Yes / No), or `setFlowchart` to restructure | Steps are real flowchart shapes, sized for their words and joined in order |
| A Kanban board, table or timeline | `setKanban`, `setTable`, `setTimeline` with the new content | Cards, rows and entries already there keep their dates, colours and links |

It sees what's in each Kanban board, table and timeline as it reads the
board, so it can change one in the same turn.

**Checks before anything is applied.** A change that would make a mess goes
back to the assistant once, with a note on how to do it properly, before you
see it:

- lines drawn to or between mind-map ideas (ideas hang off their parent);
- several ideas crammed into one;
- a mind map or flowchart faked out of plain boxes and lines (loose boxes
  and lines on purpose are still possible);
- something dropped on top of what's already there.

It's sent back at most once per turn, so it can never get stuck: a second
attempt goes ahead as it is. This applies to typed requests too.

**Trying your own model on spoken turns.** `src/ai/spoken.eval.test.ts`
plays whole conversations through the assistant as Flowstate does: a mind
map built and renamed over six turns, a flowchart with a decision, and a
Kanban board whose card moves. It then checks the board for real structure,
no lines between ideas, one idea per node and nothing piled up. It prints
what was said and answered, and how often a change was sent back to tidy. It
uses the model for real, so it's skipped in `npm run check`. Run it against
a BrainCraft server whose agent command is the model to try:

```bash
# A scratch server whose agent is the model under test (here Claude Code's small model)
PORT=4193 BRAINCRAFT_DATA=./scratch-data BRAINCRAFT_AI_AGENTS=off \
BRAINCRAFT_AI_COMMAND='claude -p --tools "" --no-session-persistence --model haiku' node dist/braincraft-server.mjs
# Then, in another terminal
BRAINCRAFT_EVAL_SERVER=http://localhost:4193 BRAINCRAFT_EVAL_AGENT=custom npx vitest run src/ai/spoken.eval.test.ts --silent=false
```

To try a model on an OpenAI-compatible server, point
`BRAINCRAFT_AI_COMMAND` at a small script that sends the prompt it's given
(on standard input) to that server and prints the answer.

`src/ai/brief.eval.test.ts` runs the same way and tries a board's brief: a
short meeting in which people also talk about two things the brief says
aren't for the notes, once with the brief and once without. With it, those
should be nowhere in the notes; without it, they should be there.

**Which browser.** Firefox has no speech recognition of its own (only behind
a setting), so for it, and for the best results everywhere, the BrainCraft
server turns speech into words with a speech-to-text model: set
`BRAINCRAFT_TRANSCRIBE_URL` to any OpenAI-compatible transcription endpoint,
such as Whisper served by vLLM. The app then cuts what you say into phrases at
your pauses and sends each as 16 kHz WAV (what Whisper listens at, and a
format every transcription server reads), the same in Firefox, Chrome, Edge
and Safari. Phrases are transcribed side by side and heard in order, and a
turn waits for a phrase that's still being heard. Without it, Chrome, Edge
and Safari use their own recognition (which may send audio to the browser
maker), and Firefox can't talk.

**Words as you speak.** With `BRAINCRAFT_TRANSCRIBE_PREVIEW=1`, the phrase
you're saying is also transcribed about once a second, so your words appear
while you talk, as they do with a browser's own recognition. That's several
times the transcription work, so turn it on when you run the speech-to-text
server yourself, not with a service that charges by the minute.

**Where to run it.** Whisper is small and turns a phrase into words in a
fraction of a second. Running it close to BrainCraft keeps the audio there
and the delay lowest.

```bash
# Whisper on vLLM
vllm serve openai/whisper-large-v3-turbo --port 8001
BRAINCRAFT_TRANSCRIBE_URL=http://localhost:8001/v1 BRAINCRAFT_TRANSCRIBE_MODEL=openai/whisper-large-v3-turbo BRAINCRAFT_TRANSCRIBE_PREVIEW=1 node dist/braincraft-server.mjs
```

| Variable | Meaning |
| --- | --- |
| `BRAINCRAFT_TRANSCRIBE_URL` | An OpenAI-compatible server's address ending in `/v1`, with `/audio/transcriptions` (vLLM with a Whisper model, or a hosted one). |
| `BRAINCRAFT_TRANSCRIBE_MODEL` | Optional. The model to ask (default `whisper-1`). |
| `BRAINCRAFT_TRANSCRIBE_KEY` | Optional. The key that server needs. |
| `BRAINCRAFT_TRANSCRIBE_PREVIEW` | Optional. `1` shows your words while you speak, by transcribing the phrase so far about once a second. |

Who may use it is decided like the rest of the assistant (the AI password, or
signed in with "Use the AI"), with a higher hourly limit since every phrase is
one request (higher still with previews).

## Connecting it

Open the panel's settings (the gear icon). There are three ways:

1. **Through your BrainCraft server.** If its owner set up AI (see below), the
   assistant just works for everyone using it, and no key reaches anyone's
   browser. The **Model** list shows what the server offers: Claude models,
   the models on its model server, and its command-line agent. If the server
   has an AI password, enter it once.
2. **With your own Anthropic API key.** Paste a key from
   [console.anthropic.com](https://console.anthropic.com/settings/keys). It is
   stored only in this browser (local storage) and sent only to Anthropic.
   Anyone with access to this browser profile can read it, so don't do this
   on a shared computer.
3. **With your own model server.** Any server with an OpenAI-compatible API,
   reached straight from your browser: enter its address ending in `/v1`
   (for vLLM on this computer, `http://localhost:8000/v1`), a key if it needs
   one, and the model (**Find models** asks the server). The server has to
   allow BrainCraft's address: start vLLM with
   `--allowed-origins '["https://automayt.github.io"]'` (or your BrainCraft
   server's address).

### Where the settings are kept

Settings are saved as you change them. On a server with accounts they're
kept **with your account** as well as in the browser, so they're the same in
another browser, and when the server is reached at another address (a
browser keeps its own settings for each address, so moving a server from
`http` to `https`, or to another name or port, used to start them again from
nothing). Whichever was changed last is the one used. **Keys and passwords
are never kept with the account**: your Anthropic key, your model server's
key and the server's AI password stay in the browser they were typed in, and
are typed again in a new one.

A choice of the server's that it isn't offering right now is kept too. When
the server's AI is switched off or set up wrongly, or the model you chose is
missing from its model server, the settings say so (with **Check again**)
rather than showing an empty setup, and nothing is changed. If the server
offers something else meanwhile, that answers, the panel says which choice of
yours is missing, and yours is used again by itself when it's back.

### Models that think before they answer

A model served with its thinking on spends part of each answer thinking, and
that counts against the answer's limit. Two things keep it from ending up
with nothing:

- **A meeting's review gets all the room the model server has.** Other turns
  are held to about 8,000 tokens (which stops a model that's lost its way);
  the review is sent with no limit, so the server allows whatever is left of
  the model's context after the transcript.
- **A model that wrote nothing is asked once more with its thinking off**
  (`chat_template_kwargs: {"enable_thinking": false}`, which vLLM passes to
  the model's chat template; Qwen3 and others go by it). This is for any
  turn, not only the review. A server that doesn't take that setting leaves
  the first reply standing, and the status says the model used all its room
  thinking. The same is done for a model that thought, stopped of its own
  accord and wrote nothing.

A model server that fails part way through says so inside an answer it has
already started (`data: {"error": …}`), with the request itself marked as
having worked. That is reported as the failure it is, in the server's own
words, rather than read as a model with nothing to say; so is an answer
closed before anything came.

If the review still can't finish, the model's context is too short for the
meeting: serve it with a longer one, or turn its thinking off or limit it on
the model server (for vLLM, `--default-chat-template-kwargs
'{"enable_thinking": false}'`). Thinking is read from the server's
`reasoning` (or `reasoning_content`) and from `<think>…</think>` in the
words, and is never shown or kept as part of an answer.

### Models without tool calling

The assistant reads and changes the board through tools. vLLM serves tool
calls when started with `--enable-auto-tool-choice --tool-call-parser <parser>`
(the parser that suits the model, e.g. `hermes` for Qwen):

```sh
vllm serve Qwen/Qwen3-32B --enable-auto-tool-choice --tool-call-parser hermes --allowed-origins '["*"]'
```

For a model served without tool calling, tick **Describe the tools in the
text** (or set `BRAINCRAFT_AI_TEXT_TOOLS=1` on the BrainCraft server): the
tools are explained in the prompt, and the model asks for one by writing a
small `tool` block, which BrainCraft runs and answers. Command-line agents
always work this way. Pictures (sketch to board) need a model that can see
them; agents don't get them.

### Models

| Model | Good for |
| --- | --- |
| Claude Opus 5.5 (default) | The best results: restructuring boards, building flowcharts and mind maps. |
| Claude Sonnet 5.5 | Faster and cheaper; fine for most questions and smaller changes. |
| Claude Haiku 5.5 | Quick answers and summaries at the lowest cost. |

On Opus and Sonnet, requests use Anthropic's server-side fallbacks: if a
request is declined for safety reasons, it is retried on a fallback model
instead of failing.

## Turning it on for a server

A BrainCraft server can offer any of these, alone or together; people pick in
the panel's Model list.

```sh
# Claude, paid from your Anthropic key
ANTHROPIC_API_KEY=sk-ant-... node dist/braincraft-server.mjs

# a vLLM (or other OpenAI-compatible) server
OPENAI_BASE_URL=http://localhost:8000/v1 node dist/braincraft-server.mjs

# Claude Code: nothing to set. If `claude` is installed where the server runs, the
# assistant offers "Claude Code (claude -p)", with whatever account it's signed in to
# (Codex too, if `codex` is installed). BRAINCRAFT_AI_AGENTS=off turns that off.
node dist/braincraft-server.mjs

# Claude Code with your own options, say another model
BRAINCRAFT_AI_COMMAND='claude -p --tools "" --no-session-persistence --model sonnet' node dist/braincraft-server.mjs

# Codex, with whatever model and account it's configured with (prompt read from standard input)
BRAINCRAFT_AI_COMMAND='codex exec --skip-git-repo-check --sandbox read-only -' node dist/braincraft-server.mjs
```

| Variable | Meaning |
| --- | --- |
| `ANTHROPIC_API_KEY` | Claude for everyone using the server, paid from this key. |
| `ANTHROPIC_BASE_URL` | Optional. An API gateway to send Claude requests through instead of `https://api.anthropic.com`. |
| `OPENAI_BASE_URL` | An OpenAI-compatible server (its address ending in `/v1`), such as vLLM. |
| `OPENAI_API_KEY` | Optional. The key that server needs. |
| `OPENAI_MODEL` | Optional. The model(s) to offer, comma-separated; without it, whatever the server lists at `/models`. |
| `BRAINCRAFT_AI_TEXT_TOOLS` | Optional. `1` when that model is served without tool calling (see above). |
| `BRAINCRAFT_AI_AGENTS` | Optional. Which installed agents to offer: unset finds Claude Code (`claude`) and Codex (`codex`) on the server's PATH; `claude`, `codex` or `claude,codex` only those; `off` none. |
| `BRAINCRAFT_AI_COMMAND` | A command-line agent of your own to run for each step, with your own options. |
| `BRAINCRAFT_AI_TIMEOUT` | Optional. How long one agent step may take, in seconds (default 300). |
| `BRAINCRAFT_AI_PASSWORD` | Optional. People must enter this password before using any of them. |

### A command-line agent

**Claude Code and Codex are found by themselves:** when `claude` or `codex`
is on the PATH of the computer the server runs on, the assistant's model list
offers **Claude Code (claude -p)** and **Codex (codex exec)**, run as
`claude -p --tools "" --no-session-persistence` and
`codex exec --skip-git-repo-check --sandbox read-only -`. With
`BRAINCRAFT_AI_COMMAND`, the server also offers a command of your own.

The server runs the chosen command for each step of
the conversation: the whole conversation goes to its standard input as text
(with the tools described in it), and whatever it prints is the answer. That
means:

- It uses the agent's own sign-in and settings: `claude -p` your Claude Code
  account and model (add `--model sonnet` to pick one), `codex exec` whatever
  `~/.codex/config.toml` says. No API key goes into BrainCraft.
- Each step starts the agent afresh, so it's slower than an API (a question
  that reads the board and proposes changes takes a few steps).
- **The agent runs on the server's machine, as the server's user.** Turn off
  its own tools where you can (`--tools ""` for Claude Code, a read-only
  sandbox for Codex). BrainCraft runs it in an empty scratch folder, two at a
  time at most, stops it after the timeout or 2 MB of output, and kills it if
  the person stops the request. Without `BRAINCRAFT_AI_PASSWORD` it only
  answers requests from the server's own machine; set a password to offer it
  to friends.

### Your own model in a full agent

An OpenAI-compatible server like vLLM only answers one request at a time;
BrainCraft's assistant runs the loop around it (asking it, running the board
tool it asks for, asking again), with board tools only. For your model inside
a full agent with its own tools, configure Codex to use it as its model
provider (a provider in `~/.codex/config.toml` with `base_url` set to your
vLLM server's `/v1` and `wire_api = "responses"`; Codex no longer takes
`"chat"`, and vLLM answers the Responses API in recent versions), then run
that Codex as the agent command above. That gives the same model an agent's
tools; it doesn't make its answers better, so for a meeting's review it's
the model that matters, not what runs it.

To compare what you have on the same meeting, `src/ai/review.eval.test.ts`
reviews a meeting that changes its mind halfway and prints what came back
(its header says how to point it at an agent or at a model server).

### What the server allows

The app calls `POST /api/ai/v1/messages` (Claude),
`POST /api/ai/openai/chat/completions` (the model server) or
`POST /api/ai/command` (the agent) on the server, which adds any key and
passes the reply back. To keep the keys from being used for anything else,
the server:

- forwards only the Messages API, and only for the three models above, or
  only chat completions with function tools and the models it offers;
- caps `max_tokens` at 32,000 and refuses server-side tools (web search and
  the like);
- with a password set, refuses requests without it; without one, allows
  each address 120 requests an hour.

### Cost and safety

- **Anyone who can open your server can spend your key** unless you set
  `BRAINCRAFT_AI_PASSWORD`. On the public internet, set one, and set a
  monthly spend limit for the key in the Anthropic Console.
- One question usually takes two to four requests (reading the board, then
  proposing or answering). Each request re-sends the conversation so far, but
  it's cached: repeated parts are billed at a tenth of the price or less. The
  message box footer shows the chat's tokens and how much came from cache.
- Claude reads the board as one short line per object. Boards over 250
  objects are summarised (the selection, frames, mind-map roots, widgets and
  what's on screen), and Claude reads other parts by area or searches, so a
  2,000-object board costs about 5k tokens to read rather than 80k.
- Boards are sent to the model you picked when you use the assistant, and
  only then: to Anthropic, to your model server, or to the agent (and on to
  whatever service it uses).
