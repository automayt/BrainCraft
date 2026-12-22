import { createContext, useContext } from 'react'
import type { Bridge } from '../api/bridge'
import type { Theme } from './theme'

export interface ContextMenuState {
  /** Position in canvas pixels. */
  x: number
  y: number
  /** Opened from the keyboard (Shift F10 or the Menu key): the first item takes focus. */
  keyboard?: boolean
}

/** App-level UI actions that sit outside the editor (dialogs, files, theme). */
export interface Ui {
  theme: Theme
  setTheme: (t: Theme) => void
  openHelp: () => void
  /** The built-in guide wiki (made, with its tour board, the first time). */
  openGuide: () => void
  /** The open-source projects BrainCraft is built with, and their licences. */
  openCredits: () => void
  /** The import/export dialog, on the Import tab unless told otherwise. */
  openImport: (tab?: 'import' | 'export') => void
  openFile: () => void
  openImage: () => void
  download: () => void
  /** Saves to the board's file (asking where the first time); `saveAs` always asks. */
  saveFile: (saveAs?: boolean) => void
  newBoard: () => void
  /** Moves a frame and what's in it to a board of its own (a card here opens it). */
  moveFrameToBoard: (frame: number) => void
  /** Divide the open board into child boards (by frame, kind or topic). */
  openDivide: () => void
  /** The board's brief for the assistant: what the board is for. */
  openBrief: () => void
  openBoards: () => void
  openVersions: () => void
  openShare: () => void
  /** People and groups (admins, on a server with accounts). */
  openAdmin: () => void
  openAi: () => void
  /** PNG, SVG, clipboard and PDF export. */
  openExport: () => void
  /** Check board: what looks messy, with fixes. */
  openCheck: () => void
  /** The in-app AI assistant panel (Ctrl+J). */
  assistant: boolean
  toggleAssistant: () => void
  /** Presents the board's frames as slides, full screen. */
  present: () => void
  /**
   * Flowstate: just the board, built by talking to the assistant; with `meeting`, MeetingNotes
   * (the assistant taking notes on a meeting), or with `recording`, notes from a recording of one;
   * with `guide`, the assistant asking the questions. Leaving a meeting wraps it up first (what to
   * keep, then its frame and review), unless `now`.
   */
  flow: (on: boolean, o?: { meeting?: boolean; guide?: boolean; recording?: File; resume?: { frame: number; length: number }; now?: boolean }) => void
  /** Plays back the meeting a frame holds (see MeetingReplay), from `at` ms in. */
  replayMeeting: (frame: number, at?: number) => void
  /** Carries on the meeting in that frame: MeetingNotes again, adding to its notes, transcript and record. */
  continueMeeting: (frame: number) => void
  /** Who was in a meeting, to correct a name everywhere in it. */
  openMeetingPeople: (frame: number) => void
  /**
   * The voices the server remembers by name, to look after them. Only where there's a server to
   * remember them. `meetings`: opened from one meeting (the server's short names for it), whose
   * voices are shown first.
   */
  openVoices?: (meetings?: readonly string[]) => void
  /** The recorded runs of the flowchart containing `id`. */
  openRuns: (id: number) => void
  /** The link to AI assistants through the MCP server. */
  ai: Bridge
  menu: ContextMenuState | null
  openMenu: (m: ContextMenuState) => void
  closeMenu: () => void
}

export const UiContext = createContext<Ui | null>(null)

export function useUi(): Ui {
  const ui = useContext(UiContext)
  if (!ui) throw new Error('useUi outside UiContext')
  return ui
}
