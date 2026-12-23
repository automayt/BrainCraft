# Ideas

What to build next, roughly in order. Each idea says why it matters for a
small group of friends using BrainCraft together. Ticked ones are built.

## Wikis

A wiki is a board with `kind: 'wiki'` and pages instead of a canvas, so it
saves, versions, syncs and shares like any board. Built in phases:

- [x] **Phase 1: wiki spaces.** New wiki from Your boards; a page tree (drag
  or Alt+Shift+arrows to nest and reorder); Markdown with a live preview
  (headings with anchors, lists, checklists you can tick, tables, code,
  quotes, callouts, `{{children}}`, `{{toc}}`); `[[` links between pages and
  to boards, "new page" links, copyable page and heading links, "Linked
  from"; a trash; typing undoes as one step per burst; tab sync and live sync
  through the server.
- [x] **Phase 2: links everywhere.** Page links in canvas comments and
  descriptions (and wiki pages in the `[[` picker); web links to pages,
  headings and objects (`#open=KEY&page=…`) that open in a new or open tab
  and turn into named links when pasted into pages and comments; backlinks
  both ways; page cards on the canvas and a page preview panel; Ctrl+K over
  pages; `createPage`/`updatePage`/`movePage`/`deletePage` operations and
  `list_pages`/`read_page` tools for AI assistants and MCP.
- [ ] **Later for links:** an `@` picker in pages that finds objects on every
  board (today: Copy link to this object, then paste). (Invite links that open
  a page are built: Copy link in a live session.)
- [x] **Phase 3: embeds.** `![[Label]](board:KEY#ID)` shows a frame, mind map,
  flowchart, timeline or whole board inside a page, drawn by the real board
  renderer, with Open on board and Expand; tables, Kanban boards and database
  views as real tables; snapshots kept in the wiki for friends who don't have
  the board (every hidden brainstorm note blanked, big pictures left out,
  unused copies dropped); Copy embed on the canvas; a `/` menu with an embed
  picker; wiki templates (trip, move, party, club).
- [ ] **Later for embeds:** live embeds of boards in a live session that isn't
  open here (a background view-only connection), editing table and database
  embeds in place, and query blocks (open tasks across boards).
- [x] **Phase 4: robustness.** A line-by-line merge, so two friends typing on
  one page (or an AI change arriving after you typed) keep everyone's words;
  page history with diffs and putting one page back; "Since you were here"
  for pages; Ctrl+K search across wikis; Markdown files in and out (a page as
  .md, a whole wiki as a .zip of .md files, .md files dropped in as pages).
- [x] **Versions and macros.** Page versions kept in the wiki and shared
  live (saved on finishing writing, with a "what did you change?" note, on
  renames, restores and AI changes); history with changes against any
  version, the page then, who wrote each line, milestones and notes; Recent
  changes across the wiki; `page_history` and `read_page` with a version for
  AI assistants. Macros: page tree, open tasks you can tick, recent changes,
  another page shown in place, expandable sections, columns, status labels,
  countdowns and today's date.
- [ ] **Later for robustness:** the merge on the server too (today it happens
  in each browser as text arrives), history for page moves, and importing a
  .zip of Markdown back as a page tree.
### From the review (2026-10-18, versions and macros)

- [ ] **Put lines back from a diff:** a button on removed lines in Changes,
  Recent changes and What changed, since friends rarely want a whole old page,
  just the paragraph someone deleted.
- [ ] **Change a status by clicking it while reading:** pick a new label from
  a small menu, saved as a version with who did it.
- [ ] **"Changed since we agreed":** mark a version as the agreed plan and the
  page shows how many lines changed since, with the diff.
- [ ] **"Did you mean…?" for macro typos,** with a one-click fix in the red mark.
- [ ] **`{{decisions}}`:** collects lines starting "Decided:" from every page,
  with who and when from the versions.
- [ ] **`{{statuses}}`:** "4 booked · 2 waiting · 1 not booked" across the wiki.
- [ ] **"You last saw version 12"** in page history, and comparing with it.
- [ ] **Quick-note chips beside Done on phones** ("dates", "typo", "ideas").
- [ ] **A page picker for Show another page,** and next/previous change buttons
  in What changed.
