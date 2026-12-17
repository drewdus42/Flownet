import { FlownetState, WorkspaceThemeId } from '../types';
import { DEFAULT_HOTKEYS } from '../utils/hotkeys';

export const WORKSPACE_THEMES: Record<
  WorkspaceThemeId,
  { label: string; bg: string; dot: string; accent: string; accentSoft: string; glow: string }
> = {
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
      mode: 'default',
      imageUrl: '',
      blurPx: 8,
      overlayHue: 230,
      overlaySaturation: 25,
      overlayLightness: 7,
      overlayAlpha: 0.45,
      showDotGrid: true,
    },
    searchEngine: 'google',
    customSearchUrl: '',
    hotkeys: { ...DEFAULT_HOTKEYS },
  };
}
