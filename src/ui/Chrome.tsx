/** The floating controls around the canvas. */

import { type ReactNode, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { TimeChip } from './TimeTracking'
import { AccountMenu } from './accounts/AccountMenu'
import { useDialog } from './useDialog'
import { preloadAi } from './lazyAi'
import { createPortal } from 'react-dom'
import { TOOLS, type Tool } from '../editor/Editor'
import { SHORTCUTS } from './shortcuts'
import { FILLS, FLOW_SHAPES, type FlowShape, INKS } from '../model/types'
import { STICKY_MIXED, type StickyChoice } from '../model/stickyColor'
import { BoardsIcon, CheckIcon, CodeToolIcon, SequenceIcon, CommentsIcon, DrawingIcon, HandDrawnIcon, FitIcon, FlowShapeIcon, HelpIcon, ImageIcon, MenuIcon, MinusIcon, MoreIcon, MoreToolsIcon, PlayIcon, PlusIcon, RedoIcon, SearchIcon, TOOL_ICONS, UndoIcon, AssistantIcon } from './icons'
import { ink } from './paint'
import { THEMES } from './theme'
import { useUi } from './uiContext'
import { useEditor } from './useEditor'
import { useEscape } from './useEscape'
import { isWiki } from '../model/wiki'
import { focusFirst, moveFocus } from './menuKeys'
import { canSketch } from '../model/sketch'
import { useWorkspace } from './useWorkspace'
import { AiChip } from './AiConnect'
import { LiveBar } from './Live'
import { appName } from '../store/brand'
import { useClickAway } from './useClickAway'
import { isFolded, refold } from './topBarFold'
import { PROBLEM, staysUntilClosed } from './statusStays'

/** A label with an optional key shown on hover, positioned by the parent's `data-tip-side`. */
function Tip({ label, keys }: { label: string; keys?: string }) {
  return (
    <span className="tip" role="tooltip">
      {label}
      {keys && keys.split(' ').map((k) => <kbd key={k}>{k}</kbd>)}
    </span>
  )
}

/** Buttons in floating panels never take focus from the board, so shortcuts keep working. */
const keepFocus = (e: React.MouseEvent) => e.preventDefault()

const BOARD_ICONS = ['🚗', '🏎️', '🔧', '🛠️', '🏠', '🌱', '📚', '🎮', '🎵', '🎬', '🍕', '✈️', '🏕️', '💡', '🧠', '📈', '💼', '🎨', '📷', '🐶', '🐱', '⚽', '🎉', '❤️', '⭐', '🔥', '🚀', '🧪', '💻', '📝', '🗺️', '🧩', '🎲', '🏋️', '🍳', '🛒', '💰', '📅', '🎁', '🌍']

/** The board's emoji, next to its title: click to pick one. */
function BoardIcon() {
  const editor = useEditor()
  const ws = useWorkspace()
  const [open, setOpen] = useState(false)
  const icon = editor.board.icon
  const what = editor.board.kind === 'wiki' ? 'wiki' : 'board'
  // The browser tab shows it too.
  useEffect(() => {
    const t = editor.board.title || 'Untitled board'
    document.title = `${icon ? `${icon} ` : ''}${t} · ${appName()}`
  }, [icon, editor.board.title, ws.version])
  if (ws.viewOnly && !icon) return null
  return (
    <div className="anchor">
      <button
        className={`board-icon${icon ? '' : ' empty'}`}
        aria-label={icon ? `Change the ${what} icon` : `Pick a ${what} icon`}
        title={icon ? `Change the ${what} icon` : `Pick an icon for this ${what}`}
        disabled={ws.viewOnly}
        onMouseDown={keepFocus}
        onClick={() => setOpen(!open)}
      >
        {icon ?? (
          <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true">
            <circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" strokeWidth="1.8" />
            <path d="M8.5 14.5c.9 1.2 2.1 1.8 3.5 1.8s2.6-.6 3.5-1.8" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
            <circle cx="9" cy="10" r="1.2" fill="currentColor" />
            <circle cx="15" cy="10" r="1.2" fill="currentColor" />
          </svg>
        )}
      </button>
      {open && (
        <Popover onClose={() => setOpen(false)} className="icon-picker">
          <div className="icon-grid">
            {BOARD_ICONS.map((e) => (
              <button
                key={e}
                className={e === icon ? 'on' : ''}
                aria-label={`Use ${e} as the board icon`}
                title={e === icon ? 'The icon now' : undefined}
                onClick={() => {
                  editor.setBoardIcon(e)
                  setOpen(false)
                }}
              >
                {e}
              </button>
            ))}
          </div>
          {icon && (
            <button
              className="icon-clear"
              onClick={() => {
                editor.setBoardIcon(null)
                setOpen(false)
              }}
            >
              No icon
            </button>
          )}
        </Popover>
      )}
    </div>
  )
}

function Popover({ onClose, children, className = '' }: { onClose: () => void; children: ReactNode; className?: string }) {
  useEscape(onClose)
  const ref = useRef<HTMLDivElement>(null)
  // A press anywhere else closes it; its own button (just before it) toggles it.
  useClickAway(ref, onClose, () => ref.current?.previousElementSibling)
  // Opened from the keyboard (its button has focus; a click keeps focus on the board): the
  // first item takes focus, and the arrows move through the rest.
  useEffect(() => {
    const opener = document.activeElement?.tagName === 'BUTTON' ? (document.activeElement as HTMLElement) : null
    if (opener) focusFirst(ref.current)
    // ...and back to its button when it closes, unless something else (a dialog) took the keyboard.
    return () => {
      if (opener?.isConnected && (!document.activeElement || document.activeElement === document.body || ref.current?.contains(document.activeElement))) opener.focus()
    }
  }, [])
  return (
    <div ref={ref} className={`popover ${className}`} role="menu" onKeyDown={moveFocus}>
      {children}
    </div>
  )
}

function MenuItem({ label, keys, onClick, checked }: { label: string; keys?: string; onClick: () => void; checked?: boolean }) {
  return (
    <button role={checked === undefined ? 'menuitem' : 'menuitemcheckbox'} aria-checked={checked} className="menu-item" onMouseDown={keepFocus} onClick={onClick}>
      {checked !== undefined && <span className="check">{checked && <CheckIcon />}</span>}
      <span>{label}</span>
      {keys && <kbd>{keys}</kbd>}
    </button>
  )
}

const SAVE_LABELS = { saved: 'Saved', saving: 'Saving…', unsaved: 'Saving…', error: 'Not saved' } as const

/** Whether the board is safely stored, and where. */
function SaveState() {
  const ws = useWorkspace()
  const ui = useUi()
  if (ws.readOnly) return null
  const tip = ws.persistent
    ? `${SAVE_LABELS[ws.saveState]} in this browser${ws.fileName ? ` · file: ${ws.fileName}` : ''}`
    : 'Not kept in this browser (it doesn’t keep data here). Save to a file to keep it'
  return (
    <span className={`save-state has-tip ${ws.persistent ? ws.saveState : 'error'}`}>
      <i aria-hidden="true" />
      {/* A problem is spelled out, not left to a red dot. */}
      {(!ws.persistent || ws.saveState === 'error') && (
        <button className="save-warning" aria-label="Not saved: save to a file" onMouseDown={keepFocus} onClick={() => (ws.canWriteFiles ? ui.saveFile() : ui.download())}>
          Not saved
        </button>
      )}
      <span className="sr-only">{tip}</span>
      {/* Only problems are announced, not every save. */}
      <span className="sr-only" aria-live="polite">
        {!ws.persistent || ws.saveState === 'error' ? tip : ''}
      </span>
      <Tip label={tip} />
    </span>
  )
}

export function TopLeft() {
  const editor = useEditor()
  const ui = useUi()
  const ws = useWorkspace()
  const [open, setOpen] = useState(false)
  const close = () => setOpen(false)
  const run = (f: () => void) => () => {
    close()
    f()
  }
  return (
    <div className="island top-left no-canvas">
      <div className="brand">
        <span className="wordmark" title={appName()}>
          {appName()}
        </span>
      </div>
      <span className="divider" />
      <button className="icon-btn has-tip" aria-label={ws.inboxUnread ? `Your boards and inbox, ${ws.inboxUnread} new` : 'Your boards'} onMouseDown={keepFocus} onClick={ui.openBoards}>
        <BoardsIcon />
        {ws.inboxUnread > 0 && (
          <span className="home-badge" aria-hidden="true">
            {ws.inboxUnread > 9 ? '9+' : ws.inboxUnread}
          </span>
        )}
        <Tip label={ws.inboxUnread ? 'Your boards and inbox' : 'Your boards'} keys="Ctrl O" />
      </button>
      {editor.board.parent && <ParentCrumb />}
      <BoardIcon />
      <input
        className="board-title"
        value={editor.board.title}
        aria-label={editor.board.kind === 'wiki' ? 'Wiki name' : 'Board name'}
        spellCheck={false}
        readOnly={ws.viewOnly}
        onChange={(e) => editor.setTitle(e.target.value)}
        onKeyDown={(e) => (e.key === 'Enter' || e.key === 'Escape') && (e.target as HTMLInputElement).blur()}
      />
      <SaveState />
      <div className="anchor">
        <button className={`icon-btn${open ? ' on' : ''}`} aria-label={editor.board.kind === 'wiki' ? 'Wiki menu' : 'Board menu'} aria-expanded={open} onMouseDown={keepFocus} onClick={() => setOpen(!open)}>
          <MenuIcon />
        </button>
        {open && (
          <Popover onClose={close} className="file-menu">
            <MenuItem label="Your boards…" keys="Ctrl O" onClick={run(ui.openBoards)} />
            <MenuItem label="New board" onClick={run(ui.newBoard)} />
            <MenuItem label="New wiki" onClick={run(() => void ws.newWiki())} />
            <MenuItem label="Open file…" onClick={run(ui.openFile)} />
            <hr />
            {ws.canWriteFiles ? (
              <>
                <MenuItem label={ws.fileName ? `Save to ${ws.fileName}` : 'Save to file…'} keys="Ctrl S" onClick={run(() => ui.saveFile())} />
                <MenuItem label="Save as…" keys="Ctrl Shift S" onClick={run(() => ui.saveFile(true))} />
              </>
            ) : (
              <MenuItem label="Download a copy" keys="Ctrl S" onClick={run(ui.download)} />
            )}
            <MenuItem label="Share…" onClick={run(ui.openShare)} />
            <MenuItem label="Connect an AI assistant…" onClick={run(ui.openAi)} />
            {/* What the board is for, which the assistant goes by (to read, for those who can't change it). */}
            {(!ws.viewOnly || !!editor.board.brief) && <MenuItem label="Brief for the assistant…" onClick={run(ui.openBrief)} />}
            {!ws.viewOnly && <MenuItem label="Version history…" onClick={run(ui.openVersions)} />}
            {!isWiki(editor.board) && (
              <>
                {!ws.viewOnly && (
                  <>
                    <hr />
                    {/* Everything on the board, and everything added to it, drawn by hand. */}
                    <MenuItem label="Hand-drawn board" checked={!!editor.board.sketch} onClick={run(() => editor.setBoardSketch(!editor.board.sketch))} />
                    <MenuItem label="Divide into child boards…" onClick={run(ui.openDivide)} />
                  </>
                )}
                <hr />
                {!ws.viewOnly && <MenuItem label="Import Mermaid, outline, Excalidraw or JSON…" onClick={run(ui.openImport)} />}
                <MenuItem label="Export: image, PDF or Markdown…" keys="Ctrl Shift E" onClick={run(ui.openExport)} />
                <MenuItem label="Export as Mermaid…" onClick={run(() => ui.openImport('export'))} />
              </>
            )}
            <hr />
            <MenuItem label={`The ${appName()} guide`} onClick={run(ui.openGuide)} />
            <MenuItem label="Help and shortcuts" keys="?" onClick={run(ui.openHelp)} />
          </Popover>
        )}
      </div>
    </div>
  )
}

/** On a child board: the board it was divided from, to go back up. */
function ParentCrumb() {
  const editor = useEditor()
  const ws = useWorkspace()
  const parent = editor.board.parent!
  const title = ws.findBoard(parent.key)?.title ?? (parent.title || 'The board it came from')
  return (
    <button className="parent-crumb has-tip" aria-label={`Up to ${title}`} onMouseDown={keepFocus} onClick={() => void ws.openLink({ board: parent.key })}>
      <span className="parent-crumb-title">{title}</span>
      <span aria-hidden="true">›</span>
      <Tip label={`Up to ${title}, the board this came from`} />
    </button>
  )
}

/** How far the top bar has to fold to stay clear of the bar beside it (see topBarFold.ts). */
function useFold(bar: React.RefObject<HTMLDivElement | null>) {
  const [level, setLevel] = useState(0)
  const at = useRef(level)
  at.current = level
  const widths = useRef<number[]>([])
  const measure = useCallback(() => {
    const el = bar.current
    if (!el) return
    // On a phone it has a row to itself (see .top-right in the styles).
    const left = window.innerWidth > 720 ? (el.previousElementSibling?.getBoundingClientRect().right ?? 0) + 12 : 12
    setLevel(refold(at.current, el.getBoundingClientRect().width, window.innerWidth - 12 - left, widths.current))
  }, [bar])
  // Settled before anything is painted, so a narrow window never shows the bars colliding.
  useLayoutEffect(measure, [level, measure])
  useEffect(() => {
    const el = bar.current
    if (!el || typeof ResizeObserver === 'undefined') return
    const watch = new ResizeObserver(measure)
    watch.observe(el)
    if (el.previousElementSibling) watch.observe(el.previousElementSibling)
    window.addEventListener('resize', measure)
    return () => {
      watch.disconnect()
      window.removeEventListener('resize', measure)
    }
  }, [bar, measure])
  return level
}

/** ⋯ at the end of the top bar: theme, the timer, and whatever there isn't room for. */
function TopMore({ children, onTime }: { children: (close: () => void) => ReactNode; onTime: () => void }) {
  const ui = useUi()
  const [open, setOpen] = useState<'menu' | 'themes' | null>(null)
  const close = () => setOpen(null)
  return (
    <div className="anchor">
      <button className={`icon-btn has-tip${open ? ' on' : ''}`} aria-label="More" aria-haspopup="menu" aria-expanded={!!open} onMouseDown={keepFocus} onClick={() => setOpen(open ? null : 'menu')}>
        <MoreIcon />
        {!open && <Tip label="More" />}
      </button>
      {open === 'menu' && (
        <Popover key="menu" onClose={close} className="file-menu top-more">
          {children(close)}
          <MenuItem
            label="Time tracking"
            onClick={() => {
              close()
              onTime()
            }}
          />
          <MenuItem label="Theme…" onClick={() => setOpen('themes')} />
        </Popover>
      )}
      {open === 'themes' && (
        <Popover key="themes" onClose={close} className="theme-menu">
          <div className="popover-title">Theme</div>
          {THEMES.map((t) => (
            <button
              key={t.id}
              role="menuitemradio"
              aria-checked={ui.theme === t.id}
              className={`theme-option${ui.theme === t.id ? ' on' : ''}`}
              onMouseDown={keepFocus}
              onClick={() => ui.setTheme(t.id)}
            >
              <span className={`theme-swatch swatch-${t.id}`} aria-hidden="true">
                <i />
                <i />
                <i />
              </span>
              <span>
                <strong>{t.label}</strong>
                <small>{t.hint}</small>
              </span>
            </button>
          ))}
        </Popover>
      )}
    </div>
  )
}

export function TopRight() {
  const editor = useEditor()
  const ws = useWorkspace()
  const ui = useUi()
  const bar = useRef<HTMLDivElement>(null)
  const level = useFold(bar)
  const [timing, setTiming] = useState(false)
  const wiki = isWiki(editor.board)
  // On a server with accounts every board is live, and Share is how people get it: always there
  // for those who can manage it.
  const share = !ws.readOnly && (!ws.liveInfo || (ws.liveInfo.account && ws.managesBoard))
  const present = !wiki
  const comments = !wiki
  const run = (close: () => void, f: () => void) => () => {
    close()
    f()
  }
  return (
    <div ref={bar} className="island top-right no-canvas">
      <AiChip bridge={ui.ai} onClick={ui.openAi} />
      <LiveBar onOpen={ui.openShare} />
      {share && !isFolded('share', level) && (
        <button className="share-btn has-tip" aria-label="Share" onMouseDown={keepFocus} onClick={ui.openShare}>
          <span>Share</span>
          <Tip label="Invite friends to this board" />
        </button>
      )}
      <button
        className={`ask-btn has-tip${ui.assistant ? ' on' : ''}`}
        aria-label="Ask AI"
        aria-pressed={ui.assistant}
        onPointerEnter={() => void preloadAi()}
        onFocus={() => void preloadAi()}
        onMouseDown={keepFocus}
        onClick={ui.toggleAssistant}
      >
        <AssistantIcon />
        {!isFolded('ask', level) && <span>Ask AI</span>}
        <Tip label="Chat with this board" keys="Ctrl J" />
      </button>
      {present && !isFolded('present', level) && (
        <button className="present-btn has-tip" aria-label="Present" onMouseDown={keepFocus} onClick={ui.present}>
          <PlayIcon />
          <span>Present</span>
          <Tip label="Frames become slides" keys="Shift P" />
        </button>
      )}
      <TimeChip open={timing} onOpen={setTiming} />
      <button className={`search-pill${isFolded('search', level) ? ' has-tip' : ''}`} aria-label="Search or run a command" onMouseDown={keepFocus} onClick={() => editor.setSearchOpen(true)}>
        <SearchIcon />
        {isFolded('search', level) ? (
          <Tip label="Search or run a command" keys="Ctrl K" />
        ) : (
          <>
            <span>Search or run a command</span>
            <kbd>Ctrl K</kbd>
          </>
        )}
      </button>
      {comments && !isFolded('comments', level) && (
        <button
          className={`icon-btn has-tip${editor.notesOpen ? ' on' : ''}`}
          aria-label="Comments"
          aria-pressed={editor.notesOpen}
          onMouseDown={keepFocus}
          onClick={() => editor.toggleNotes()}
        >
          <CommentsIcon />
          <Tip label="Comments" keys="Alt C" />
        </button>
      )}
      {!isFolded('help', level) && (
        <button className="icon-btn has-tip" aria-label="Help and shortcuts" onMouseDown={keepFocus} onClick={ui.openHelp}>
          <HelpIcon />
          <Tip label="Help and shortcuts" keys="?" />
        </button>
      )}
      <TopMore onTime={() => setTiming(true)}>
        {(close) => (
          <>
            {share && isFolded('share', level) && <MenuItem label="Share…" onClick={run(close, ui.openShare)} />}
            {present && isFolded('present', level) && <MenuItem label="Present" keys="Shift P" onClick={run(close, ui.present)} />}
            {comments && isFolded('comments', level) && <MenuItem label="Comments" keys="Alt C" onClick={run(close, () => editor.toggleNotes())} />}
            {isFolded('help', level) && <MenuItem label="Help and shortcuts" keys="?" onClick={run(close, ui.openHelp)} />}
          </>
        )}
      </TopMore>
      <AccountMenu onAdmin={ui.openAdmin} onInbox={ui.openBoards} />
    </div>
  )
}

/** The rail, grouped by what the tools are for. */
const GROUPS: { label: string; tools: Tool[] }[] = [
  { label: 'Pick and move', tools: ['select', 'hand'] },
  { label: 'Write', tools: ['sticky', 'text', 'comment'] },
  { label: 'Think it through', tools: ['mind', 'flow', 'connector'] },
  { label: 'Draw', tools: ['rect', 'ellipse', 'pen', 'frame'] },
]

/** Tables, plans and data: behind one button, each with what it's for. Their keys work as ever. */
const MORE: { tool: Tool; hint: string }[] = [
  { tool: 'table', hint: 'Rows and columns; or paste cells from a spreadsheet' },
  { tool: 'kanban', hint: 'Cards in columns, with dates' },
  { tool: 'timeline', hint: 'Lanes of events and milestones' },
  { tool: 'data', hint: 'One set of records, shown as a table, Kanban, timeline, calendar or gallery' },
]

export function ToolRail() {
  const editor = useEditor()
  const ui = useUi()
  const [more, setMore] = useState(false)
  const [hand, setHand] = useState(false)
  const hidden = MORE.find((m) => m.tool === editor.tool)
  // On a phone the rail is a sideways-scrolling bar, which would clip its panels: they go above it, on the page.
  const place = (node: ReactNode) => (node && typeof matchMedia !== 'undefined' && matchMedia('(max-width: 720px)').matches ? createPortal(node, document.body) : node)
  const toolButton = (tool: Tool) => {
    const t = TOOLS.find((x) => x.tool === tool)!
    return (
      <button
        key={tool}
        className={`tool has-tip${editor.tool === tool ? ' active' : ''}`}
        aria-label={t.label}
        aria-pressed={editor.tool === tool}
        // The note tool is the colour its notes will be (taking turns, it stays the usual yellow).
        style={tool === 'sticky' && editor.stickyColor !== STICKY_MIXED && editor.stickyColor !== FILLS[0][1] ? ({ '--sticky-icon': editor.stickyColor } as React.CSSProperties) : undefined}
        onMouseDown={keepFocus}
        onClick={() => {
          setMore(false)
          editor.setTool(tool)
        }}
      >
        {TOOL_ICONS[tool]}
        {/* (The pad of note colours opens right beside its button: the tip would lie over it.) */}
        {!(tool === 'sticky' && editor.tool === 'sticky') && <Tip label={t.label} keys={t.key.toUpperCase()} />}
      </button>
    )
  }
  return (
    <nav className="island tool-rail no-canvas" aria-label="Tools">
      {GROUPS.map((group) => (
        <div className="tool-group" role="group" aria-label={group.label} key={group.label}>
          {group.tools.map(toolButton)}
          {group.label === 'Draw' && (
            <button
              className="tool has-tip"
              aria-label="Excalidraw drawing"
              onMouseDown={keepFocus}
              onClick={() => {
                setMore(false)
                editor.openDrawing()
              }}
            >
              <DrawingIcon />
              <Tip label="Excalidraw drawing" />
            </button>
          )}
          {group.label === 'Draw' && !editor.readOnly && (
            <button
              className={`tool has-tip${editor.board.sketch || editor.drawByHand || hand ? ' active' : ''}`}
              aria-label="Hand-drawn"
              aria-haspopup="true"
              aria-expanded={hand}
              onMouseDown={keepFocus}
              onClick={() => {
                setMore(false)
                setHand(!hand)
              }}
            >
              <HandDrawnIcon />
              {!hand && <Tip label="Hand-drawn: the selection, new objects or the whole board" keys="Alt H" />}
            </button>
          )}
        </div>
      ))}
      <div className="tool-group" role="group" aria-label="Tables, plans and more">
        <button
          className={`tool has-tip${hidden || more ? ' active' : ''}`}
          aria-label={hidden ? `${TOOLS.find((t) => t.tool === hidden.tool)!.label} (more tools)` : 'Tables, Kanban boards, timelines and more'}
          aria-expanded={more}
          aria-haspopup="true"
          onMouseDown={keepFocus}
          onClick={() => setMore(!more)}
        >
          {hidden ? TOOL_ICONS[hidden.tool] : <MoreToolsIcon />}
          {!more && <Tip label="Tables, Kanban boards, timelines and more" />}
        </button>
      </div>
      {place(more && <MoreFlyout onClose={() => setMore(false)} onImage={ui.openImage} />)}
      {place(hand && !more && <HandFlyout onClose={() => setHand(false)} />)}
      {place(!more && editor.flowPalette && <FlowFlyout />)}
      {place(!more && editor.tool === 'pen' && <PenFlyout />)}
      {place(!more && !hand && editor.tool === 'sticky' && <StickyFlyout />)}
    </nav>
  )
}

/** The tools behind the rail's last button: pick one and it's the current tool (or it's added). */
function MoreFlyout({ onClose, onImage }: { onClose: () => void; onImage: () => void }) {
  const editor = useEditor()
  const ref = useRef<HTMLDivElement>(null)
  useEscape(onClose)
  useEffect(() => {
    focusFirst(ref.current)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  // A press anywhere else closes it (the rail's own button toggles it).
  useClickAway(ref, onClose, () => document.querySelector('.tool-rail [aria-haspopup][aria-expanded="true"]'))
  const pick = (run: () => void) => () => {
    onClose()
    run()
  }
  return (
    <div className="flyout island more-flyout" ref={ref} role="menu" aria-label="More tools" onKeyDown={moveFocus}>
      <div className="popover-title">Tables, plans and more</div>
      {MORE.map(({ tool, hint }) => {
        const t = TOOLS.find((x) => x.tool === tool)!
        return (
          <button key={tool} role="menuitem" className={`flyout-option${editor.tool === tool ? ' on' : ''}`} onMouseDown={keepFocus} onClick={pick(() => editor.setTool(tool))}>
            {TOOL_ICONS[tool]}
            <span>
              {t.label}
              <small>{hint}</small>
            </span>
            <kbd>{t.key.toUpperCase()}</kbd>
          </button>
        )
      })}
      <button role="menuitem" className="flyout-option" onMouseDown={keepFocus} onClick={pick(onImage)}>
        <ImageIcon />
        <span>
          Image
          <small>Or paste or drop one on the board</small>
        </span>
      </button>
      <button role="menuitem" className="flyout-option" onMouseDown={keepFocus} onClick={pick(() => editor.addCode())}>
        <CodeToolIcon />
        <span>
          Code block
          <small>Code with colours; or paste a fenced block</small>
        </span>
      </button>
      <button role="menuitem" className="flyout-option" onMouseDown={keepFocus} onClick={pick(() => editor.addSequence())}>
        <SequenceIcon />
        <span>
          Sequence diagram
          <small>Who sends what to whom, in order; built from the keyboard</small>
        </span>
        <kbd>U</kbd>
      </button>
    </div>
  )
}

/** Canvas-local point under the pointer, or null when it isn't over the board. */
function overCanvas(x: number, y: number) {
  const el = document.elementFromPoint(x, y)
  const canvas = el?.closest<HTMLElement>('.canvas')
  if (!canvas || el?.closest('.no-canvas')) return null
  const r = canvas.getBoundingClientRect()
  return { x: x - r.left, y: y - r.top }
}

/** The flowchart shapes: click one then click the board, or drag one straight onto the board. Stays open while you build. */
function FlowFlyout() {
  const editor = useEditor()
  const [ghost, setGhost] = useState<{ shape: FlowShape; x: number; y: number } | null>(null)
  const drag = useRef<{ shape: FlowShape; x: number; y: number; moved: boolean } | null>(null)
  return (
    <div className="flyout island flow-palette" role="listbox" aria-label="Flowchart shapes">
      <div className="popover-title flyout-head">
        <span>Flowchart shapes</span>
        <button className="icon-close" aria-label="Close the shape panel" title="Close (Esc)" onMouseDown={keepFocus} onClick={() => editor.closeFlowPalette()}>
          ×
        </button>
      </div>
      {FLOW_SHAPES.map((f, k) => (
        <button
          key={f.shape}
          role="option"
          aria-selected={editor.tool === 'flow' && editor.flowShape === f.shape}
          className={`flyout-option${editor.tool === 'flow' && editor.flowShape === f.shape ? ' on' : ''}`}
          title="Click, then click the board, or drag it onto the board"
          onMouseDown={keepFocus}
          onPointerDown={(e) => {
            if (e.button !== 0) return
            ;(e.currentTarget as Element).setPointerCapture(e.pointerId)
            drag.current = { shape: f.shape, x: e.clientX, y: e.clientY, moved: false }
          }}
          onPointerMove={(e) => {
            const d = drag.current
            if (!d) return
            if (!d.moved && Math.hypot(e.clientX - d.x, e.clientY - d.y) < 5) return
            d.moved = true
            const at = overCanvas(e.clientX, e.clientY)
            editor.paletteDragMove(d.shape, at)
            setGhost(at ? null : { shape: d.shape, x: e.clientX, y: e.clientY })
          }}
          onPointerUp={(e) => {
            const d = drag.current
            drag.current = null
            setGhost(null)
            if (!d) return
            if (!d.moved) return editor.setFlowShape(d.shape)
            const at = overCanvas(e.clientX, e.clientY)
            if (at) editor.paletteDrop(d.shape, at)
            else editor.paletteDragMove(d.shape, null)
          }}
          onPointerCancel={() => {
            drag.current = null
            setGhost(null)
            editor.paletteDragMove(f.shape, null)
          }}
        >
          <FlowShapeIcon shape={f.shape} />
          <span>
            <strong>{f.label}</strong>
            <small>{f.hint}</small>
          </span>
          <kbd>{k + 1}</kbd>
        </button>
      ))}
      <p className="flyout-tip">
        Drag a shape onto the board. Drop it near another shape and it snaps on and connects. <kbd>Tab</kbd> adds the next step.
      </p>
      {ghost &&
        createPortal(
          <div className="palette-ghost" style={{ left: ghost.x, top: ghost.y }} aria-hidden="true">
            <FlowShapeIcon shape={ghost.shape} size={44} />
          </div>,
          document.body,
        )}
    </div>
  )
}

/** What to draw by hand: the selection, new objects (just for this person), or the whole board. */
function HandFlyout({ onClose }: { onClose: () => void }) {
  const editor = useEditor()
  const ref = useRef<HTMLDivElement>(null)
  useEscape(onClose)
  useEffect(() => {
    focusFirst(ref.current)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  useClickAway(ref, onClose, () => document.querySelector('.tool-rail [aria-haspopup][aria-expanded="true"]'))
  const sketchable = editor.selectedItems.filter((i) => canSketch(i.kind)).length
  const option = (label: string, hint: string, on: boolean, run: () => void, keys?: string) => (
    <button role="menuitemcheckbox" aria-checked={on} className={`flyout-option${on ? ' on' : ''}`} onMouseDown={keepFocus} onClick={run}>
      <span className="check">{on && <CheckIcon />}</span>
      <span>
        {label}
        <small>{hint}</small>
      </span>
      {keys && <kbd>{keys}</kbd>}
    </button>
  )
  return (
    <div className="flyout island hand-flyout" ref={ref} role="menu" aria-label="Hand-drawn" onKeyDown={moveFocus}>
      <div className="popover-title">Draw by hand</div>
      {sketchable > 0 &&
        option(
          sketchable === 1 ? 'The selected object' : `The ${sketchable} selected objects`,
          'Wobbly outlines and handwriting, just for these',
          editor.selectionSketched,
          () => editor.setSketch(!editor.selectionSketched),
          'Alt H',
        )}
      {option('New objects', 'What you add from now on (just you, in this browser)', editor.drawByHand, () => editor.setDrawByHand(!editor.drawByHand), sketchable ? undefined : 'Alt H')}
      {option('The whole board', 'Everything here and everything added, for everyone', !!editor.board.sketch, () => editor.setBoardSketch(!editor.board.sketch))}
      {!sketchable && <p className="flyout-tip">Select objects first to draw just those by hand.</p>}
    </div>
  )
}

/** The pad of colours for new sticky notes, there while the note tool is picked. */
function StickyFlyout() {
  const editor = useEditor()
  const pad = (choice: StickyChoice, name: string) => (
    <button
      key={choice}
      className={`swatch pad${choice === STICKY_MIXED ? ' mixed' : ''}${editor.stickyColor === choice ? ' active' : ''}`}
      style={choice === STICKY_MIXED ? undefined : { background: choice }}
      title={name}
      aria-label={name}
      aria-pressed={editor.stickyColor === choice}
      onMouseDown={keepFocus}
      onClick={() => editor.setStickyColor(choice)}
    />
  )
  return (
    <div className="flyout island sticky-flyout" role="group" aria-label="Colour of new sticky notes">
      <div className="popover-title">New sticky notes</div>
      <div className="swatch-row">
        {FILLS.map(([name, color]) => pad(color, name))}
        {pad(STICKY_MIXED, 'A different colour each time')}
      </div>
      <p className="flyout-tip">
        The colour of the notes you add from now on, however you add them (just you, in this browser).<span className="by-key"> <strong>N</strong> again takes the next one.</span>
      </p>
    </div>
  )
}

function PenFlyout() {
  const editor = useEditor()
  return (
    <div className="flyout island pen-flyout">
      <div className="popover-title">Pen</div>
      <div className="swatch-row">
        {INKS.map(([name, color]) => (
          <button
            key={color}
            className={`swatch${editor.penColor === color ? ' active' : ''}`}
            style={{ background: ink(color) }}
            title={k(name)}
            aria-label={name}
            onMouseDown={keepFocus}
            onClick={() => {
              editor.penColor = color
              editor.emit()
            }}
          />
        ))}
      </div>
      <div className="swatch-row">
        {[2, 4, 8, 14].map((w) => (
          <button
            key={w}
            className={`stroke-width${editor.penWidth === w ? ' active' : ''}`}
            aria-label={`${w} pixel stroke`}
            onMouseDown={keepFocus}
            onClick={() => {
              editor.penWidth = w
              editor.emit()
            }}
          >
            <span style={{ width: w + 2, height: w + 2 }} />
          </button>
        ))}
      </div>
    </div>
  )
}

const k = (name: string) => (name === 'Black' ? 'Ink (adapts to the theme)' : name)

export function BottomLeft() {
  const editor = useEditor()
  return (
    <div className="island bottom-left no-canvas">
      <button className="icon-btn has-tip" aria-label="Undo" disabled={!editor.history.canUndo} onMouseDown={keepFocus} onClick={() => editor.undo()}>
        <UndoIcon />
        <Tip label="Undo" keys="Ctrl Z" />
      </button>
      <button className="icon-btn has-tip" aria-label="Redo" disabled={!editor.history.canRedo} onMouseDown={keepFocus} onClick={() => editor.redo()}>
        <RedoIcon />
        <Tip label="Redo" keys="Ctrl Shift Z" />
      </button>
      <span className="divider" />
      <button className="icon-btn has-tip" aria-label="Zoom out" onMouseDown={keepFocus} onClick={() => editor.zoomBy(1 / 1.25)}>
        <MinusIcon />
        <Tip label="Zoom out" keys="Ctrl −" />
      </button>
      <button className="zoom-readout has-tip" aria-label={`Zoom ${Math.round(editor.camera.zoom * 100)}%: back to 100%`} onMouseDown={keepFocus} onClick={() => editor.setZoom(1)}>
        {Math.round(editor.camera.zoom * 100)}%
        <Tip label="Reset to 100%" />
      </button>
      <button className="icon-btn has-tip" aria-label="Zoom in" onMouseDown={keepFocus} onClick={() => editor.zoomBy(1.25)}>
        <PlusIcon />
        <Tip label="Zoom in" keys="Ctrl +" />
      </button>
      <button className="icon-btn has-tip" aria-label={editor.selection.size ? 'Zoom to the selection' : 'Zoom to fit the board'} onMouseDown={keepFocus} onClick={() => editor.zoomToFit()}>
        <FitIcon />
        <Tip label={editor.selection.size ? 'Fit the selection' : 'Fit the whole board'} keys="Shift 1" />
      </button>
    </div>
  )
}

/** Status messages appear for long enough to read (longer ones longer), then fade; problems, and the end of something waited for, stay until closed. */
export function Toast() {
  const editor = useEditor()
  const [shown, setShown] = useState(false)
  // The words stay while the message fades out, so it never flashes an empty pill.
  const [text, setText] = useState('')
  const last = useRef('')
  const problem = PROBLEM.test(text)
  const stays = staysUntilClosed(text)
  const hide = () => {
    setShown(false)
    last.current = ''
    editor.status = ''
  }
  useEffect(() => {
    if (!editor.status || editor.status === last.current) return
    last.current = editor.status
    setText(editor.status)
    setShown(true)
    if (staysUntilClosed(editor.status)) return
    const t = setTimeout(hide, Math.min(8000, 2400 + editor.status.length * 45))
    return () => clearTimeout(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editor.status, editor])
  return (
    <div className={`toast${shown ? ' show' : ''}${stays ? ' stays' : ''}${problem ? ' problem' : ''}`} role={problem ? 'alert' : 'status'} aria-live={problem ? 'assertive' : 'polite'}>
      {text}
      {stays && shown && (
        <button className="toast-close" aria-label="Close the message" onMouseDown={keepFocus} onClick={hide}>
          ×
        </button>
      )}
    </div>
  )
}

const isKey = (token: string) => /^(Ctrl|Shift|Alt|Tab|Enter|Esc|Space|Delete|Backspace|Home|End|F2|F10|Arrows|arrow|arrows|scroll|[A-Z0-9]|[↑↓←→/?+−#[\]]|1–7|1–9)$/.test(token)

/** What a wiki's Help shows: wiki keys first, without the canvas-only sections. */
const CANVAS_ONLY = new Set(['Tools (with nothing selected)', 'Canvas', 'Presenting', 'Mind maps', 'Flowcharts', 'Tables, Kanban, timelines', 'Pasting', 'Together'])
const WIKI_EVERYWHERE = new Set(['Ctrl K · Ctrl F', 'Ctrl J', 'Ctrl Z / Ctrl Shift Z · Ctrl Y', 'Ctrl S · Ctrl Shift S', 'Ctrl O'])
function sections(wiki: boolean): typeof SHORTCUTS {
  const list = touchFirst() ? SHORTCUTS : [...SHORTCUTS.slice(1), SHORTCUTS[0]]
  if (!wiki) return list
  const kept = list.filter(([title]) => !CANVAS_ONLY.has(title)).map(([title, rows]): (typeof SHORTCUTS)[number] => [title, title === 'Everywhere' ? rows.filter(([k]) => WIKI_EVERYWHERE.has(k)) : rows])
  return [...kept.filter(([t]) => t === 'Wikis'), ...kept.filter(([t]) => t !== 'Wikis')]
}

/** On a touch screen the touch gestures come first; elsewhere they come last. */
const touchFirst = () => !!globalThis.matchMedia?.('(pointer: coarse)').matches

export function Help({ onClose, wiki = false, onGuide, onCredits }: { onClose: () => void; wiki?: boolean; onGuide?: () => void; onCredits?: () => void }) {
  useEscape(onClose)
  const dialogRef = useRef<HTMLDivElement>(null)
  useDialog(dialogRef)
  return (
    <div className="modal-backdrop no-canvas" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal help" ref={dialogRef} role="dialog" aria-modal="true" aria-label="Help and shortcuts">
        <header>
          <h2>Help and shortcuts</h2>
          <button className="icon-btn" aria-label="Close" onClick={onClose}>
            ×
          </button>
        </header>
        <div className="help-body">
          {onGuide && (
            <section className="help-intro" aria-label="Getting started">
              <div className="help-intro-guide">
                <h3>New to {appName()}?</h3>
                <p>The guide explains every part of the app, with a tour board to try things on.</p>
                <button className="primary" onClick={onGuide}>
                  Open the guide
                </button>
              </div>
              <ul className="help-essentials">
                <li>
                  <kbd>Ctrl</kbd> <kbd>K</kbd> finds anything and runs any command
                </li>
                <li>
                  <strong>Right-click</strong> shows what something can do
                </li>
                <li>
                  <strong>Double-click</strong> empty space for a sticky note
                </li>
                <li>
                  <kbd>M</kbd> or <kbd>D</kbd>, then <kbd>Tab</kbd>: a mind map or a flowchart, one idea after another
                </li>
                <li>
                  <kbd>Ctrl</kbd> <kbd>O</kbd> lists your boards and wikis
                </li>
              </ul>
            </section>
          )}
          <div className="help-grid">
            {sections(wiki).map(([title, rows]) => (
              <section key={title}>
                <h3>{title}</h3>
                <dl>
                  {rows.map(([keys, what]) => (
                    <div key={keys}>
                      <dt>
                        {keys.split(' · ').map((part, i) => (
                          <span key={i}>
                            {i > 0 && <span className="or">or</span>}
                            {part.split(' ').map((x, j) =>
                              isKey(x) && !(x === '/' && part !== '/') ? <kbd key={j}>{x}</kbd> : <span key={j}> {x} </span>,
                            )}
                          </span>
                        ))}
                      </dt>
                      <dd>{what}</dd>
                    </div>
                  ))}
                </dl>
              </section>
            ))}
          </div>
          {onCredits && (
            <p className="help-credits">
              BrainCraft is built with open-source projects.{' '}
              <button className="link" onClick={onCredits}>
                Credits and licences
              </button>
            </p>
          )}
        </div>
      </div>
    </div>
  )
}
