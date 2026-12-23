import { LockIcon, MoreIcon } from './icons'
import * as B from '../model/board'
import { isDrawing } from '../model/excalidraw'
import { canSketch } from '../model/sketch'
import { canFitToContent } from '../model/fitText'
import { rectToWorld } from '../model/camera'
import { intersects } from '../model/geom'
import * as RX from '../model/reactions'
import { canHaveStatus, STATUSES, statusInfo } from '../model/status'
import { hasSketch, sketchToBoard } from './sketch'
import { ink } from './paint'
import { BRANCHES, FILLS, FLOW_SHAPES, type FlowShape, INKS, type Kind, MIND_ROOT_COLOR, isWidget, usesInk } from '../model/types'
import { useCallback, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { type MenuOpener, useButtonMenu } from './menuKeys'
import { AssignMenu, TrackMenu } from './TimeTracking'
import { canLink, describeLink, type ItemLink } from '../model/itemLink'
import { mentionCandidates, objectLabel } from '../model/notes'
import { targetFromUrl } from '../store/deepLink'
import { useWorkspace } from './useWorkspace'
import { mapDetailOf, meetingFrameOf, reviewMeeting, showDetail } from './meetingFiles'
import { clock } from '../model/meeting'
import { DETAILS, type Detail } from '../model/meetingReview'
import { followLink } from './followLink'
import { useUi } from './uiContext'
import { useEditor } from './useEditor'
import { useMedia } from './useMedia'
import { copyText } from './copyText'
import { setNumbered, toMermaidSequence } from '../model/sequence'

/** A toolbar too wide for the screen scrolls sideways with an ordinary mouse wheel. */
const scrollSideways = (e: React.WheelEvent<HTMLElement>) => {
  const el = e.currentTarget
  if (e.deltaY && el.scrollWidth > el.clientWidth) el.scrollLeft += e.deltaY
}

/** Clicking a button here leaves the keyboard with the board, so Ctrl Z, Delete and arrows still work. */
const keepCanvasKeys = (e: React.MouseEvent) => {
  if ((e.target as Element).closest('button')) e.preventDefault()
}

/** Floating controls above the selection: colour, text size, mind-map and arrangement actions. */
/** Objects whose toolbar has Fit (shapes and notes have it in their menu, beside the text sizes). */
const FIT_BUTTON = new Set<Kind>(['frame', 'kanban', 'table', 'data', 'code', 'text'])

export function SelectionToolbar() {
  const editor = useEditor()
  const ui = useUi()
  const [size, setSize] = useState({ w: 0, h: 40 })
  const width = size.w
  // Measure the bar so it can be kept fully on screen and clear of the tool rail. A resize
  // observer, not a read after every render: that would force a layout of the whole board.
  const observer = useRef<ResizeObserver | null>(null)
  const ref = useCallback((el: HTMLDivElement | null) => {
    observer.current?.disconnect()
    observer.current = null
    if (!el || typeof ResizeObserver === 'undefined') return
    observer.current = new ResizeObserver(([e]) => {
      const w = Math.round(e.borderBoxSize?.[0]?.inlineSize ?? el.offsetWidth)
      const h = Math.round(e.borderBoxSize?.[0]?.blockSize ?? el.offsetHeight)
      setSize((s) => (s.w === w && s.h === h ? s : { w, h }))
    })
    observer.current.observe(el)
  }, [])
  // How the ⋯ menu opens Link, Assign and Time while their buttons are off the bar.
  const linkOpener: MenuOpener = useRef(null)
  const assignOpener: MenuOpener = useRef(null)
  const timeOpener: MenuOpener = useRef(null)
  // A phone has no room for it beside what's selected: one row along the bottom, and the board
  // slides up if that row would cover the selection.
  const docked = useMedia('(max-width: 480px)')
  const dragging = editor.drag.type !== 'none'
  const picked = docked ? `${[...editor.selection].join()}/${editor.selectedConnector ?? ''}` : ''
  useEffect(() => {
    if (docked && !dragging) editor.keepSelectionClear()
  }, [docked, dragging, picked, editor])
  if (dragging || editor.editing || editor.shapePicker || ui.menu) return null
  const { board } = editor
  let anchor: { x: number; y: number }
  /** Where it goes if there's no room above (its top edge). */
  let below: number | null = null
  let palette: readonly [string, string][]
  const items = editor.selectedItems
  const mind = editor.single?.kind === 'mind' ? editor.single : undefined

  if (editor.selectedConnector !== null) {
    const c = B.getConnector(board, editor.selectedConnector)
    const r = c && B.connectorRoute(board, c)
    if (!r) return null
    const s = editor.screenRect({ x: r.mid.x, y: r.mid.y, w: 0, h: 0 })
    // Clear of the whole line, so a second click (to label it) lands on the line, not a button.
    const xs = r.points.map((p) => p.x)
    const ys = r.points.map((p) => p.y)
    const box = editor.screenRect({ x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) })
    anchor = { x: s.x, y: box.y - 20 }
    below = box.y + box.h + 20
    palette = INKS
  } else if (items.length) {
    const bounds = B.bounds(board, editor.selection)
    if (!bounds) return null
    const r = editor.screenRect(bounds)
    // Flowchart shapes have "add a step" arrows just outside them: keep clear of those.
    const gap = items.some((i) => i.kind === 'flow') ? 40 : 16
    anchor = { x: r.x + r.w / 2, y: r.y - gap }
    below = r.y + r.h + gap
    if (items.every((i) => i.kind === 'mind')) {
      palette = mind?.parent === undefined && mind ? [['Ink', MIND_ROOT_COLOR], ...BRANCHES] : BRANCHES
    } else palette = items.every((i) => usesInk(i.kind)) ? INKS : FILLS
  } else return null

  const connector = editor.selectedConnector !== null ? B.getConnector(board, editor.selectedConnector) : undefined
  const flows = items.filter((i) => i.kind === 'flow')
  // Clear of the tool rail on the left (on phones it sits at the bottom instead).
  // (and of the flowchart shape panel beside it, when that's open).
  // (The rail ends at 62px, or 94px and 128px where short screens give it two or three columns;
  // the panel is 270px wide, 12px to its right.)
  const rail = editor.viewport.h <= 450 ? 128 : editor.viewport.h <= 660 ? 94 : 62
  // (The pad of note colours is 326px wide.)
  const leftInset = editor.viewport.w > 720 ? (editor.flowPalette ? rail + 292 : editor.tool === 'sticky' ? rail + 348 : rail + 6) : 12
  const minX = leftInset + width / 2
  // ...and clear of the comments panel or assistant on the right.
  const maxX = editor.viewport.w - editor.rightInset - 12 - width / 2
  const x = maxX < minX ? minX : Math.min(Math.max(anchor.x, minX), maxX)
  // Above the selection unless that's under the top bar or covers more of the board than below.
  const covered = (top: number) => {
    const box = rectToWorld(editor.camera, { x: x - width / 2, y: top, w: width, h: size.h })
    let area = 0
    const overlap = (r: { x: number; y: number; w: number; h: number }) =>
      intersects(box, r) ? (Math.min(box.x + box.w, r.x + r.w) - Math.max(box.x, r.x)) * (Math.min(box.y + box.h, r.y + r.h) - Math.max(box.y, r.y)) : 0
    for (const i of board.items) if (!editor.selection.has(i.id)) area += overlap(i)
    // Lines count too (each stretch as a thin box), and the selection's own handles just around it.
    const pad = 8 / editor.camera.zoom
    for (const c of board.connectors) {
      const pts = B.connectorRoute(board, c)?.points ?? []
      for (let k = 1; k < pts.length; k++) {
        const [p, q] = [pts[k - 1], pts[k]]
        area += overlap({ x: Math.min(p.x, q.x) - pad, y: Math.min(p.y, q.y) - pad, w: Math.abs(p.x - q.x) + 2 * pad, h: Math.abs(p.y - q.y) + 2 * pad })
      }
    }
    const sel = B.bounds(board, editor.selection)
    if (sel) area += overlap({ x: sel.x - 4 * pad, y: sel.y - 4 * pad, w: sel.w + 8 * pad, h: sel.h + 8 * pad }) * 0.5
    return area
  }
  // Below the top bar, and below whatever stacks under it: "Since you were here", the timer, the
  // "Watching live" banner, a welcome or news banner. (The board fills the window, so the stack's
  // page position is its position here too.)
  const stack = document.querySelector('.top-stack')?.getBoundingClientRect()
  const topLimit = stack && stack.height ? Math.max(64, stack.bottom + 8) : 64
  const aboveTop = anchor.y - size.h
  // On phones the tool rail and zoom bar take the bottom ~130px.
  // On desktops the status key, hint and zoom bar sit along the bottom; on phones the tool rail too.
  // Over the minimap's corner, keep above the minimap (200 × 136, 12px in from the edges).
  const overMinimap = editor.viewport.w > 720 && x + width / 2 > editor.viewport.w - editor.rightInset - 12 - 200
  const bottomLimit = editor.viewport.w > 720 ? (overMinimap ? 160 : 64) : 140
  const fitsBelow = below !== null && below + size.h < editor.viewport.h - bottomLimit
  const useBelow = fitsBelow && (aboveTop < topLimit || (width > 0 && covered(below!) < covered(aboveTop) * 0.5))
  const y = useBelow ? below! : Math.max(anchor.y, topLimit + size.h)
  const plain = (i: (typeof items)[number]) => i.kind !== 'image' && i.kind !== 'link' && i.kind !== 'code' && i.kind !== 'sequence' && !isWidget(i.kind)
  const hasFontSize = items.some((i) => i.kind !== 'mind' && i.kind !== 'pen' && plain(i))
  const colorable = !items.length || items.some(plain)
  const current = items[0]?.color

  const one = editor.single
  const sequence = items.length === 1 ? items[0].sequence : undefined
  const locked = items.length > 0 && items.every((i) => i.locked)
  const statusable = items.some((i) => canHaveStatus(i.kind))
  const linkable = !editor.readOnly && items.length > 0 && items.every((i) => canLink(i.kind))
  // Link, Assign and Time sit on the bar once they have something to show; until then they're in More.
  const linked = items.some((i) => i.linkTo)
  const assigned = items.some((i) => i.assignees?.length)
  const timer = editor.myTimer?.on
  const timed = !!one && (!!one.estimate || (!!timer && 'item' in timer && timer.item === one.id) || (board.time ?? []).some((e) => !!e.on && 'item' in e.on && e.on.item === one.id))
  const opens = (menu: MenuOpener) => (from: HTMLElement, keyboard: boolean) => menu.current?.(from, keyboard)
  const shown = (color: string) => (palette === INKS ? ink(color) : color)
  // The colours are one stop for Tab; arrow keys move between them.
  const swatches = (
    <div
      className="swatches"
      role="group"
      aria-label="Colour"
      onKeyDown={(e) => {
        if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return
        const all = [...e.currentTarget.querySelectorAll<HTMLButtonElement>('.swatch')]
        const at = all.indexOf(document.activeElement as HTMLButtonElement)
        e.preventDefault()
        e.stopPropagation()
        all[(at + (e.key === 'ArrowRight' ? 1 : all.length - 1)) % all.length]?.focus()
      }}
    >
      {palette.map(([name, color], k) => (
        <button
          key={name + color}
          tabIndex={current === color || (!palette.some(([, c]) => c === current) && k === 0) ? 0 : -1}
          className={`swatch${current === color ? ' active' : ''}`}
          // Ink and line colours as the board draws them in this theme (black ink is light on a dark board).
          style={{ background: shown(color) }}
          title={palette === INKS && name === 'Black' ? 'Ink (adapts to the theme)' : name}
          aria-label={palette === INKS && name === 'Black' ? 'Ink' : name}
          aria-pressed={current === color}
          onClick={() => editor.setColor(color)}
        />
      ))}
    </div>
  )

  // The rarer actions, in the ⋯ menu so the bar stays short and Delete stays in view.
  const more: MoreEntry[] = []
  if (items.length > 0) more.push({ group: 'edit', label: 'Duplicate', keys: 'Ctrl D', run: () => editor.duplicate() })
  if (items.length > 0 && !locked) more.push({ group: 'edit', label: 'Lock', keys: 'Ctrl Shift L', title: 'Can’t be moved or changed by accident', run: () => editor.setLocked(true) })
  if (items.length > 0 && !mind) {
    more.push({ group: 'layer', label: 'Bring to front', keys: 'Ctrl ]', title: 'Draw on top of everything', run: () => editor.bringToFront() })
    more.push({ group: 'layer', label: 'Send to back', keys: 'Ctrl [', title: 'Draw under everything', run: () => editor.sendToBack() })
  }
  if (!editor.readOnly && items.some((i) => canSketch(i.kind)))
    more.push({
      group: 'look',
      label: 'Hand-drawn',
      keys: 'Alt H',
      title: 'Wobbly outlines and handwriting for just these (a flowchart goes all at once)',
      checked: editor.selectionSketched,
      run: () => editor.setSketch(!editor.selectionSketched),
    })
  if (hasFontSize && items.some((i) => i.fontFixed)) more.push({ group: 'look', label: 'Fit the text to the shape', run: () => editor.fitText() })
  if (!editor.readOnly && items.some((i) => FIT_BUTTON.has(i.kind) && canFitToContent(i))) more.push({ group: 'look', label: 'Fit to content', title: 'The size that shows everything in it', run: () => editor.fitToContent() })
  if (items.length > 0 && items.every((i) => i.kind === 'sticky') && !items.every((i) => typeof i.back === 'string'))
    more.push({ group: 'look', label: 'Add a back', title: 'Give this note a back to write on: a flip card', run: () => editor.setFlipCards(true) })
  if (sequence) {
    if (!editor.readOnly) more.push({ group: 'look', label: 'Numbered', title: 'Number the messages 1, 2, 3…', checked: !!sequence.numbered, run: () => editor.updateSequence(items[0].id, (d) => setNumbered(d, !d.numbered)) })
    more.push({
      group: 'more',
      label: 'Copy as Mermaid',
      title: 'For docs and wikis that draw it',
      run: () => void copyText(toMermaidSequence(sequence, items[0].text)).then(() => editor.setStatus('Copied as Mermaid')),
    })
  }
  if (linkable && !linked) more.push({ group: 'more', label: 'Link…', title: 'Make this lead to a wiki page, a board, an object or a web address', run: opens(linkOpener) })
  if (!editor.readOnly && statusable && !assigned) more.push({ group: 'more', label: 'Assign…', title: 'Who it’s assigned to', run: opens(assignOpener) })
  if (statusable && !timed) more.push({ group: 'more', label: 'Time…', keys: one ? 'Alt T' : undefined, title: 'A timer, logged time and an estimate', run: opens(timeOpener) })

  return (
    <div ref={ref} role="toolbar" aria-label="Selected" className={`selection-toolbar no-canvas${docked ? ' docked' : useBelow ? ' below' : ''}`} style={docked ? undefined : { left: x, top: y, maxWidth: Math.max(240, editor.viewport.w - editor.rightInset - leftInset - 12) }} onPointerDown={(e) => e.stopPropagation()} onMouseDown={keepCanvasKeys}>
      <div className="stb-main" onWheel={scrollSideways}>
        {colorable && (docked ? <ColourMenu color={shown(palette.some(([, c]) => c === current) ? current! : palette[0][1])}>{swatches}</ColourMenu> : swatches)}
        {connector && (
          <>
            <span className="sep" />
            {(['straight', 'elbow', 'curved'] as const).map((style) => (
              <button
                key={style}
                className={(connector.style ?? 'straight') === style ? 'on' : ''}
                title={`${style[0].toUpperCase()}${style.slice(1)} line`}
                aria-label={`${style[0].toUpperCase()}${style.slice(1)} line`}
                aria-pressed={(connector.style ?? 'straight') === style}
                onClick={() => editor.setConnectorStyle(style)}
              >
                <LineStyleIcon style={style} />
              </button>
            ))}
            <span className="sep" />
            {(
              [
                ['end', '→', 'Arrow at the end'],
                ['both', '↔', 'Arrows at both ends'],
                ['none', '—', 'No arrows'],
              ] as const
            ).map(([arrows, glyph, title]) => (
              <button
                key={arrows}
                className={(connector.arrows ?? 'end') === arrows ? 'on' : ''}
                title={title}
                aria-label={title}
                aria-pressed={(connector.arrows ?? 'end') === arrows}
                onClick={() => editor.setArrowheads(arrows)}
              >
                {glyph}
              </button>
            ))}
            <button className={connector.dashed ? 'on' : ''} title="Dashed line" aria-label="Dashed line" aria-pressed={!!connector.dashed} onClick={() => editor.setDashed(!connector.dashed)}>
              ┅
            </button>
            <span className="sep" />
            <button title="Label this line (or double-click it)" onClick={() => editor.startEditingLabel(connector.id)}>
              Label
            </button>
          </>
        )}
        {flows.length > 0 && (
          <>
            <span className="sep" />
            <select
              aria-label="Shape"
              title="Change shape"
              value={flows.every((f) => f.shape === flows[0].shape) ? (flows[0].shape ?? 'process') : ''}
              onChange={(e) => editor.setShape(e.target.value as FlowShape)}
            >
              {flows.some((f) => f.shape !== flows[0].shape) && <option value="">Mixed</option>}
              {FLOW_SHAPES.map((f) => (
                <option key={f.shape} value={f.shape}>
                  {f.label}
                </option>
              ))}
            </select>
          </>
        )}
        {hasFontSize && (
          <>
            <span className="sep" />
            <button title="Smaller text" aria-label="Smaller text" onClick={() => editor.scaleFont(1 / 1.2)}>
              A−
            </button>
            <button title="Larger text" aria-label="Larger text" onClick={() => editor.scaleFont(1.2)}>
              A+
            </button>
          </>
        )}
        {editor.markable.length > 0 && (
          <>
            {!hasFontSize && <span className="sep" />}
            <button className={`stb-mark${editor.selectionHas('b') ? ' on' : ''}`} title="Bold (Ctrl B). While typing, it's for the words you've selected" aria-label="Bold" aria-pressed={editor.selectionHas('b')} onClick={() => editor.toggleMark('b')}>
              <b>B</b>
            </button>
            <button className={`stb-mark${editor.selectionHas('i') ? ' on' : ''}`} title="Italic (Ctrl I). While typing, it's for the words you've selected" aria-label="Italic" aria-pressed={editor.selectionHas('i')} onClick={() => editor.toggleMark('i')}>
              <i>I</i>
            </button>
          </>
        )}
        {sequence && !editor.readOnly && (
          <>
            <span className="sep" />
            <button title="Write the next message from the keyboard (Enter, or just type)" onClick={() => editor.composeSequence(items[0].id)}>
              + Message
            </button>
          </>
        )}
        {mind && (
          <>
            <span className="sep" />
            <button title="Add a sub-idea (Tab)" onClick={() => editor.addMindNode(mind.id, 'child')}>
              + Sub-idea
            </button>
            {mind.parent !== undefined && (
              <button title="Add an idea below this one (Enter)" onClick={() => editor.addMindNode(mind.id, 'sibling')}>
                + Idea below
              </button>
            )}
            {board.items.some((i) => i.parent === mind.id) && (
              <button title="Collapse or expand (/)" onClick={() => editor.toggleCollapsed(mind.id)}>
                {mind.collapsed ? 'Expand' : 'Collapse'}
              </button>
            )}
            <button title="Edit the whole map as an outline beside the board, or copy it as Markdown" onClick={() => editor.openOutline(mind.id)}>
              Outline
            </button>
          </>
        )}
        <span className="sep" />
        {items.length > 1 && <AlignMenu count={items.length} />}
        {items.length > 1 && items.every((i) => i.kind === 'mind' && i.parent !== undefined) && new Set(items.map((i) => i.parent)).size === 1 && (
          <button title="Put these ideas under a new idea (Ctrl G)" onClick={() => editor.groupIdeas()}>
            Group
          </button>
        )}
        {items.length > 1 && !items.every((i) => i.kind === 'mind') && !(items.every((i) => i.group) && new Set(items.map((i) => i.group)).size === 1) && (
          <button title="Group: select and move these as one (Ctrl G)" onClick={() => editor.group()}>
            Group
          </button>
        )}
        {items.some((i) => i.group) && (
          <button title="Ungroup (Ctrl Shift G)" onClick={() => editor.ungroup()}>
            Ungroup
          </button>
        )}
        {/* Locked things say so here; locking is in More. */}
        {locked && (
          <button className="on" title="Unlock (Ctrl Shift L)" aria-pressed onClick={() => editor.setLocked(false)}>
            <LockIcon size={15} /> Unlock
          </button>
        )}
        {items.length > 0 && items.every((i) => i.kind === 'sticky' && typeof i.back === 'string') && (
          <button title="Turn over (or click ↻ on the card)" onClick={() => editor.flipCards()}>
            ↻ Turn over
          </button>
        )}
        {items.length === 1 && <MeetingTools id={items[0].id} />}
        {items.length === 1 && isDrawing(items[0]) && (
          <button title="Open this drawing in Excalidraw (or double-click it)" onClick={() => editor.openDrawing(items[0].id)}>
            {editor.readOnly ? 'Open drawing' : 'Edit drawing'}
          </button>
        )}
        {hasSketch(editor) && !items.some(isDrawing) && (
          <button title="Turn this drawing or photo into real objects with the AI assistant (previewed first)" onClick={() => void sketchToBoard(editor)}>
            Make into objects
          </button>
        )}
        {items.length > 1 && !items.some((i) => i.poll || i.kind === 'frame') && !items.every((i) => isWidget(i.kind)) && (
          <button title="Start a dot vote on these: everyone gets a few votes, counts hidden until revealed" onClick={() => editor.startVote()}>
            Vote
          </button>
        )}
        {statusable && <StatusMenu />}
        {!editor.readOnly && statusable && <AssignMenu hidden={!assigned} opener={assignOpener} />}
        {statusable && <TrackMenu hidden={!timed} opener={timeOpener} />}
        {linkable && <LinkMenu hidden={!linked} opener={linkOpener} />}
        {one && (
          <button title="Comments (Alt C)" onClick={() => editor.toggleNotes(true)}>
            Comments{one.notes?.length ? ` (${one.notes.length})` : ''}
          </button>
        )}
      </div>
      <div className="stb-end">
        {(more.length > 0 || items.length > 0) && <MoreMenu entries={more} react={items.length > 0} />}
        <button className="danger" title="Delete (Del)" onClick={() => editor.deleteSelection()}>
          Delete
        </button>
      </div>
    </div>
  )
}