- [ ] **Filters in Recent changes** ("others' changes only", "this page and
  below"), each row opening that version in the page's history.
- [ ] **Who wrote each task in `{{tasks}}`,** and `{{tasks @me}}`.
- [ ] **A drop zone overlay** ("Drop .md files to add pages") while dragging
  files over a wiki, and importing a .zip of Markdown.

- [ ] **More macros:** `{{rsvp}}`, `{{expenses}}` from a table's "Paid by"
  column, `{{board KEY}}` thumbnails, `{{children depth=2}}`, and per-page
  labels with `{{labelled camping}}` lists.

### From the review (2026-10-18)

Ideas from the wiki review, roughly by value for a small group against effort:

- [ ] **Who's on this page:** friends' colour dots beside pages in the list
  and "Sam is editing" in the page header, from the live presence that
  already exists.
- [ ] **Owners and dates on checklist items:** `- [ ] Book van @Sam
  2026-11-02` shows a person and a date, flags overdue items, and Ctrl+K gets
  "My tasks".
- [ ] **Comments on a page** (or on one heading), reusing the canvas comments
  panel, so friends can discuss without editing the text.
- [ ] **RSVP block:** `{{rsvp}}` shows Going / Maybe / No for each person,
  synced live, for the party and club templates.
- [ ] **Expense split:** a budget table's "Paid by" column feeds a "who owes
  whom" summary for trips and moves.
- [x] **Countdown:** `{{countdown 2026-12-20}}` shows "23 days to go".
- [ ] **Turn a canvas selection into a page:** right-click stickies or a mind
  map → "Make a wiki page" as a checklist or outline, linked back.
- [ ] **Duplicate a page** with its sub-pages, or "New page like this" for
  Day 2, Day 3 and meeting notes.
- [ ] **Print a page** cleanly (no page list, embeds full width) for
  itineraries and packing lists.
- [ ] **Share one page read-only** as a link holding just that page and its
  embeds, for people outside the group.
- [ ] **Fill table cells while reading,** so a budget or guest list doesn't
  mean editing pipes; tick checklists in the page preview beside a board.
- [ ] **Embeds you can explore:** pan and zoom in Expand, a Fit / 100% switch,
  thumbnails in the embed picker, and picking a flowchart shape offers the
  whole flowchart.
- [ ] **Friendlier links while writing:** show `[[Page]](page:…)` and embed
  lines as named chips in the editor instead of ids, and a sticky phone bar
  with Done, `[[`, `/` and a checklist button.
- [ ] **Page icons** picked in the app (today only templates and the API set
  them), and asking for the wiki's name when making a blank one.

## Accounts (October 2026)

- [x] **Accounts on a server** (`BRAINCRAFT_ACCOUNTS=1`): admins and users,
  groups that carry permissions, a setup screen or `BRAINCRAFT_ADMINS` for the
  first admin, and set-your-password links instead of email.
- [x] **Boards with owners and access lists** (view, edit, manage, for people
  or groups); boards from before accounts wait for an admin to give them an
  owner.
- [x] **Single sign-on** with any OpenID Connect provider, groups from the
  provider, and a pretend provider for trying it locally and in tests.
- [x] **API tokens** for scripts.
- [ ] The MCP server signing in with an API token (the HTTP API already takes
  them).
- [ ] "Admin…" in the command palette for admins.
- [ ] Branding beyond the name: an icon for the tab and the top of the app, and
  an accent colour.
- [ ] Clear this browser's copies of server boards when signing out, as an
  option for shared computers.
- [x] **An activity log** of admins' changes, sign-ins, access changes, tokens
  and admins opening boards not shared with them, with before and after,
  filters, a download, and a hash chain that shows hand edits.
- [ ] Email for set-your-password links, when a mail server is set up.

## Excalidraw on the canvas (October 2026)

- [x] **Excalidraw drawings** as objects on the board: kept as a picture plus
  its scene, reopened with a double-click, pasted from Excalidraw or dropped
  as `.excalidraw` files, downloaded back.
- [x] **No white sheet:** drawings sit on the board without a background, in
  the theme's colours (Excalidraw's dark mode on dark themes).
- [x] Tried and dropped: Excalidraw open over the board, sharing its camera. It
  never felt like the rest of the canvas (its own tools, handles and sheet);
  the hand-drawn board does that natively instead.
- [ ] An operation (and MCP tool) to make a drawing from Excalidraw elements,
  drawn by the app when the board next opens.
- [ ] Two people in one drawing at once (today the later Done wins).
- [x] **The hand-drawn look for BrainCraft's own objects:** rough.js outlines,
  hatched fills and Excalifont handwriting, per object; flowcharts switch
  whole and grow hand-drawn.
- [x] **Sketch in Excalidraw:** a flowchart drawn again by Excalidraw, beside
  it.
- [x] Hand-drawn arrowheads.
- [x] **A hand-drawn board:** one switch draws everything by hand, and
  everything added after.
- [ ] Hand-drawn table, Kanban and timeline frames.
- [ ] Bringing an Excalidraw drawing in as native objects (boxes, arrows,
  text) instead of a picture.

## Files and the assistant's reach (October 2026)

