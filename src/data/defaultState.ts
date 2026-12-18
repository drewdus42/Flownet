import { FlownetState, Workspace, WorkspaceThemeId } from '../types';
import { DEFAULT_HOTKEYS } from '../utils/hotkeys';

export interface ResolvedWorkspaceTheme {
  label: string;
  bg: string;
  dot: string;
  accent: string;
  accentSoft: string;
  glow: string;
}

export const WORKSPACE_THEMES: Record<WorkspaceThemeId, ResolvedWorkspaceTheme> = {
  obsidian: {
    label: 'Obsidian',
    bg: '#09090d',
    dot: 'rgba(148, 163, 184, 0.14)',
    accent: '#818cf8',
    accentSoft: 'rgba(129, 140, 248, 0.16)',
    glow: 'radial-gradient(circle at 50% 0%, rgba(99, 102, 241, 0.12), transparent 55%)',
  },
  midnight: {
    label: 'Midnight Blue',
    bg: '#060b16',
    dot: 'rgba(96, 165, 250, 0.15)',
    accent: '#38bdf8',
    accentSoft: 'rgba(56, 189, 248, 0.16)',
    glow: 'radial-gradient(circle at 50% 0%, rgba(14, 165, 233, 0.13), transparent 55%)',
  },
  emerald: {
    label: 'Deep Emerald',
    bg: '#06110e',
    dot: 'rgba(52, 211, 153, 0.14)',
    accent: '#34d399',
    accentSoft: 'rgba(52, 211, 153, 0.16)',
    glow: 'radial-gradient(circle at 50% 0%, rgba(16, 185, 129, 0.12), transparent 55%)',
  },
  amethyst: {
    label: 'Amethyst',
    bg: '#0d0714',
    dot: 'rgba(192, 132, 252, 0.15)',
    accent: '#c084fc',
    accentSoft: 'rgba(192, 132, 252, 0.16)',
    glow: 'radial-gradient(circle at 50% 0%, rgba(168, 85, 247, 0.13), transparent 55%)',
  },
  ember: {
    label: 'Carbon Ember',
    bg: '#120a08',
    dot: 'rgba(251, 146, 60, 0.14)',
    accent: '#fb923c',
    accentSoft: 'rgba(251, 146, 60, 0.16)',
    glow: 'radial-gradient(circle at 50% 0%, rgba(249, 115, 22, 0.12), transparent 55%)',
  },
};

export function resolveWorkspaceTheme(
  ws: Pick<Workspace, 'theme' | 'customAccentColor'>
): ResolvedWorkspaceTheme {
  const base = WORKSPACE_THEMES[ws.theme] || WORKSPACE_THEMES.obsidian;
  const raw = (ws.customAccentColor || '').trim();
  const match = raw.match(/^#?([0-9a-f]{6})$/i);
  if (!match) return base;
  const hex = match[1];
  const r = parseInt(hex.slice(0, 2), 16);
  const g = parseInt(hex.slice(2, 4), 16);
  const b = parseInt(hex.slice(4, 6), 16);
  return {
    ...base,
    label: 'Custom',
    accent: `#${hex.toLowerCase()}`,
    accentSoft: `rgba(${r}, ${g}, ${b}, 0.18)`,
    dot: `rgba(${r}, ${g}, ${b}, 0.2)`,
    glow: `radial-gradient(circle at 50% 0%, rgba(${r}, ${g}, ${b}, 0.14), transparent 55%)`,
  };
}

export function createInitialState(): FlownetState {
  return {
    activeWorkspaceId: 'space-main',
    workspaces: [
      {
        id: 'space-main',
        name: 'Main Canvas',
        icon: '🧭',
        theme: 'obsidian',
        camera: { x: 40, y: 40, zoom: 0.72 },
        nodes: [],
        edges: [],
        bookmarks: [],
      },
      {
        id: 'space-research',
        name: 'Research',
        icon: '🔬',
        theme: 'midnight',
        camera: { x: 60, y: 60, zoom: 0.72 },
        nodes: [],
        edges: [],
        bookmarks: [],
      },
    ],
    bookmarks: [
      {
        id: 'bm-1',
        title: 'Wikipedia',
        url: 'https://en.wikipedia.org',
        folder: 'Bookmarks',
        createdAt: Date.now(),
      },
      {
        id: 'bm-2',
        title: 'GitHub',
        url: 'https://github.com',
        folder: 'Dev',
        createdAt: Date.now(),
      },
    ],
    bookmarkFolders: ['Bookmarks', 'Dev', 'Research'],
    forceDarkSites: false,
    globalPageZoom: 1,
    background: {
      mode: 'mica',
      micaStyle: 'acrylic',
      imageUrl: '',
      blurPx: 6,
      overlayHue: 250,
      overlaySaturation: 60,
      overlayLightness: 0,
      overlayAlpha: 0.79,
      showDotGrid: true,
    },
    searchEngine: 'duckduckgo',
    customSearchUrl: '',
    hotkeys: { ...DEFAULT_HOTKEYS },
    hideMusicWidget: false,
    musicService: null,
    musicVolume: 0.8,
    musicMuted: false,
    musicLastSession: null,
    onboardingCompleted: false,
  };
}