/** On a phone: one swatch showing the colour now, with the rest behind it. */
function ColourMenu({ color, children }: { color: string; children: React.ReactNode }) {
  const { at, close, toggle, menuProps } = useButtonMenu()
  return (
    <span className="align-anchor">
      <button className="stb-colour" title="Colour" aria-label="Colour" aria-expanded={!!at} aria-haspopup="menu" onClick={toggle}>
        <i style={{ background: color }} />
      </button>
      {at &&
        createPortal(
          <div className="align-menu colour-menu no-canvas" role="menu" aria-label="Colour" {...menuProps} onPointerDown={(e) => e.stopPropagation()} onMouseDown={keepCanvasKeys} onClick={(e) => (e.target as Element).closest('.swatch') && close()}>
            {children}
          </div>,
          document.body,
        )}
    </span>
  )
}

/** One action in the toolbar's ⋯ menu. Link, Assign and Time open their own menus from there. */
interface MoreEntry {
  label: string
  keys?: string
  title?: string
  /** On or off, for the ones that toggle. */
  checked?: boolean
  /** Entries of a group sit together, with a line between groups. */
  group: 'edit' | 'layer' | 'look' | 'more'
  run: (from: HTMLElement, keyboard: boolean) => void
}

/** The ⋯ menu: the rarer actions, and reactions. */
function MoreMenu({ entries, react }: { entries: MoreEntry[]; react: boolean }) {
  const editor = useEditor()
  const { at, close, toggle, menuProps } = useButtonMenu()
  const button = useRef<HTMLButtonElement>(null)
  const me = editor.me
  // ⋯ is at the bar's end, often near the window's edge: keep the menu on screen, on whichever side
  // of the bar has more room, scrolling inside itself when even that isn't enough.
  const room = (entries.length + (react ? 2 : 0)) * 34 + 16
  const barTop = button.current?.getBoundingClientRect().top ?? 0
  const below = window.innerHeight - 8 - (at?.y ?? 0)
  const above = barTop - 16
  const up = !!at && room > below && above > below
  const place = at && {
    left: Math.min(Math.max(at.x, 118), window.innerWidth - 118),
    top: up ? barTop - 8 : at.y,
    transform: up ? 'translate(-50%, -100%)' : undefined,
    maxHeight: Math.max(160, up ? above : below),
    overflowY: 'auto' as const,
  }
  return (
    <span className="align-anchor">
      <button ref={button} className={`more-button${at ? ' on' : ''}`} title="More: duplicate, lock, layer order, reactions…" aria-label="More" aria-expanded={!!at} aria-haspopup="menu" onClick={toggle}>
        <MoreIcon />
      </button>
      {at &&
        createPortal(
          <div className="align-menu more-menu no-canvas" role="menu" aria-label="More" {...menuProps} style={place ?? undefined} onPointerDown={(e) => e.stopPropagation()} onMouseDown={keepCanvasKeys}>
            {entries.map((m, k) => [
              k > 0 && entries[k - 1].group !== m.group && <hr key={`${m.label}-line`} />,
              <button
                key={m.label}
                role={m.checked === undefined ? 'menuitem' : 'menuitemcheckbox'}
                aria-checked={m.checked}
                title={m.title}
                onClick={(e) => {
                  const keyboard = e.detail === 0
                  close()
                  // A menu this one leads to opens under ⋯ once this one has gone.
                  setTimeout(() => button.current && m.run(button.current, keyboard))
                }}
              >
                <span className="more-check" aria-hidden="true">
                  {m.checked ? '✓' : ''}
                </span>
                {m.label}
                {m.keys && <kbd>{m.keys}</kbd>}
              </button>,
            ])}
            {react && entries.length > 0 && <hr />}
            {react && (
              <div className="more-react" role="group" aria-label="React">
                {RX.REACTIONS.map((emoji) => {
                  const on = editor.selectedItems.length > 0 && editor.selectedItems.every((i) => i.reactions?.[emoji]?.includes(me))
                  return (
                    <button
                      key={emoji}
                      role="menuitemcheckbox"
                      aria-checked={on}
                      aria-label={`React ${emoji}`}
                      className={on ? 'on' : ''}
                      title={on ? 'Take your reaction off' : 'React'}
                      onClick={() => {
                        editor.toggleReaction(emoji)
                        close()
                      }}
                    >
                      {emoji}
                    </button>
                  )
                })}
              </div>
            )}
          </div>,
          document.body,
        )}
    </span>
  )
}