- [x] **A wiki's files:** PDFs, Word, slides, spreadsheets, CSV, web pages,
  text and pictures kept with the wiki (on its server when shared), found by
  any word in them, read in place, and made into wiki pages.
- [x] **The assistant reads what you link** (@ objects, [[ pages and boards),
  any of your boards and wikis, and a wiki's files.
- [ ] Reading words from scanned PDFs and pictures (text recognition).
- [ ] Files on canvas boards too, as cards you can open.
- [ ] Linking to a file from a page or comment (`[[report.pdf]]`).
- [ ] Keeping a page made from a file up to date when a new version of the
  file is added.

## Guide and API docs (October 2026)

- [x] **A built-in guide**: a wiki explaining the app, with a tour board built
  by operations, live embeds, macros shown working, every shortcut, and a
  try-it checklist; made on a first visit, and from Help or Ctrl+K.
- [x] **The HTTP API documents itself** (`/api/docs`, `/api/openapi.json`),
  and reads boards and wiki pages, not just whole boards.
- [ ] The guide in other languages.
- [ ] Refresh an old copy of the guide when a new version of BrainCraft
  changes it (today it's made once; delete it and open it again for the new
  one).
- [ ] An MCP tool that reads the server's OpenAPI description, so assistants
  can use a remote server without the browser.

## Databases, pages and admin (October 2026)

Built:

- [x] **Formulas, relations and rollups** on databases.
- [x] **Automations:** when a record is added, or a field changes, set fields.
- [x] **Forms:** a form view, and a link for people who never open the board.
- [x] **Template buttons** and **synced sections** in wiki pages.
- [x] **Usage** for admins: people active, changes, the assistant, speech to
  text, form answers and exports day by day; features in use; storage; the
  busiest and biggest boards.
- [x] **Announcement** for everyone signed in, set by admins.
- [x] **Backups:** versions of every board on the server (every three hours,
  the newest five kept), restore for everyone, deleted boards put back for 90 days,
  daily copies of people and settings, and the whole server as one download.

Backups, next:

- **Compare two versions:** what was added, removed and changed, before
  restoring.
- **Copy from a version:** open an old version read-only and copy objects out
  of it, instead of taking the whole board back.
- **Off-site copies:** send the nightly archive to S3-compatible storage.
- [x] **Time tracking:** timers on objects, records, pages or the board; time
  logged by hand for anyone; assignees and estimates on objects; a timesheet
  with CSV; a Time tracked database field; time across boards with accounts.

Time, next:

- **Rates and invoices.** An hourly rate per person or per board, and a
  printable invoice from a span of time.
- **Weekly reminders.** A note on Friday to anyone whose week has gaps, or a
  timer that has run past the end of the day.
- **Timers in Kanban cards and table rows**, not just objects and records.

Admin, next:

- **Webhooks.** Post to an address when a form is answered, a record is added,
  a page changes or someone new signs in, so a team's chat or tracker hears
  about it. Signed with a secret, retried with back-off, with a delivery log on
  the admin screen.
- **Assistant usage by model.** Requests are already counted; the proxies could
  also note the tokens each answer used (the model servers report them), per
  model and per day. That lets admins compare models on speed and size of
  answers, and spot one person or board using most of it.
- **Limits per group.** Assistant requests a day, speech-to-text minutes, and
  storage per board, set on a group, with a clear message when someone reaches
  one.
- **Hand over someone's boards.** Removing a person offers to give everything
  they own to someone else in one step, instead of leaving it in "Boards
  without an owner".
- **Invite links with groups.** A link that makes an account already in the
  right groups, valid for a week or a number of uses. Also add people in bulk
  from a CSV of names and emails.
- **Sessions.** See each person's signed-in devices (browser, last used) and
  sign out one or all of them.
- **Server health.** Version, uptime, memory, free disk space, the size of each
  data folder, and a warning on the admin screen when disk space runs low.
- **Features per group.** Turn the assistant, voice, forms shared by link or
  exports off for some groups.
- **Templates for everyone.** Admins publish boards and wikis as templates that
  show in everyone's "New" row.
- **Clean-up rules.** Empty wiki trash after a number of days, and list boards
  nobody has opened in six months so their owners can archive them.

## Next up

- [x] **Status marks.** Mark any object (a mind-map idea, a sticky, a card) as
  *to do*, *in progress*, *waiting*, *undecided*, *done* or *dropped*. Each
  status has its own colour and icon, the board shows a key, and a filter
  dims everything except one status. A mind-map branch shows how many of its
  ideas are done. People already fake this by colouring text and drawing a
  legend by hand; this makes it one click, searchable and readable by the AI.
- [x] **Private brainstorm.** Everyone writes sticky notes that only they can
  read; others see blank cards until the host reveals them all at once. Stops
  the first idea from steering everyone else. Same idea as hidden votes.
- [x] **Spinner wheel.** Put names or options on a wheel and spin it; everyone
  in the live session sees the same spin land on the same answer. For "who
  picks the film" and "which task first".
- [x] **Flip cards.** A card with a front and a back; click to flip. Good for
  quizzes, reveals and "answer on the back" games.
- [x] **Board icons.** Pick an emoji for each board; it shows in the board list,
  the tab title and wiki-links, so boards are easy to tell apart.
- [x] **Many stickies at once.** Type or paste a list, one idea per line, and
  get a tidy grid of sticky notes (an indented list still makes a mind map).
- [x] **A pad of colours for new stickies.** The sticky note tool shows the
  fills; the one picked is the colour of the notes that person adds from then
  on, or a different one each time.
- [x] **Code blocks.** Code with syntax highlighting and a language label, for
  friends who share snippets.

## From the review (October 2026)

- [ ] **Say who you are when you join.** The first time someone opens a live
  link, a small card asks what friends should call them (and a colour), and
  a "you" chip in the top bar changes it later. Stops boards full of "Guest".
- [ ] **Friend templates** that show off what's new: "Project together" (a
  parts database with calendar and gallery views, a timeline with "waits
  for", link cards), "Plan a trip", "Decide together" (brainstorm, vote,
  wheel) and "Quiz night" (flip cards).
- [ ] **Totals and money** in databases: sums in table footers and board
  columns, a money field, and an optional "paid by" that shows who has put in
  what.
- [x] **Undo what a friend deleted:** built as backups: the server keeps
  versions of each shared board (every three hours), in version history for
  everyone, and puts deleted boards back.
- [ ] **Checklists inside things:** a tick-list in a sticky, card or record,
  shown as "3/7" like mind-map progress; pasting "- [ ]" lines makes one.
- [ ] **Mention people:** @ in a comment also offers people seen on the board,
  and "Since you were here" opens with "For you: 2 mentions". (Partly built:
  @mentions and "Mentions of you" on a server with accounts.)
- [ ] **This week:** a small panel on opening a board with what's due, overdue
  or waiting, from Kanban cards, records and timeline events.
- [ ] **Plan it with AI** on an empty board: describe the project and the
  assistant proposes a database, timeline and Kanban as a preview.
- [ ] **A tidier selection toolbar:** one colour button that opens the
  swatches, and a "More" menu for the less common actions.
- [ ] **Status badges stay with their object** (an object on top hides the
  badges of what's under it).

## From the second review (October 2026)

- [ ] **Undo and AI changes merge field by field.** Undoing your own move, or
  applying an AI proposal made a minute ago, replaces the whole object, so a
  friend's text edit to it in the meantime is lost. Patches should carry
  only the fields that changed.
- [ ] **Undo says what it undid** ("Undid: move branch") and pans to the change
  when it's off-screen.
- [ ] **Widgets act on the first click:** "Next month", a Kanban card or a
  table cell work even before the widget is selected, and selecting it no
  longer adds a tab strip that shifts the content.
- [ ] **Present overview with slide numbers:** the overview numbers the frames,
  marks the current one, and clicking a frame jumps to it.
- [ ] **New timeline events open for renaming**, and the "+" add-child handle
  on a mind idea no longer sits on top of its first child.
- [ ] **Imported flowcharts land in free space** rather than on top of what's
  in the middle of the view.
- [ ] **Phone width with the comments panel open:** hide the status key, and
  keep A− and A+ together when the toolbar wraps.
- [ ] **A screen reader can follow the board:** the canvas announces what's
  selected, the search palette works as a combobox, every input has a label,
  and errors use role="alert".
- [ ] **Eraser** in the pen panel, a way to hide the minimap, and export
  options for "just what's on screen" and a light or transparent background.
- [ ] **More vote commands in Ctrl K** (reveal, end and sort; starting a vote
  is already there), a "Many stickies" mode of its own in the
  import dialog, and the flowchart menu listing every shape.
- [ ] **AI quick actions on the selection toolbar:** one-click "Summarise",
  "Group these" and "Turn into a plan" next to the selection (the AI panel
  already has its own one-click actions).
- [ ] **A welcome board that feels like friends**, not a product tour.

## From the third review (October 2026)

- [ ] **A "⋯ More" menu on the selection toolbar.** A single sticky gets a
  bar nearly 1000px wide; keep colour, size, status, comments and delete, and
  move lock, front and back, flip and duplicate into the menu, so it never
  needs a scrollbar or wraps to four rows on a phone.
- [ ] **One record of the screen's busy areas** (tool rail, shape panel,
  minimap, side panels, banners) that the toolbar, keep-in-view, the hint
  bar and the pickers all read, instead of each keeping its own numbers.
- [ ] **One bottom dock** stacking the hint, messages and the status key.
- [ ] **Live: all-or-nothing big changes.** A change sent in parts can be half
  refused; the server could take grouped parts together or not at all.
- [ ] **Live: the server says which change it applied last**, so a reconnect
  never has to guess what to send again.
- [ ] **QR code in the share dialog**, so friends in the same room join by
  pointing a phone.
- [x] **"I'll take it":** built as Assign / Assign to me, with "Show only
  what's assigned to…".
- [ ] **Find a date:** each friend taps the days they can make it; the best
  days light up and can become a timeline event.
- [ ] **Add to my calendar:** dated cards, records and events as a calendar
  file or a subscription link.
- [ ] **Copy an update for the group chat:** "Since you were here" or the
  statuses as a short plain-text summary.
- [ ] **Countdown:** give a board a big day; the top bar and board list show
  "12 days to go".
- [ ] **Place cards:** an address or map link becomes a card with the place
  name and a small map, for trips and moves.
- [ ] **A new edit link** (the old one stops working), or links that expire
  after the trip.
- [ ] **Viewers who join in a little:** view-link friends can react, vote and
  spin, and "Ask to edit" pings the editors.
- [ ] **Photo wall:** dropping several photos lays them out in a captioned grid.
- [ ] **Help with a search box**, and shortcuts marked "with nothing
  selected" where that matters.

## From the fourth review (October 2026)

- [ ] **The server offers its network address:** the health check reports
  the computer's LAN address, so the share dialog can hand out links that
  work for friends (today it only warns about localhost).
- [ ] **An "Undo" button in messages** ("Deleted…", "Revealed…"), since
  phones have no Ctrl Z.
- [ ] **Invite through the phone's share sheet**, with a ready-made line:
  board name, edit or view, what to do.
- [ ] **A note for friends who join:** one line from the host shown once to
  anyone arriving by link.
- [ ] **"Bring everyone here"** and presenting to the room: every live friend
  follows you, and slide changes reach everyone.
- [ ] **Quick poll:** a question and its options in one box makes the option
  cards and the dot vote together.
- [ ] **"I'm done" in a private brainstorm**, so the card shows "3 of 5 done".
- [ ] **Reactions on comments**, so friends can agree without a "+1" reply.
- [ ] **A readable version preview** (full size, pan and zoom) before
  restoring, a summary of what changed, and autosaves grouped by day.
- [ ] **"Who added it" view:** tint each sticky with its author's colour.
- [ ] **Touch wording on the welcome board** and touch versions of the hints.
- [ ] **Timer:** any length ("7m"), a chime for everyone, and a place in the
  right-click menu.
- [ ] **Presenting:** numbered, clickable slides in the overview, swipes on
  phones, and quieter vote and spin controls on slides.
- [ ] **New dot-vote cards and the toolbar keep clear of things:** the card
  finds free space instead of covering frame titles, and the toolbar never
  covers a big widget's own header.
- [ ] **Calendar:** a per-day list behind "+N more", and adding a record from
  the keyboard.
- [ ] **Server housekeeping:** write rooms to disk without blocking, cap a
  board's size in bytes, and throttle presence messages.
- [ ] **Live: a reorder sent just before a drop** is replayed by its order
  among the objects it knew, not lost when anyone else added something.
- [ ] **A drag cut off by a reconnect** stays undoable as one step.
- [ ] **Landscape phones:** the phone layout (tools at the bottom) for any
  screen under about 450px tall.

## From the fifth review (October 2026)

- [ ] **Child-board cards that show progress and news:** "5 of 12 done",
  "2 new since you looked" and who changed it last, so the parent works as a
  project overview.
- [ ] **Bring a child board back:** "Merge back into parent" puts its objects
  where its card is and takes the child away, so dividing is safe to try.
- [ ] **A key strip above the phone keyboard** while writing (Tab, Enter,
  ← →, Esc, /), for mind-map ideas, flowchart steps and sequence messages.
- [ ] **Sweep the finished things:** move done and dropped things to a Done
  frame (or a child board) to keep a long-running board readable.
- [ ] **A "Next up" line on each board,** shown on opening it and under its
  name in Your boards.
- [ ] **"Just me" hand-drawn view:** see the whole board hand-drawn in this
  browser without changing it for anyone.
- [ ] **Lanes that are friends:** a sequence diagram lane picked from the
  people on the board, with their colour; a message to them can become a task
  assigned to them.
- [ ] **Sequence diagrams step by step in Present,** one message at a time.
- [ ] **Divide by person:** one child board for each person's assigned things.
- [x] **A ⋯ menu on the selection toolbar** for Lock, To front, To back,
  Duplicate and React, so a crowded toolbar keeps Delete in view.
- [ ] **The guide refreshes itself** (or says a newer one is there), and uses
  the server's own app name throughout.

## Meetings, next (November 2026)

Done: an agenda from the board's priorities, instructions to the robot,
picking what a meeting leaves (idea collage, Kanban, notes), the transcript
with its summary, notes from a recording, playing a meeting back, voices
remembered by name, and Guided (the assistant asking the questions). Then,
from trying it on an hour-long meeting: the review of the whole transcript
in the background, one meeting record every view is made from (overview,
decisions, actions, mind map, speaker timeline), Important / Normal /
Verbose detail, ideas that lead back to when they were said, voices worked
out from what's said (and remembered for the next meeting, as names
nobody has checked) and one correction for a whole meeting, edits and
locks left alone, a still view with a glow on what's new, speech to text
given the board's names and terms, and the next agenda starting with what
the last meeting left. Then, from a meeting whose transcript filled with one
line over and over: each thing heard once (loops folded, a line that only
says the last one again heard a second time without it, the call through the
microphone left out by its words as well as its sound), you and the call as
two people whether or not voices are told apart, your microphone or the call
turned off on its own, a count of what was heard and left out with a warning
when one of the two isn't coming through, and carrying a meeting on in its
frame. Next:

