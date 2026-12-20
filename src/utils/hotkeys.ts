import { HotkeyMap, RemappableAction } from '../types';

export const DEFAULT_HOTKEYS: HotkeyMap = {
  'command-palette': 'Ctrl+Shift+Space',
  'undo': 'Ctrl+Z',
  'redo': 'Ctrl+Y',
  'toggle-frame-zoom': 'Alt+Z',
  'toggle-focus': 'Shift+F',
  'focus-url': 'Ctrl+L',
  'bookmarks-vault': 'Ctrl+B',
  'fit-view': 'Ctrl+1',
  'reset-zoom': 'Ctrl+0',
  'frame-back': 'MB4',
  'frame-forward': 'MB5',
  'music-play-pause': '`+Space',
  'music-prev': '`+ArrowLeft',
  'music-next': '`+ArrowRight',
  'music-vol-up': '`+ArrowUp',
  'music-vol-down': '`+ArrowDown',
  'music-mute': '`+M',
  'music-drawer': '`+P',
  'music-pill': '`+T',
  'nav-left': 'Ctrl+ArrowLeft',
  'nav-right': 'Ctrl+ArrowRight',
  'nav-up': 'Ctrl+ArrowUp',
  'nav-down': 'Ctrl+ArrowDown',
};

export interface HotkeyMeta {
  action: RemappableAction;
  label: string;
  description: string;
}

export const HOTKEY_METADATA: HotkeyMeta[] = [
  {
    action: 'command-palette',
    label: 'Open Search / New Frame',
    description: 'Open URL launcher, search web, or jump to an open frame',
  },
  {
    action: 'undo',
    label: 'Undo Canvas Action',
    description: 'Undo closing/opening/moving/resizing frames, tidy layout, canvas moves, or bookmarks',
  },
  {
    action: 'redo',
    label: 'Redo Canvas Action',
    description: 'Redo the last undone canvas or browser action (Ctrl+Y or Ctrl+Shift+Z)',
  },
  {
    action: 'toggle-frame-zoom',
    label: 'Zoom Into Frame / Zoom Out Full',
    description: 'Zoom into the hovered frame or zoom out to fit all frames (also Ctrl + 2-finger tap)',
  },
  {
    action: 'toggle-focus',
    label: 'Fullscreen Focus Frame',
    description: 'Toggle fullscreen focus mode on the selected frame',
  },
  {
    action: 'focus-url',
    label: 'Focus Address Bar',
    description: 'Select the URL bar of the active frame',
  },
  {
    action: 'bookmarks-vault',
    label: 'Open Bookmarks',
    description: 'Open the Bookmarks & Folders organizer',
  },
  {
    action: 'fit-view',
    label: 'Fit All Frames',
    description: 'Zoom out to show every open frame on the canvas',
  },
  {
    action: 'reset-zoom',
    label: 'Reset Zoom (100%)',
    description: 'Reset canvas zoom back to 100%',
  },
  {
    action: 'frame-back',
    label: 'Frame Back',
    description: 'Navigate back in the active or hovered frame (mouse button or key combo)',
  },
  {
    action: 'frame-forward',
    label: 'Frame Forward',
    description: 'Navigate forward in the active or hovered frame (mouse button or key combo)',
  },
  {
    action: 'music-play-pause',
    label: 'Music Play / Pause',
    description: 'Toggle playback in the built-in Music Widget',
  },
  {
    action: 'music-prev',
    label: 'Music Previous Track',
    description: 'Skip to the previous track in the Music Widget',
  },
  {
    action: 'music-next',
    label: 'Music Next Track',
    description: 'Skip to the next track in the Music Widget',
  },
  {
    action: 'music-vol-up',
    label: 'Music Volume Up',
    description: 'Increase Music Widget volume',
  },
  {
    action: 'music-vol-down',
    label: 'Music Volume Down',
    description: 'Decrease Music Widget volume',
  },
  {
    action: 'music-mute',
    label: 'Music Mute Toggle',
    description: 'Mute or unmute the built-in Music Widget',
  },
  {
    action: 'music-drawer',
    label: 'Open / Close Music Player',
    description: 'Toggle the YouTube Music / Spotify service drawer',
  },
  {
    action: 'music-pill',
    label: 'Toggle Music Pill',
    description: 'Collapse or expand the Music Widget between full and pill view',
  },
  {
    action: 'nav-left',
    label: 'Focus Frame Left',
    description: 'Jump to the closest frame to the left while zoomed in',
  },
  {
    action: 'nav-right',
    label: 'Focus Frame Right',
    description: 'Jump to the closest frame to the right while zoomed in',
  },
  {
    action: 'nav-up',
    label: 'Focus Frame Above',
    description: 'Jump to the closest frame above while zoomed in',
  },
  {
    action: 'nav-down',
    label: 'Focus Frame Below',
    description: 'Jump to the closest frame below while zoomed in',
  },
];

