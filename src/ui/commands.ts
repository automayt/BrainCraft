import { hasSketch, sketchToBoard } from './sketch'
import { VIEW_TYPES } from '../model/dataset'
import { copyImage } from './ExportImage'
/** Everything the app can do, by name: shared by the command palette and menus. */

import { type Editor, TOOLS } from '../editor/Editor'
import { KIND_LABELS } from '../model/types'
import { isWiki } from '../model/wiki'
import { canSketch } from '../model/sketch'
import { canFitToContent } from '../model/fitText'
import { chooseDrawingFiles } from './excalidraw/addDrawing'
import { sketchIt } from './excalidraw/sketchIt'
import { canHaveStatus, STATUSES, statusCounts } from '../model/status'
import { describeTarget, peopleOn, sameTarget } from '../model/timeTracking'
import { THEMES } from './theme'
import type { Ui } from './uiContext'
import { meetingAtHand, pickRecording } from './meetingFiles'
import { appName } from '../store/brand'

export interface Command {
  id: string
  label: string
  group: string
  keys?: string
  /** Extra words to match on. */
  aliases?: string
  run: () => void
}

const TOOL_VERBS: Record<string, string> = {
  select: 'Select tool',
  hand: 'Hand tool (pan)',
  sticky: 'Add sticky note',
  text: 'Add text',
  rect: 'Add rectangle',
  ellipse: 'Add ellipse',
  mind: 'Start a mind map',
  flow: 'Add flowchart shape',
  comment: 'Add comment block',
  table: 'Add table',
  kanban: 'Add Kanban board',
  timeline: 'Add timeline',
  data: 'Add database (table, Kanban, timeline, calendar and gallery views)',
  connector: 'Connect objects',
  pen: 'Draw with the pen',
  frame: 'Add frame',
}