const ALIGN: { how: B.AlignHow; label: string; d: string }[] = [
  { how: 'left', label: 'Align left', d: 'M3 2v14M6 5h9M6 11h5' },
  { how: 'center', label: 'Align centres', d: 'M9 2v14M4 5h10M6 11h6' },
  { how: 'right', label: 'Align right', d: 'M15 2v14M3 5h9M7 11h5' },
  { how: 'top', label: 'Align tops', d: 'M2 3h14M5 6v9M11 6v5' },
  { how: 'middle', label: 'Align middles', d: 'M2 9h14M5 4v10M11 6v6' },
  { how: 'bottom', label: 'Align bottoms', d: 'M2 15h14M5 3v9M11 7v5' },
]

/** Align and distribute for a multiple selection. */
function AlignMenu({ count }: { count: number }) {
  const editor = useEditor()
  const { at, close, toggle, menuProps } = useButtonMenu()
  const open = !!at
  const icon = (d: string) => (
    <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true">
      <path d={d} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
    </svg>
  )
  return (
    <span className="align-anchor">
      <button
        title="Align and distribute"
        aria-expanded={open}
        className={open ? 'on' : ''}
        aria-haspopup="menu"
        onClick={toggle}
      >
        Align
      </button>
      {at &&
        createPortal(
        <div className="align-menu no-canvas" role="menu" {...menuProps} style={{ left: at.x, top: at.y }} onPointerDown={(e) => e.stopPropagation()} onMouseDown={keepCanvasKeys}>
          {ALIGN.map((a) => (
            <button
              key={a.how}
              role="menuitem"
              title={a.label}
              aria-label={a.label}
              onClick={() => {
                editor.align(a.how)
                close()
              }}
            >
              {icon(a.d)}
            </button>
          ))}
          <button role="menuitem" title="Space evenly across" aria-label="Distribute horizontally" disabled={count < 3} onClick={() => (editor.distribute('x'), close())}>
            {icon('M2 3v12M16 3v12M7 6h4v6H7z')}
          </button>
          <button role="menuitem" title="Space evenly down" aria-label="Distribute vertically" disabled={count < 3} onClick={() => (editor.distribute('y'), close())}>
            {icon('M3 2h12M3 16h12M6 7h6v4H6z')}
          </button>
        </div>,
          document.body,
        )}
    </span>
  )
}