function normalizeKeyToken(key: string, code?: string): string {
  if (!key) return '';
  if (code && /^Digit([0-9])$/.test(code)) return code.slice(5);
  if (code && /^Numpad([0-9])$/.test(code)) return code.slice(6);
  if (key === ' ' || key === 'Spacebar' || code === 'Space') return 'Space';
  if (key.length === 1) return key.toUpperCase();
  return key.charAt(0).toUpperCase() + key.slice(1);
}

export function formatKeyboardEventToCombo(
  e: {
    ctrlKey: boolean;
    metaKey: boolean;
    altKey: boolean;
    shiftKey: boolean;
    key: string;
    code?: string;
  },
  backtickHeld = false
): string | null {
  const lower = (e.key || '').toLowerCase();
  if (['control', 'meta', 'alt', 'shift', 'dead', 'unidentified'].includes(lower)) {
    return null;
  }
  const parts: string[] = [];
  if (e.ctrlKey || e.metaKey) parts.push('Ctrl');
  if (e.altKey) parts.push('Alt');
  if (e.shiftKey) parts.push('Shift');
  if (backtickHeld && lower !== '`' && e.code !== 'Backquote') parts.push('`');
  const token = normalizeKeyToken(e.key, e.code);
  if (!token) return null;
  parts.push(token);
  return parts.join('+');
}

export function comboHasModifier(combo: string): boolean {
  return combo.includes('Ctrl+') || combo.includes('Alt+') || combo.includes('`+');
}

function mouseButtonToken(button: number): string | null {
  if (button === 3) return 'MB4';
  if (button === 4) return 'MB5';
  if (button === 1) return 'MB3';
  return null;
}

export function formatMouseEventToCombo(e: {
  button: number;
  ctrlKey?: boolean;
  metaKey?: boolean;
  altKey?: boolean;
  shiftKey?: boolean;
}): string | null {
  const token = mouseButtonToken(e.button);
  if (!token) return null;
  const parts: string[] = [];
  if (e.ctrlKey || e.metaKey) parts.push('Ctrl');
  if (e.altKey) parts.push('Alt');
  if (e.shiftKey) parts.push('Shift');
  parts.push(token);
  return parts.join('+');
}

export function matchMouseHotkey(
  input: {
    button: number;
    ctrlKey?: boolean;
    shiftKey?: boolean;
    altKey?: boolean;
    metaKey?: boolean;
  },
  hotkeys: HotkeyMap
): RemappableAction | null {
  const pressed = formatMouseEventToCombo(input);
  if (!pressed) return null;
  const merged: HotkeyMap = { ...DEFAULT_HOTKEYS, ...(hotkeys || {}) };
  for (const [action, binding] of Object.entries(merged) as Array<[RemappableAction, string]>) {
    if (!binding) continue;
    if (binding.toLowerCase() === pressed.toLowerCase()) {
      return action;
    }
  }
  return null;
}

export function matchHotkeyEvent(
  e: {
    ctrlKey: boolean;
    metaKey: boolean;
    altKey: boolean;
    shiftKey: boolean;
    key: string;
    code?: string;
  },
  hotkeys: HotkeyMap,
  isEditableTarget: boolean,
  backtickHeld = false
): RemappableAction | null {
  const pressed = formatKeyboardEventToCombo(e, backtickHeld);
  if (!pressed) return null;

  const merged: HotkeyMap = { ...DEFAULT_HOTKEYS, ...(hotkeys || {}) };
  for (const [action, binding] of Object.entries(merged) as Array<[RemappableAction, string]>) {
    if (!binding) continue;
    if (/\bMB[0-9]+$/i.test(binding)) continue;
    if (binding.toLowerCase() === pressed.toLowerCase()) {
      if (isEditableTarget && !comboHasModifier(binding)) return null;
      return action;
    }
  }
  return null;
}