export function commands(editor: Editor, ui: Ui): Command[] {
  const list: Command[] = [
    ...TOOLS.map((t) => ({
      id: `tool:${t.tool}`,
      label: TOOL_VERBS[t.tool] ?? t.label,
      group: t.tool === 'select' || t.tool === 'hand' || t.tool === 'connector' || t.tool === 'pen' ? 'Tools' : 'Create',
      keys: t.key.toUpperCase(),
      aliases: `${t.label} new insert create`,
      // Chosen from the palette, a creating tool places its object straight away (in the middle of the view).
      run: () => {
        editor.setTool(t.tool)
        editor.placeHere()
      },
    })),
    // (Picking the tool opens its pad of colours.)
    ...(editor.readOnly ? [] : [{ id: 'sticky-colour', label: 'Colour of new sticky notes…', group: 'Create', aliases: 'sticky note color colour pad yellow orange red pink violet blue cyan green grey gray white different mixed each', run: () => editor.setTool('sticky') }]),
    { id: 'emote', label: 'Send an emote', group: 'Together', keys: 'E', aliases: 'emoji react party celebrate live', run: () => editor.openEmotePicker() },
    { id: 'chat', label: 'Say something by your cursor', group: 'Together', keys: '/', aliases: 'cursor chat message talk live', run: () => editor.setChatting(true) },
    ...[1, 3, 5, 10].map((m) => ({ id: `timer-${m}`, label: `Start a ${m}-minute countdown for everyone`, group: 'Together', aliases: 'timer countdown timebox clock brainstorm', run: () => editor.startTimer(m * 60) })),
    ...timeCommands(editor),
    { id: 'wheel', label: editor.selection.size > 1 ? 'Spin a wheel between these' : 'Add a spinner wheel', group: 'Together', aliases: 'wheel spinner spin random pick choose decide lottery raffle who', run: () => editor.addWheel() },
    { id: 'brainstorm', label: 'Start a private brainstorm', group: 'Together', aliases: 'brainstorm private hidden secret blind ideas reveal anonymous sticky', run: () => editor.startBrainstorm() },
    ...(editor.timer ? [{ id: 'timer-stop', label: 'Stop the countdown', group: 'Together', aliases: 'timer countdown stop cancel', run: () => editor.startTimer(null) }] : []),
    { id: 'export-image', label: 'Export: image, PDF or Markdown…', group: 'Board', keys: 'Ctrl Shift E', aliases: 'png svg pdf picture screenshot download save handout print markdown md text', run: ui.openExport },
    { id: 'copy-image', label: editor.selection.size ? 'Copy selection as image' : 'Copy board as image', group: 'Board', aliases: 'png picture screenshot clipboard share chat', run: () => void copyImage(editor, editor.selection.size ? new Set(editor.selection) : undefined) },
    { id: 'image', label: 'Add image…', group: 'Create', aliases: 'picture photo upload insert', run: ui.openImage },
    { id: 'undo', label: 'Undo', group: 'Edit', keys: 'Ctrl Z', run: () => editor.undo() },
    { id: 'redo', label: 'Redo', group: 'Edit', keys: 'Ctrl Shift Z', run: () => editor.redo() },
    { id: 'select-all', label: 'Select all', group: 'Edit', keys: 'Ctrl A', run: () => editor.selectAll() },
    ...(editor.selectedItems.some((i) => canFitToContent(i))
      ? [{ id: 'fit-content', label: 'Fit to content', group: 'Edit', aliases: 'resize shrink grow auto size snug wrap text frame shape', run: () => editor.fitToContent() }]
      : []),
    ...(editor.canMatchSize ? [{ id: 'same-size', label: 'Make the same size', group: 'Edit', aliases: 'match size equal uniform resize align', run: () => editor.matchSize() }] : []),
    ...(editor.selectedItems.some((i) => i.fontFixed) ? [{ id: 'fit-text', label: 'Fit text to its shape', group: 'Edit', aliases: 'font size auto text grow shrink', run: () => editor.fitText() }] : []),
    { id: 'comments', label: 'Show comments', group: 'Edit', keys: 'Alt C', aliases: 'notes work notes panel', run: () => editor.toggleNotes(true) },
    { id: 'present', label: 'Present', group: 'View', keys: 'Shift P', aliases: 'slides slideshow presentation fullscreen frames deck', run: ui.present },
    { id: 'zoom-in', label: 'Zoom in', group: 'View', run: () => editor.zoomBy(1.25) },
    { id: 'zoom-out', label: 'Zoom out', group: 'View', run: () => editor.zoomBy(1 / 1.25) },
    { id: 'zoom-100', label: 'Zoom to 100%', group: 'View', aliases: 'actual size reset', run: () => editor.setZoom(1) },
    { id: 'zoom-fit', label: 'Zoom to fit', group: 'View', keys: 'Shift 1', aliases: 'everything overview', run: () => editor.zoomToFit() },
    ...THEMES.map((t) => ({
      id: `theme:${t.id}`,
      label: `Theme: ${t.label}`,
      group: 'View',
      aliases: 'appearance colour color mode accessibility contrast',
      run: () => ui.setTheme(t.id),
    })),
    { id: 'boards', label: 'Your boards…', group: 'Board', keys: 'Ctrl O', aliases: 'switch open library all recent', run: ui.openBoards },
    { id: 'new', label: 'New board', group: 'Board', aliases: 'blank create', run: ui.newBoard },
    { id: 'open', label: 'Open board file…', group: 'Board', aliases: 'load import json braincraft', run: ui.openFile },
    { id: 'save', label: 'Save to file', group: 'Board', keys: 'Ctrl S', aliases: 'export json braincraft disk', run: () => ui.saveFile() },
    { id: 'save-as', label: 'Save as…', group: 'Board', keys: 'Ctrl Shift S', aliases: 'export file copy', run: () => ui.saveFile(true) },
    { id: 'download', label: 'Download a copy (.braincraft file)', group: 'Board', aliases: 'save export json file', run: ui.download },
    { id: 'share', label: 'Share…', group: 'Board', aliases: 'link url send view publish live collaborate together invite team realtime', run: ui.openShare },
    { id: 'assistant', label: 'Ask AI about this board', group: 'Board', keys: 'Ctrl J', aliases: 'assistant claude vllm codex model chat ai summarise cluster', run: ui.toggleAssistant },
    ...(editor.single?.kind === 'mind' ? [{ id: 'outline', label: 'Outline of this mind map', group: 'Board', aliases: 'outline list text indent markdown export edit tree', run: () => editor.openOutline(editor.single!.id) }] : []),
    ...(!isWiki(editor.board) && !editor.readOnly
      ? [{ id: 'divide', label: 'Divide into child boards…', group: 'Board', aliases: 'split break up crowded busy slow heavy sub-board child boards topic kind frame tidy organise organize ai', run: ui.openDivide }]
      : []),
    { id: 'brief', label: 'Brief for the assistant…', group: 'Board', aliases: 'prompt system prompt instructions topic on topic off topic about purpose scope context meeting subject what this board is for ai', run: ui.openBrief },
    { id: 'check', label: 'Check board…', group: 'Board', aliases: 'tidy clean lint problems overlap empty stray messy fix tidy up', run: ui.openCheck },
    { id: 'flowstate', label: 'Flowstate: build the board by talking', group: 'Board', keys: 'Ctrl Shift F', aliases: 'voice talk speak dictate microphone live immersive focus full screen', run: () => ui.flow(true) },
    {
      id: 'meeting',
      label: 'MeetingNotes: the assistant takes the notes as you meet',
      group: 'Board',
      aliases: 'meeting notes meetingnotes call transcribe transcript minutes record listen webex zoom teams standup',
      run: () => ui.flow(true, { meeting: true }),
    },
    {
      id: 'meeting-recording',
      label: 'MeetingNotes from a recording…',
      group: 'Board',
      aliases: 'meeting recording audio video file upload transcribe transcript minutes notes past call mp3 m4a mp4 wav',
      run: () => void pickRecording().then((f) => f && ui.flow(true, { recording: f })),
    },
    {
      id: 'guide',
      label: 'Guided: the assistant asks you questions',
      group: 'Board',
      aliases: 'guide guided questions ask interview coach socratic think through brainstorm prompt help me think',
      run: () => ui.flow(true, { guide: true }),
    },
    ...(editor.single?.kind === 'frame' && editor.single.meeting?.replay
      ? [
          { id: 'replay', label: 'Replay this meeting', group: 'Board', aliases: 'replay play back playback meeting watch again catch up timelapse history', run: () => ui.replayMeeting(editor.single!.id) },
          ...(editor.readOnly
            ? []
            : [{ id: 'meeting-continue', label: 'Continue this meeting', group: 'Board', aliases: 'continue resume carry on pick up again more meeting notes same frame second part', run: () => ui.continueMeeting(editor.single!.id) }]),
        ]
      : []),
    // The meeting at hand needn't be selected: the one the selection is in, or the board's latest.
    ...(() => {
      const frame = meetingAtHand(editor)
      if (frame === null) return []
      const picked = editor.single ? 'this' : editor.board.items.filter((i) => i.kind === 'frame' && i.meeting?.replay).length > 1 ? 'the latest' : 'this board’s'
      return [
        {
          id: 'meeting-people',
          label: `People and voices in ${picked} meeting…`,
          group: 'Board',
          aliases: 'rename speaker voice voices who name correct fix person people meeting listen sample hear unnamed tune',
          run: () => ui.openMeetingPeople(frame),
        },
      ]
    })(),
    ...(ui.openVoices
      ? [{ id: 'voices', label: 'Remembered voices…', group: 'Board', aliases: 'voice voices speaker who said name rename forget join same person known recognise meeting notes profile sample listen hear unnamed', run: () => ui.openVoices?.() }]
      : []),
    { id: 'ai', label: 'Connect an AI assistant…', group: 'Board', aliases: 'mcp claude codex cursor llm agent pair', run: ui.openAi },
    { id: 'versions', label: 'Version history…', group: 'Board', aliases: 'restore backup undo older snapshot time', run: ui.openVersions },
    editor.board.sketch
      ? { id: 'clean-board', label: 'Clean lines for the whole board', group: 'Board', aliases: 'sketch hand drawn rough clean tidy neat style board-wide', run: () => editor.setBoardSketch(false) }
      : { id: 'sketch-board', label: 'Hand-drawn board (everything, and everything new)', group: 'Board', aliases: 'sketch hand drawn rough sketchy excalidraw style pencil handwriting whiteboard board-wide', run: () => editor.setBoardSketch(true) },
    { id: 'excalidraw', label: 'Add an Excalidraw drawing', group: 'Create', aliases: 'excalidraw draw drawing sketch hand-drawn diagram whiteboard doodle', run: () => editor.openDrawing() },
    { id: 'mermaid-excalidraw', label: 'Mermaid to Excalidraw…', group: 'Create', aliases: 'mermaid excalidraw convert sequence class diagram hand-drawn drawing sketch', run: () => editor.openDrawing(undefined, undefined, undefined, true) },
    { id: 'import-excalidraw', label: 'Import an Excalidraw file…', group: 'Board', aliases: 'excalidraw open load file drawing .excalidraw', run: () => chooseDrawingFiles(editor) },
    { id: 'sequence', label: 'Add a sequence diagram', group: 'Create', keys: 'U', aliases: 'sequence uml diagram lanes lifelines messages calls participants actors protocol api interaction', run: () => editor.addSequence() },
    { id: 'code', label: 'Add code block', group: 'Create', aliases: 'code snippet programming syntax monospace script', run: () => editor.addCode() },
    { id: 'many-notes', label: 'Add many sticky notes (one per line)…', group: 'Create', aliases: 'bulk stickies list lines paste many notes several', run: ui.openImport },
    { id: 'import', label: 'Import Mermaid, outline, Excalidraw or JSON…', group: 'Board', aliases: 'paste api operations ai file', run: ui.openImport },
    { id: 'export', label: 'Export as Mermaid…', group: 'Board', aliases: 'flowchart copy', run: () => ui.openImport('export') },
    { id: 'help', label: 'Help and shortcuts', group: 'Help', keys: '?', aliases: 'hotkeys keys keyboard shortcuts touch help', run: ui.openHelp },
    { id: 'credits', label: 'Credits and open-source licences', group: 'Help', aliases: 'credits licences licenses open source about thanks attribution notices', run: ui.openCredits },
    { id: 'guide', label: `Open the ${appName()} guide`, group: 'Help', aliases: 'guide manual docs documentation tutorial learn how tour introduction help api', run: ui.openGuide },
  ]
  if (hasSketch(editor))
    list.push({ id: 'sketch-to-board', label: 'Turn sketch into a board (AI)', group: 'Selection', aliases: 'sketch drawing photo picture napkin whiteboard ocr recognise convert ai', run: () => void sketchToBoard(editor) })
  if (editor.selection.size) {
    const locked = editor.selectedItems.every((i) => i.locked)
    list.push({ id: 'lock', label: locked ? 'Unlock' : 'Lock (can’t be moved or changed by accident)', group: 'Selection', keys: 'Ctrl Shift L', aliases: 'lock pin freeze background fix unlock', run: () => editor.setLocked(!locked) })
  }
  if (editor.selectedItems.some((i) => canSketch(i.kind)))
    list.push({ id: 'sketch', label: editor.selectionSketched ? 'Clean lines for the selection' : 'Hand-drawn (the selection)', group: 'Selection', keys: 'Alt H', aliases: 'sketch hand drawn rough sketchy excalidraw style pencil handwriting clean', run: () => editor.setSketch(!editor.selectionSketched) })
  if (!editor.readOnly && !isWiki(editor.board))
    list.push({ id: 'draw-by-hand', label: editor.drawByHand ? 'Clean lines for new objects' : 'Hand-drawn new objects (just you)', group: 'Board', ...(editor.selection.size ? {} : { keys: 'Alt H' }), aliases: 'sketch hand drawn new objects pencil handwriting from now on', run: () => editor.setDrawByHand(!editor.drawByHand) })
  const flow = editor.selectedItems.find((i) => i.kind === 'flow')
  if (flow && !editor.readOnly) list.push({ id: 'sketch-flowchart', label: 'Sketch this flowchart in Excalidraw', group: 'Selection', aliases: 'excalidraw sketch hand drawn flowchart drawing mermaid', run: () => void sketchIt(editor, flow.id) })
  if (editor.selection.size > 1) list.push({ id: 'group', label: 'Group', group: 'Selection', keys: 'Ctrl G', aliases: 'group combine together', run: () => editor.group() })
  if (editor.selectedItems.some((i) => i.group)) list.push({ id: 'ungroup', label: 'Ungroup', group: 'Selection', keys: 'Ctrl Shift G', aliases: 'ungroup separate split', run: () => editor.ungroup() })
  if (editor.selection.size > 1 && !editor.selectedItems.some((i) => i.poll || i.kind === 'frame'))
    list.push({ id: 'start-vote', label: 'Start a dot vote on the selection', group: 'Selection', aliases: 'vote poll dot voting choose pick decide favourite', run: () => editor.startVote() })
  if (editor.selection.size)
    for (const emoji of ['👍', '❤️', '🎉'])
      list.push({ id: `react-${emoji}`, label: `React ${emoji}`, group: 'Selection', aliases: 'react reaction emoji like love', run: () => editor.toggleReaction(emoji) })
  if (editor.selectedItems.some((i) => canHaveStatus(i.kind))) {
    for (const st of STATUSES)
      list.push({ id: `status-${st.id}`, label: `Mark as ${st.label.toLowerCase()}`, group: 'Selection', aliases: 'status mark progress state tick done finished complete todo task', run: () => editor.markStatus(st.id) })
    if (editor.selectedItems.some((i) => i.status)) list.push({ id: 'status-none', label: 'No status (clear it)', group: 'Selection', aliases: 'status remove unmark', run: () => editor.markStatus(null) })
  }
  if (editor.selectedItems.some((i) => i.kind === 'sticky')) {
    const cards = editor.selectedItems.filter((i) => typeof i.back === 'string')
    if (cards.length) {
      list.push({ id: 'flip', label: 'Flip card over', group: 'Selection', aliases: 'flip turn over reveal back answer quiz', run: () => editor.flipCards() })
      list.push({ id: 'flip-off', label: 'Remove the back (plain sticky note)', group: 'Selection', aliases: 'flip card back remove', run: () => editor.setFlipCards(false) })
    } else list.push({ id: 'flip-on', label: 'Make a flip card (add a back)', group: 'Selection', aliases: 'flip card back quiz reveal answer two sided', run: () => editor.setFlipCards(true) })
  }
  for (const { info } of statusCounts(editor.board))
    list.push({ id: `show-${info.id}`, label: `Show only what's ${info.label.toLowerCase()}`, group: 'View', aliases: 'filter status highlight focus', run: () => editor.setStatusFilter(info.id) })
  if (editor.statusFilter) list.push({ id: 'show-all', label: 'Show everything (clear status filter)', group: 'View', aliases: 'filter status clear reset', run: () => editor.setStatusFilter(null) })
  if (editor.single?.kind === 'mind') {
    const id = editor.single.id
    list.push({ id: 'tidy-mind', label: 'Tidy mind map', group: 'Mind map', aliases: 'reset layout arrange auto align clean', run: () => editor.tidyMindMap(id) })
    if (editor.board.items.some((i) => i.parent === id))
      list.push({
        id: 'collapse-mind',
        label: editor.single.collapsed ? 'Expand branch' : 'Collapse branch',
        group: 'Mind map',
        keys: '/',
        aliases: 'collapse expand fold unfold hide show children branch',
        run: () => editor.toggleCollapsed(id),
      })
  }
  if (editor.single?.kind === 'flow') {
    const id = editor.single.id
    list.push(
      { id: 'run', label: 'Run flowchart', group: 'Flowchart', keys: 'Alt R', aliases: 'runbook checklist procedure walk steps play', run: () => editor.startRun(id) },
      { id: 'run-here', label: 'Run from this step', group: 'Flowchart', aliases: 'runbook checklist procedure walk', run: () => editor.startRun(id, true) },
      { id: 'run-history', label: 'Run history', group: 'Flowchart', aliases: 'runbook runs log audit past', run: () => ui.openRuns(id) },
    )
  }
  const single = editor.single
  if (single?.kind === 'frame' && !editor.readOnly) {
    list.push({ id: 'frame-board', label: 'Move this frame to its own board', group: 'Board', aliases: 'sub-board split separate child board slow heavy busy break up', run: () => ui.moveFrameToBoard(single.id) })
  }
  if (single && (single.kind === 'table' || single.kind === 'kanban' || single.kind === 'timeline')) {
    list.push({ id: 'to-data', label: 'Convert to linked data', group: 'Data', aliases: 'database dataset records views sync link', run: () => editor.convertToData(single.id) })
  }
  if (single?.kind === 'data') {
    for (const { type: t, label } of VIEW_TYPES)
      list.push({ id: `view-${t}`, label: `Add a ${label.toLowerCase()} view of this data`, group: 'Data', aliases: 'database linked view kanban gantt', run: () => editor.addDataView(single.id, t) })
  }
  if (editor.selection.size > 1) {
    for (const [how, label] of [['left', 'Align left'], ['center', 'Align centres'], ['right', 'Align right'], ['top', 'Align tops'], ['middle', 'Align middles'], ['bottom', 'Align bottoms']] as const)
      list.push({ id: `align-${how}`, label, group: 'Arrange', aliases: 'line up arrange', run: () => editor.align(how) })
    if (editor.selection.size > 2) {
      list.push(
        { id: 'distribute-x', label: 'Distribute horizontally', group: 'Arrange', aliases: 'space evenly spacing', run: () => editor.distribute('x') },
        { id: 'distribute-y', label: 'Distribute vertically', group: 'Arrange', aliases: 'space evenly spacing', run: () => editor.distribute('y') },
      )
    }
    if (editor.selectedItems.every((i) => i.kind === 'mind')) list.push({ id: 'group-ideas', label: 'Group ideas under a new idea', group: 'Mind map', keys: 'Ctrl G', aliases: 'cluster branch', run: () => editor.groupIdeas() })
  }
  if (editor.selection.size) {
    list.push(
      { id: 'duplicate', label: 'Duplicate selection', group: 'Edit', keys: 'Ctrl D', run: () => editor.duplicate() },
      { id: 'delete', label: 'Delete selection', group: 'Edit', keys: 'Del', aliases: 'remove', run: () => editor.deleteSelection() },
      { id: 'front', label: 'Bring to front', group: 'Edit', keys: 'Ctrl ]', aliases: 'layer top above', run: () => editor.bringToFront() },
      { id: 'back', label: 'Send to back', group: 'Edit', keys: 'Ctrl [', aliases: 'layer bottom below behind', run: () => editor.sendToBack() },
    )
  }
  // A wiki has no canvas: its own commands, and the board-wide ones that make sense for it.
  if (isWiki(editor.board)) {
    const page = editor.currentPage
    const look: Command[] = [
      ...(page ? [{ id: 'page-history', label: `Page history of “${page.title || 'Untitled'}”…`, group: 'Wiki', aliases: 'history versions undo restore older changes who wrote page', run: () => editor.openWikiPanel('history') }] : []),
      { id: 'recent', label: 'Recent changes in this wiki…', group: 'Wiki', aliases: 'history latest changed edits activity log', run: () => editor.openWikiPanel('recent') },
    ]
    const wiki: Command[] = editor.readOnly
      ? look
      : [
          ...look,
          { id: 'page-import', label: 'Add Markdown files as pages…', group: 'Wiki', aliases: 'import md markdown files upload', run: () => editor.openWikiPanel('import') },
          { id: 'page-new', label: 'New page', group: 'Wiki', aliases: 'add create wiki page', run: () => editor.addWikiPage() },
          ...(page ? [{ id: 'page-sub', label: `New page under “${page.title || 'Untitled'}”`, group: 'Wiki', aliases: 'add child sub wiki page', run: () => editor.addWikiPage({ parent: page.id }) }] : []),
          ...(page ? [{ id: 'page-trash', label: `Move “${page.title || 'Untitled'}” to the trash`, group: 'Wiki', aliases: 'delete remove wiki page', run: () => editor.trashPage(page.id) }] : []),
        ]
    const board = list
      .filter((c) => (c.group === 'Board' || c.group === 'Help' || c.group === 'Time') && !CANVAS_IDS.has(c.id) && (!editor.readOnly || !EDIT_IDS.has(c.id)))
      // Told apart from a page's own history: this one takes every page back.
      .map((c) => (c.id === 'versions' ? { ...c, label: 'Wiki version history (every page)…', aliases: 'restore backup whole wiki all pages snapshot autosave' } : c))
    return [...wiki, ...board]
  }
  // A board that can't be changed (a snapshot link, the view link, a presentation) offers looking, not editing.
  if (editor.readOnly) return list.filter((c) => (LOOK_GROUPS.has(c.group) && !EDIT_IDS.has(c.id)) || LOOK_IDS.has(c.id) || (!editor.running && RUN_IDS.has(c.id)))
  return list
}

