import { Suspense, lazy, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { sceneFromText } from '../model/excalidraw'
import { addDrawing, addMermaidDrawing, isDrawingFile } from './excalidraw/addDrawing'
import { otherMermaid } from '../model/mermaid'
import { looksLikeSequence } from '../model/sequence'
import { CreditsDialog } from './Credits'
import { AccessDialog } from './accounts/AccessDialog'
import { AdminDialog } from './accounts/AdminDialog'
import { SignIn } from './accounts/SignIn'
import { BrainCraftAPI } from '../api/api'
import { Bridge, pairingFromHash } from '../api/bridge'
import { AiDialog } from './AiConnect'
import { Presenter } from './Present'
import { RunPanel, RunsDialog } from './RunPanel'
import { MeetingReplay } from './MeetingReplay'
import { continueMeeting, playMeeting } from './meetingFiles'
import { MeetingPeopleDialog } from './MeetingPeople'
import { VoicesDialog } from './voices/VoicesDialog'
import { Editor } from '../editor/Editor'
import * as B from '../model/board'
import { emptyBoard } from '../model/board'
import { FILE_EXT, Workspace } from '../store/workspace'
import { HOME_HASH } from '../store/workspace'
import { BoardsDialog, ReadOnlyBanner, ShareDialog, VersionsDialog } from './Boards'
import { NoAccess } from './NoAccess'
import { GuestBar, GuestGone, guestUi } from './GuestView'
import { flowKeys } from './flowFullScreen'
import { Canvas } from './Canvas'
import { BottomLeft, Help, ToolRail, Toast, TopLeft, TopRight } from './Chrome'
import { ContextMenu } from './ContextMenu'
import { type Theme, applyTheme, storedTheme } from './theme'
import { type ContextMenuState, type Ui, UiContext } from './uiContext'
import { imageFiles, readImage } from './images'
import { ImportExport } from './ImportExport'
import { altLetter } from './keys'
import { isWiki } from '../model/wiki'
import { WikiView } from './wiki/WikiView'
import { PagePeek } from './wiki/PagePeek'
import { targetFromUrl } from '../store/deepLink'
import { NotesPanel } from './NotesPanel'
import { TimesheetDialog } from './TimeTracking'
import { OutlinePanel } from './OutlinePanel'
import { CheckDialog } from './CheckDialog'
import { DivideDialog } from './DivideDialog'
import { BriefDialog } from './BriefDialog'
import { BoardErrorBoundary, PartBoundary } from './ErrorBoundary'
import { watchLinkPreviews } from './linkPreviews'
import { LazyAiPanel } from './lazyAi'
import { ExportDialog } from './ExportImage'
import { SearchPalette } from './SearchPalette'
import { clearMeasureCache, measureText } from './measure'
import { EditorContext } from './useEditor'
import { keepMarkKeys } from './markKeys'
import { WorkspaceContext, useWorkspace } from './useWorkspace'

function isTyping(target: EventTarget | null) {
  const el = target as HTMLElement | null
  return !!el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable)
}

const isBoardFile = (f: File) => /\.(braincraft|json)$/i.test(f.name)
/** Excalidraw, loaded only when a drawing is opened. */
const DrawingEditor = lazy(() => import('./excalidraw/DrawingEditor'))

type Dialog = 'help' | 'import' | 'boards' | 'versions' | 'share' | 'ai' | 'export' | 'admin' | 'credits' | 'check' | 'divide' | 'brief' | null

/** Opens the board library first, then the app. */
export function Root() {
  const [ws, setWs] = useState<Workspace | null>(null)
  useEffect(() => {
    let live = true
    void Workspace.start(new Editor(emptyBoard(), measureText)).then((w) => live && setWs(w))
    return () => {
      live = false
    }
  }, [])
  if (!ws) return <div className="app loading" aria-busy="true" />
  return (
    <WorkspaceContext.Provider value={ws}>
      <App ws={ws} />
    </WorkspaceContext.Provider>
  )
}

