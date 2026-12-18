import { HotkeyMap, RemappableAction } from '../types';

export const DEFAULT_HOTKEYS: HotkeyMap = {
  'command-palette': 'Ctrl+Shift+Space',
  'undo': 'Ctrl+Z',
  'redo': 'Ctrl+Y',
  'toggle-frame-zoom': 'Alt+Z',
  'toggle-focus': 'Ctrl+F',
  'focus-url': 'Ctrl+L',
  'bookmarks-vault': 'Ctrl+B',
  'fit-view': 'Ctrl+1',
  'reset-zoom': 'Ctrl+0',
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

export function formatKeyboardEventToCombo(e: {
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
  key: string;
  code?: string;
}): string | null {
  const lower = (e.key || '').toLowerCase();
  if (['control', 'meta', 'alt', 'shift', 'dead', 'unidentified'].includes(lower)) {
    return null;
  }
  const parts: string[] = [];
  if (e.ctrlKey || e.metaKey) parts.push('Ctrl');
  if (e.altKey) parts.push('Alt');
  if (e.shiftKey) parts.push('Shift');
  const token = normalizeKeyToken(e.key, e.code);
  if (!token) return null;
  parts.push(token);
  return parts.join('+');
}

export function comboHasModifier(combo: string): boolean {
  return combo.includes('Ctrl+') || combo.includes('Alt+');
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
  isEditableTarget: boolean
): RemappableAction | null {
  const pressed = formatKeyboardEventToCombo(e);
  if (!pressed) return null;

  for (const [action, binding] of Object.entries(hotkeys) as Array<[RemappableAction, string]>) {
    if (!binding) continue;
    if (binding.toLowerCase() === pressed.toLowerCase()) {
      if (isEditableTarget && !comboHasModifier(binding)) return null;
      return action;
    }
  }
  return null;
}