const LOOK_GROUPS = new Set(['Board', 'View', 'Help'])
/** Board commands that only mean something on a canvas. */
const CANVAS_IDS = new Set(['export-image', 'copy-image', 'import', 'export', 'flowstate', 'meeting', 'meeting-recording', 'guide', 'check'])
const EDIT_IDS = new Set(['versions', 'import', 'flowstate', 'meeting', 'meeting-recording', 'guide'])
const LOOK_IDS = new Set(['emote', 'chat', 'select-all', 'comments', 'run-history'])
/** Runs work on boards that can't be changed (nothing is recorded); not while one is under way. */
const RUN_IDS = new Set(['run', 'run-here'])

/** Commands whose label, group or aliases contain every word of `query`, best first. */
export function matchCommands(list: Command[], query: string): Command[] {
  const words = query.toLowerCase().replace(/^>/, '').split(/\s+/).filter(Boolean)
  if (!words.length) return list
  return list
    .map((c) => {
      const label = c.label.toLowerCase()
      const hay = `${label} ${c.group.toLowerCase()} ${(c.aliases ?? '').toLowerCase()}`
      if (!words.every((w) => hay.includes(w))) return null
      const score = (label.startsWith(words[0]) ? 3 : 0) + (label.includes(words[0]) ? 2 : 0) - label.length / 100
      return { c, score }
    })
    .filter((x): x is { c: Command; score: number } => !!x)
    .sort((a, z) => z.score - a.score)
    .map((x) => x.c)
}