function App({ ws }: { ws: Workspace }) {
  useWorkspace()
  const editor = ws.editor
  // Re-render only when the panels or modes that shape the layout change, not on every editor update.
  useSyncExternalStore(editor.subscribe, () => `${editor.notesOpen}|${!!editor.presenting}|${editor.flow}|${!!editor.running}|${!!editor.pendingAiPrompt}|${isWiki(editor.board)}|${!!editor.peek}|${editor.outlineOf ?? ''}|${editor.drawing ? editor.drawing.id ?? 'new' : ''}|${editor.timesheet ? 'time' : ''}|${!!editor.replay}`)
  const wiki = isWiki(editor.board)
  const [theme, setThemeState] = useState<Theme>(storedTheme)
  const [dialog, setDialog] = useState<Dialog>(null)
  const [importTab, setImportTab] = useState<'import' | 'export'>('import')
  const [runsFor, setRunsFor] = useState<number | null>(null)
  const [peopleOf, setPeopleOf] = useState<number | null>(null)
  const [voicesOpen, setVoicesOpen] = useState<{ meetings?: readonly string[] } | null>(null)
  const [bridge] = useState(() => new Bridge(ws))
  const [, setBridgeVersion] = useState(0)
  const [menu, setMenu] = useState<ContextMenuState | null>(null)
  const [assistant, setAssistant] = useState(false)
  const [flowLeft, setFlowLeft] = useState(false)
  const flowLeftTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const fileInput = useRef<HTMLInputElement>(null)
  const imageInput = useRef<HTMLInputElement>(null)
  // Here by a guest link, not signed in: the board and little else (see GuestView.tsx).
  const guest = ws.guestView
  const [guestSignIn, setGuestSignIn] = useState(false)

  const everything: Ui = {
    theme,
    setTheme: (t) => {
      applyTheme(t)
      setThemeState(t)
    },
    openHelp: () => setDialog('help'),
    openCredits: () => setDialog('credits'),
    openGuide: () => {
      setDialog(null)
      void ws.openGuide()
    },
    openImport: (tab?: unknown) => {
      setImportTab(tab === 'export' ? 'export' : 'import')
      setDialog('import')
    },
    openFile: () => {
      void ws.pickFile().then((picked) => picked || fileInput.current?.click())
    },
    openImage: () => imageInput.current?.click(),
    download: () => ws.download(),
    saveFile: (saveAs) => void ws.saveFile(saveAs),
    newBoard: () => void ws.newBoard(),
    moveFrameToBoard: (frame) => void ws.moveFrameToBoard(frame),
    openDivide: () => setDialog('divide'),
    openBrief: () => setDialog('brief'),
    openBoards: () => {
      void ws.loadServerBoards()
      void ws.loadInbox()
      setDialog('boards')
    },
    openVersions: () => setDialog('versions'),
    openShare: () => setDialog('share'),
    openAdmin: () => setDialog('admin'),
    openAi: () => setDialog('ai'),
    openExport: () => setDialog('export'),
    openCheck: () => setDialog('check'),
    assistant,
    toggleAssistant: () => {
      if (!assistant && editor.notesOpen) editor.toggleNotes()
      if (!assistant && editor.outlineOf !== null) editor.openOutline(null)
      setAssistant(!assistant)
    },
    openRuns: (id) => setRunsFor(id),
    present: () => {
      setDialog(null)
      setMenu(null)
      if (!editor.startPresenting()) return
      // Full screen where allowed; leaving full screen (Esc in most browsers) ends the presentation.
      document.documentElement.requestFullscreen?.().catch(() => {})
    },
    flow: (on, o = {}) => {
      if (on === editor.flow) return
      if (on && (isWiki(editor.board) || editor.presenting || editor.running || editor.replay)) return
      // A meeting wraps up before it ends: its last notes, then the frame (see AiPanel).
      if (!on && editor.meeting && !o.now) return editor.endMeeting()
      setDialog(null)
      setMenu(null)
      editor.setFlow(on, o)
      // It stays in the window, the rest fading away; full screen is a button in it (flowFullScreen).
      if (!on) {
        flowKeys()?.unlock?.()
        if (document.fullscreenElement) document.exitFullscreen?.().catch(() => {})
        // The rest fades back in.
        setFlowLeft(true)
        clearTimeout(flowLeftTimer.current)
        flowLeftTimer.current = setTimeout(() => setFlowLeft(false), 500)
      }
    },
    replayMeeting: (frame, at) => void playMeeting(ws, editor, frame, at),
    continueMeeting: (frame) => void continueMeeting(ws, editor, frame, (on, o) => ui.flow(on, o)),
    openMeetingPeople: (frame) => setPeopleOf(frame),
    openVoices: ws.server ? (meetings) => setVoicesOpen(meetings?.length ? { meetings } : {}) : undefined,
    ai: bridge,
    menu,
    openMenu: setMenu,
    closeMenu: () => setMenu(null),
  }
  const ui = guest ? guestUi(everything) : everything
  const uiRef = useRef(ui)
  uiRef.current = ui
  // Signed in from a guest's view: its sign-in screen is done with.
  useEffect(() => {
    if (!guest) setGuestSignIn(false)
  }, [guest])

  // Something elsewhere asked the assistant a question: open it (it picks the question up).
  useEffect(() => {
    if (editor.pendingAiPrompt && !assistant) {
      if (editor.notesOpen) editor.toggleNotes(false)
      setAssistant(true)
    }
  }, [editor, editor.pendingAiPrompt, assistant])

  // The address bar follows the open board and wiki page (see Workspace.syncAddress).
  useEffect(() => {
    const sync = () => ws.syncAddress()
    sync()
    const a = editor.subscribe(sync)
    const b = ws.subscribe(sync)
    return () => {
      a()
      b()
    }
  }, [editor, ws])

  // Link cards get their title and picture from the server, when there is one.
  useEffect(() => watchLinkPreviews(editor, () => ws.server, ws.subscribe), [editor, ws])

  // The comments panel and the assistant share the right edge; framing keeps clear of them.
  useEffect(() => {
    if (editor.notesOpen || editor.outlineOf !== null) setAssistant(false)
  }, [editor.notesOpen, editor.outlineOf])
  useEffect(() => {
    const wide = editor.viewport.w > 720
    editor.setRightInset(!editor.flow && wide && (assistant || editor.notesOpen || !!editor.peek || editor.outlineOf !== null) ? 404 : 0)
  }, [editor, assistant, editor.notesOpen, editor.peek, editor.outlineOf, editor.viewport.w, editor.flow])

  // Flowstate is for canvas boards: opening a wiki (or presenting) ends it.
  useEffect(() => {
    if (editor.flow && (wiki || editor.presenting)) uiRef.current.flow(false)
  }, [editor.flow, wiki, editor.presenting])

  // The handwriting loads when something hand-drawn first appears; then hand-drawn mind maps are
  // measured again in it (until then they were measured in a stand-in).
  useEffect(() => {
    let asked = false
    const stop = editor.subscribe(() => {
      if (asked || !editor.board.items.some((i) => i.sketch && i.kind === 'mind')) return
      asked = true
      void document.fonts?.load('16px Excalifont').then(() => editor.relayout())
    })
    return () => void stop()
  }, [editor])

  // Fonts change text measurements, so lay mind maps out again once Inter has loaded.
  useEffect(() => {
    editor.measureCache = clearMeasureCache
    document.fonts?.ready.then(() => {
      editor.relayout()
      // Frame the board again now that text has its real size.
      if (!editor.selection.size) editor.zoomToFit(true)
    })
  }, [editor])

  useEffect(() => {
    // Pair with the MCP server from its link (#ai=PORT.TOKEN), or reconnect to the last one.
    bridge.onChange = () => setBridgeVersion((v) => v + 1)
    const pairing = pairingFromHash(location.hash)
    if (pairing) {
      history.replaceState(null, '', location.pathname + location.search)
      bridge.connect(pairing)
      editor.setStatus('Paired with your AI assistant. It can work on this board now')
    } else {
      const stored = Bridge.stored()
      if (stored) bridge.connect(stored)
    }
    return () => bridge.disconnect(false)
  }, [bridge, editor])

  useEffect(() => {
    // Autosave happens in the workspace; make sure the last edit lands as the page goes away.
    const onHide = () => ws.rescue()
    const onVisibility = () => document.visibilityState === 'hidden' && void ws.flush()
    const onFullscreen = () => {
      if (!document.fullscreenElement && editor.presenting) editor.stopPresenting()
      // Leaving full screen leaves Flowstate as it is, in the window; Esc ends it.
    }
    document.addEventListener('fullscreenchange', onFullscreen)
    // A BrainCraft link pasted into the address bar of an open tab opens too.
    const onHash = () => {
      // A choose-a-password link pasted into this tab.
      if (ws.followReset(location.hash)) return
      // Back to Your boards, or away from it.
      if (location.hash === HOME_HASH) return ws.guestView ? undefined : setDialog('boards')
      setDialog((d) => (d === 'boards' ? null : d))
      void ws.openHash(location.hash).then((opened) => !opened && ws.syncAddress(true))
    }
    window.addEventListener('hashchange', onHash)
    window.addEventListener('pagehide', onHide)
    document.addEventListener('visibilitychange', onVisibility)
    // Scripts and AI assistants drive the board through window.BrainCraft (see docs/API.md).
    ;(window as unknown as { BrainCraft: BrainCraftAPI }).BrainCraft = new BrainCraftAPI(editor)
    // Frame the board once the canvas has its size.
    requestAnimationFrame(() => editor.zoomToFit(true))

    const onKeyDown = (e: KeyboardEvent) => {
      // An open drawing has the keyboard to itself.
      if (editor.drawing) return
      // While presenting, keys drive the slides and nothing else.
      if (editor.presenting) {
        // ...except Enter and Space on a focused control (Notes, Laser…), which press it.
        const control = (e.target as Element | null)?.closest?.('button, input, textarea, select')
        if (control && (e.key === 'Enter' || e.key === ' ')) return
        if (editor.presentKey(e.key)) e.preventDefault()
        return
      }
      // Esc ends Flowstate (once any text being typed is put down).
      // ...and once any dialog over it is closed: Esc there closes the dialog, not the meeting.
      if (editor.flow && e.key === 'Escape' && !editor.editing && !isTyping(e.target) && !document.querySelector('[aria-modal="true"]')) {
        e.preventDefault()
        uiRef.current.flow(false)
        return
      }
      // While running a flowchart, keys walk it (except in the step's note box).
      if (editor.running && !isTyping(e.target)) {
        if (editor.runKey(e.key)) {
          e.preventDefault()
          return
        }
      }
      // Search works from anywhere, even while typing.
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        editor.setSearchOpen(!editor.searchOpen)
        return
      }
      // Image and PDF export is for canvases; a wiki has nothing to draw.
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'e' && !isWiki(editor.board)) {
        e.preventDefault()
        uiRef.current.openExport()
        return
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'j') {
        e.preventDefault()
        // From Flowstate, back to the panel with the whole conversation.
        if (editor.flow) {
          uiRef.current.flow(false)
          if (!uiRef.current.assistant) uiRef.current.toggleAssistant()
        } else uiRef.current.toggleAssistant()
        return
      }
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'f') {
        e.preventDefault()
        uiRef.current.flow(!editor.flow)
        return
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'o') {
        e.preventDefault()
        // As the button does: with the server's latest list (boards shared with you since).
        uiRef.current.openBoards()
        return
      }
      // Keys already handled inside a panel or a live table/board/timeline stay there.
      if (isTyping(e.target) || editor.searchOpen || e.defaultPrevented) return
      if (uiRef.current.menu && e.key !== 'Escape') return
      // Escape closes the open menu, dialog or pop-up; it shouldn't also clear the selection behind it.
      if (e.key === 'Escape' && (uiRef.current.menu || document.querySelector('[aria-modal="true"], .popover, .align-menu, .dv-sheet'))) return
      // A wiki has no canvas: Help, and undo, redo and save, are all that reach the editor.
      if (isWiki(editor.board)) {
        const ctrl = e.ctrlKey || e.metaKey
        if (e.key === '?' && !ctrl) {
          e.preventDefault()
          setDialog((d) => (d === 'help' ? null : 'help'))
        } else if (ctrl && /^[zys]$/i.test(e.key)) {
          const result = editor.keyDown(e.key, { shift: e.shiftKey, ctrl: true })
          if (result === 'save') uiRef.current.saveFile(e.shiftKey)
          if (result) e.preventDefault()
        } else if (e.altKey && !ctrl && altLetter(e) === 't') {
          // Alt T times the open page, as on a board it times the selection.
          if (editor.keyDown('t', { alt: true })) e.preventDefault()
        }
        return
      }
      const ctrl = e.ctrlKey || e.metaKey
      // Board zoom instead of browser zoom.
      if (ctrl && (e.key === '=' || e.key === '+' || e.key === '-' || e.key === '0')) {
        e.preventDefault()
        if (e.key === '0') editor.setZoom(1)
        else editor.zoomBy(e.key === '-' ? 1 / 1.25 : 1.25)
        return
      }
      // Shift F10 or the Menu key: the right-click menu, for the selection (or the middle of the view).
      if (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) {
        e.preventDefault()
        const box = editor.selection.size ? B.bounds(editor.board, editor.selection) : null
        const at = box ? editor.screenRect(box) : null
        uiRef.current.openMenu(at ? { x: at.x + at.w / 2, y: at.y + at.h / 2, keyboard: true } : { x: editor.viewport.w / 2, y: editor.viewport.h / 2, keyboard: true })
        return
      }
      // Typing on a selected note wins over these: "?" or a capital P can start its new text.
      const typing = editor.typesInto(e.key, { ctrl, alt: e.altKey }) && !(e.target as Element | null)?.closest?.('.no-canvas')
      if (e.key === '?' && !ctrl && !typing) {
        e.preventDefault()
        setDialog((d) => (d === 'help' ? null : 'help'))
        return
      }
      if (e.shiftKey && !ctrl && !typing && e.key.toLowerCase() === 'p') {
        e.preventDefault()
        uiRef.current.present()
        return
      }
      if ((e.target as Element | null)?.closest?.('.no-canvas') && e.key !== 'Escape') return
      // Space edits a selected mind-map idea; otherwise holding it pans.
      if (e.key === ' ' && editor.single?.kind !== 'mind') {
        if (!editor.spaceDown) {
          editor.spaceDown = true
          editor.emit()
        }
        e.preventDefault()
        return
      }
      const result = editor.keyDown(altLetter(e) ?? e.key, { shift: e.shiftKey, ctrl: e.ctrlKey || e.metaKey, alt: e.altKey })
      if (result === 'save') uiRef.current.saveFile(e.shiftKey)
      if (result) e.preventDefault()
    }
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.key === ' ' && editor.spaceDown) {
        editor.spaceDown = false
        editor.emit()
      }
    }
    const onCopy = (e: ClipboardEvent) => {
      if (isTyping(e.target) || isWiki(editor.board) || editor.drawing) return
      const text = editor.copyText()
      if (!text) return
      e.clipboardData?.setData('text/plain', text)
      e.preventDefault()
      if (e.type === 'cut') editor.deleteSelection()
    }
    const onPaste = (e: ClipboardEvent) => {
      if (isTyping(e.target) || isWiki(editor.board) || editor.drawing) return
      // Images first: copying from a browser or screenshot tool puts the picture on the clipboard.
      const images = imageFiles(e.clipboardData?.files)
      if (images.length) {
        e.preventDefault()
        for (const file of images) {
          readImage(file).then(
            (img) => editor.addImage(img.src, img.w, img.h),
            (err) => editor.setStatus(err.message),
          )
        }
        return
      }
      const text = e.clipboardData?.getData('text/plain')
      if (text) {
        e.preventDefault()
        // A link to a wiki page becomes a card for that page.
        const to = targetFromUrl(text)
        // Copied from Excalidraw (or an .excalidraw file's text): a drawing.
        const scene = sceneFromText(text)
        if (scene) void addDrawing(editor, scene)
        // Mermaid that isn't a flowchart (a sequence diagram, say): Excalidraw draws it.
        else if (otherMermaid(text) && !looksLikeSequence(text)) void addMermaidDrawing(editor, text)
        else if (to?.page !== undefined) void ws.addPageCard(to, text.trim())
        else editor.pasteText(text)
      }
    }
    // A piece of the app that loads on first use couldn't be fetched: the app was updated since this
    // tab opened. Say so, rather than leaving whatever was asked for silently undone.
    const onStale = () => editor.setStatus('A new version of the app is ready: reload the page to use this')
    window.addEventListener('vite:preloadError', onStale)
    window.addEventListener('keydown', onKeyDown)
    // Before any text box sees the key (many keep their keys to themselves).
    window.addEventListener('keydown', keepMarkKeys, true)
    window.addEventListener('keyup', onKeyUp)
    document.addEventListener('copy', onCopy)
    document.addEventListener('cut', onCopy)
    document.addEventListener('paste', onPaste)
    return () => {
      window.removeEventListener('vite:preloadError', onStale)
      document.removeEventListener('fullscreenchange', onFullscreen)
      window.removeEventListener('pagehide', onHide)
      window.removeEventListener('hashchange', onHash)
      document.removeEventListener('visibilitychange', onVisibility)
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('keydown', keepMarkKeys, true)
      window.removeEventListener('keyup', onKeyUp)
      document.removeEventListener('copy', onCopy)
      document.removeEventListener('cut', onCopy)
      document.removeEventListener('paste', onPaste)
    }
  }, [editor, ws])

  const close = () => setDialog(null)
  // Opened with no address to go to, once signed in.
  useEffect(() => {
    if (!ws.startHome || (ws.account && !ws.account.user)) return
    ws.startHome = false
    void ws.loadServerBoards()
    setDialog('boards')
  }, [ws, ws.startHome, ws.account])
  // Your boards has an address, so Back gets to it. Leaving puts back what the address said.
  const homeFrom = useRef('')
  useEffect(() => {
    const home = dialog === 'boards'
    const was = ws.atHome
    ws.atHome = home
    const here = location.pathname + location.search
    if (home && location.hash !== HOME_HASH) {
      homeFrom.current = location.hash
      history.pushState(null, '', here + HOME_HASH)
    }
    if (was && !home) {
      ws.syncAddress()
      if (location.hash === HOME_HASH) history.replaceState(null, '', here + homeFrom.current)
    }
  }, [dialog, ws])
  // A board that can't be opened: the link's, or one taken away while on it.
  const refused = ws.noAccess ?? (ws.live?.state === 'denied' && ws.liveInfo?.account ? ws.liveInfo.id : null)
  if (guest) {
    const gone = ws.guestGone
    return (
      <EditorContext.Provider value={editor}>
        <UiContext.Provider value={ui}>
          <div className={`app read-only guest-view${editor.notesOpen || editor.peek || editor.outlineOf !== null ? ' notes-open' : ''}`}>
            {guestSignIn || ws.resetToken ? <SignIn onBack={gone ? undefined : () => setGuestSignIn(false)} /> : gone ? <GuestGone onSignIn={() => setGuestSignIn(true)} /> : null}
            {!gone && (
              <>
                <BoardErrorBoundary key={ws.boardId ?? 'guest'} onUndo={() => editor.undo()} onBoards={() => location.reload()}>
                  {wiki ? <WikiView /> : <Canvas />}
                </BoardErrorBoundary>
                <GuestBar onSignIn={() => setGuestSignIn(true)} onHelp={() => setDialog('help')} />
                {!wiki && (
                  <>
                    <BottomLeft />
                    <NotesPanel />
                    <PagePeek />
                    <OutlinePanel />
                  </>
                )}
                <SearchPalette />
              </>
            )}
            <Toast />
            {dialog === 'help' && !gone && <Help onClose={close} wiki={wiki} onCredits={ui.openCredits} />}
            {dialog === 'credits' && !gone && <CreditsDialog onClose={close} />}
          </div>
        </UiContext.Provider>
      </EditorContext.Provider>
    )
  }
  return (
    <EditorContext.Provider value={editor}>
      <UiContext.Provider value={ui}>
        <div
          className={`app${editor.notesOpen || editor.peek || editor.outlineOf !== null ? ' notes-open' : ''}${assistant ? ' ai-open' : ''}${ws.viewOnly ? ' read-only' : ''}${editor.presenting ? ' presenting' : ''}${editor.flow || editor.replay ? ' flowstate' : flowLeft ? ' flowstate-left' : ''}${editor.running ? ' running' : ''}${wiki ? ' wiki-open' : ''}`}
          onDragOver={(e) => {
            if (Array.from(e.dataTransfer.types).includes('Files')) e.preventDefault()
          }}
          onDrop={(e) => {
            // Images and drawings dropped on the canvas are handled there; board files open as new
            // boards, and drawings dropped anywhere else go on the board.
            if (e.defaultPrevented) return
            const files = Array.from(e.dataTransfer.files).filter((f) => isBoardFile(f) || isDrawingFile(f))
            if (!files.length) return
            e.preventDefault()
            for (const f of files) void ws.openFile(f)
          }}
        >
          {/* A server with accounts: nothing until signed in (or choosing a password from a link). */}
          {ws.account && (!ws.account.user || ws.resetToken) && <SignIn />}
          <BoardErrorBoundary key={ws.boardId ?? 'shared'} onUndo={() => editor.undo()} onBoards={ui.openBoards}>
            {wiki ? <WikiView /> : <Canvas />}
          </BoardErrorBoundary>
          <TopLeft />
          <TopRight />
          {!wiki && (
            <>
              <ToolRail />
              <BottomLeft />
              <NotesPanel />
              <PagePeek />
              <OutlinePanel />
            </>
          )}
          {(assistant || editor.flow) && !editor.presenting && (
            <PartBoundary
              what="the assistant"
              onClose={() => {
                setAssistant(false)
                ui.flow(false, { now: true })
              }}
            >
              <Suspense fallback={editor.flow ? null : <aside className="ai-panel loading no-canvas" aria-busy="true" aria-label="AI assistant" />}>
                <LazyAiPanel onClose={() => setAssistant(false)} flow={editor.flow} onFlow={ui.flow} />
              </Suspense>
            </PartBoundary>
          )}
          <ContextMenu />
          {editor.timesheet && <TimesheetDialog />}
          <Toast />
          <SearchPalette />
          <ReadOnlyBanner />
          {!wiki && (
            <>
              <Presenter />
              <RunPanel />
              {editor.replay && <MeetingReplay />}
            </>
          )}
          {runsFor !== null && <RunsDialog id={runsFor} onClose={() => setRunsFor(null)} />}
          {editor.drawing && (
            <PartBoundary what="Excalidraw" onClose={() => editor.closeDrawing()}>
              <Suspense fallback={<div className="drawing-editor loading no-canvas" aria-busy="true" aria-label="Opening Excalidraw" />}>
                <DrawingEditor />
              </Suspense>
            </PartBoundary>
          )}
          {dialog === 'help' && <Help onClose={close} wiki={isWiki(editor.board)} onGuide={ui.openGuide} onCredits={ui.openCredits} />}
          {dialog === 'credits' && <CreditsDialog onClose={close} />}
          {dialog === 'import' && <ImportExport onClose={close} initialTab={importTab} />}
          {dialog === 'boards' && <BoardsDialog onClose={close} onOpenFile={ui.openFile} />}
          {refused && dialog !== 'boards' && (
            <NoAccess
              board={refused}
              onHome={() => {
                ws.noAccess = null
                ui.openBoards()
              }}
            />
          )}
          {dialog === 'versions' && <VersionsDialog onClose={close} />}
          {dialog === 'share' && (ws.account ? <AccessDialog onClose={close} /> : <ShareDialog onClose={close} />)}
          {dialog === 'admin' && <AdminDialog onClose={close} />}
          {dialog === 'ai' && <AiDialog bridge={bridge} onClose={close} />}
          {dialog === 'export' && <ExportDialog onClose={close} />}
          {dialog === 'check' && <CheckDialog onClose={close} />}
          {dialog === 'divide' && <DivideDialog onClose={close} />}
          {dialog === 'brief' && <BriefDialog onClose={close} />}
          {peopleOf !== null && <MeetingPeopleDialog frame={peopleOf} onClose={() => setPeopleOf(null)} />}
          {voicesOpen && <VoicesDialog meetings={voicesOpen.meetings} onClose={() => setVoicesOpen(null)} />}
          <input
            ref={fileInput}
            type="file"
            accept={`${FILE_EXT},.json,application/json,.excalidraw`}
            hidden
            onChange={(e) => {
              const f = e.target.files?.[0]
              e.target.value = ''
              if (f) void ws.openFile(f)
            }}
          />
          <input
            ref={imageInput}
            type="file"
            accept="image/*"
            multiple
            hidden
            onChange={async (e) => {
              const files = imageFiles(e.target.files)
              e.target.value = ''
              for (const file of files) {
                try {
                  const img = await readImage(file)
                  editor.addImage(img.src, img.w, img.h)
                } catch (err) {
                  editor.setStatus((err as Error).message)
                }
              }
            }}
          />
        </div>
      </UiContext.Provider>
    </EditorContext.Provider>
  )
}