/** A small round status icon, as drawn on the board. */
export function StatusDot({ status, size = 16 }: { status: string | undefined; size?: number }) {
  const s = statusInfo(status)
  return (
    <svg width={size} height={size} viewBox="0 0 20 20" aria-hidden="true" className="status-dot">
      {s ? (
        <>
          <circle cx="10" cy="10" r="10" style={{ fill: s.color }} />
          <path d={s.icon} transform="translate(2 2)" />
        </>
      ) : (
        <circle cx="10" cy="10" r="8.5" className="status-none" />
      )}
    </svg>
  )
}

/** What a link can lead to, found by name (or pasted as an address). */
interface LinkChoice {
  link: ItemLink
  label: string
  hint: string
}

/** Make the selection lead somewhere: a wiki page, a board, an object, or a web address. */
function LinkMenu({ hidden, opener }: { hidden?: boolean; opener?: MenuOpener }) {
  const editor = useEditor()
  const ws = useWorkspace()
  const { at, close, toggle, openFrom, menuProps } = useButtonMenu()
  useEffect(() => {
    if (opener) opener.current = openFrom
  }, [opener, openFrom])
  const [query, setQuery] = useState('')
  const items = editor.selectedItems
  const current = items.length === 1 ? items[0].linkTo : undefined
  const q = query.trim().toLowerCase()

  const choices: LinkChoice[] = []
  // A pasted address: a BrainCraft link becomes a place in BrainCraft, anything else stays a web address.
  const pasted = query.trim()
  const place = pasted ? targetFromUrl(pasted) : null
  if (place) {
    const board = place.board ? ws.findBoard(place.board) : undefined
    const page = place.page !== undefined ? board?.outline?.find((p) => p.id === place.page) : undefined
    const label = page?.title ?? board?.title ?? 'That place'
    choices.push({ link: { ...place, label }, label, hint: page ? `📘 ${board!.title}` : 'From the link' })
  } else if (/^https?:\/\/\S+$/i.test(pasted)) choices.push({ link: { url: pasted }, label: pasted, hint: 'Web address' })
  // Pages of every wiki here first: what links from a board usually lead to.
  for (const r of ws.otherBoards) {
    for (const p of r.pages ?? []) {
      if (choices.length >= 10) break
      if (!q || p.title.toLowerCase().includes(q)) choices.push({ link: { board: r.key, page: p.id, label: p.title || 'Untitled' }, label: p.title || 'Untitled', hint: `${p.icon ?? '📄'} ${r.title}` })
    }
  }
  for (const r of ws.otherBoards) {
    if (choices.length >= 14) break
    if (!q || r.title.toLowerCase().includes(q)) choices.push({ link: { board: r.key, label: r.title }, label: r.title || 'Untitled', hint: r.kind === 'wiki' ? '📘 Wiki' : '📋 Board' })
  }
  if (q)
    for (const i of mentionCandidates(editor.board, q, items[0]?.id, 4))
      if (!items.some((s) => s.id === i.id)) choices.push({ link: { item: i.id, label: objectLabel(i) }, label: objectLabel(i), hint: 'On this board' })

  const pick = (l: ItemLink | null) => {
    editor.setLink(l)
    setQuery('')
    close()
  }
  return (
    <span className="align-anchor">
      {!hidden && (
        <button title="Link: make this lead to a wiki page, a board, an object or a web address" aria-label="Link" aria-expanded={!!at} className={`${current ? 'linked-button ' : ''}${at ? 'on' : ''}`} aria-haspopup="menu" onClick={toggle}>
          🔗 {current ? 'Linked' : 'Link'}
        </button>
      )}
      {at &&
        createPortal(
          <div className="align-menu link-menu no-canvas" role="menu" {...menuProps} style={{ left: at.x, top: at.y }} onPointerDown={(e) => e.stopPropagation()}>
            {current && (
              <div className="link-current">
                <span>
                  <small className="muted">Leads to</small> {describeLink(current)}
                </span>
                <button
                  role="menuitem"
                  onClick={() => {
                    followLink(ws, editor, current)
                    close()
                  }}
                >
                  Open
                </button>
                <button role="menuitem" className="danger-quiet" onClick={() => pick(null)}>
                  Remove
                </button>
              </div>
            )}
            <input
              autoFocus
              className="link-search"
              placeholder="Find a page or board, or paste a link"
              aria-label="Find a page or board, or paste a link"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                // Typing stays here; Enter takes the first choice.
                e.stopPropagation()
                if (e.key === 'Enter' && choices[0]) pick(choices[0].link)
                if (e.key === 'Escape') close()
                if (e.key === 'ArrowDown') (e.currentTarget.parentElement?.querySelector('.link-choice') as HTMLElement | null)?.focus()
              }}
            />
            {choices.length ? (
              choices.map((c, k) => (
                <button key={k} role="menuitem" className="link-choice" onClick={() => pick(c.link)}>
                  <span>{c.label}</span>
                  <small className="muted">{c.hint}</small>
                </button>
              ))
            ) : (
              <p className="muted link-none">{q ? `Nothing called “${query.trim()}” here. Paste a page’s link (Copy link on the page) or a web address.` : 'No wikis or boards here yet.'}</p>
            )}
          </div>,
          document.body,
        )}
    </span>
  )
}

