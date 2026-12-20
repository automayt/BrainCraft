import { isWiki } from '../model/wiki'
import { appName } from '../store/brand'
import { CommentsIcon, HelpIcon, SearchIcon } from './icons'
import { LiveBar } from './Live'
import type { Ui } from './uiContext'
import { useEditor } from './useEditor'
import { useWorkspace } from './useWorkspace'

/** Clicking a control shouldn't take the keyboard from the board. */
const keepFocus = (e: React.MouseEvent) => e.preventDefault()

/**
 * What the app's controls do for someone here by a guest link: looking around, and nothing that
 * opens the rest of the app (boards kept in this browser, files, the assistant, sharing).
 */
export function guestUi(ui: Ui): Ui {
  const no = () => {}
  return {
    ...ui,
    openGuide: no,
    openImport: no,
    openFile: no,
    openImage: no,
    download: no,
    saveFile: no,
    newBoard: no,
    moveFrameToBoard: no,
    openDivide: no,
    openBrief: no,
    openBoards: no,
    openVersions: no,
    openShare: no,
    openAdmin: no,
    openAi: no,
    openExport: no,
    openCheck: no,
    assistant: false,
    toggleAssistant: no,
    openRuns: no,
    present: no,
    flow: no,
    replayMeeting: no,
    continueMeeting: no,
    openMeetingPeople: no,
    openVoices: undefined,
  }
}

/**
 * Around a board or wiki opened by a guest link, without an account: its name, that this is a
 * guest's view, who else is here, search, and a way to sign in. Nothing else of the app.
 */
export function GuestBar({ onSignIn, onHelp }: { onSignIn: () => void; onHelp: () => void }) {
  const ws = useWorkspace()
  const editor = useEditor()
  const wiki = isWiki(editor.board)
  const title = editor.board.title || (ws.live?.state === 'live' ? 'Untitled' : 'Opening…')
  return (
    <>
      <div className="island top-left guest-bar no-canvas">
        <div className="brand">
          <span className="wordmark" title={appName()}>
            {appName()}
          </span>
        </div>
        <span className="divider" />
        <h1 className="guest-title" title={title}>
          {title}
        </h1>
        <span className="guest-chip" title={`You’re here by a guest link: you can look around this ${wiki ? 'wiki' : 'board'}, not change it`}>
          Guest · view only
        </span>
      </div>
      <div className="island top-right guest-bar no-canvas">
        <LiveBar onOpen={() => {}} />
        <button className="icon-btn has-tip" aria-label={wiki ? 'Search this wiki' : 'Search this board'} onMouseDown={keepFocus} onClick={() => editor.setSearchOpen(true)}>
          <SearchIcon />
          <span className="tip">
            {wiki ? 'Search this wiki' : 'Search this board'} <kbd>Ctrl K</kbd>
          </span>
        </button>
        {!wiki && (
          <button className={`icon-btn has-tip${editor.notesOpen ? ' on' : ''}`} aria-label="Comments" aria-pressed={editor.notesOpen} onMouseDown={keepFocus} onClick={() => editor.toggleNotes()}>
            <CommentsIcon />
            <span className="tip">Comments</span>
          </button>
        )}
        <button className="icon-btn has-tip" aria-label="Help and shortcuts" onMouseDown={keepFocus} onClick={onHelp}>
          <HelpIcon />
          <span className="tip">Help and shortcuts</span>
        </button>
        <button className="share-btn" onMouseDown={keepFocus} onClick={onSignIn}>
          <span>Sign in</span>
        </button>
      </div>
    </>
  )
}

/** A guest link that doesn't open anything: turned off, run out, or mistyped. */
export function GuestGone({ onSignIn }: { onSignIn: () => void }) {
  return (
    <div className="signin no-canvas">
      <div className="signin-card" role="alert">
        <div className="signin-brand" aria-hidden="true">
          {appName()}
        </div>
        <h1>This guest link doesn’t work</h1>
        <p className="muted">It was turned off or has run out, or part of the address is missing. Ask whoever sent it for a new one.</p>
        <button className="primary" onClick={onSignIn}>
          Sign in instead
        </button>
      </div>
    </div>
  )
}