export const kindLabel = (k: keyof typeof KIND_LABELS) => KIND_LABELS[k]

/** Timers, logging time, the timesheet, and showing what's assigned to someone. */
function timeCommands(editor: Editor) {
  const out: { id: string; label: string; group: string; keys?: string; aliases: string; run: () => void }[] = []
  const aliases = 'time tracking track timer stopwatch hours log timesheet work spent'
  const mine = editor.myTimer
  const target = editor.timeTarget
  if (!editor.readOnly) {
    if (mine) out.push({ id: 'time-stop', label: `Stop the timer (${describeTarget(editor.board, mine.on, mine.label).label})`, group: 'Time', keys: 'Alt T', aliases, run: () => editor.stopTracking() })
    if (!mine || !sameTarget(mine.on, target))
      out.push({ id: 'time-start', label: `Start a timer on ${target ? describeTarget(editor.board, target).label : describeTarget(editor.board, target).label.toLowerCase()}`, group: 'Time', keys: mine ? undefined : 'Alt T', aliases, run: () => editor.startTracking(target) })
    out.push({ id: 'time-log', label: 'Log time by hand…', group: 'Time', aliases, run: () => editor.openTimesheet({ on: target, log: true }) })
  }
  out.push({ id: 'timesheet', label: 'Timesheet: time spent on this board', group: 'Time', aliases: `${aliases} report hours csv invoice`, run: () => editor.openTimesheet({}) })
  for (const name of peopleOn(editor.board).filter((n) => editor.board.items.some((i) => i.assignees?.some((a) => a.toLowerCase() === n.toLowerCase()))))
    out.push({ id: `assigned-${name}`, label: `Show only what's assigned to ${name}`, group: 'View', aliases: 'assigned assignee owner person filter mine who', run: () => editor.setPersonFilter(name) })
  if (editor.personFilter) out.push({ id: 'assigned-clear', label: 'Show everything (clear the person filter)', group: 'View', aliases: 'assigned filter clear reset', run: () => editor.setPersonFilter(null) })
  return out
}