/** Where the selection stands: to do, in progress, done… */
function StatusMenu() {
  const editor = useEditor()
  const { at, close, toggle, menuProps } = useButtonMenu()
  const marked = editor.selectedItems.filter((i) => canHaveStatus(i.kind))
  const same = marked.every((i) => i.status === marked[0]?.status) ? marked[0]?.status : undefined
  return (
    <span className="align-anchor">
      <button
        title="Status: where this stands"
        aria-label="Status"
        aria-expanded={!!at}
        className={`status-button${at ? ' on' : ''}`}
        aria-haspopup="menu"
        onClick={toggle}
      >
        <StatusDot status={same} />
        {statusInfo(same)?.label ?? 'Status'}
      </button>
      {at &&
        createPortal(
          <div className="align-menu status-menu no-canvas" role="menu" {...menuProps} style={{ left: at.x, top: at.y }} onPointerDown={(e) => e.stopPropagation()} onMouseDown={keepCanvasKeys}>
            {STATUSES.map((st) => (
              <button
                key={st.id}
                role="menuitemradio"
                aria-checked={same === st.id}
                className={same === st.id ? 'on' : ''}
                onClick={() => {
                  editor.markStatus(st.id)
                  close()
                }}
              >
                <StatusDot status={st.id} />
                {st.label}
                {st.id === 'done' && <kbd>Ctrl Enter</kbd>}
              </button>
            ))}
            {marked.some((i) => i.status) && (
              <button
                role="menuitem"
                onClick={() => {
                  editor.markStatus(null)
                  close()
                }}
              >
                <StatusDot status={undefined} />
                No status
              </button>
            )}
          </div>,
          document.body,
        )}
    </span>
  )
}

