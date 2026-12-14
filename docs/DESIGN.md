# BrainCraft design

What BrainCraft is for, how it should look and read, what a review in
October 2026 found, and the plan that follows from it.

## The subject

BrainCraft is where friends and small teams plan things together: a trip, a
move, a party, a club, a project. Its two surfaces are a **canvas** (sticky
notes, mind maps, flowcharts, Kanban boards) and a **wiki** (pages to write
down what was decided). The world it borrows from is the one on a kitchen
table during planning: paper notes, index cards, a notebook, a marker.

Two jobs shape the design:

- **On the canvas, the content is the colour.** Sticky notes, branches and
  status marks carry the colour; the chrome around them stays quiet, dark
  and out of the way.
- **In the wiki, the page is for reading.** It should read like a well-set
  notebook, not like a settings screen.

## Tokens

| Token | Dark | Light | Role |
| --- | --- | --- | --- |
| `--canvas` | `#0d0f13` | `#f3f4f7` | The board and the page behind everything |
| `--surface` | `#15181e` | `#ffffff` | Floating bars, panels, dialogs |
| `--text` | `#eceef4` | `#14161c` | Words |
| `--muted` | `#9ba2b4` | `#5f6676` | Secondary words, labels |
| `--accent` | `#8f97ff` | `#5a5af0` | Selection, focus, the one primary action |

Three typefaces, each with one job:

- **Instrument Sans** for the controls: bars, menus, dialogs, labels. A
  little narrower and crisper than Inter, so the app's own words read as its own.
- **Inter** for words on the board (notes, shapes, frames, mind maps) and wiki
  headings and tables. Board text is measured and fitted in Inter
  (`src/ui/measure.ts`), so it keeps its own token, `--font-board`, and a change
  of interface face never moves anyone's text.
- **Literata** for reading: a wiki page's title and words. It's a book face
  made for long reading on screens, sturdy on a dark page, with optical
  sizes, so large titles get finer detail and small text stays open.

Type scale for a wiki page (The Elements of Typographic Style's progression,
rounded): body 17px with a 1.7 line height; headings in Inter (`--font-board`) at 17 / 21 / 26
for h4 / h3 / h2, so headings and text are clearly two voices; the page title
in Literata at 38px. Text runs the width of the page, as tables, code,
columns and embedded boards do, all aligned on the same left edge. How wide
the page is belongs to the reader (the ↔ picker): Narrow keeps lines to about
70 characters, and nothing on the page holds to a width of its own when a
wider one is picked.

Themes swap tokens only. Besides dark, light and the two high-contrast themes,
the **wall** pair tints the board instead of leaving it neutral: dark is a
green-grey graphite (`#1c1f1e`) with warm off-white text, light a pale sage
(`#e9ece8`) with panels one step off it. Sticky yellow and the selection blue
stay the same in every theme.

## Principles

1. **One voice for reading, one for doing.** Serif for what people wrote,
   sans for what the app says.
2. **Structure carries meaning.** A border, a number or a label is there
   because it tells you something; no decoration that doesn't.
3. **Labels are sentence case.** No tracked-out capitals, anywhere.
4. **Your work first.** Where a screen lists your things and offers new ones,
   your things come first; offers are compact.
5. **Motion answers people.** Things move when someone opened, moved or
   changed something, not on their own.

## Review findings (October 2026)

What was checked: the canvas, Your boards, a wiki page, Help and the share
dialog, in dark and light themes, at desktop width.

- **Your boards hides your boards.** Eleven template cards fill the first
  screen; the boards you came to reopen start below the fold. *Fix now.*
- **Wiki pages read like the interface.** The same 15.5px Inter as every
  button, at about 95 characters a line. *Fix now:* Literata, 17px, under 70
  characters.
- **Tracked-out capitals** in sixteen places (status labels, panel headings,
  search groups, table heads, the AI proposal kind…). *Fix now:* sentence
  case, with weight and colour doing the work.
- **The colours are the generic product palette** (indigo accent, violet to
  magenta logo gradient on near-black): competent but anonymous. *Next
  phase:* an accent drawn from the board itself (see below).
- **Every container is the same rounded card** (template, board, group,
  dialog section), so nothing signals what matters most. *Next phase,* with
  the colours.
- **Help is a wall of shortcuts.** *Next phase:* lead with the guide and the
  five things worth knowing, shortcuts below.

## Plan

**Phase A — reading and finding (now)**

1. Your boards: your boards and wikis first, newest first; starting something
   new is a compact row below.
2. Wiki pages: Literata for title and text, the scale above, under 70
   characters a line.
3. Sentence case for every label.

**Phase B — identity (done)**

1. **Sticky-note yellow** is BrainCraft's own colour (`--brand`, with
   `--on-brand` ink for text on it): the logo, now a sticky note with its corner
   turned up and a mind map drawn on it, and the one main action in a dialog.
   Selection, focus and links keep a separate **ballpoint blue** (`--accent`),
   because the canvas is full of pastel notes and selection must stand out on
   all of them. The violet-to-magenta gradients are gone; the wordmark is plain
   text, so the mark carries the colour.
2. **Your things are cards; offers are not:** your boards keep their cards,
   while "start something new" is a lighter list that only shows a card on
   hover.
3. **Help starts with the guide** and five essentials, before every shortcut.

**Phase C — the canvas chrome (done)**

1. A quieter top bar: Present is an ordinary button now, so the yellow is the
   logo's and the dialogs' alone.
2. The tool rail in four groups, each named for screen readers: pick and
   move; write (sticky note, text, comment block); think it through (mind map,
   flowchart, lines); draw (shapes, pen, frame, Excalidraw). Tables, Kanban
   boards, timelines, databases, images and code blocks wait behind the last
   button, each with a line on what it's for; when one of them is the current
   tool, that button shows it. Every key works as before. The rail went from
   18 buttons to 14, so it fits shorter windows in one column; on a phone its
   panels open above it instead of being clipped by it.

**Phase D — fewer generated-looking habits (done)**

1. **Line icons, not sparkles or emoji,** in buttons, menus and messages: the
   assistant is a speech bubble, Unlock a padlock, Trash a bin. Emoji stay
   where people chose them (a board's or page's icon).
2. **Tokens for the shape of things:** corners in four sizes by what a thing
   is (`--r-sm` 6px tags, `--r-ctl` 8px controls, `--r-md` 10px menus and
   cards, `--r-lg` 16px panels and dialogs); shadows in three steps (`--shadow`
   for bars on the board, `--shadow-md` for menus, `--shadow-lg` for dialogs);
   text in whole pixels, small print never under 12px.
3. **One main-action colour:** sticky yellow, the assistant's Send included.
   Toasts are quiet (the page's own ink, reversed), not a blue pill.
4. **Your boards** is a big window: the five you opened last as pictures,
   then one list of everything (in this browser and on the server, each
   once), with New at the top.
