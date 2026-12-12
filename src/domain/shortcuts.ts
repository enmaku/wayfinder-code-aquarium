export type ShortcutAction =
  | 'sync'
  | 'fullSync'
  | 'copyNext'
  | 'fit'
  | 'zoomIn'
  | 'zoomOut'
  | 'cycleMode'
  | 'settings'
  | 'help'

export interface ShortcutDef {
  action: ShortcutAction
  /** Event keys that trigger it. */
  keys: string[]
  /** Shown in the About dialog. */
  display: string
  description: string
}

/** The single key map: drives both the handler and the cheat-sheet dialog. */
export const SHORTCUTS: ShortcutDef[] = [
  { action: 'sync', keys: ['r'], display: 'R', description: 'Sync on-screen maps' },
  { action: 'fullSync', keys: ['R'], display: 'Shift+R', description: 'Full sync' },
  { action: 'copyNext', keys: ['n'], display: 'N', description: 'Copy next takeable command' },
  { action: 'fit', keys: ['f'], display: 'F', description: 'Fit graph to screen' },
  { action: 'zoomIn', keys: ['+', '='], display: '+', description: 'Zoom in' },
  { action: 'zoomOut', keys: ['-'], display: '-', description: 'Zoom out' },
  { action: 'cycleMode', keys: ['m'], display: 'M', description: 'Cycle view mode' },
  { action: 'settings', keys: [','], display: ',', description: 'Open settings' },
  { action: 'help', keys: ['?'], display: '?', description: 'Show help and shortcuts' },
]

export const FIXED_SHORTCUTS: { display: string; description: string }[] = [
  { display: 'Esc', description: 'Close dialogs' },
  { display: 'Enter / Space', description: 'Open the focused card or node' },
]

export interface KeyEventLike {
  key: string
  ctrlKey: boolean
  metaKey: boolean
  altKey: boolean
  shiftKey: boolean
  target?: unknown
}

/** True when keystrokes belong to the user's typing, not to shortcuts. */
export function isTypingTarget(target: unknown): boolean {
  const el = target as { tagName?: string; isContentEditable?: boolean } | null
  if (!el || typeof el.tagName !== 'string') return false
  const tag = el.tagName.toUpperCase()
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable === true
}

/**
 * Map a key event to an action, or null when it should be ignored: typing targets, an open
 * dialog, or Ctrl/Meta/Alt held. Shift is allowed because '?', '+' and 'R' need it.
 */
export function matchShortcut(event: KeyEventLike, dialogOpen: boolean): ShortcutAction | null {
  if (dialogOpen || isTypingTarget(event.target)) return null
  if (event.ctrlKey || event.metaKey || event.altKey) return null
  return SHORTCUTS.find((s) => s.keys.includes(event.key))?.action ?? null
}