function LineStyleIcon({ style }: { style: 'straight' | 'elbow' | 'curved' }) {
  const d = style === 'straight' ? 'M3 15L15 3' : style === 'elbow' ? 'M3 15H9V3H15' : 'M3 15C10 15 8 3 15 3'
  return (
    <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true">
      <path d={d} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

/**
 * A meeting's frame: play it back, show its views at another level of detail, correct who was
 * who, and review it again. An idea from a meeting: play it back from when it was said.
 */
function MeetingTools({ id }: { id: number }) {
  const editor = useEditor()
  const ui = useUi()
  const ws = useWorkspace()
  const item = editor.board.items.find((i) => i.id === id)
  if (!item?.meeting) return null
  if (item.kind === 'frame' && item.meeting.replay) {
    const busy = editor.reviewing.has(id)
    return (
      <>
        <button title="Play the meeting back: how its notes grew, with what was said" onClick={() => ui.replayMeeting(id)}>
          ▶ Replay
        </button>
        {!editor.readOnly && (
          <button title="Carry this meeting on: MeetingNotes starts again here, and what’s said is added to these notes, this transcript and this frame" disabled={busy} onClick={() => ui.continueMeeting(id)}>
            Continue
          </button>
        )}
        {item.meeting.detail &&
          (['map', 'timeline'] as const).map((view) => (
            <select
              key={view}
              className="meeting-detail"
              aria-label={view === 'map' ? 'How much the mind map shows' : 'How much the speaker timeline shows'}
              title={
                view === 'map'
                  ? 'How much the mind map shows: all of the meeting’s notes, the main ones, or only where each matter ended up'
                  : 'How much the speaker timeline shows (the transcript keeps every word)'
              }
              value={view === 'map' ? mapDetailOf(item) : item.meeting!.detail}
              disabled={editor.readOnly || busy}
              onChange={(e) => void showDetail(ws, editor, id, Number(e.target.value) as Detail, view)}
            >
              {DETAILS.map((d) => (
                <option key={d.level} value={d.level} title={d.hint}>
                  {view === 'map' ? 'Map' : 'Timeline'}: {d.name}
                </option>
              ))}
            </select>
          ))}
        <button title="Who was in the meeting, and their voices: listen to each, and name or correct one once to change it everywhere" onClick={() => ui.openMeetingPeople(id)}>
          People
        </button>
        {!editor.readOnly && (
          <button title="Read the whole transcript again and update the overview, mind map, timeline and actions (anything you changed by hand stays as it is)" disabled={busy} onClick={() => void reviewMeeting(ws, editor, id)}>
            {busy ? 'Reviewing…' : item.meeting.detail ? 'Review again' : 'Review'}
          </button>
        )}
      </>
    )
  }
  const at = item.meeting.at
  const frame = at !== undefined ? meetingFrameOf(editor, id) : null
  if (at === undefined || frame === null) return null
  return (
    <button title="Play the meeting back from when this was said" onClick={() => ui.replayMeeting(frame, at)}>
      ▶ From {clock(at)}
    </button>
  )
}