- [x] **Managing a team's time on a timeline:** hours planned and spent on
  spans, what each lane has a week, budgets (in all, or a week or month),
  costs, how full each week is, all with the mouse, drawn by hand if wanted,
  and understood by the assistant.
- [ ] **Time on a timeline, next:** actual hours filled from the timers
  people run (a span linked to what's being timed); days off and part-time
  weeks; a lane's hours a week changing over time; totals by what the spans
  are called (a project across people); CSV of the hours.
- [x] **Notes that can be read.** A meeting's tables (decisions and actions,
  the agenda, ideas to bring up) cut long text off at a fixed width, and
  couldn't be made wider. Cells now wrap, columns start as wide as their text
  needs, a column's edge and the table's side drag, and a table is always
  the size of what's in it.
- [ ] **Tables, next:** rows dragged into another order; a table that grew
  taller pushing what's under it down inside a meeting's frame (for now it
  overlaps, and the rest is moved by hand); cells with a tick box or a
  person; long tables with a header that stays in view.
- [ ] **Check-ins during a meeting.** Asked for, but not yet pinned down. It
  could be the notes saying where things stand when asked ("robot, where are
  we?": what's decided, what's open, what's left on the agenda), or the notes
  going over themselves every so often as the review does at the end
  (regrouping, putting names right), or both.
- [ ] **A second map made while carrying on.** The notes are told to go on in
  the meeting's mind map; if they start another instead, it stays beside the
  rest rather than being folded into the reviewed one.
- [ ] **Lines to strike from the transcript.** "Strike that" takes back what
  was noted, and muting keeps things out; nothing yet takes a line out of the
  transcript once it's been heard.

- [ ] **Remember who was there.** The agenda already starts with what the
  board's last meeting left; with voices known, it could start with what's
  open for the people actually in the room ("Brian was booking the venue:
  done?"), once their voices have been heard.
- [ ] **Voices sorted out again at the end.** The server keeps each phrase's
  voiceprint for the conversation; once the meeting is over it could group
  them all again at once (more surely than one at a time, as they come) and
  hand the review its corrections alongside the words.
- [ ] **Your voice alone, on the server.** Hearing the call too keeps the
  microphone to your voice with the browser's echo cancelling and voice
  isolation, phrase by phrase. A model on the server that strips everything
  but your (remembered) voice from the sound itself would also clean up the
  moments someone on the call talks over you.
- [ ] **One phone per person,** for a room where everyone's in the same
  place. On calls it doesn't help: each microphone picks up everyone else
  from the speakers, so the voices model stays the way to tell people apart.
- [ ] **Voices and accounts.** A remembered voice tied to a signed-in person,
  so their ideas carry their account (and their name changes with it).
- [x] **A recording too long for memory** (several hours of sound or video):
  read a stretch at a time instead of all at once (m4a, mp4, mp3, wav).
- [ ] **A long recording in the other kinds of file** (webm, ogg, flac), a
  stretch at a time too.
- [ ] **Talk time.** How long each person spoke, on the transcript note.
- [ ] **A topic's thread.** Click a topic in the speaker timeline's key to
  light up its ideas across every row and in the mind map.
- [ ] **Review with a picture of the board.** Give the review what was drawn
  (flowcharts, sequences) as well as the words, so it can tidy those too.

## From the review of the objects (November 2026)

After a table drew rows twice when sorted, every kind of object was gone
through for the same family of fault: two things sharing an identity, or
something done to one thing landing on another. Fixed then: rows, cards and
spans matched once when rewritten; ids repaired on reading; new live rooms
and assistant proposals no longer taking ids that are in use; copies of
groups, votes and followed Kanban boards being their own; cards dropped on
another board; hours typed for one span going to another; and the smaller
ones in tables and databases. `src/model/parts.test.ts` now puts every kind
of object through being made, rewritten and copied with names that repeat.

Found and left for later (none loses work):

- [ ] **A name that matches more than one thing takes the first.** Records
  by title, pages by title, databases by name, and a `ref` used twice in one
  batch. Changing or deleting by a name that isn't unique should say how
  many it matches and ask for the id.
- [ ] **A database moved out with its frame leaves an unseen copy behind**,
  under the same id, on the board it left. Drop databases nothing shows, and
  give the moved one an id of its own.
- [ ] **Fields and choices that share a name.** Two fields of one name in
  `createDatabase` make a second that's never filled; a choice renamed to
  another's name makes two alike; a rule that sets a deleted choice clears
  the field instead.
- [ ] **Boxes that keep showing what wasn't kept**: a Kanban column or lane
  name left empty, a field renamed to a name that's taken, letters typed
  into a number. (A table's column name is put right.)
- [ ] **Editing while someone else does.** A rename box left open while
  another person renames writes the old words back; a sequence message
  deleted by someone else while your pen is on it comes back at the bottom.
- [ ] **A Kanban card's bar dragged past the timeline's edge** moves the
  card's dates but the view jumps back, leaving the bar out of sight.
- [ ] **`setMindMap` reads ideas as an outline**, so "1. Plan" comes back
  as "Plan"; and an actions Kanban remembers which column a card was in by
  its title, so two actions of one title both land in the later column.
- [ ] **Two tabs of one browser on one board** may hand out the same id
  before their changes cross. Not confirmed.

## From the design review (November 2026)

Done this round: Your boards rebuilt (Recent, one list, New, a bigger window),
line icons for the sparkle and emoji in menus and messages, one main-action
colour, three shadow levels, four corner sizes, whole-pixel text, quieter
toasts and badges, boards in Ctrl K. Still to decide or do:

- [x] **A palette of BrainCraft's own:** the Wall dark and Wall light themes.
- [x] **A typeface for the controls:** Instrument Sans.
- [ ] **Colours in one button** on the selection toolbar (a swatch that opens
  the ten), so the bar is about 500px instead of 800.
- [ ] **Pin boards** to the top of Your boards, and "Edited by Sam" on a
  board's line (needs who edited last from the server).
- [ ] **Search wiki page titles** from Your boards ("in Team wiki").
- [ ] **Help with a filter** and a list of sections down the side.
- [ ] **Phones:** the top-right controls in one ⋯ under 480px, and a fade on
  the edges of the tool rail where it scrolls.
- [ ] **Board pictures in true colours,** notes with a thin darker edge, so
  yellow notes show in the light theme.
- [ ] **One name for the assistant** everywhere ("Ask AI", "Assistant",
  "Summarise with AI"), and "Connect an AI assistant" renamed to say it lets
  another app use the board.
- [ ] **Import… and Export…** as the only two menu entries, with the formats
  inside the dialogs.

## From the UI/UX review (November 2026)

Three reviewers used BrainCraft with a real mouse, keyboard and touch: the
board, everything around it, and wikis, phones and accessibility. Done this
round:

- **Instrument Sans** for the controls, and **Wall dark / Wall light** themes.
- **The board:** right-click opens the menu again; moving a shape never draws
  a line (only new shapes connect); a drag inside a frame draws a selection
  box; a panel opening over the selection slides the board; Esc puts back a
  note typed over by accident, and ? and / never type over one; empty new
  notes are dropped; a double-click on a locked object says how to unlock it;
  objects outline under the pointer, with a move cursor over the selection;
  short words in shapes grow only a little; the ⋯ menu stays on screen; the
  toolbar keeps clear of lines; a new frame's title is ready to type; Esc
  leaves an empty drawing; big boards open at their first frame; Ctrl ] and
  Ctrl [ for front and back; Share is the one filled button; a frame and a
  Stop button while following someone.
- **Around the board:** an address per board and page, with Back; access
  changes reach people already on the board (removed people are taken off it,
  a new level reconnects them); Everyone can share and find people on a new
  server; Share always shows for managers; the access dialog saves as you go;
  Ctrl O fetches the list; renaming and deleting server boards from Your
  boards; offline is "Offline", not "Can't reach"; problems stay until closed;
  the assistant shows how long it has been thinking.
- **Wikis, phones, access:** pictures on pages; writing in the reading face;
  one Export… dialog; Move up and Move down; real links between pages; a page
  heading for screen readers, headings named by their words; Escape in the
  `@`, `[[` and `/` pickers only closes the picker, with a word when nothing
  matches; no keyboard popping up over the page list; 16px fields on touch,
  bigger targets, no shortcut chips in touch menus; focus rings on yellow
  buttons; placeholder and faint text at 4.5:1 or better; the selection
  toolbar is one Tab stop with arrow keys between colours.

Still to do, biggest first:

- [x] **Write where you read:** type straight into the page, Markdown
  shortcuts turning into formatting as you go, links and embeds as named
  chips; Markdown stays the stored format and a toggle for those who want it.
- [x] **A touch-sized selection bar:** under 480px, one row docked at the
  bottom (colour behind one swatch, Delete always there), never over the
  selection.
- [x] **Handles on lines:** drag an end onto another object to reattach it,
  the dot to bend it, the label along it; edge handles to resize one side.
- [ ] **A rail with tools only:** Hand-drawn to the board menu and Ctrl K, Pen
  and Excalidraw as one Draw button, shapes in one menu with number keys.
- [ ] **Frames as real containers:** the frame you'd drop into lights up
  ("Add to Trip ideas"), and can grow to fit.
- [ ] **The board by keyboard:** Tab or arrows between objects in reading
  order, the selection read out, an Objects list as an alternative.
- [x] **A home page and an inbox:** Your boards as a page of its own, with
  Shared with you first; shares, mentions, replies and access requests in one
  list, sent over the live connection; "Ask for access" on a board you can't
  open.
- [x] **A calmer top bar:** the rarer buttons fold into ⋯ by the room there
  is, and the timer and theme live there. (⋯ rather than the account menu,
  which only exists with accounts on.)
- [ ] **Joining:** "Robin added you" and a name on the set-your-password
  screen; a name field in the account menu; boards made on the server at the
  first change, not on New.
- [ ] **Admin for non-technical people:** People and groups apart from Server,
  a line on what each permission allows, a "Friends and family" setup.
- [ ] **Phone wiki:** one slim bar, a bottom bar while writing (Done, /, [[,
  checklist, photo), the caret kept above the on-screen keyboard.
- [x] **The assistant:** a clear error and Try again when it times out.

## From the earlier list

- [x] **More database views:** calendar and gallery.
- [ ] **Chart view** of a database (bars or a pie by a choice field).
- [ ] **Tools for AI in the browser (WebMCP):** register BrainCraft's operations
  with the browser, so an AI-enabled browser can read and build on the open
  board directly, with no separate MCP server to set up.
- [x] **Timeline dependencies:** "this can't start until that ends", with
  arrows and a warning when dates clash.
- [ ] **Shared space on the server:** a friend group's boards listed behind one
  space key, and images stored on the server instead of inside boards.
- [ ] **Phone capture:** install BrainCraft on a phone, share a photo, link or
  note to it, and it lands on an Inbox board.
- [x] **Who changed it:** "Since you were here" says who made each change.

## Built

- [x] **Busy boards stay quick:** lines are only worked out again when
  something near them moves, the minimap is painted rather than drawn shape
  by shape, and frames can move to boards of their own (suggested past
  4,000 objects).
- [x] **Sequence diagrams** on the canvas, written from the keyboard (U,
  arrows for who sends and who gets it, Tab for call, reply or a message
  that doesn't wait, the next message suggested), in and out as Mermaid.
- [x] **Child boards, and dividing a crowded board:** by frame, by kind of
  object, or by topic with the assistant; child boards show their parent by
  the title and nest under it in Your boards.
- [x] **Text that fits its shape:** sized to flowchart shapes, rectangles and
  ellipses by default, and never spilling out of any shape or sticky note.
- [x] **Fit to content** for shapes, sticky notes, frames, Kanban boards,
  database views, tables, code and text, and **Same size** for several shapes.
- [x] **Kanban column templates**, a **+** strip for new columns, and a
  **Blank canvas** start for an empty board.

Fitting, next:

- **Shape grows with its text:** a per-shape switch so the shape, not the
  text, changes size while typing.
- **Same size, then tidy:** after Same size, lay a flowchart out again so
  neighbouring steps don't overlap.
- [x] **Wiki-links and backlinks** between objects and boards.
- [x] **Link cards** with previews; YouTube, Vimeo and Spotify play in place.
