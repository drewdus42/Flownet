export type WorkspaceThemeId = 'obsidian' | 'midnight' | 'emerald' | 'amethyst' | 'ember';

export type BackgroundMode = 'default' | 'image' | 'mica';
export type MicaBackdropStyle = 'mica' | 'acrylic' | 'mica-alt';
export type MusicServiceId = 'youtube-music' | 'spotify';

export type SearchEngineId =
  | 'google'
  | 'duckduckgo'
  | 'brave'
  | 'bing'
  | 'kagi'
  | 'ecosia'
  | 'custom';

export type RemappableAction =
  | 'command-palette'
  | 'undo'
  | 'redo'
  | 'toggle-frame-zoom'
  | 'toggle-focus'
  | 'focus-url'
  | 'bookmarks-vault'
  | 'fit-view'
  | 'reset-zoom'
  | 'frame-back'
  | 'frame-forward'
  | 'music-play-pause'
  | 'music-prev'
  | 'music-next'
  | 'music-vol-up'
  | 'music-vol-down'
  | 'music-mute'
  | 'music-drawer'
  | 'music-pill'
  | 'nav-left'
  | 'nav-right'
  | 'nav-up'
  | 'nav-down';

export type HotkeyMap = Record<RemappableAction, string>;

export interface Camera {
  x: number;
  y: number;
  zoom: number;
}

export interface CanvasFrameNode {
  id: string;
  url: string;
  title: string;
  favicon?: string;
  kind?: 'web' | 'image';
  isPrivate?: boolean;
  x: number;
  y: number;
  width: number;
  height: number;
  zIndex: number;
  parentId?: string;
  muted?: boolean;
  keepAlive?: boolean;
  forceDark?: boolean | null;
  createdAt: number;
}

export interface ProvenanceEdge {
  id: string;
  sourceId: string;
  targetId: string;
  createdAt: number;
}

export interface CanvasBookmarkItem {
  id: string;
  title: string;
  url: string;
  favicon?: string;
  createdAt: number;
}

export interface Workspace {
  id: string;
  name: string;
  icon: string;
  theme: WorkspaceThemeId;
  customAccentColor?: string;
  isPrivate?: boolean;
  camera: Camera;
  nodes: CanvasFrameNode[];
  edges: ProvenanceEdge[];
  bookmarks?: CanvasBookmarkItem[];
  savedSplitNodeIds?: string[];
  savedSplitGroups?: string[][];
}

export interface BookmarkItem {
  id: string;
  title: string;
  url: string;
  folder: string;
  favicon?: string;
  createdAt: number;
}

export interface SavedCredential {
  id: string;
  name: string;
  url: string;
  host: string;
  username: string;
  password: string;
  createdAt: number;
  updatedAt: number;
}

export interface HistoryEntry {
  id: string;
  url: string;
  title: string;
  visitedAt: number;
  device: string;
}

export interface SyncInfo {
  lanIp: string;
  port: number;
  address: string;
  pairCode: string;
  lastSyncedAt: number | null;
  lastPeerDevice: string | null;
  pendingOutgoingCount: number;
}

export interface DetectedBrowserSource {
  browser: string;
  filePath: string;
}

export interface BrowserExtensionInfo {
  id: string;
  name: string;
  enabled: boolean;
  version: string;
  description: string;
  path: string;
  popupUrl?: string | null;
  optionsUrl?: string | null;
  iconDataUrl?: string | null;
  hasAction?: boolean;
}

export interface DetectedBrowserExtension {
  browser: string;
  extId: string;
  name: string;
  version: string;
  description: string;
  path: string;
}

export interface CanvasBackgroundSettings {
  mode: BackgroundMode;
  micaStyle?: MicaBackdropStyle;
  imageUrl: string;
  blurPx: number;
  overlayHue: number;
  overlaySaturation: number;
  overlayLightness: number;
  overlayAlpha: number;
  showDotGrid: boolean;
}

export interface FlownetState {
  activeWorkspaceId: string;
  workspaces: Workspace[];
  bookmarks: BookmarkItem[];
  bookmarkFolders: string[];
  forceDarkSites: boolean;
  globalPageZoom: number;
  background: CanvasBackgroundSettings;
  searchEngine: SearchEngineId;
  customSearchUrl: string;
  hotkeys: HotkeyMap;
  hotkeysMigratedV2?: boolean;
  hotkeysMigratedV3?: boolean;
  hotkeysMigratedV4?: boolean;
  hotkeysMigratedV5?: boolean;
  hotkeysMigratedV6?: boolean;
  hotkeysMigratedV7?: boolean;
  hotkeysMigratedV8?: boolean;
  pinnedExtensionIds?: string[];
  defaultFrameWidth?: number;
  defaultFrameHeight?: number;
  matchWindowAspectRatio?: boolean;
  hideMinimap?: boolean;
  hideMusicWidget?: boolean;
  musicService?: MusicServiceId | null;
  musicVolume?: number;
  musicMuted?: boolean;
  musicLastSession?: {
    service: MusicServiceId;
    url: string;
    title?: string;
    artist?: string;
    artwork?: string;
    duration?: number;
  } | null;
  onboardingCompleted?: boolean;
  defaultSwitcherView?: 'carousel' | 'grid';
  dismissedUpdateVersion?: string;
}
