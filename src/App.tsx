import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  Bookmark,
  Copy,
  Download,
  EyeOff,
  GitBranch,
  Globe,
  History,
  KeyRound,
  Maximize2,
  Menu,
  Minus,
  Moon,
  Pin,
  Puzzle,
  Search,
  Settings,
  Smartphone,
  Square,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { BookmarkPromptModal } from './components/BookmarkPromptModal';
import { BookmarksModal } from './components/BookmarksModal';
import { CanvasBookmarkDock } from './components/CanvasBookmarkDock';
import { CanvasFrame } from './components/CanvasFrame';
import { CanvasMinimap } from './components/CanvasMinimap';
import { CanvasOverviewHandle, CanvasOverviewLayer } from './components/CanvasOverviewLayer';
import { CanvasSwitcher } from './components/CanvasSwitcher';
import { DownloadsModal } from './components/DownloadsModal';
import { ExtensionsModal } from './components/ExtensionsModal';
import { FaviconDock } from './components/FaviconDock';
import { FocusCarousel } from './components/FocusCarousel';
import { HistoryModal } from './components/HistoryModal';
import { MusicWidget, MusicWidgetHandle } from './components/MusicWidget';
import { OnboardingWalkthrough } from './components/OnboardingWalkthrough';
import { PasswordsModal } from './components/PasswordsModal';
import { ProvenanceArrows } from './components/ProvenanceArrows';
import { SettingsModal } from './components/SettingsModal';
import { SyncModal } from './components/SyncModal';
import { UpdateModal } from './components/UpdateModal';
import { WorkspacePill } from './components/WorkspacePill';
import { createInitialState, resolveWorkspaceTheme } from './data/defaultState';
import {
  BrowserExtensionInfo,
  Camera,
  CanvasBackgroundSettings,
  CanvasBookmarkItem,
  CanvasFrameNode,
  FlownetState,
  HistoryEntry,
  RemappableAction,
  SavedCredential,
  SearchEngineId,
  Workspace,
  WorkspaceThemeId,
} from './types';
import { FORCE_DARK_SITE_CSS } from './utils/darkModeCss';
import {
  findSplitGroupForNode,
  getSplitGroupNumberMap,
  getWorkspaceSplitGroups,
  removeNodesFromSplitGroups,
  upsertSplitGroup,
} from './utils/splitGroups';
import { startStreamDeckBridge, StreamDeckStateSnapshot } from './utils/streamDeckBridge';
import {
  clampZoom,
  computeChildSpawnPosition,
  computeChildSpawnWithTreeShift,
  computeEdgePath,
  computeFitCamera,
  computeLineage,
  computeNewFrameDimensions,
  computeRootSpawnPosition,
  computeTidyTreeLayout,
  computeZoomFitNodeCamera,
  DEFAULT_CARD_HEIGHT,
  DEFAULT_CARD_WIDTH,
  findNearestNodeInDirection,
} from './utils/geometry';
import { DEFAULT_HOTKEYS, matchHotkeyEvent, matchMouseHotkey } from './utils/hotkeys';
import {
  adjustFramePageZoom,
  captureFrameBitmapOnly,
  captureFramePreview,
  clearPrivateBrowsingData,
  closeExtensionPopup,
  closeFrameWebview,
  consumeDraggedWebImage,
  consumeDraggedWebLink,
  downloadAndInstallWindowsUpdate,
  peekDraggedWebLink,
  toggleFirefoxBrowserConsole,
  CredentialDetectedPayload,
  DownloadItemInfo,
  ExtensionInstallStatusPayload,
  focusFrameWebview,
  findInFrame,
  frameAction,
  getFrameBitmap,
  getFramePreviewFromBitmap,
  getWindowState,
  isGeckoBrowserMounted,
  listBrowserExtensions,
  listenFrameEvents,
  loadHistoryFile,
  loadPersistedStateFile,
  loadVaultFile,
  navigateFrame,
  openExtensionPopup,
  pollFramesAudio,
  preloadDiskThumbnails,
  resetFramePageZoom,
  saveHistoryFile,
  savePersistedStateFile,
  saveVaultFile,
  selectGeckoFrameTab,
  setFrameDarkMode,
  setFrameMuted,
  setGlobalPageZoom,
  setWindowBackdropMaterial,
  showSelectionContextMenu,
  spawnFrameWebview,
  startNativeDownload,
  subscribeDownloads,
  syncFrameBounds,
  verifyWindowsPasskey,
  windowClose,
  windowDrag,
  windowMinimize,
  windowToggleMaximize,
} from './utils/nativeBridge';
import { DesktopPeerStatus, DesktopPeerSyncManager } from './utils/peerSync';
import { checkForUpdates, UpdateCheckResult } from './utils/updater';
import { getDisplayHost, getFallbackFavicon, normalizeUserInputToUrl } from './utils/url';

export const App: React.FC = () => {
  const isWindows = useMemo(() => /win/i.test(navigator.platform || ''), []);
  const [state, setState] = useState<FlownetState>(() => createInitialState());
  const [hydrated, setHydrated] = useState(false);
  const [credentials, setCredentials] = useState<SavedCredential[]>([]);
  const [history, setHistory] = useState<HistoryEntry[]>([]);
  const [audibleMap, setAudibleMap] = useState<Record<string, boolean>>({});
  const [thumbnails, setThumbnails] = useState<Record<string, string>>({});
  const [snapshotVersion, setSnapshotVersion] = useState(0);

  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [glideFrozenCompositedIds, setGlideFrozenCompositedIds] = useState<Set<string> | null>(
    null
  );
  const [warmingNodeIds, setWarmingNodeIds] = useState<Record<string, boolean>>({});
  const [bgBootedIds, setBgBootedIds] = useState<Record<string, boolean>>({});
  const [bgWarmingActiveIds, setBgWarmingActiveIds] = useState<Record<string, boolean>>({});
  const [frameReadyIds, setFrameReadyIds] = useState<Record<string, boolean>>({});
  const [selectedNodeIds, setSelectedNodeIds] = useState<string[]>([]);
  const [selectionBox, setSelectionBox] = useState<{
    x: number;
    y: number;
    width: number;
    height: number;
  } | null>(null);
  const [zoomedNodeId, setZoomedNodeId] = useState<string | null>(null);
  const [focusedNodeIds, setFocusedNodeIds] = useState<string[]>([]);
  const [splitWeights, setSplitWeights] = useState<number[]>([]);
  const [resizingSplitIdx, setResizingSplitIdx] = useState<number | null>(null);
  const [dockHoveredNodeId, setDockHoveredNodeId] = useState<string | null>(null);
  const [splitDrag, setSplitDrag] = useState<{ dragId: string; targetSlot: number } | null>(null);
  const draggingBookmarkRef = useRef<CanvasBookmarkItem | null>(null);
  const [linkDragPreview, setLinkDragPreview] = useState<{
    url: string;
    favicon?: string;
    left: number;
    top: number;
    width: number;
    height: number;
  } | null>(null);
  const [domFullscreenNodeId, setDomFullscreenNodeId] = useState<string | null>(null);
  const [framePageZoomHud, setFramePageZoomHud] = useState<
    Record<string, { pct: number; fading: boolean }>
  >({});
  const framePageZoomTimersRef = useRef<
    Record<string, { fadeTimer: number; clearTimer: number }>
  >({});
  const hoveredNodeIdRef = useRef<string | null>(null);
  const selectedNodeIdRef = useRef<string | null>(null);
  const zoomedNodeIdRef = useRef<string | null>(null);
  const focusedNodeIdsRef = useRef<string[]>([]);
  selectedNodeIdRef.current = selectedNodeId;
  zoomedNodeIdRef.current = zoomedNodeId;
  focusedNodeIdsRef.current = focusedNodeIds;
  const lastFourFingerAtRef = useRef<number>(0);
  const [carouselOpen, setCarouselOpen] = useState(false);
  const [canvasSwitcherOpen, setCanvasSwitcherOpen] = useState(false);
  const [tabDialNav, setTabDialNav] = useState<{ seq: number; index: number } | null>(null);
  const [canvasDialNav, setCanvasDialNav] = useState<{ seq: number; index: number } | null>(null);
  const carouselOpenRef = useRef(false);
  const canvasSwitcherOpenRef = useRef(false);
  carouselOpenRef.current = carouselOpen;
  canvasSwitcherOpenRef.current = canvasSwitcherOpen;
  const openCarouselRef = useRef<() => Promise<void>>(async () => {});
  const tabDialStateRef = useRef<{
    active: boolean;
    index: number;
    seq: number;
    nodeId: string | null;
    timer: number | null;
  }>({ active: false, index: 0, seq: 0, nodeId: null, timer: null });
  const canvasDialStateRef = useRef<{
    active: boolean;
    index: number;
    seq: number;
    wsId: string | null;
    timer: number | null;
  }>({ active: false, index: 0, seq: 0, wsId: null, timer: null });
  const [walkthroughOpen, setWalkthroughOpen] = useState(false);
  const walkthroughAutoShownRef = useRef(false);
  const backtickHeldRef = useRef(false);
  const [findState, setFindState] = useState<{ nodeId: string; query: string } | null>(null);
  const findInputRef = useRef<HTMLInputElement | null>(null);
  const musicWidgetRef = useRef<MusicWidgetHandle | null>(null);
  const [isPanning, setIsPanning] = useState(false);

  const [workspaceMenuOpen, setWorkspaceMenuOpen] = useState(false);
  const [draggingNodeId, setDraggingNodeId] = useState<string | null>(null);
  const [hoverDropWorkspaceId, setHoverDropWorkspaceId] = useState<string | null>(null);
  const [draggingFavicon, setDraggingFavicon] = useState<{
    node: CanvasFrameNode;
    x: number;
    y: number;
    active: boolean;
  } | null>(null);
  const [hoverBookmarkDock, setHoverBookmarkDock] = useState(false);
  const hoverBookmarkDockRef = useRef(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [paletteQuery, setPaletteQuery] = useState('');
  const [palettePrivate, setPalettePrivate] = useState(false);
  const [paletteSuggestions, setPaletteSuggestions] = useState<
    Array<{
      label: string;
      value: string;
      sub?: string;
      kind: 'frame' | 'search' | 'site';
      nodeId?: string;
      workspaceId?: string;
      favicon?: string;
      badge?: string;
    }>
  >([]);
  const [paletteActiveIdx, setPaletteActiveIdx] = useState(-1);
  const [bookmarksOpen, setBookmarksOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [bookmarkPromptNode, setBookmarkPromptNode] = useState<CanvasFrameNode | null>(null);
  const [passwordsOpen, setPasswordsOpen] = useState(false);
  const [downloadsOpen, setDownloadsOpen] = useState(false);
  const [downloads, setDownloads] = useState<DownloadItemInfo[]>([]);
  const [passkeyNotice, setPasskeyNotice] = useState<string | null>(null);
  const [extensionsOpen, setExtensionsOpen] = useState(false);
  const [syncOpen, setSyncOpen] = useState(false);
  const [peerStatus, setPeerStatus] = useState<DesktopPeerStatus>({
    online: false,
    connectedPhone: null,
    pairingCode: null,
    pairedDeviceName: null,
    lastSyncedAt: null,
    pendingPairRequest: null,
    error: null,
  });
  const [installedExtensions, setInstalledExtensions] = useState<BrowserExtensionInfo[]>([]);
  const [activeExtPopup, setActiveExtPopup] = useState<{
    cardId: string;
    extId: string;
  } | null>(null);
  const [frameExtMenu, setFrameExtMenu] = useState<{
    nodeId: string;
    anchorRect: DOMRect;
  } | null>(null);
  const [extToast, setExtToast] = useState<ExtensionInstallStatusPayload | null>(null);
  const [pendingSaveCred, setPendingSaveCred] = useState<CredentialDetectedPayload | null>(null);
  const [isWindowMaximized, setIsWindowMaximized] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [updateResult, setUpdateResult] = useState<UpdateCheckResult | null>(null);
  const [checkingUpdates, setCheckingUpdates] = useState(false);
  const [updateModalOpen, setUpdateModalOpen] = useState(false);
  const [downloadingUpdate, setDownloadingUpdate] = useState(false);
  const [updateDownloadProgress, setUpdateDownloadProgress] = useState<{
    percent: number;
    currentBytes: number;
    totalBytes: number;
    status: string;
  } | null>(null);
  const [mountedWorkspaceIds, setMountedWorkspaceIds] = useState<string[]>([]);

  const viewportRef = useRef<HTMLDivElement>(null);
  const activeWorldRef = useRef<HTMLDivElement | null>(null);
  const overviewLayerRef = useRef<CanvasOverviewHandle | null>(null);
  const isDirectCameraActiveRef = useRef(false);
  const navSettleTimerRef = useRef<number | null>(null);
  const latestCompositedSetRef = useRef<Set<string>>(new Set());
  const thumbnailsRef = useRef<Record<string, string>>({});
  const snapshotQueueRef = useRef<Set<string>>(new Set());
  const snapshotWorkerRunningRef = useRef(false);
  const bgWarmWaitersRef = useRef<Map<string, () => void>>(new Map());
  const bgWarmActiveSetRef = useRef<Set<string>>(new Set());
  const prevSelectedNodeRef = useRef<string | null>(null);
  const undoStackRef = useRef<
    Array<{
      label: string;
      activeWorkspaceId: string;
      workspaces: Workspace[];
      bookmarks: FlownetState['bookmarks'];
      bookmarkFolders: string[];
    }>
  >([]);
  const redoStackRef = useRef<
    Array<{
      label: string;
      activeWorkspaceId: string;
      workspaces: Workspace[];
      bookmarks: FlownetState['bookmarks'];
      bookmarkFolders: string[];
    }>
  >([]);
  const pendingDragUndoRef = useRef<{
    label: string;
    activeWorkspaceId: string;
    workspaces: Workspace[];
    bookmarks: FlownetState['bookmarks'];
    bookmarkFolders: string[];
  } | null>(null);
  const pendingResizeUndoRef = useRef<{
    label: string;
    activeWorkspaceId: string;
    workspaces: Workspace[];
    bookmarks: FlownetState['bookmarks'];
    bookmarkFolders: string[];
  } | null>(null);
  const paletteInputRef = useRef<HTMLInputElement>(null);
  const spawnedIdsRef = useRef<Set<string>>(new Set());
  const lastBgRightClickRef = useRef<number>(0);
  const saveTimerRef = useRef<number | null>(null);
  const activeNodesRef = useRef<CanvasFrameNode[]>([]);
  const workspacesRef = useRef<Workspace[]>([]);
  const selectedNodeIdsRef = useRef<string[]>([]);
  const dragGroupOriginsRef = useRef<Record<string, { x: number; y: number }> | null>(null);
  const dragGroupElsRef = useRef<HTMLElement[]>([]);
  const dragSnapBoundsRef = useRef<{
    left: number;
    right: number;
    top: number;
    bottom: number;
  } | null>(null);
  const dragSnapTargetsRef = useRef<
    Array<{
      left: number;
      right: number;
      cx: number;
      top: number;
      bottom: number;
      cy: number;
    }>
  >([]);
  const snapGuideXRef = useRef<HTMLDivElement | null>(null);
  const snapGuideYRef = useRef<HTMLDivElement | null>(null);
  const dragEdgesResolvedRef = useRef(false);
  const dragConnectedEdgesRef = useRef<
    Array<{
      fromBase: { x: number; y: number; width: number; height: number };
      toBase: { x: number; y: number; width: number; height: number };
      moveFrom: boolean;
      moveTo: boolean;
      paths: SVGPathElement[];
      dot: SVGCircleElement | null;
    }>
  >([]);
  const dragLastDeltaRef = useRef<{ dx: number; dy: number }>({ dx: 0, dy: 0 });
  const lastDropCheckAtRef = useRef<number>(0);
  const createFrameRef = useRef<
    (
      rawUrl: string,
      parentNode?: CanvasFrameNode,
      options?: {
        id?: string;
        zoomFit?: boolean;
        animateZoom?: boolean;
        isPrivate?: boolean;
        at?: { x: number; y: number };
      }
    ) => string | void
  >(() => {});
  const openLinkInWorkspaceRef = useRef<
    (payload: {
      url: string;
      workspaceId?: string;
      createNewCanvas?: boolean;
      isPrivate?: boolean;
    }) => void
  >(() => {});
  const moveFramesToWorkspaceRef = useRef<
    (payload: {
      nodeIds: string[];
      workspaceId?: string;
      createNewCanvas?: boolean;
      isPrivate?: boolean;
      rootId?: string;
      label?: string;
    }) => void
  >(() => {});
  const deleteFramesRef = useRef<(nodeIds: string[]) => void>(() => {});
  const cameraTweenRef = useRef<number | null>(null);
  const zoomFitToggleRef = useRef<(node: CanvasFrameNode) => void>(() => {});
  const enterFocusForNodeRef = useRef<(nodeId: string) => void>(() => {});
  const handleFitViewRef = useRef<() => void>(() => {});
  const canvasZoomAtPointRef = useRef<(px: number, py: number, deltaY: number, deltaMode: number) => void>(() => {});
  const mmbZoomAnchorRef = useRef<{
    px: number;
    py: number;
    screenX: number;
    screenY: number;
    ts: number;
  } | null>(null);
  const frameShortcutRef = useRef<(id: string, shortcut: string) => void>(() => {});
  const lastChildSpawnRef = useRef<{ url: string; ts: number }>({ url: '', ts: 0 });
  const extToastTimerRef = useRef<number | null>(null);
  const dragOpenedWsMenuRef = useRef(false);
  const hoverDropWsRef = useRef<string | null>(null);
  const peerSyncRef = useRef<DesktopPeerSyncManager | null>(null);
  const stateRef = useRef(state);
  const credentialsRef = useRef(credentials);
  const historyRef = useRef(history);
  stateRef.current = state;
  credentialsRef.current = credentials;
  historyRef.current = history;
  const cameraRef = useRef<Camera>({ x: 0, y: 0, zoom: 1 });
  const wheelZoomAnimRef = useRef<{
    targetZoom: number;
    px: number;
    py: number;
    lastTime: number;
    rafId: number | null;
  }>({ targetZoom: 1, px: 0, py: 0, lastTime: 0, rafId: null });

  const activeWorkspace = useMemo<Workspace>(() => {
    return (
      state.workspaces.find((w) => w.id === state.activeWorkspaceId) ||
      state.workspaces[0]
    );
  }, [state.workspaces, state.activeWorkspaceId]);

  const theme = resolveWorkspaceTheme(activeWorkspace);
  const SHOW_PHONE_SYNC_UI = false;

  // Keep each visited canvas mounted for the session so switching canvases is instant with zero reloads
  useEffect(() => {
    if (!hydrated) return;
    setMountedWorkspaceIds((prev) => {
      const validIds = new Set(state.workspaces.map((w) => w.id));
      const filtered = prev.filter((id) => validIds.has(id));
      if (!filtered.includes(activeWorkspace.id)) {
        return [...filtered, activeWorkspace.id];
      }
      return filtered.length === prev.length ? prev : filtered;
    });
  }, [hydrated, activeWorkspace.id, state.workspaces]);

  // Release focus from any <browser> on the previous canvas when switching canvases
  useEffect(() => {
    try {
      (document.activeElement as HTMLElement | null)?.blur?.();
    } catch (_) {}
  }, [activeWorkspace.id]);
  const isInFocusMode = focusedNodeIds.length > 0;
  const effectiveSplitWeights = useMemo(() => {
    const count = focusedNodeIds.length;
    if (count === 0) return [];
    if (splitWeights.length === count) {
      const sum = splitWeights.reduce((a, b) => a + b, 0);
      if (sum > 0) return splitWeights.map((w) => w / sum);
    }
    return Array.from({ length: count }, () => 1 / count);
  }, [focusedNodeIds.length, splitWeights]);
  const overlayBlocking =
    workspaceMenuOpen ||
    paletteOpen ||
    bookmarksOpen ||
    Boolean(bookmarkPromptNode) ||
    passwordsOpen ||
    downloadsOpen ||
    extensionsOpen ||
    syncOpen ||
    settingsOpen ||
    updateModalOpen ||
    carouselOpen ||
    canvasSwitcherOpen;

  // Sync native Windows 11 Acrylic & Linux/macOS compositor glass backdrop live
  useEffect(() => {
    const mode = state.background.mode;
    const style = mode === 'mica' ? 'acrylic' : 'none';
    setWindowBackdropMaterial(style);
  }, [state.background.mode]);

  // Silent background check for GitHub Releases updates on startup
  const runUpdateCheck = useCallback(async (openPromptOnAvailable: boolean, manual = false) => {
    setCheckingUpdates(true);
    try {
      const res = await checkForUpdates();
      setUpdateResult(res);
      if (res.status === 'update-available') {
        const skipped = stateRef.current.dismissedUpdateVersion;
        if (openPromptOnAvailable && (manual || skipped !== res.latestVersion)) {
          setUpdateModalOpen(true);
        }
      }
    } finally {
      setCheckingUpdates(false);
    }
  }, []);

  useEffect(() => {
    if (!hydrated) return;
    const timer = window.setTimeout(() => {
      void runUpdateCheck(true, false);
    }, 4500);
    return () => window.clearTimeout(timer);
  }, [hydrated, runUpdateCheck]);

  const handleDownloadUpdate = useCallback(
    async (update: UpdateCheckResult) => {
      if (!update.downloadUrl) {
        setUpdateModalOpen(false);
        setSettingsOpen(false);
        createFrameRef.current(update.releaseUrl, undefined, { zoomFit: true, animateZoom: true });
        return;
      }
      setDownloadingUpdate(true);
      try {
        const isWinInstaller =
          isWindows &&
          (update.downloadFileName || update.downloadUrl).toLowerCase().endsWith('.exe');
        if (isWinInstaller) {
          setUpdateDownloadProgress({
            percent: 0,
            currentBytes: 0,
            totalBytes: update.downloadSizeBytes || 0,
            status: 'downloading',
          });
          const res = await downloadAndInstallWindowsUpdate(
            update.downloadUrl,
            update.downloadFileName,
            (info) => setUpdateDownloadProgress(info)
          );
          if (res.ok) {
            setUpdateDownloadProgress({
              percent: 100,
              currentBytes: update.downloadSizeBytes || 0,
              totalBytes: update.downloadSizeBytes || 0,
              status: 'installing',
            });
            setExtToast({
              status: 'installed',
              message: 'Launching installer and restarting Flownet...',
            });
            return;
          }
          setUpdateDownloadProgress(null);
        }
        const started = await startNativeDownload(update.downloadUrl, update.downloadFileName);
        setUpdateModalOpen(false);
        if (started) {
          setDownloadsOpen(true);
          setExtToast({
            status: 'installed',
            message: `Downloading ${update.downloadFileName || `Flownet v${update.latestVersion}`}...`,
          });
          if (extToastTimerRef.current) window.clearTimeout(extToastTimerRef.current);
          extToastTimerRef.current = window.setTimeout(() => setExtToast(null), 4000);
        } else {
          createFrameRef.current(update.releaseUrl, undefined, { zoomFit: true, animateZoom: true });
        }
      } finally {
        setDownloadingUpdate(false);
      }
    },
    [isWindows]
  );

  // Hydrate state & vault from disk
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const raw = await loadPersistedStateFile();
        if (!cancelled && raw) {
          const parsed = JSON.parse(raw) as Partial<FlownetState>;
          const base = createInitialState();
          if (parsed.workspaces && parsed.workspaces.length > 0) {
            const mergedHotkeys = { ...DEFAULT_HOTKEYS, ...(parsed.hotkeys || {}) };
            if (!parsed.hotkeysMigratedV2 && mergedHotkeys['command-palette'] === 'Shift+S') {
              mergedHotkeys['command-palette'] = DEFAULT_HOTKEYS['command-palette'];
            }
            if (mergedHotkeys['toggle-frame-zoom'] === 'Ctrl+Shift+Z') {
              mergedHotkeys['toggle-frame-zoom'] = DEFAULT_HOTKEYS['toggle-frame-zoom'];
            }
            if (!parsed.hotkeysMigratedV4) {
              if (mergedHotkeys['nav-left'] === 'Alt+ArrowLeft') {
                mergedHotkeys['nav-left'] = DEFAULT_HOTKEYS['nav-left'];
              }
              if (mergedHotkeys['nav-right'] === 'Alt+ArrowRight') {
                mergedHotkeys['nav-right'] = DEFAULT_HOTKEYS['nav-right'];
              }
              if (mergedHotkeys['nav-up'] === 'Alt+ArrowUp') {
                mergedHotkeys['nav-up'] = DEFAULT_HOTKEYS['nav-up'];
              }
              if (mergedHotkeys['nav-down'] === 'Alt+ArrowDown') {
                mergedHotkeys['nav-down'] = DEFAULT_HOTKEYS['nav-down'];
              }
              if (mergedHotkeys['music-play-pause'] === 'Ctrl+Space') {
                mergedHotkeys['music-play-pause'] = DEFAULT_HOTKEYS['music-play-pause'];
              }
              if (mergedHotkeys['music-prev'] === 'Ctrl+ArrowLeft') {
                mergedHotkeys['music-prev'] = DEFAULT_HOTKEYS['music-prev'];
              }
              if (mergedHotkeys['music-next'] === 'Ctrl+ArrowRight') {
                mergedHotkeys['music-next'] = DEFAULT_HOTKEYS['music-next'];
              }
              if (mergedHotkeys['music-mute'] === 'Ctrl+M') {
                mergedHotkeys['music-mute'] = DEFAULT_HOTKEYS['music-mute'];
              }
              if (mergedHotkeys['music-drawer'] === 'Ctrl+P') {
                mergedHotkeys['music-drawer'] = DEFAULT_HOTKEYS['music-drawer'];
              }
            }
            if (!parsed.hotkeysMigratedV5) {
              const migrateAltToTab: Array<[keyof typeof mergedHotkeys, string]> = [
                ['music-play-pause', 'Alt+Space'],
                ['music-prev', 'Alt+ArrowLeft'],
                ['music-next', 'Alt+ArrowRight'],
                ['music-vol-up', 'Alt+ArrowUp'],
                ['music-vol-down', 'Alt+ArrowDown'],
                ['music-mute', 'Alt+M'],
                ['music-drawer', 'Alt+P'],
              ];
              for (const [k, oldVal] of migrateAltToTab) {
                if (mergedHotkeys[k] === oldVal) {
                  mergedHotkeys[k] = DEFAULT_HOTKEYS[k];
                }
              }
            }
            if (!parsed.hotkeysMigratedV6) {
              if (mergedHotkeys['toggle-focus'] === 'Ctrl+F') {
                mergedHotkeys['toggle-focus'] = DEFAULT_HOTKEYS['toggle-focus'];
              }
            }
            if (!parsed.hotkeysMigratedV7) {
              const migrateTabToBacktick: Array<[keyof typeof mergedHotkeys, string]> = [
                ['music-play-pause', 'Tab+Space'],
                ['music-prev', 'Tab+ArrowLeft'],
                ['music-next', 'Tab+ArrowRight'],
                ['music-vol-up', 'Tab+ArrowUp'],
                ['music-vol-down', 'Tab+ArrowDown'],
                ['music-mute', 'Tab+M'],
                ['music-drawer', 'Tab+P'],
              ];
              for (const [k, oldVal] of migrateTabToBacktick) {
                if (mergedHotkeys[k] === oldVal) {
                  mergedHotkeys[k] = DEFAULT_HOTKEYS[k];
                }
              }
            }
            if (!parsed.hotkeysMigratedV8) {
              if (mergedHotkeys['toggle-focus'] === 'Shift+F') {
                mergedHotkeys['toggle-focus'] = DEFAULT_HOTKEYS['toggle-focus'];
              }
            }
            setState({
              ...base,
              ...parsed,
              background: { ...base.background, ...(parsed.background || {}) },
              hotkeys: mergedHotkeys,
              hotkeysMigratedV2: true,
              hotkeysMigratedV3: true,
              hotkeysMigratedV4: true,
              hotkeysMigratedV5: true,
              hotkeysMigratedV6: true,
              hotkeysMigratedV7: true,
              hotkeysMigratedV8: true,
              bookmarks: parsed.bookmarks || base.bookmarks,
              bookmarkFolders:
                parsed.bookmarkFolders && parsed.bookmarkFolders.length > 0
                  ? parsed.bookmarkFolders
                  : base.bookmarkFolders,
            });
            // Preload persisted disk thumbnails into GPU ImageBitmaps BEFORE first frame render
            // so cold launches with 20+ frames start at instant full FPS with lazy browser booting!
            const nonPrivateWebIds: string[] = [];
            for (const ws of parsed.workspaces) {
              if (ws.isPrivate) continue;
              for (const n of ws.nodes || []) {
                if (n.kind !== 'image' && !n.isPrivate) {
                  nonPrivateWebIds.push(n.id);
                }
              }
            }
            if (nonPrivateWebIds.length > 0) {
              const preloaded = await preloadDiskThumbnails(nonPrivateWebIds);
              if (!cancelled && Object.keys(preloaded).length > 0) {
                Object.assign(thumbnailsRef.current, preloaded);
                setThumbnails((prev) => ({ ...prev, ...preloaded }));
                setSnapshotVersion((v) => v + 1);
              }
            }
          }
        }
      } catch {
        // fallback to default state
      }
      try {
        const vaultRaw = await loadVaultFile();
        if (!cancelled && vaultRaw) {
          setCredentials(JSON.parse(vaultRaw) as SavedCredential[]);
        }
      } catch {
        // ignore
      }
      try {
        const histRaw = await loadHistoryFile();
        if (!cancelled && histRaw) {
          setHistory(JSON.parse(histRaw) as HistoryEntry[]);
        }
      } catch {
        // ignore
      }
      if (!cancelled) setHydrated(true);
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // Debounced persist state (never persist private frames or frames inside private canvases)
  useEffect(() => {
    if (!hydrated) return;
    if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
    saveTimerRef.current = window.setTimeout(() => {
      const sanitized: FlownetState = {
        ...state,
        workspaces: state.workspaces.map((ws) => {
          if (ws.isPrivate) {
            return { ...ws, nodes: [], edges: [] };
          }
          const publicNodes = ws.nodes.filter((n) => !n.isPrivate);
          const publicIds = new Set(publicNodes.map((n) => n.id));
          return {
            ...ws,
            nodes: publicNodes,
            edges: ws.edges.filter(
              (e) => publicIds.has(e.sourceId) && publicIds.has(e.targetId)
            ),
          };
        }),
      };
      void savePersistedStateFile(JSON.stringify(sanitized));
    }, 280);
    return () => {
      if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
    };
  }, [state, hydrated]);

  // Focus the Command Palette input immediately when opened (even when triggered from inside a WebView2 frame)
  useEffect(() => {
    if (!paletteOpen) return;
    paletteInputRef.current?.focus();
    const raf = window.requestAnimationFrame(() => paletteInputRef.current?.focus());
    const t = window.setTimeout(() => paletteInputRef.current?.focus(), 40);
    return () => {
      window.cancelAnimationFrame(raf);
      window.clearTimeout(t);
    };
  }, [paletteOpen]);

  // Start PeerJS WebRTC P2P sync manager once hydrated
  useEffect(() => {
    if (!hydrated) return;
    const mgr = new DesktopPeerSyncManager({
      getLocalSnapshot: () => ({
        deviceName: 'Flownet Desktop',
        timestamp: Date.now(),
        workspaces: stateRef.current.workspaces,
        bookmarks: stateRef.current.bookmarks,
        credentials: credentialsRef.current,
        history: historyRef.current,
      }),
      onApplyMergedSnapshot: (merged, peerName) => {
        setState((prev) => ({
          ...prev,
          workspaces:
            merged.workspaces.length > 0 ? merged.workspaces : prev.workspaces,
          bookmarks: merged.bookmarks,
        }));
        setCredentials(merged.credentials);
        void saveVaultFile(JSON.stringify(merged.credentials));
        setHistory(merged.history);
        void saveHistoryFile(JSON.stringify(merged.history));
        setExtToast({
          status: 'installed',
          message: `Synced with ${peerName}!`,
        });
        if (extToastTimerRef.current) window.clearTimeout(extToastTimerRef.current);
        extToastTimerRef.current = window.setTimeout(() => setExtToast(null), 4000);
      },
      onTabReceived: (url, title) => {
        createFrameRef.current(url, undefined, { zoomFit: true });
        setExtToast({
          status: 'installed',
          message: `Received tab from Phone: ${title || getDisplayHost(url)}`,
        });
        if (extToastTimerRef.current) window.clearTimeout(extToastTimerRef.current);
        extToastTimerRef.current = window.setTimeout(() => setExtToast(null), 4000);
      },
      onCanvasReceived: (incomingWs) => {
        setState((prev) => {
          const exists = prev.workspaces.some((w) => w.id === incomingWs.id);
          const nextWorkspaces = exists
            ? prev.workspaces.map((w) => {
                if (w.id !== incomingWs.id) return w;
                const seenIds = new Set(w.nodes.map((n) => n.id));
                const mergedNodes = [
                  ...w.nodes,
                  ...incomingWs.nodes.filter((n) => !seenIds.has(n.id)),
                ];
                const seenEdges = new Set(w.edges.map((e) => e.id));
                const mergedEdges = [
                  ...w.edges,
                  ...incomingWs.edges.filter((e) => !seenEdges.has(e.id)),
                ];
                const existingBms = w.bookmarks || [];
                const incomingBms = incomingWs.bookmarks || [];
                const seenBmUrls = new Set(existingBms.map((b) => b.url.toLowerCase()));
                const mergedBookmarks = [
                  ...existingBms,
                  ...incomingBms.filter((b) => !seenBmUrls.has(b.url.toLowerCase())),
                ];
                return {
                  ...w,
                  name: incomingWs.name || w.name,
                  icon: incomingWs.icon || w.icon,
                  theme: incomingWs.theme || w.theme,
                  nodes: mergedNodes,
                  edges: mergedEdges,
                  bookmarks: mergedBookmarks,
                };
              })
            : [...prev.workspaces, incomingWs];
          return {
            ...prev,
            activeWorkspaceId: incomingWs.id,
            workspaces: nextWorkspaces,
          };
        });
        setSelectedNodeId(null);
        setZoomedNodeId(null);
        setFocusedNodeIds([]);
        setExtToast({
          status: 'installed',
          message: `Received canvas "${incomingWs.name}" from Phone!`,
        });
        if (extToastTimerRef.current) window.clearTimeout(extToastTimerRef.current);
        extToastTimerRef.current = window.setTimeout(() => setExtToast(null), 4000);
      },
      onStatusChange: (s) => setPeerStatus(s),
    });
    peerSyncRef.current = mgr;
    setPeerStatus(mgr.getStatus());
    mgr.start();
    return () => {
      mgr.destroy();
      peerSyncRef.current = null;
    };
  }, [hydrated]);

  // Load installed WebView2 extensions & window state on startup
  useEffect(() => {
    if (!hydrated) return;
    void listBrowserExtensions().then(setInstalledExtensions);
    void getWindowState().then((s) => setIsWindowMaximized(Boolean(s.maximized)));
    if (!walkthroughAutoShownRef.current) {
      walkthroughAutoShownRef.current = true;
      if (!stateRef.current.onboardingCompleted) {
        setWalkthroughOpen(true);
      }
    }
  }, [hydrated]);

  // Poll native WebView2 real audio playback (distinguishes silent video vs real audio!)
  useEffect(() => {
    const timer = window.setInterval(async () => {
      const map = await pollFramesAudio();
      setAudibleMap((prev) => {
        const prevKeys = Object.keys(prev);
        const nextKeys = Object.keys(map);
        if (prevKeys.length !== nextKeys.length) return map;
        for (const k of nextKeys) {
          if (prev[k] !== map[k]) return map;
        }
        return prev;
      });
    }, 1200);
    return () => window.clearInterval(timer);
  }, []);

  const refreshThumbnail = useCallback(async (id: string) => {
    const img = await captureFramePreview(id);
    if (img) {
      thumbnailsRef.current[id] = img;
      setThumbnails((prev) => (prev[id] === img ? prev : { ...prev, [id]: img }));
    }
  }, []);

  // Parallel multithreaded GPU hibernation queue across Gecko's out-of-process browser workers
  // (batches of 8 via Promise.all, zero JPEG encoding, single batched React commit!)
  const drainSnapshotQueue = useCallback(async () => {
    if (snapshotWorkerRunningRef.current) return;
    snapshotWorkerRunningRef.current = true;
    let capturedAny = false;
    try {
      while (snapshotQueueRef.current.size > 0) {
        if (isDirectCameraActiveRef.current) {
          await new Promise((r) => window.setTimeout(r, 200));
          continue;
        }
        const batch: string[] = [];
        for (const id of snapshotQueueRef.current) {
          batch.push(id);
          snapshotQueueRef.current.delete(id);
          if (batch.length >= 8) break;
        }
        const validIds = batch.filter((id) =>
          activeNodesRef.current.some((n) => n.id === id && n.kind !== 'image')
        );
        if (validIds.length === 0) continue;

        const curWs = stateRef.current.workspaces.find(
          (w) => w.id === stateRef.current.activeWorkspaceId
        );
        const results = await Promise.all(
          validIds.map((id) => {
            const node = activeNodesRef.current.find((n) => n.id === id);
            const persist = !curWs?.isPrivate && !node?.isPrivate;
            return captureFrameBitmapOnly(id, persist);
          })
        );
        if (results.some(Boolean)) {
          capturedAny = true;
        }
      }
      if (capturedAny) {
        setSnapshotVersion((v) => v + 1);
      }
    } finally {
      snapshotWorkerRunningRef.current = false;
    }
  }, []);

  const queueSnapshot = useCallback(
    (id: string, delayMs = 0) => {
      if (delayMs > 0) {
        window.setTimeout(() => {
          snapshotQueueRef.current.add(id);
          void drainSnapshotQueue();
        }, delayMs);
      } else {
        snapshotQueueRef.current.add(id);
        void drainSnapshotQueue();
      }
    },
    [drainSnapshotQueue]
  );

  // Queue initial one-time parallel GPU bitmap capture for newly loaded web frames
  useEffect(() => {
    if (!hydrated || overlayBlocking) return;
    const missing = activeWorkspace.nodes.filter(
      (n) => n.kind !== 'image' && !getFrameBitmap(n.id)
    );
    if (missing.length === 0) return;
    const t = window.setTimeout(() => {
      for (const n of missing) {
        if (!getFrameBitmap(n.id)) {
          snapshotQueueRef.current.add(n.id);
        }
      }
      void drainSnapshotQueue();
    }, 2200);
    return () => window.clearTimeout(t);
  }, [hydrated, overlayBlocking, activeWorkspace.id, activeWorkspace.nodes.length, drainSnapshotQueue]);

  // Staggered adaptive background pre-warmer:
  // 1. Prioritizes focused/selected/split frames -> visible viewport frames -> off-screen frames.
  // 2. Starts gently with 2 workers so cold launch stays responsive, then ramps to 4 after 800ms.
  // 3. Keeps each frame's cached disk screenshot veiled until real Gecko STATE_STOP completes,
  //    then captures a fresh 1.0x GPU snapshot and freezes background frames cleanly in RAM.
  useEffect(() => {
    if (!hydrated) return;
    let cancelled = false;
    const sleep = (ms: number) =>
      new Promise<void>((resolve) => {
        window.setTimeout(resolve, ms);
      });

    const waitUntilCameraIdle = async () => {
      while (!cancelled && isDirectCameraActiveRef.current) {
        await sleep(160);
      }
    };

    const waitForLoad = (id: string, maxMs = 6500) =>
      new Promise<void>((resolve) => {
        let done = false;
        const finish = () => {
          if (done) return;
          done = true;
          bgWarmWaitersRef.current.delete(id);
          resolve();
        };
        bgWarmWaitersRef.current.set(id, finish);
        window.setTimeout(finish, maxMs);
      });

    void (async () => {
      await sleep(320);
      if (cancelled) return;

      const cam = cameraRef.current;
      const vw = viewportRef.current?.clientWidth || window.innerWidth || 1440;
      const vh = viewportRef.current?.clientHeight || window.innerHeight || 900;
      const safeZoom = Math.max(0.05, cam.zoom || 1);
      const vLeft = -cam.x / safeZoom;
      const vTop = -cam.y / safeZoom;
      const vRight = vLeft + vw / safeZoom;
      const vBottom = vTop + vh / safeZoom;

      const candidates = activeNodesRef.current.filter(
        (n) => n.kind !== 'image' && !isGeckoBrowserMounted(n.id)
      );
      if (candidates.length === 0) return;

      // Priority buckets: (1) selected/zoomed/split, (2) visible in viewport, (3) off-screen
      const prioritySet = new Set<string>(focusedNodeIdsRef.current);
      if (selectedNodeIdRef.current) prioritySet.add(selectedNodeIdRef.current);
      if (zoomedNodeIdRef.current) prioritySet.add(zoomedNodeIdRef.current);

      const priorityIds: string[] = [];
      const inViewIds: string[] = [];
      const offViewIds: string[] = [];
      for (const n of candidates) {
        if (prioritySet.has(n.id)) {
          priorityIds.push(n.id);
          continue;
        }
        const visible =
          n.x + n.width >= vLeft &&
          n.x <= vRight &&
          n.y + n.height >= vTop &&
          n.y - 60 <= vBottom;
        if (visible) inViewIds.push(n.id);
        else offViewIds.push(n.id);
      }
      const queue = [...priorityIds, ...inViewIds, ...offViewIds];

      const runWorker = async () => {
        while (!cancelled && queue.length > 0) {
          const id = queue.shift();
          if (!id) break;
          if (
            !activeNodesRef.current.some((n) => n.id === id && n.kind !== 'image') ||
            isGeckoBrowserMounted(id)
          ) {
            continue;
          }

          // Register waiter BEFORE mounting <xul:browser> so fast cached loads can't miss STATE_STOP
          const loadPromise = waitForLoad(id, 6500);
          bgWarmActiveSetRef.current.add(id);
          setBgBootedIds((prev) => (prev[id] ? prev : { ...prev, [id]: true }));
          setBgWarmingActiveIds((prev) => (prev[id] ? prev : { ...prev, [id]: true }));

          await loadPromise;
          if (cancelled) break;

          // Allow SPA hydration, webfonts, and WebRender first paint to settle BEFORE snapshot & unveil
          await sleep(380);
          if (cancelled) break;
          await waitUntilCameraIdle();
          if (cancelled) break;

          const curWs = stateRef.current.workspaces.find(
            (w) => w.id === stateRef.current.activeWorkspaceId
          );
          const node = activeNodesRef.current.find((n) => n.id === id);
          const persist = !curWs?.isPrivate && !node?.isPrivate;
          const ok = await captureFrameBitmapOnly(id, persist);
          if (ok) {
            setSnapshotVersion((v) => v + 1);
            // Let CanvasOverviewLayer paint the fresh bitmap across 2 frames before dropping bg-warming
            await new Promise<void>((resolve) =>
              window.requestAnimationFrame(() => window.requestAnimationFrame(() => resolve()))
            );
          }

          setFrameReadyIds((prev) => (prev[id] ? prev : { ...prev, [id]: true }));

          // Immediately freeze the fully loaded frame in RAM (docShellIsActive = false)
          bgWarmActiveSetRef.current.delete(id);
          bgWarmWaitersRef.current.delete(id);
          setBgWarmingActiveIds((prev) => {
            if (!prev[id]) return prev;
            const next = { ...prev };
            delete next[id];
            return next;
          });
        }
      };

      const initialWorkers = Math.min(2, queue.length);
      const extraWorkers = Math.max(0, Math.min(4, queue.length) - initialWorkers);
      const tasks: Promise<void>[] = Array.from({ length: initialWorkers }, () => runWorker());
      if (extraWorkers > 0) {
        tasks.push(
          sleep(850).then(async () => {
            if (cancelled || queue.length === 0) return;
            await Promise.all(Array.from({ length: extraWorkers }, () => runWorker()));
          })
        );
      }
      await Promise.all(tasks);
    })();

    return () => {
      cancelled = true;
      for (const id of Array.from(bgWarmActiveSetRef.current)) {
        bgWarmWaitersRef.current.delete(id);
      }
      bgWarmActiveSetRef.current.clear();
      setBgWarmingActiveIds({});
    };
  }, [hydrated, activeWorkspace.id, activeWorkspace.nodes.length]);

  // Capture a fresh snapshot when leaving a previously selected/interacted frame
  useEffect(() => {
    const prevId = prevSelectedNodeRef.current;
    prevSelectedNodeRef.current = selectedNodeId;
    if (prevId && prevId !== selectedNodeId) {
      queueSnapshot(prevId, 100);
    }
  }, [selectedNodeId, queueSnapshot]);

  const openCarouselWithFreshPreviews = useCallback(async () => {
    // Capture live preview of the currently focused/visible web frame(s) BEFORE hiding cards,
    // and ensure every other frame has a crisp preview URL backed by its 1.0x GPU bitmap.
    const webIds = activeNodesRef.current
      .filter((n) => n.kind !== 'image')
      .map((n) => n.id);
    if (webIds.length === 0) return;
    const toCapture =
      focusedNodeIds.length > 0
        ? focusedNodeIds.filter((id) => webIds.includes(id))
        : webIds;
    const captureSet = new Set(toCapture);
    const updates: Record<string, string> = {};
    await Promise.all(
      webIds.map(async (id) => {
        if (captureSet.has(id)) {
          const img = await captureFramePreview(id);
          if (img) updates[id] = img;
        } else if (!thumbnailsRef.current[id]) {
          const img = await getFramePreviewFromBitmap(id);
          if (img) updates[id] = img;
        }
      })
    );
    if (Object.keys(updates).length > 0) {
      Object.assign(thumbnailsRef.current, updates);
      setThumbnails((prev) => ({ ...prev, ...updates }));
    }
    setCarouselOpen(true);
  }, [focusedNodeIds]);
  openCarouselRef.current = openCarouselWithFreshPreviews;

  const updateActiveWorkspace = useCallback((updater: (ws: Workspace) => Workspace) => {
    setState((prev) => ({
      ...prev,
      workspaces: prev.workspaces.map((ws) =>
        ws.id === prev.activeWorkspaceId ? updater(ws) : ws
      ),
    }));
  }, []);

  const captureUndoSnapshot = useCallback((label: string) => {
    const s = stateRef.current;
    return {
      label,
      activeWorkspaceId: s.activeWorkspaceId,
      workspaces: JSON.parse(JSON.stringify(s.workspaces)) as Workspace[],
      bookmarks: JSON.parse(JSON.stringify(s.bookmarks)) as FlownetState['bookmarks'],
      bookmarkFolders: [...s.bookmarkFolders],
    };
  }, []);

  const pushUndo = useCallback(
    (label: string) => {
      const snap = captureUndoSnapshot(label);
      undoStackRef.current.push(snap);
      if (undoStackRef.current.length > 50) {
        undoStackRef.current.shift();
      }
      redoStackRef.current = [];
    },
    [captureUndoSnapshot]
  );

  const showActionToast = useCallback((message: string, durationMs = 2000) => {
    setExtToast({ status: 'installed', message });
    if (extToastTimerRef.current) window.clearTimeout(extToastTimerRef.current);
    extToastTimerRef.current = window.setTimeout(() => setExtToast(null), durationMs);
  }, []);

  const applyHistorySnapshot = useCallback(
    (snap: {
      label: string;
      activeWorkspaceId: string;
      workspaces: Workspace[];
      bookmarks: FlownetState['bookmarks'];
      bookmarkFolders: string[];
    }) => {
      pendingDragUndoRef.current = null;
      pendingResizeUndoRef.current = null;
      setState((prev) => {
        const curCamById = new Map(prev.workspaces.map((w) => [w.id, w.camera]));
        const restoredWorkspaces = snap.workspaces.map((w) => ({
          ...w,
          camera: curCamById.get(w.id) || w.camera,
        }));
        const targetWsExists = restoredWorkspaces.some((w) => w.id === snap.activeWorkspaceId);
        return {
          ...prev,
          activeWorkspaceId: targetWsExists
            ? snap.activeWorkspaceId
            : restoredWorkspaces[0]?.id || prev.activeWorkspaceId,
          workspaces: restoredWorkspaces,
          bookmarks: snap.bookmarks,
          bookmarkFolders: snap.bookmarkFolders,
        };
      });
      setSelectedNodeIds([]);
      setZoomedNodeId(null);
    },
    []
  );

  const handleUndo = useCallback(() => {
    const snap = undoStackRef.current.pop();
    if (!snap) return;
    const current = captureUndoSnapshot(snap.label);
    redoStackRef.current.push(current);
    if (redoStackRef.current.length > 50) {
      redoStackRef.current.shift();
    }
    applyHistorySnapshot(snap);
    showActionToast(`Undo: ${snap.label}`);
  }, [captureUndoSnapshot, applyHistorySnapshot, showActionToast]);

  const handleRedo = useCallback(() => {
    const snap = redoStackRef.current.pop();
    if (!snap) return;
    const current = captureUndoSnapshot(snap.label);
    undoStackRef.current.push(current);
    if (undoStackRef.current.length > 50) {
      undoStackRef.current.shift();
    }
    applyHistorySnapshot(snap);
    showActionToast(`Redo: ${snap.label}`);
  }, [captureUndoSnapshot, applyHistorySnapshot, showActionToast]);

  const updateCamera = useCallback(
    (updater: (cam: Camera) => Camera) => {
      updateActiveWorkspace((ws) => {
        const nextCam = updater(ws.camera);
        cameraRef.current = nextCam;
        return { ...ws, camera: nextCam };
      });
    },
    [updateActiveWorkspace]
  );

  // Direct-DOM camera transform + GPU overview canvas draw during wheel zoom, MMB pan & camera glides
  const applyCameraDirect = useCallback((cam: Camera) => {
    isDirectCameraActiveRef.current = true;
    cameraRef.current = cam;
    const world = activeWorldRef.current;
    if (world) {
      world.style.transform = `translate3d(${cam.x}px, ${cam.y}px, 0) scale(${cam.zoom})`;
      world.style.setProperty('--frame-inv-zoom', String(1 / Math.max(0.05, cam.zoom)));
    }
    overviewLayerRef.current?.draw(cam);
  }, []);

  const commitCameraDirect = useCallback(() => {
    if (navSettleTimerRef.current !== null) {
      window.clearTimeout(navSettleTimerRef.current);
      navSettleTimerRef.current = null;
    }
    const finalCam = { ...cameraRef.current };
    isDirectCameraActiveRef.current = false;
    setGlideFrozenCompositedIds((prev) => (prev === null ? prev : null));
    updateCamera(() => finalCam);
  }, [updateCamera]);

  const scheduleCameraCommit = useCallback(
    (delayMs = 200) => {
      if (navSettleTimerRef.current !== null) {
        window.clearTimeout(navSettleTimerRef.current);
      }
      navSettleTimerRef.current = window.setTimeout(() => {
        navSettleTimerRef.current = null;
        const finalCam = { ...cameraRef.current };
        isDirectCameraActiveRef.current = false;
        setGlideFrozenCompositedIds((prev) => (prev === null ? prev : null));
        setZoomedNodeId((prev) => (prev === null ? prev : null));
        updateCamera(() => finalCam);
      }, delayMs);
    },
    [updateCamera]
  );

  const cancelWheelZoomAnim = useCallback(() => {
    const anim = wheelZoomAnimRef.current;
    if (anim.rafId !== null) {
      window.cancelAnimationFrame(anim.rafId);
      anim.rafId = null;
    }
    if (cameraTweenRef.current !== null) {
      window.cancelAnimationFrame(cameraTweenRef.current);
      cameraTweenRef.current = null;
    }
    if (navSettleTimerRef.current !== null) {
      window.clearTimeout(navSettleTimerRef.current);
      navSettleTimerRef.current = null;
    }
    isDirectCameraActiveRef.current = false;
    setGlideFrozenCompositedIds((prev) => (prev === null ? prev : null));
  }, []);

  const animateCameraTo = useCallback(
    (target: { x: number; y: number; zoom: number }, durationMs = 380) => {
      cancelWheelZoomAnim();
      // Freeze active/composited frame set for the duration of the glide so zero frames mount,
      // spawn processes, or swap DOM/canvas mid-flight.
      isDirectCameraActiveRef.current = true;
      setGlideFrozenCompositedIds(new Set(latestCompositedSetRef.current));
      const startCam = { ...cameraRef.current };
      const rect = viewportRef.current?.getBoundingClientRect();
      const vw = rect?.width || window.innerWidth;
      const vh = rect?.height || window.innerHeight;
      const z0 = Math.max(0.05, startCam.zoom);
      const z1 = Math.max(0.05, target.zoom);
      const wx0 = (vw / 2 - startCam.x) / z0;
      const wy0 = (vh / 2 - startCam.y) / z0;
      const wx1 = (vw / 2 - target.x) / z1;
      const wy1 = (vh / 2 - target.y) / z1;
      const startTime = performance.now();

      const step = (now: number) => {
        const rawT = Math.min(1, Math.max(0, (now - startTime) / durationMs));
        const eased =
          rawT < 0.5
            ? 4 * rawT * rawT * rawT
            : 1 - Math.pow(-2 * rawT + 2, 3) / 2;

        // Exponential log-zoom + world-center lerp keeps the target dead-center throughout the glide
        const z = z0 * Math.pow(z1 / z0, eased);
        const wx = wx0 + (wx1 - wx0) * eased;
        const wy = wy0 + (wy1 - wy0) * eased;
        const nextCam = {
          x: vw / 2 - wx * z,
          y: vh / 2 - wy * z,
          zoom: z,
        };
        applyCameraDirect(nextCam);

        if (rawT < 1) {
          cameraTweenRef.current = window.requestAnimationFrame(step);
        } else {
          applyCameraDirect(target);
          cameraTweenRef.current = null;
          commitCameraDirect();
        }
      };

      cameraTweenRef.current = window.requestAnimationFrame(step);
    },
    [cancelWheelZoomAnim, applyCameraDirect, commitCameraDirect]
  );

  const createFrame = useCallback(
    (
      rawUrl: string,
      parentNode?: CanvasFrameNode,
      options?: {
        id?: string;
        zoomFit?: boolean;
        animateZoom?: boolean;
        isPrivate?: boolean;
        at?: { x: number; y: number };
      }
    ): string => {
      const url = normalizeUserInputToUrl(rawUrl, state.searchEngine, state.customSearchUrl);
      pushUndo(parentNode ? 'Branch frame' : 'New frame');
      const id = options?.id || `n${Date.now()}${Math.floor(Math.random() * 1000)}`;
      const rect = viewportRef.current?.getBoundingClientRect();

      const { width: frameW, height: frameH } = computeNewFrameDimensions(
        state.defaultFrameWidth ?? DEFAULT_CARD_WIDTH,
        state.defaultFrameHeight ?? DEFAULT_CARD_HEIGHT,
        Boolean(state.matchWindowAspectRatio),
        rect?.width || window.innerWidth,
        rect?.height || window.innerHeight
      );
      const isPrivate = Boolean(
        options?.isPrivate || parentNode?.isPrivate || activeWorkspace.isPrivate
      );

      const curWs =
        stateRef.current.workspaces.find((w) => w.id === stateRef.current.activeWorkspaceId) ||
        activeWorkspace;
      const existingNodes = curWs.nodes;
      const existingEdges = curWs.edges;
      let spawnX: number;
      let spawnY: number;
      let shiftedExistingNodes: CanvasFrameNode[] = existingNodes;
      if (options?.at) {
        spawnX = Math.round(options.at.x - frameW / 2);
        spawnY = Math.round(options.at.y - 24);
      } else if (parentNode) {
        const res = computeChildSpawnWithTreeShift(
          parentNode,
          existingNodes,
          existingEdges,
          frameW,
          frameH
        );
        spawnX = res.x;
        spawnY = res.y;
        shiftedExistingNodes = res.shiftedNodes;
      } else {
        const rootPos = computeRootSpawnPosition(existingNodes, frameW, frameH);
        spawnX = rootPos.x;
        spawnY = rootPos.y;
      }
      const maxZ = shiftedExistingNodes.reduce((acc, n) => Math.max(acc, n.zIndex), 1);

      const newNode: CanvasFrameNode = {
        id,
        url,
        title: getDisplayHost(url),
        isPrivate: isPrivate || undefined,
        x: spawnX,
        y: spawnY,
        width: frameW,
        height: frameH,
        zIndex: maxZ + 1,
        parentId: parentNode?.id,
        createdAt: Date.now(),
      };

      const targetCam =
        options?.zoomFit && rect
          ? computeZoomFitNodeCamera(newNode, rect.width, rect.height)
          : null;

      updateActiveWorkspace((ws) => {
        const nextEdges = parentNode
          ? [
              ...ws.edges,
              {
                id: `edge-${parentNode.id}-${id}`,
                sourceId: parentNode.id,
                targetId: id,
                createdAt: Date.now(),
              },
            ]
          : ws.edges;

        const baseNodes =
          shiftedExistingNodes !== existingNodes ? shiftedExistingNodes : ws.nodes;

        return {
          ...ws,
          camera: targetCam && !options?.animateZoom ? targetCam : ws.camera,
          nodes: [...baseNodes, newNode],
          edges: nextEdges,
        };
      });

      setSelectedNodeId(id);
      if (targetCam && options?.animateZoom) {
        animateCameraTo(targetCam, 460);
      }
      if (options?.zoomFit) {
        setZoomedNodeId(id);
        window.setTimeout(() => focusFrameWebview(id), options.animateZoom ? 480 : 180);
      }
      return id;
    },
    [
      state.searchEngine,
      state.customSearchUrl,
      state.defaultFrameWidth,
      state.defaultFrameHeight,
      state.matchWindowAspectRatio,
      activeWorkspace.isPrivate,
      updateActiveWorkspace,
      animateCameraTo,
    ]
  );

  const pinnedExtensionIds = useMemo(
    () => state.pinnedExtensionIds ?? [],
    [state.pinnedExtensionIds]
  );

  const togglePinExtension = useCallback((extId: string) => {
    setState((prev) => {
      const cur = prev.pinnedExtensionIds ?? [];
      const next = cur.includes(extId)
        ? cur.filter((id) => id !== extId)
        : [...cur, extId];
      return { ...prev, pinnedExtensionIds: next };
    });
  }, []);

  const enabledExtensions = useMemo(
    () => installedExtensions.filter((ext) => ext.enabled),
    [installedExtensions]
  );

  const pinnedExtensions = useMemo(
    () =>
      enabledExtensions.filter(
        (ext) =>
          pinnedExtensionIds.includes(ext.id) &&
          Boolean(ext.popupUrl || ext.hasAction || ext.optionsUrl)
      ),
    [enabledExtensions, pinnedExtensionIds]
  );

  const handleToggleExtensionPopup = useCallback(
    (node: CanvasFrameNode, ext: BrowserExtensionInfo, anchorRect: DOMRect) => {
      setFrameExtMenu(null);
      if (activeExtPopup && activeExtPopup.cardId === node.id && activeExtPopup.extId === ext.id) {
        closeExtensionPopup();
        setActiveExtPopup(null);
        return;
      }
      const targetUrl = ext.popupUrl || (!ext.hasAction ? ext.optionsUrl || '' : '');
      if (!targetUrl && !ext.hasAction) return;
      const popupW = 380;
      const popupH = 480;
      const screenX = Math.round(anchorRect.right - popupW);
      const screenY = Math.round(anchorRect.bottom + 8);
      selectGeckoFrameTab(node.id);
      setSelectedNodeId(node.id);
      if (targetUrl) {
        setActiveExtPopup({ cardId: node.id, extId: ext.id });
      }
      openExtensionPopup({
        extId: ext.id,
        cardId: node.id,
        url: targetUrl,
        pageUrl: node.url,
        pageTitle: node.title,
        screenX,
        screenY,
        width: popupW,
        height: popupH,
      });
    },
    [activeExtPopup]
  );

  const handleToggleFrameExtensionsMenu = useCallback(
    (node: CanvasFrameNode, anchorRect: DOMRect) => {
      if (activeExtPopup) {
        closeExtensionPopup();
        setActiveExtPopup(null);
      }
      selectGeckoFrameTab(node.id);
      setSelectedNodeId(node.id);
      setFrameExtMenu((prev) =>
        prev && prev.nodeId === node.id ? null : { nodeId: node.id, anchorRect }
      );
      void listBrowserExtensions().then(setInstalledExtensions);
    },
    [activeExtPopup]
  );

  const openExtensionOptions = useCallback(
    (_ext: BrowserExtensionInfo, url: string) => {
      if (!url) return;
      createFrameRef.current(url);
    },
    []
  );

  activeNodesRef.current = activeWorkspace.nodes;
  workspacesRef.current = state.workspaces;
  selectedNodeIdsRef.current = selectedNodeIds;
  if (!isDirectCameraActiveRef.current) {
    cameraRef.current = activeWorkspace.camera;
  }
  createFrameRef.current = createFrame;

  // Expose live workspace list, branch root info, selection & keepAlive to nativeBridge right-click menus
  (window as unknown as {
    __flownetGetWorkspaces?: () => Array<{
      id: string;
      name: string;
      icon: string;
      isPrivate?: boolean;
    }>;
    __flownetGetFrameKeepAlive?: (frameId: string) => boolean;
    __flownetGetFrameContextInfo?: (frameId?: string) => {
      activeWorkspaceId: string;
      workspaces: Array<{
        id: string;
        name: string;
        icon: string;
        isPrivate?: boolean;
      }>;
      keepAlive: boolean;
      inSavedSplit: boolean;
      branchNodeIds: string[];
      wholeBranchNodeIds: string[];
      selectedNodeIds: string[];
    };
  }).__flownetGetWorkspaces = () =>
    workspacesRef.current.map((w) => ({
      id: w.id,
      name: w.name,
      icon: w.icon,
      isPrivate: w.isPrivate,
    }));
  (window as unknown as {
    __flownetGetFrameKeepAlive?: (frameId: string) => boolean;
  }).__flownetGetFrameKeepAlive = (frameId: string) => {
    for (const ws of workspacesRef.current) {
      const n = ws.nodes.find((node) => node.id === frameId);
      if (n) return Boolean(n.keepAlive);
    }
    return false;
  };
  (window as unknown as {
    __flownetGetFrameContextInfo?: (frameId?: string) => {
      activeWorkspaceId: string;
      workspaces: Array<{
        id: string;
        name: string;
        icon: string;
        isPrivate?: boolean;
      }>;
      keepAlive: boolean;
      inSavedSplit: boolean;
      branchNodeIds: string[];
      wholeBranchNodeIds: string[];
      selectedNodeIds: string[];
    };
  }).__flownetGetFrameContextInfo = (frameId?: string) => {
    const curState = stateRef.current;
    const activeWs =
      curState.workspaces.find((w) => w.id === curState.activeWorkspaceId) ||
      curState.workspaces[0];
    const wsList = curState.workspaces.map((w) => ({
      id: w.id,
      name: w.name,
      icon: w.icon,
      isPrivate: w.isPrivate,
    }));

    let keepAlive = false;
    let inSavedSplit = false;
    let branchNodeIds: string[] = [];
    let wholeBranchNodeIds: string[] = [];
    if (frameId && activeWs) {
      const targetNode = activeWs.nodes.find((n) => n.id === frameId);
      keepAlive = Boolean(targetNode?.keepAlive);
      const validSavedSplit = findSplitGroupForNode(activeWs, frameId);
      inSavedSplit = Boolean(validSavedSplit && validSavedSplit.length >= 2);

      // Whole connected branch component (works from root or any child frame!)
      const connected = new Set<string>([frameId]);
      const bfsQueue = [frameId];
      while (bfsQueue.length > 0) {
        const curr = bfsQueue.shift()!;
        for (const edge of activeWs.edges) {
          if (edge.sourceId === curr && !connected.has(edge.targetId)) {
            connected.add(edge.targetId);
            bfsQueue.push(edge.targetId);
          } else if (edge.targetId === curr && !connected.has(edge.sourceId)) {
            connected.add(edge.sourceId);
            bfsQueue.push(edge.sourceId);
          }
        }
      }
      if (connected.size > 1) {
        wholeBranchNodeIds = Array.from(connected);
      }

      const hasParent = activeWs.edges.some((e) => e.targetId === frameId);
      const hasChildren = activeWs.edges.some((e) => e.sourceId === frameId);
      if (!hasParent && hasChildren) {
        const visited = new Set<string>([frameId]);
        const queue = [frameId];
        while (queue.length > 0) {
          const curr = queue.shift()!;
          for (const edge of activeWs.edges) {
            if (edge.sourceId === curr && !visited.has(edge.targetId)) {
              visited.add(edge.targetId);
              queue.push(edge.targetId);
            }
          }
        }
        branchNodeIds = Array.from(visited);
      }
    }

    const curSel = selectedNodeIdsRef.current;
    const activeSel =
      curSel.length > 1 && (!frameId || curSel.includes(frameId)) ? [...curSel] : [];

    return {
      activeWorkspaceId: activeWs?.id || '',
      workspaces: wsList,
      keepAlive,
      inSavedSplit,
      branchNodeIds,
      wholeBranchNodeIds,
      selectedNodeIds: activeSel,
    };
  };

  moveFramesToWorkspaceRef.current = ({
    nodeIds,
    workspaceId,
    createNewCanvas,
    isPrivate,
    rootId,
    label,
  }) => {
    if (!nodeIds || nodeIds.length === 0) return;
    pushUndo(`Move ${label || `${nodeIds.length} frames`} to canvas`);
    const moveSet = new Set(nodeIds);
    const rect = viewportRef.current?.getBoundingClientRect();
    let toastMsg = '';

    setState((prev) => {
      const sourceWs = prev.workspaces.find((w) => w.id === prev.activeWorkspaceId);
      if (!sourceWs) return prev;
      const movingNodes = sourceWs.nodes.filter((n) => moveSet.has(n.id));
      if (movingNodes.length === 0) return prev;

      const movingEdges = sourceWs.edges.filter(
        (e) => moveSet.has(e.sourceId) && moveSet.has(e.targetId)
      );

      let minX = Infinity;
      let minY = Infinity;
      for (const n of movingNodes) {
        minX = Math.min(minX, n.x);
        minY = Math.min(minY, n.y);
      }
      if (!Number.isFinite(minX)) minX = 0;
      if (!Number.isFinite(minY)) minY = 0;

      const remainingNodes = sourceWs.nodes.filter((n) => !moveSet.has(n.id));
      const remainingEdges = sourceWs.edges.filter(
        (e) => !moveSet.has(e.sourceId) && !moveSet.has(e.targetId)
      );

      if (createNewCanvas) {
        const wsId = `space-${Date.now()}`;
        const wsPrivate = Boolean(isPrivate);
        const rootNode =
          (rootId && movingNodes.find((n) => n.id === rootId)) || movingNodes[0];
        const shiftedNodes: CanvasFrameNode[] = movingNodes.map((n, idx) => ({
          ...n,
          x: Math.round(140 + (n.x - minX)),
          y: Math.round(120 + (n.y - minY)),
          zIndex: idx + 1,
          parentId: n.parentId && moveSet.has(n.parentId) ? n.parentId : undefined,
          isPrivate: wsPrivate ? true : n.isPrivate,
        }));
        const cam = rect
          ? computeFitCamera(shiftedNodes, rect.width, rect.height)
          : { x: 60, y: 60, zoom: 0.6 };
        const rootTitle = (rootNode?.title || getDisplayHost(rootNode?.url || '') || '').trim();
        const shortName =
          rootTitle.length > 26 ? `${rootTitle.slice(0, 26).trim()}…` : rootTitle;
        const wsName = wsPrivate
          ? 'Private Canvas'
          : rootId && shortName
          ? shortName
          : `Canvas ${prev.workspaces.length + 1}`;
        const newWs: Workspace = {
          id: wsId,
          name: wsName,
          icon: wsPrivate ? '🕶️' : '🌌',
          theme: wsPrivate ? 'amethyst' : 'midnight',
          isPrivate: wsPrivate || undefined,
          camera: cam,
          nodes: shiftedNodes,
          edges: movingEdges,
        };
        toastMsg = `Moved ${label || `${movingNodes.length} frames`} to ${newWs.icon} ${newWs.name}`;
        return {
          ...prev,
          activeWorkspaceId: wsId,
          workspaces: [
            ...prev.workspaces.map((ws) =>
              ws.id === sourceWs.id
                ? { ...ws, nodes: remainingNodes, edges: remainingEdges }
                : ws
            ),
            newWs,
          ],
        };
      }

      if (!workspaceId || workspaceId === sourceWs.id) return prev;
      const targetWs = prev.workspaces.find((w) => w.id === workspaceId);
      if (!targetWs) return prev;

      const maxTargetRight = targetWs.nodes.reduce(
        (acc, n) => Math.max(acc, n.x + n.width),
        -Infinity
      );
      const anchorX = Number.isFinite(maxTargetRight) ? maxTargetRight + 220 : 140;
      const anchorY = 120;
      const maxZ = targetWs.nodes.reduce((acc, n) => Math.max(acc, n.zIndex), 1);

      const shiftedNodes: CanvasFrameNode[] = movingNodes.map((n, idx) => ({
        ...n,
        x: Math.round(anchorX + (n.x - minX)),
        y: Math.round(anchorY + (n.y - minY)),
        zIndex: maxZ + idx + 1,
        parentId: n.parentId && moveSet.has(n.parentId) ? n.parentId : undefined,
        isPrivate: targetWs.isPrivate ? true : n.isPrivate,
      }));

      toastMsg = `Moved ${label || `${movingNodes.length} frames`} to ${targetWs.icon} ${targetWs.name}`;
      return {
        ...prev,
        workspaces: prev.workspaces.map((ws) => {
          if (ws.id === sourceWs.id) {
            return removeNodesFromSplitGroups(
              { ...ws, nodes: remainingNodes, edges: remainingEdges },
              moveSet
            );
          }
          if (ws.id === targetWs.id) {
            return {
              ...ws,
              nodes: [...ws.nodes, ...shiftedNodes],
              edges: [...ws.edges, ...movingEdges],
            };
          }
          return ws;
        }),
      };
    });

    setSelectedNodeId(null);
    setSelectedNodeIds([]);
    setZoomedNodeId(null);
    setFocusedNodeIds((prev) => prev.filter((fid) => !moveSet.has(fid)));

    if (toastMsg) {
      setExtToast({ status: 'installed', message: toastMsg });
      if (extToastTimerRef.current) window.clearTimeout(extToastTimerRef.current);
      extToastTimerRef.current = window.setTimeout(() => setExtToast(null), 3400);
    }
  };

  openLinkInWorkspaceRef.current = ({
    url: rawUrl,
    workspaceId,
    createNewCanvas,
    isPrivate,
  }) => {
    pushUndo('Open link in canvas');
    const url = normalizeUserInputToUrl(rawUrl, state.searchEngine, state.customSearchUrl);
    const rect = viewportRef.current?.getBoundingClientRect();
    const { width: frameW, height: frameH } = computeNewFrameDimensions(
      state.defaultFrameWidth ?? DEFAULT_CARD_WIDTH,
      state.defaultFrameHeight ?? DEFAULT_CARD_HEIGHT,
      Boolean(state.matchWindowAspectRatio),
      rect?.width || window.innerWidth,
      rect?.height || window.innerHeight
    );
    const nodeId = `n${Date.now()}${Math.floor(Math.random() * 1000)}`;

    if (createNewCanvas) {
      const wsId = `space-${Date.now()}`;
      const wsPrivate = Boolean(isPrivate);
      const newNode: CanvasFrameNode = {
        id: nodeId,
        url,
        title: getDisplayHost(url),
        isPrivate: wsPrivate || undefined,
        x: 120,
        y: 120,
        width: frameW,
        height: frameH,
        zIndex: 1,
        createdAt: Date.now(),
      };
      const cam = rect
        ? computeZoomFitNodeCamera(newNode, rect.width, rect.height)
        : { x: 60, y: 60, zoom: 0.72 };
      const newWs: Workspace = {
        id: wsId,
        name: wsPrivate ? 'Private Canvas' : getDisplayHost(url) || `Canvas ${workspacesRef.current.length + 1}`,
        icon: wsPrivate ? '🕶️' : '🌌',
        theme: wsPrivate ? 'amethyst' : 'midnight',
        isPrivate: wsPrivate || undefined,
        camera: cam,
        nodes: [newNode],
        edges: [],
      };
      setFocusedNodeIds([]);
      setSelectedNodeId(nodeId);
      setZoomedNodeId(nodeId);
      setState((prev) => ({
        ...prev,
        activeWorkspaceId: wsId,
        workspaces: [...prev.workspaces, newWs],
      }));
      window.setTimeout(() => focusFrameWebview(nodeId), 220);
      return;
    }

    if (!workspaceId) return;
    const targetWs = workspacesRef.current.find((w) => w.id === workspaceId);
    if (!targetWs) return;

    const pos = computeRootSpawnPosition(targetWs.nodes, frameW, frameH);
    const maxZ = targetWs.nodes.reduce((acc, n) => Math.max(acc, n.zIndex), 1);
    const framePrivate = Boolean(isPrivate || targetWs.isPrivate);
    const newNode: CanvasFrameNode = {
      id: nodeId,
      url,
      title: getDisplayHost(url),
      isPrivate: framePrivate || undefined,
      x: pos.x,
      y: pos.y,
      width: frameW,
      height: frameH,
      zIndex: maxZ + 1,
      createdAt: Date.now(),
    };
    const cam = rect
      ? computeZoomFitNodeCamera(newNode, rect.width, rect.height)
      : targetWs.camera;

    setFocusedNodeIds([]);
    setSelectedNodeId(nodeId);
    setZoomedNodeId(nodeId);
    setState((prev) => ({
      ...prev,
      activeWorkspaceId: workspaceId,
      workspaces: prev.workspaces.map((w) =>
        w.id === workspaceId
          ? { ...w, camera: cam, nodes: [...w.nodes, newNode] }
          : w
      ),
    }));
    window.setTimeout(() => focusFrameWebview(nodeId), 220);
  };

  // Subscribe to Gecko native Downloads.sys.mjs list for live progress & history
  useEffect(() => {
    return subscribeDownloads((items) => {
      setDownloads(items);
    });
  }, []);

  // Listen to native DirectComposition WebView2 host events ONCE
  useEffect(() => {
    return listenFrameEvents({
      onNavigated: ({ id, url }) => {
        const isBgPrewarming = bgWarmActiveSetRef.current.has(id);
        const existingNode = activeNodesRef.current.find((n) => n.id === id);
        const urlChanged = !existingNode || existingNode.url !== url;
        if (!isBgPrewarming && (urlChanged || !getFrameBitmap(id))) {
          setWarmingNodeIds((prev) => (prev[id] ? prev : { ...prev, [id]: true }));
          window.setTimeout(() => {
            setWarmingNodeIds((prev) => {
              if (!prev[id]) return prev;
              const next = { ...prev };
              delete next[id];
              return next;
            });
            snapshotQueueRef.current.add(id);
            void drainSnapshotQueue();
          }, 1600);
        }
        setState((prev) => ({
          ...prev,
          workspaces: prev.workspaces.map((ws) => ({
            ...ws,
            nodes: ws.nodes.map((n) => (n.id === id ? { ...n, url } : n)),
          })),
        }));
        const isFramePrivate = workspacesRef.current.some(
          (ws) =>
            (ws.isPrivate && ws.nodes.some((n) => n.id === id)) ||
            ws.nodes.some((n) => n.id === id && n.isPrivate)
        );
        if (!isFramePrivate && /^https?:\/\//i.test(url)) {
          setHistory((prev) => {
            const filtered = prev.filter((h) => h.url.toLowerCase() !== url.toLowerCase());
            const next: HistoryEntry[] = [
              {
                id: `h-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
                url,
                title: getDisplayHost(url),
                visitedAt: Date.now(),
                device: 'Desktop',
              },
              ...filtered,
            ].slice(0, 200);
            void saveHistoryFile(JSON.stringify(next));
            return next;
          });
        }
      },
      onFrameLoaded: ({ id }) => {
        const bgWaiter = bgWarmWaitersRef.current.get(id);
        if (bgWaiter) bgWaiter();
        // Mark live frame ready (after brief WebRender settle) so any startup screenshot veil crossfades smoothly
        window.setTimeout(() => {
          setFrameReadyIds((prev) => (prev[id] ? prev : { ...prev, [id]: true }));
        }, 200);
        // Refresh cached disk thumbnail quietly while idle so next launch starts with fresh imagery (0 exit cost)
        const node = activeNodesRef.current.find((n) => n.id === id);
        if (node && node.kind !== 'image') {
          queueSnapshot(id, 3500);
        }
      },
      onTitle: ({ id, title }) => {
        setState((prev) => ({
          ...prev,
          workspaces: prev.workspaces.map((ws) => ({
            ...ws,
            nodes: ws.nodes.map((n) => (n.id === id ? { ...n, title } : n)),
          })),
        }));
      },
      onSpawnChild: ({ parentId, url, id, isPrivate }) => {
        const now = Date.now();
        if (
          !id &&
          lastChildSpawnRef.current.url === url &&
          now - lastChildSpawnRef.current.ts < 500
        ) {
          return;
        }
        lastChildSpawnRef.current = { url, ts: now };
        const parent = activeNodesRef.current.find((n) => n.id === parentId);
        const inSplit = isInFocusModeRef.current;
        const newId = createFrameRef.current(url, parent, {
          id,
          zoomFit: !inSplit,
          animateZoom: !inSplit,
          isPrivate,
        });
        if (inSplit && newId) {
          const prevFocused = focusedNodeIdsRef.current;
          const nextFocused = prevFocused.includes(newId)
            ? prevFocused
            : (() => {
                const copy = [...prevFocused];
                const pIdx = copy.indexOf(parentId);
                if (pIdx !== -1) copy.splice(pIdx + 1, 0, newId);
                else copy.push(newId);
                return copy;
              })();
          focusedNodeIdsRef.current = nextFocused;
          setFocusedNodeIds(nextFocused);
          // Always save into the parent's split group (or start a new group if parent was solo fullscreen)
          if (nextFocused.length >= 2) {
            updateActiveWorkspace((ws) => upsertSplitGroup(ws, nextFocused, parentId));
          }
          setSelectedNodeId(newId);
          setSelectedNodeIds([newId]);
          selectGeckoFrameTab(newId);
          window.setTimeout(() => {
            selectGeckoFrameTab(newId);
            focusFrameWebview(newId);
            setSelectedNodeId(newId);
            setSelectedNodeIds([newId]);
          }, 120);
        }
      },
      onCloseFrame: ({ id }) => {
        if (id) deleteFramesRef.current([id]);
      },
      onOpenLinkInWorkspace: (payload) => {
        openLinkInWorkspaceRef.current(payload);
      },
      onToggleFrameKeepAlive: ({ id }) => {
        pushUndo('Toggle keep frame alive');
        setState((prev) => ({
          ...prev,
          workspaces: prev.workspaces.map((ws) => ({
            ...ws,
            nodes: ws.nodes.map((n) =>
              n.id === id ? { ...n, keepAlive: !n.keepAlive } : n
            ),
          })),
        }));
      },
      onRemoveFromSplit: ({ id }) => {
        pushUndo('Remove frame from split');
        setState((prev) => ({
          ...prev,
          workspaces: prev.workspaces.map((ws) =>
            removeNodesFromSplitGroups(ws, new Set([id]))
          ),
        }));
        setFocusedNodeIds((prev) => (prev.includes(id) ? prev.filter((fid) => fid !== id) : prev));
        setExtToast({
          status: 'installed',
          message: 'Removed frame from saved split',
        });
        if (extToastTimerRef.current) window.clearTimeout(extToastTimerRef.current);
        extToastTimerRef.current = window.setTimeout(() => setExtToast(null), 2400);
      },
      onMoveFramesToWorkspace: (payload) => {
        moveFramesToWorkspaceRef.current(payload);
      },
      onSelectFrames: ({ nodeIds }) => {
        if (!Array.isArray(nodeIds) || nodeIds.length === 0) return;
        setSelectedNodeIds(nodeIds);
        setSelectedNodeId(nodeIds[0]);
      },
      onDeleteFrames: ({ nodeIds }) => {
        deleteFramesRef.current(nodeIds);
      },
      onDoubleRightClick: ({ id }) => {
        const target = activeNodesRef.current.find((n) => n.id === id);
        if (target) zoomFitToggleRef.current(target);
      },
      onShortcutFromFrame: ({ id, shortcut }) => {
        frameShortcutRef.current(id, shortcut);
      },
      onMouseButton: (payload) => {
        const action = matchMouseHotkey(payload, stateRef.current.hotkeys);
        if (!action) return;
        const targetId =
          payload.id ||
          hoveredNodeIdRef.current ||
          zoomedNodeIdRef.current ||
          selectedNodeIdRef.current;
        if (action === 'frame-back' && targetId) {
          void frameAction(targetId, 'back');
        } else if (action === 'frame-forward' && targetId) {
          void frameAction(targetId, 'forward');
        }
      },
      onFrameFocused: ({ id }) => {
        setSelectedNodeId(id);
      },
      onContextMenu: () => {},
      onWebZoom: ({ delta }) => {
        const step = delta > 0 ? 0.1 : -0.1;
        setState((prev) => {
          const next = Math.min(2.5, Math.max(0.4, Number(((prev.globalPageZoom || 1) + step).toFixed(2))));
          setGlobalPageZoom(next);
          return { ...prev, globalPageZoom: next };
        });
      },
      onCanvasZoom: ({ deltaY, deltaMode, screenX, screenY }) => {
        const el = viewportRef.current;
        if (!el || isInFocusModeRef.current || wheelModalBlockingRef.current) return;
        const now = performance.now();
        const prevAnchor = mmbZoomAnchorRef.current;
        const movedDist = prevAnchor
          ? Math.hypot(screenX - prevAnchor.screenX, screenY - prevAnchor.screenY)
          : Infinity;
        let px: number;
        let py: number;
        // Lock the zoom anchor during a continuous MMB+scroll burst so stale cross-process
        // screen coordinates from scaling <xul:browser> frames never wobble the canvas.
        if (prevAnchor && now - prevAnchor.ts < 280 && movedDist < 12) {
          px = prevAnchor.px;
          py = prevAnchor.py;
          prevAnchor.ts = now;
        } else {
          const rect = el.getBoundingClientRect();
          const win = window as unknown as { mozInnerScreenX?: number; mozInnerScreenY?: number };
          const winScreenX = typeof win.mozInnerScreenX === 'number' ? win.mozInnerScreenX : window.screenX;
          const winScreenY = typeof win.mozInnerScreenY === 'number' ? win.mozInnerScreenY : window.screenY;
          px = screenX - winScreenX - rect.left;
          py = screenY - winScreenY - rect.top;
          mmbZoomAnchorRef.current = { px, py, screenX, screenY, ts: now };
        }
        canvasZoomAtPointRef.current(px, py, deltaY, deltaMode);
      },
      onExtensionInstallStatus: (payload) => {
        setExtToast(payload);
        if (payload.status === 'installed') {
          void listBrowserExtensions().then(setInstalledExtensions);
        }
        if (extToastTimerRef.current) window.clearTimeout(extToastTimerRef.current);
        if (payload.status !== 'downloading') {
          extToastTimerRef.current = window.setTimeout(() => setExtToast(null), 5000);
        }
      },
      onWindowState: ({ maximized }) => {
        setIsWindowMaximized(maximized);
      },
      onExtPopupClosed: () => {
        setActiveExtPopup(null);
      },
      onCredentialDetected: (cred) => {
        setPendingSaveCred(cred);
      },
      onSyncTabReceived: ({ url, title }) => {
        if (!url) return;
        createFrameRef.current(url);
        setExtToast({
          status: 'installed',
          message: `Received tab from Phone: ${title || getDisplayHost(url)}`,
        });
        if (extToastTimerRef.current) window.clearTimeout(extToastTimerRef.current);
        extToastTimerRef.current = window.setTimeout(() => setExtToast(null), 4000);
      },
      onSyncStateApplied: ({ peerDevice, merged }) => {
        const m = merged as {
          workspaces?: Workspace[];
          bookmarks?: FlownetState['bookmarks'];
          credentials?: SavedCredential[];
          history?: HistoryEntry[];
        } | null;
        if (m) {
          setState((prev) => ({
            ...prev,
            workspaces:
              m.workspaces && m.workspaces.length > 0 ? m.workspaces : prev.workspaces,
            bookmarks: m.bookmarks || prev.bookmarks,
          }));
          if (m.credentials) setCredentials(m.credentials);
          if (m.history) setHistory(m.history);
        }
        setExtToast({
          status: 'installed',
          message: `Synced with ${peerDevice || 'Flownet Mobile'}!`,
        });
        if (extToastTimerRef.current) window.clearTimeout(extToastTimerRef.current);
        extToastTimerRef.current = window.setTimeout(() => setExtToast(null), 4000);
      },
      onDomFullscreenChange: ({ frameId }) => {
        setDomFullscreenNodeId(frameId);
      },
    });
  }, []);

  // Apply initial Force Dark Mode CSS once when newly created web frames mount (no forced layout reflow)
  useEffect(() => {
    if (!hydrated) return;
    for (const node of activeWorkspace.nodes) {
      if (node.kind === 'image') continue;
      if (!spawnedIdsRef.current.has(node.id)) {
        spawnedIdsRef.current.add(node.id);
        const darkOn =
          node.forceDark !== null && node.forceDark !== undefined
            ? node.forceDark
            : state.forceDarkSites;
        if (darkOn) {
          window.setTimeout(() => setFrameDarkMode(node.id, true, FORCE_DARK_SITE_CSS), 700);
        }
      }
    }
  }, [hydrated, activeWorkspace.id, activeWorkspace.nodes.length, state.forceDarkSites]);

  const lineage = useMemo(
    () => computeLineage(selectedNodeId, activeWorkspace.edges),
    [selectedNodeId, activeWorkspace.edges]
  );

  const carouselNodes = useMemo(
    () => activeWorkspace.nodes.filter((n) => n.kind !== 'image'),
    [activeWorkspace.nodes]
  );

  const activeDownloadInfo = useMemo(() => {
    const active = downloads.filter((d) => d.state === 'downloading');
    if (active.length === 0) return { active: false, progress: 0 };
    const totalBytes = active.reduce((s, d) => s + (d.totalBytes > 0 ? d.totalBytes : 0), 0);
    const curBytes = active.reduce((s, d) => s + (d.totalBytes > 0 ? d.currentBytes : 0), 0);
    const progress =
      totalBytes > 0
        ? Math.min(100, Math.max(0, Math.round((curBytes / totalBytes) * 100)))
        : Math.round(active.reduce((s, d) => s + d.progress, 0) / active.length);
    return { active: true, progress };
  }, [downloads]);

  // Frame Actions
  const handleSelectNode = useCallback(
    (id: string) => {
      selectGeckoFrameTab(id);
      setSelectedNodeId(id);
      if (!selectedNodeIdsRef.current.includes(id)) {
        setSelectedNodeIds([id]);
      }
      updateActiveWorkspace((ws) => {
        const maxZ = ws.nodes.reduce((acc, n) => Math.max(acc, n.zIndex), 1);
        return {
          ...ws,
          nodes: ws.nodes.map((n) => (n.id === id ? { ...n, zIndex: maxZ + 1 } : n)),
        };
      });
    },
    [updateActiveWorkspace]
  );

  const handleSelectSingleNode = useCallback(
    (id: string) => {
      selectGeckoFrameTab(id);
      setSelectedNodeId(id);
      setSelectedNodeIds([id]);
      updateActiveWorkspace((ws) => {
        const maxZ = ws.nodes.reduce((acc, n) => Math.max(acc, n.zIndex), 1);
        return {
          ...ws,
          nodes: ws.nodes.map((n) => (n.id === id ? { ...n, zIndex: maxZ + 1 } : n)),
        };
      });
    },
    [updateActiveWorkspace]
  );

  const resolveDragConnectedEdges = useCallback(
    (origins: Record<string, { x: number; y: number }>) => {
      const world = activeWorldRef.current;
      if (!world) return false;
      const groups = world.querySelectorAll('g[data-edge-source][data-edge-target]');
      if (groups.length === 0) return false;
      const nodeLookup = new Map(activeNodesRef.current.map((n) => [n.id, n]));
      const connectedEdges: Array<{
        fromBase: { x: number; y: number; width: number; height: number };
        toBase: { x: number; y: number; width: number; height: number };
        moveFrom: boolean;
        moveTo: boolean;
        paths: SVGPathElement[];
        dot: SVGCircleElement | null;
      }> = [];
      for (const g of Array.from(groups)) {
        const srcId = g.getAttribute('data-edge-source') || '';
        const tgtId = g.getAttribute('data-edge-target') || '';
        const moveFrom = srcId in origins;
        const moveTo = tgtId in origins;
        if (!moveFrom && !moveTo) continue;
        const fromNode = nodeLookup.get(srcId);
        const toNode = nodeLookup.get(tgtId);
        if (!fromNode || !toNode) continue;
        connectedEdges.push({
          fromBase: {
            x: fromNode.x,
            y: fromNode.y,
            width: fromNode.width,
            height: fromNode.height,
          },
          toBase: {
            x: toNode.x,
            y: toNode.y,
            width: toNode.width,
            height: toNode.height,
          },
          moveFrom,
          moveTo,
          paths: Array.from(g.querySelectorAll('path')) as SVGPathElement[],
          dot: g.querySelector('circle') as SVGCircleElement | null,
        });
      }
      dragConnectedEdgesRef.current = connectedEdges;
      dragEdgesResolvedRef.current = true;
      return true;
    },
    []
  );

  const hideSnapGuides = useCallback(() => {
    if (snapGuideXRef.current) snapGuideXRef.current.style.display = 'none';
    if (snapGuideYRef.current) snapGuideYRef.current.style.display = 'none';
  }, []);

  const handleMoveNode = useCallback(
    (id: string, x: number, y: number, ignoreSnap = false) => {
      const origins = dragGroupOriginsRef.current;
      const origin = origins?.[id];
      if (origin && dragGroupElsRef.current.length > 0) {
        let dx = Math.round(x - origin.x);
        let dy = Math.round(y - origin.y);

        const baseBounds = dragSnapBoundsRef.current;
        const targets = dragSnapTargetsRef.current;
        const safeZoom = Math.max(0.15, cameraRef.current.zoom);

        if (!ignoreSnap && baseBounds && targets.length > 0) {
          const thresh = 12 / safeZoom;
          const dL = baseBounds.left + dx;
          const dR = baseBounds.right + dx;
          const dCX = (dL + dR) / 2;
          const dT = baseBounds.top + dy;
          const dB = baseBounds.bottom + dy;
          const dCY = (dT + dB) / 2;

          let bestDistX = thresh + 1;
          let snapOffsetX = 0;
          let guideXPos = 0;
          let guideXTop = 0;
          let guideXBottom = 0;

          let bestDistY = thresh + 1;
          let snapOffsetY = 0;
          let guideYPos = 0;
          let guideYLeft = 0;
          let guideYRight = 0;

          for (const t of targets) {
            const xPairs: Array<[number, number]> = [
              [dL, t.left],
              [dR, t.right],
              [dL, t.right],
              [dR, t.left],
              [dCX, t.cx],
            ];
            for (const [dragVal, targetVal] of xPairs) {
              const dist = Math.abs(targetVal - dragVal);
              if (dist < bestDistX) {
                bestDistX = dist;
                snapOffsetX = Math.round(targetVal - dragVal);
                guideXPos = targetVal;
                guideXTop = Math.min(dT, t.top) - 24 / safeZoom;
                guideXBottom = Math.max(dB, t.bottom) + 24 / safeZoom;
              }
            }

            const yPairs: Array<[number, number]> = [
              [dT, t.top],
              [dB, t.bottom],
              [dT, t.bottom],
              [dB, t.top],
              [dCY, t.cy],
            ];
            for (const [dragVal, targetVal] of yPairs) {
              const dist = Math.abs(targetVal - dragVal);
              if (dist < bestDistY) {
                bestDistY = dist;
                snapOffsetY = Math.round(targetVal - dragVal);
                guideYPos = targetVal;
                guideYLeft = Math.min(dL, t.left) - 24 / safeZoom;
                guideYRight = Math.max(dR, t.right) + 24 / safeZoom;
              }
            }
          }

          const linePx = Math.max(1.2, 1.6 / safeZoom);
          if (bestDistX <= thresh) {
            dx += snapOffsetX;
            const gx = snapGuideXRef.current;
            if (gx) {
              gx.style.display = 'block';
              gx.style.left = `${guideXPos}px`;
              gx.style.top = `${guideXTop}px`;
              gx.style.width = `${linePx}px`;
              gx.style.height = `${Math.max(1, guideXBottom - guideXTop)}px`;
            }
          } else if (snapGuideXRef.current) {
            snapGuideXRef.current.style.display = 'none';
          }

          if (bestDistY <= thresh) {
            dy += snapOffsetY;
            const gy = snapGuideYRef.current;
            if (gy) {
              gy.style.display = 'block';
              gy.style.left = `${guideYLeft}px`;
              gy.style.top = `${guideYPos}px`;
              gy.style.width = `${Math.max(1, guideYRight - guideYLeft)}px`;
              gy.style.height = `${linePx}px`;
            }
          } else if (snapGuideYRef.current) {
            snapGuideYRef.current.style.display = 'none';
          }
        } else {
          hideSnapGuides();
        }

        dragLastDeltaRef.current = { dx, dy };
        for (const el of dragGroupElsRef.current) {
          el.style.transform = `translate3d(${dx}px, ${dy}px, 0)`;
        }
        overviewLayerRef.current?.setDragTransform(new Set(Object.keys(origins)), dx, dy);
        // In overview mode <ProvenanceArrows> mounts one frame after setDraggingNodeId(id);
        // resolve connected SVG edge elements once as soon as they appear.
        if (!dragEdgesResolvedRef.current) {
          resolveDragConnectedEdges(origins);
        }
        for (const edge of dragConnectedEdgesRef.current) {
          const from = edge.moveFrom
            ? { ...edge.fromBase, x: edge.fromBase.x + dx, y: edge.fromBase.y + dy }
            : edge.fromBase;
          const to = edge.moveTo
            ? { ...edge.toBase, x: edge.toBase.x + dx, y: edge.toBase.y + dy }
            : edge.toBase;
          const { path, startX, startY } = computeEdgePath(from, to);
          for (const pEl of edge.paths) {
            pEl.setAttribute('d', path);
          }
          if (edge.dot) {
            edge.dot.setAttribute('cx', String(startX));
            edge.dot.setAttribute('cy', String(startY));
          }
        }
        return;
      }
      if (pendingDragUndoRef.current) {
        undoStackRef.current.push(pendingDragUndoRef.current);
        if (undoStackRef.current.length > 50) undoStackRef.current.shift();
        redoStackRef.current = [];
        pendingDragUndoRef.current = null;
      }
      updateActiveWorkspace((ws) => ({
        ...ws,
        nodes: ws.nodes.map((n) => (n.id === id ? { ...n, x, y } : n)),
      }));
    },
    [updateActiveWorkspace, resolveDragConnectedEdges, hideSnapGuides]
  );

  const transferNodeToWorkspace = useCallback(
    (nodeId: string, targetWorkspaceId: string) => {
      pushUndo('Move frame to canvas');
      let movedTitle = '';
      let targetLabel = '';
      setState((prev) => {
        if (prev.activeWorkspaceId === targetWorkspaceId) return prev;
        const sourceWs = prev.workspaces.find((w) => w.id === prev.activeWorkspaceId);
        const targetWs = prev.workspaces.find((w) => w.id === targetWorkspaceId);
        if (!sourceWs || !targetWs) return prev;
        const node = sourceWs.nodes.find((n) => n.id === nodeId);
        if (!node) return prev;

        movedTitle = node.title || getDisplayHost(node.url);
        targetLabel = `${targetWs.icon} ${targetWs.name}`;

        const pos = computeRootSpawnPosition(targetWs.nodes, node.width, node.height);
        const maxZ = targetWs.nodes.reduce((acc, n) => Math.max(acc, n.zIndex), 1);
        const transferredNode: CanvasFrameNode = {
          ...node,
          x: pos.x,
          y: pos.y,
          zIndex: maxZ + 1,
          parentId: undefined,
        };

        return {
          ...prev,
          workspaces: prev.workspaces.map((ws) => {
            if (ws.id === sourceWs.id) {
              return removeNodesFromSplitGroups(
                {
                  ...ws,
                  nodes: ws.nodes.filter((n) => n.id !== nodeId),
                  edges: ws.edges.filter((e) => e.sourceId !== nodeId && e.targetId !== nodeId),
                },
                new Set([nodeId])
              );
            }
            if (ws.id === targetWs.id) {
              return {
                ...ws,
                nodes: [...ws.nodes, transferredNode],
              };
            }
            return ws;
          }),
        };
      });

      if (selectedNodeId === nodeId) setSelectedNodeId(null);
      if (zoomedNodeId === nodeId) setZoomedNodeId(null);
      setFocusedNodeIds((prev) => prev.filter((fid) => fid !== nodeId));

      if (movedTitle && targetLabel) {
        setExtToast({
          status: 'installed',
          message: `Moved "${movedTitle}" to ${targetLabel}`,
        });
        if (extToastTimerRef.current) window.clearTimeout(extToastTimerRef.current);
        extToastTimerRef.current = window.setTimeout(() => setExtToast(null), 3200);
      }
    },
    [selectedNodeId, zoomedNodeId]
  );

  const handleFrameDragStart = useCallback((id: string) => {
    setDraggingNodeId(id);
    hoverDropWsRef.current = null;
    setHoverDropWorkspaceId(null);
    dragOpenedWsMenuRef.current = false;

    const groupIds = selectedNodeIdsRef.current.includes(id)
      ? selectedNodeIdsRef.current
      : [id];
    const origins: Record<string, { x: number; y: number }> = {};
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    const snapTargets: Array<{
      left: number;
      right: number;
      cx: number;
      top: number;
      bottom: number;
      cy: number;
    }> = [];
    for (const n of activeNodesRef.current) {
      if (groupIds.includes(n.id)) {
        origins[n.id] = { x: n.x, y: n.y };
        minX = Math.min(minX, n.x);
        minY = Math.min(minY, n.y);
        maxX = Math.max(maxX, n.x + n.width);
        maxY = Math.max(maxY, n.y + n.height);
      } else {
        snapTargets.push({
          left: n.x,
          right: n.x + n.width,
          cx: n.x + n.width / 2,
          top: n.y,
          bottom: n.y + n.height,
          cy: n.y + n.height / 2,
        });
      }
    }
    dragSnapBoundsRef.current =
      Number.isFinite(minX) ? { left: minX, right: maxX, top: minY, bottom: maxY } : null;
    dragSnapTargetsRef.current = snapTargets;
    hideSnapGuides();
    dragGroupOriginsRef.current = origins;
    dragLastDeltaRef.current = { dx: 0, dy: 0 };
    const world = activeWorldRef.current;
    const els: HTMLElement[] = [];
    if (world) {
      for (const nid of Object.keys(origins)) {
        const el = world.querySelector(`[data-node-id="${nid}"]`) as HTMLElement | null;
        if (el) els.push(el);
      }
    }
    dragGroupElsRef.current = els;
    dragConnectedEdgesRef.current = [];
    dragEdgesResolvedRef.current = false;
    resolveDragConnectedEdges(origins);
    const count = Object.keys(origins).length;
    pendingDragUndoRef.current = captureUndoSnapshot(
      count > 1 ? `Move ${count} frames` : 'Move frame'
    );
  }, [captureUndoSnapshot, resolveDragConnectedEdges, hideSnapGuides]);

  const handleFrameDragPointerMove = useCallback(
    (_id: string, clientX: number, clientY: number) => {
      const now = performance.now();
      if (now - lastDropCheckAtRef.current < 48) return;
      lastDropCheckAtRef.current = now;
      const inRect = (el: Element | null, pad = 0) => {
        if (!el) return false;
        const r = el.getBoundingClientRect();
        return (
          clientX >= r.left - pad &&
          clientX <= r.right + pad &&
          clientY >= r.top - pad &&
          clientY <= r.bottom + pad
        );
      };

      let foundTarget: string | null = null;
      const rows = document.querySelectorAll('[data-ws-drop-id]');
      for (const row of Array.from(rows)) {
        const wsId = row.getAttribute('data-ws-drop-id');
        if (wsId && wsId !== activeWorkspace.id && inRect(row, 6)) {
          foundTarget = wsId;
          break;
        }
      }

      if (hoverDropWsRef.current !== foundTarget) {
        hoverDropWsRef.current = foundTarget;
        setHoverDropWorkspaceId(foundTarget);
      }
    },
    [activeWorkspace.id]
  );

  const handleFrameDragEnd = useCallback(
    (id: string) => {
      const targetWsId = hoverDropWsRef.current;
      const origins = dragGroupOriginsRef.current;
      const { dx, dy } = dragLastDeltaRef.current;
      for (const el of dragGroupElsRef.current) {
        el.style.transform = '';
      }
      overviewLayerRef.current?.setDragTransform(null, 0, 0);
      dragGroupElsRef.current = [];
      dragConnectedEdgesRef.current = [];
      dragEdgesResolvedRef.current = false;
      dragSnapBoundsRef.current = null;
      dragSnapTargetsRef.current = [];
      hideSnapGuides();
      dragLastDeltaRef.current = { dx: 0, dy: 0 };
      hoverDropWsRef.current = null;
      dragGroupOriginsRef.current = null;
      setHoverDropWorkspaceId(null);
      setDraggingNodeId(null);
      if (dragOpenedWsMenuRef.current) {
        dragOpenedWsMenuRef.current = false;
        setWorkspaceMenuOpen(false);
      }
      if (targetWsId && targetWsId !== activeWorkspace.id) {
        pendingDragUndoRef.current = null;
        transferNodeToWorkspace(id, targetWsId);
        return;
      }
      if (origins && (dx !== 0 || dy !== 0)) {
        if (pendingDragUndoRef.current) {
          undoStackRef.current.push(pendingDragUndoRef.current);
          if (undoStackRef.current.length > 50) undoStackRef.current.shift();
          redoStackRef.current = [];
          pendingDragUndoRef.current = null;
        }
        updateActiveWorkspace((ws) => ({
          ...ws,
          nodes: ws.nodes.map((n) => {
            const orig = origins[n.id];
            return orig
              ? { ...n, x: Math.round(orig.x + dx), y: Math.round(orig.y + dy) }
              : n;
          }),
        }));
      } else {
        pendingDragUndoRef.current = null;
      }
    },
    [activeWorkspace.id, transferNodeToWorkspace, updateActiveWorkspace]
  );

  const addCanvasBookmark = useCallback(
    (input: { url: string; title?: string; favicon?: string }) => {
      const cleanUrl = (input.url || '').trim();
      if (!cleanUrl) return;
      const wsName = activeWorkspace.name;
      const existing = (activeWorkspace.bookmarks || []).some(
        (b) => b.url.trim().toLowerCase() === cleanUrl.toLowerCase()
      );
      const displayTitle = (input.title || '').trim() || getDisplayHost(cleanUrl);
      if (existing) {
        setExtToast({
          status: 'installed',
          message: `"${displayTitle}" is already on ${wsName}'s bookmark bar`,
        });
        if (extToastTimerRef.current) window.clearTimeout(extToastTimerRef.current);
        extToastTimerRef.current = window.setTimeout(() => setExtToast(null), 2800);
        return;
      }
      pushUndo('Add canvas bookmark');

      const item: CanvasBookmarkItem = {
        id: `cbm-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        title: displayTitle,
        url: cleanUrl,
        favicon: input.favicon || undefined,
        createdAt: Date.now(),
      };

      updateActiveWorkspace((ws) => ({
        ...ws,
        bookmarks: [...(ws.bookmarks || []), item],
      }));

      setExtToast({
        status: 'installed',
        message: `Pinned "${displayTitle}" to ${wsName}`,
      });
      if (extToastTimerRef.current) window.clearTimeout(extToastTimerRef.current);
      extToastTimerRef.current = window.setTimeout(() => setExtToast(null), 2800);
    },
    [activeWorkspace.bookmarks, activeWorkspace.name, updateActiveWorkspace]
  );

  const removeCanvasBookmark = useCallback(
    (bookmarkId: string) => {
      pushUndo('Remove canvas bookmark');
      updateActiveWorkspace((ws) => ({
        ...ws,
        bookmarks: (ws.bookmarks || []).filter((b) => b.id !== bookmarkId),
      }));
    },
    [updateActiveWorkspace]
  );

  const handleFaviconDragStart = useCallback(
    (node: CanvasFrameNode, startX: number, startY: number) => {
      let active = false;
      hoverBookmarkDockRef.current = false;
      setHoverBookmarkDock(false);
      setDraggingFavicon({ node, x: startX, y: startY, active: false });

      const checkOverDock = (cx: number, cy: number): boolean => {
        const dockEl = document.querySelector('.canvas-bookmarks-dock');
        if (!dockEl) return false;
        const r = dockEl.getBoundingClientRect();
        const pad = 28;
        return (
          cx >= r.left - pad &&
          cx <= window.innerWidth &&
          cy >= r.top - pad &&
          cy <= r.bottom + pad
        );
      };

      const onMove = (ev: PointerEvent) => {
        if (!active) {
          const dist = Math.hypot(ev.clientX - startX, ev.clientY - startY);
          if (dist < 5) return;
          active = true;
        }
        const over = checkOverDock(ev.clientX, ev.clientY);
        if (over !== hoverBookmarkDockRef.current) {
          hoverBookmarkDockRef.current = over;
          setHoverBookmarkDock(over);
        }
        setDraggingFavicon({ node, x: ev.clientX, y: ev.clientY, active: true });
      };

      const cleanup = () => {
        window.removeEventListener('pointermove', onMove, true);
        window.removeEventListener('pointerup', onEnd, true);
        window.removeEventListener('pointercancel', onCancel, true);
        window.removeEventListener('blur', onCancel);
      };

      const onCancel = () => {
        cleanup();
        hoverBookmarkDockRef.current = false;
        setHoverBookmarkDock(false);
        setDraggingFavicon(null);
      };

      const onEnd = (ev: PointerEvent) => {
        cleanup();
        const dropped = active && (hoverBookmarkDockRef.current || checkOverDock(ev.clientX, ev.clientY));
        hoverBookmarkDockRef.current = false;
        setHoverBookmarkDock(false);
        setDraggingFavicon(null);
        if (dropped) {
          addCanvasBookmark({
            url: node.url,
            title: node.title,
            favicon: node.favicon,
          });
        }
      };

      window.addEventListener('pointermove', onMove, true);
      window.addEventListener('pointerup', onEnd, true);
      window.addEventListener('pointercancel', onCancel, true);
      window.addEventListener('blur', onCancel);
    },
    [addCanvasBookmark]
  );

  const handleResizeStart = useCallback(() => {
    pendingResizeUndoRef.current = captureUndoSnapshot('Resize frame');
  }, [captureUndoSnapshot]);

  const handleResizeNode = useCallback(
    (id: string, x: number, y: number, width: number, height: number) => {
      if (pendingResizeUndoRef.current) {
        undoStackRef.current.push(pendingResizeUndoRef.current);
        if (undoStackRef.current.length > 50) undoStackRef.current.shift();
        redoStackRef.current = [];
        pendingResizeUndoRef.current = null;
      }
      updateActiveWorkspace((ws) => ({
        ...ws,
        nodes: ws.nodes.map((n) =>
          n.id === id ? { ...n, x, y, width, height } : n
        ),
      }));
    },
    [updateActiveWorkspace]
  );

  const handleToggleMute = useCallback(
    (node: CanvasFrameNode) => {
      pushUndo(node.muted ? 'Unmute frame' : 'Mute frame');
      const nextMuted = !node.muted;
      void setFrameMuted(node.id, nextMuted);
      updateActiveWorkspace((ws) => ({
        ...ws,
        nodes: ws.nodes.map((n) => (n.id === node.id ? { ...n, muted: nextMuted } : n)),
      }));
    },
    [updateActiveWorkspace]
  );

  const handleToggleDark = useCallback(
    (node: CanvasFrameNode) => {
      pushUndo('Toggle dark mode');
      const currentlyDark =
        node.forceDark !== null && node.forceDark !== undefined
          ? node.forceDark
          : state.forceDarkSites;
      const nextDark = !currentlyDark;
      void setFrameDarkMode(node.id, nextDark, FORCE_DARK_SITE_CSS);
      updateActiveWorkspace((ws) => ({
        ...ws,
        nodes: ws.nodes.map((n) => (n.id === node.id ? { ...n, forceDark: nextDark } : n)),
      }));
    },
    [state.forceDarkSites, updateActiveWorkspace]
  );

  const handleCloseNode = useCallback(
    (id: string) => {
      const closingNode = activeWorkspace.nodes.find((n) => n.id === id);
      pushUndo(
        closingNode
          ? `Close "${(closingNode.title || getDisplayHost(closingNode.url)).slice(0, 28)}"`
          : 'Close frame'
      );
      const remainingNodes = activeWorkspace.nodes.filter((n) => n.id !== id);
      const wasInSplit = focusedNodeIds.includes(id);
      const splitIdx = wasInSplit ? focusedNodeIds.indexOf(id) : -1;
      const remainingSplit = wasInSplit ? focusedNodeIds.filter((fid) => fid !== id) : [];
      const wasZoomedOnThis = zoomedNodeId === id || wasInSplit;
      const wasSelectedOnThis = selectedNodeId === id;
      const parentId =
        closingNode?.parentId ||
        activeWorkspace.edges.find((e) => e.targetId === id)?.sourceId;
      const parentNode = parentId
        ? remainingNodes.find((n) => n.id === parentId)
        : undefined;

      void closeFrameWebview(id);
      spawnedIdsRef.current.delete(id);
      setFocusedNodeIds((prev) => prev.filter((fid) => fid !== id));
      if (closingNode?.isPrivate || activeWorkspace.isPrivate) {
        const hasOtherPrivate = workspacesRef.current.some((ws) =>
          ws.nodes.some((n) => n.id !== id && (ws.isPrivate || n.isPrivate))
        );
        if (!hasOtherPrivate) {
          clearPrivateBrowsingData();
        }
      }
      updateActiveWorkspace((ws) =>
        removeNodesFromSplitGroups(
          {
            ...ws,
            nodes: ws.nodes.filter((n) => n.id !== id),
            edges: ws.edges.filter((e) => e.sourceId !== id && e.targetId !== id),
          },
          new Set([id])
        )
      );

      if (wasInSplit && remainingSplit.length > 0) {
        if (wasSelectedOnThis) {
          setSelectedNodeId(remainingSplit[Math.min(splitIdx, remainingSplit.length - 1)]);
        }
        return;
      }

      const isZoomedInEnough = cameraRef.current.zoom >= 0.55;
      if (!wasZoomedOnThis && !(wasSelectedOnThis && parentNode && isZoomedInEnough)) {
        if (wasSelectedOnThis) setSelectedNodeId(null);
        return;
      }

      const rect = viewportRef.current?.getBoundingClientRect();
      if (parentNode) {
        setSelectedNodeId(parentNode.id);
        setZoomedNodeId(parentNode.id);
        if (rect) {
          animateCameraTo(
            computeZoomFitNodeCamera(parentNode, rect.width, rect.height),
            420
          );
        }
        window.setTimeout(() => focusFrameWebview(parentNode.id), 440);
      } else {
        if (selectedNodeId === id) setSelectedNodeId(null);
        setZoomedNodeId(null);
        if (rect && remainingNodes.length > 0) {
          animateCameraTo(
            computeFitCamera(remainingNodes, rect.width, rect.height),
            420
          );
        }
      }
    },
    [
      activeWorkspace.nodes,
      activeWorkspace.edges,
      selectedNodeId,
      zoomedNodeId,
      focusedNodeIds,
      updateActiveWorkspace,
      animateCameraTo,
    ]
  );

  const handleDeleteFrames = useCallback(
    (nodeIds: string[]) => {
      const uniqueIds = Array.from(new Set(nodeIds)).filter((nid) =>
        activeWorkspace.nodes.some((n) => n.id === nid)
      );
      if (uniqueIds.length === 0) return;
      if (uniqueIds.length === 1) {
        handleCloseNode(uniqueIds[0]);
        return;
      }

      const idSet = new Set(uniqueIds);
      pushUndo(`Delete ${uniqueIds.length} frames`);
      const hadPrivate = activeWorkspace.nodes.some(
        (n) => idSet.has(n.id) && (n.isPrivate || activeWorkspace.isPrivate)
      );
      for (const nid of uniqueIds) {
        void closeFrameWebview(nid);
        spawnedIdsRef.current.delete(nid);
      }

      setFocusedNodeIds((prev) => prev.filter((fid) => !idSet.has(fid)));
      setSelectedNodeIds((prev) => prev.filter((sid) => !idSet.has(sid)));
      if (selectedNodeId && idSet.has(selectedNodeId)) setSelectedNodeId(null);
      if (zoomedNodeId && idSet.has(zoomedNodeId)) setZoomedNodeId(null);

      if (hadPrivate) {
        const hasOtherPrivate = workspacesRef.current.some((ws) =>
          ws.nodes.some((n) => !idSet.has(n.id) && (ws.isPrivate || n.isPrivate))
        );
        if (!hasOtherPrivate) {
          clearPrivateBrowsingData();
        }
      }

      updateActiveWorkspace((ws) =>
        removeNodesFromSplitGroups(
          {
            ...ws,
            nodes: ws.nodes.filter((n) => !idSet.has(n.id)),
            edges: ws.edges.filter((e) => !idSet.has(e.sourceId) && !idSet.has(e.targetId)),
          },
          idSet
        )
      );

      setExtToast({
        status: 'installed',
        message: `Deleted ${uniqueIds.length} frames`,
      });
      if (extToastTimerRef.current) window.clearTimeout(extToastTimerRef.current);
      extToastTimerRef.current = window.setTimeout(() => setExtToast(null), 2600);
    },
    [
      activeWorkspace.nodes,
      activeWorkspace.isPrivate,
      selectedNodeId,
      zoomedNodeId,
      handleCloseNode,
      updateActiveWorkspace,
    ]
  );

  deleteFramesRef.current = handleDeleteFrames;

  const handleFitView = useCallback(() => {
    const rect = viewportRef.current?.getBoundingClientRect();
    if (!rect) return;
    setZoomedNodeId(null);
    animateCameraTo(computeFitCamera(activeWorkspace.nodes, rect.width, rect.height), 380);
  }, [activeWorkspace.nodes, animateCameraTo]);

  const showFrameZoomHud = useCallback((frameId: string, zoomFactor: number) => {
    const existing = framePageZoomTimersRef.current[frameId];
    if (existing) {
      window.clearTimeout(existing.fadeTimer);
      window.clearTimeout(existing.clearTimer);
      delete framePageZoomTimersRef.current[frameId];
    }
    const pct = Math.round(zoomFactor * 100);
    if (pct === 100) {
      setFramePageZoomHud((prev) => {
        if (!(frameId in prev)) return prev;
        const next = { ...prev };
        delete next[frameId];
        return next;
      });
      return;
    }
    setFramePageZoomHud((prev) => ({
      ...prev,
      [frameId]: { pct, fading: false },
    }));
    const fadeTimer = window.setTimeout(() => {
      setFramePageZoomHud((prev) =>
        prev[frameId] ? { ...prev, [frameId]: { ...prev[frameId], fading: true } } : prev
      );
    }, 1250);
    const clearTimer = window.setTimeout(() => {
      delete framePageZoomTimersRef.current[frameId];
      setFramePageZoomHud((prev) => {
        if (!(frameId in prev)) return prev;
        const next = { ...prev };
        delete next[frameId];
        return next;
      });
    }, 1600);
    framePageZoomTimersRef.current[frameId] = { fadeTimer, clearTimer };
  }, []);

  const handleResetFramePageZoom = useCallback(
    (frameId: string) => {
      resetFramePageZoom(frameId);
      showFrameZoomHud(frameId, 1.0);
    },
    [showFrameZoomHud]
  );

  const handleZoomFitToggle = useCallback(
    (node: CanvasFrameNode) => {
      if (isInFocusMode || domFullscreenNodeId) return;
      const rect = viewportRef.current?.getBoundingClientRect();
      if (!rect) return;
      if (zoomedNodeId === node.id) {
        setZoomedNodeId(null);
        animateCameraTo(computeFitCamera(activeWorkspace.nodes, rect.width, rect.height), 380);
      } else {
        handleSelectNode(node.id);
        setZoomedNodeId(node.id);
        if (node.kind !== 'image') {
          setBgBootedIds((prev) => (prev[node.id] ? prev : { ...prev, [node.id]: true }));
        }
        animateCameraTo(computeZoomFitNodeCamera(node, rect.width, rect.height), 380);
        window.setTimeout(() => focusFrameWebview(node.id), 430);
      }
    },
    [
      isInFocusMode,
      domFullscreenNodeId,
      zoomedNodeId,
      activeWorkspace.nodes,
      handleSelectNode,
      animateCameraTo,
    ]
  );

  const handleToggleZoomAtCursor = useCallback(
    (preferSelected = false) => {
      if (isInFocusMode || domFullscreenNodeId) return;
      const hoveredId = hoveredNodeIdRef.current;
      if (hoveredId) {
        const hoveredNode = activeWorkspace.nodes.find((n) => n.id === hoveredId);
        if (hoveredNode) {
          handleZoomFitToggle(hoveredNode);
          return;
        }
      }
      if (zoomedNodeId) {
        handleFitView();
        return;
      }
      if (preferSelected && selectedNodeId) {
        const selNode = activeWorkspace.nodes.find((n) => n.id === selectedNodeId);
        if (selNode) {
          handleZoomFitToggle(selNode);
          return;
        }
      }
      handleFitView();
    },
    [
      isInFocusMode,
      domFullscreenNodeId,
      activeWorkspace.nodes,
      zoomedNodeId,
      selectedNodeId,
      handleZoomFitToggle,
      handleFitView,
    ]
  );

  const handleRemoveFromSplit = useCallback((id: string) => {
    pushUndo('Remove frame from split');
    setState((prev) => ({
      ...prev,
      workspaces: prev.workspaces.map((ws) =>
        removeNodesFromSplitGroups(ws, new Set([id]))
      ),
    }));
    setFocusedNodeIds((prev) => (prev.includes(id) ? prev.filter((fid) => fid !== id) : prev));
    setExtToast({
      status: 'installed',
      message: 'Removed frame from saved split',
    });
    if (extToastTimerRef.current) window.clearTimeout(extToastTimerRef.current);
    extToastTimerRef.current = window.setTimeout(() => setExtToast(null), 2400);
  }, []);

  zoomFitToggleRef.current = handleZoomFitToggle;

  const enterFocusForNode = useCallback(
    (nodeId: string) => {
      const savedGroup = findSplitGroupForNode(activeWorkspace, nodeId);
      if (savedGroup && savedGroup.length >= 2) {
        setFocusedNodeIds(savedGroup);
      } else {
        setFocusedNodeIds([nodeId]);
      }
    },
    [activeWorkspace.savedSplitNodeIds, activeWorkspace.savedSplitGroups, activeWorkspace.nodes]
  );
  enterFocusForNodeRef.current = enterFocusForNode;
  handleFitViewRef.current = handleFitView;

  frameShortcutRef.current = (id: string, shortcut: string) => {
    if (shortcut === 'ctrl-tab') {
      if (isInFocusMode) {
        if (carouselOpen) setCarouselOpen(false);
        else void openCarouselWithFreshPreviews();
      } else {
        setCanvasSwitcherOpen((v) => !v);
      }
    } else if (shortcut === 'ctrl-f') {
      const targetId = isInFocusMode
        ? selectedNodeId || focusedNodeIds[0] || id
        : id || zoomedNodeId || selectedNodeId || activeWorkspace.nodes[0]?.id;
      if (targetId) {
        setFindState((prev) =>
          prev && prev.nodeId === targetId ? null : { nodeId: targetId, query: '' }
        );
      }
    } else if (shortcut === 'alt-f' || shortcut === 'shift-f') {
      if (isInFocusMode) setFocusedNodeIds([]);
      else enterFocusForNode(id);
    } else if (shortcut === 'ctrl-shift-space' || shortcut === 'shift-s') {
      setPaletteQuery('');
      setPaletteOpen((v) => !v);
    } else if (shortcut === 'ctrl-z') {
      handleUndo();
    } else if (shortcut === 'ctrl-y') {
      handleRedo();
    } else if (shortcut === 'four-finger-tap') {
      const now = Date.now();
      if (now - lastFourFingerAtRef.current < 320) return;
      lastFourFingerAtRef.current = now;
      handleToggleZoomAtCursor(false);
    } else if (shortcut === 'alt-z' || shortcut === 'ctrl-shift-z') {
      handleToggleZoomAtCursor(true);
    } else if (shortcut === 'f12') {
      toggleFirefoxBrowserConsole();
    } else if (shortcut === 'ctrl-b') {
      setBookmarksOpen((v) => !v);
    } else if (shortcut === 'ctrl-1') {
      setFocusedNodeIds([]);
      handleFitView();
    } else if (shortcut === 'ctrl-0') {
      if (isInFocusMode) setState((prev) => ({ ...prev, globalPageZoom: 1 }));
      else updateCamera((c) => ({ ...c, zoom: 1 }));
    } else if (shortcut === 'backtick-space') {
      musicWidgetRef.current?.togglePlay();
    } else if (shortcut === 'backtick-m') {
      musicWidgetRef.current?.toggleMute();
    } else if (shortcut === 'backtick-p') {
      musicWidgetRef.current?.toggleDrawer();
    } else if (shortcut === 'backtick-t') {
      musicWidgetRef.current?.togglePill();
    } else if (shortcut === 'backtick-arrowleft') {
      musicWidgetRef.current?.prevTrack();
    } else if (shortcut === 'backtick-arrowright') {
      musicWidgetRef.current?.nextTrack();
    } else if (shortcut === 'backtick-arrowup') {
      musicWidgetRef.current?.adjustVolume(0.08);
    } else if (shortcut === 'backtick-arrowdown') {
      musicWidgetRef.current?.adjustVolume(-0.08);
    } else if (shortcut === 'escape') {
      if (carouselOpen) setCarouselOpen(false);
      else if (canvasSwitcherOpen) setCanvasSwitcherOpen(false);
      else if (isInFocusMode) setFocusedNodeIds([]);
    } else if (shortcut.startsWith('ctrl-arrow')) {
      const current =
        activeWorkspace.nodes.find((n) => n.id === (zoomedNodeId || selectedNodeId || id)) ||
        activeWorkspace.nodes[0];
      if (!current) return;
      const dir = shortcut.replace('ctrl-arrow', '') as 'left' | 'right' | 'up' | 'down';
      const next = findNearestNodeInDirection(current, activeWorkspace.nodes, dir);
      if (next) {
        handleSelectNode(next.id);
        setZoomedNodeId(next.id);
        const rect = viewportRef.current?.getBoundingClientRect();
        if (rect) {
          animateCameraTo(computeZoomFitNodeCamera(next, rect.width, rect.height), 340);
        }
        window.setTimeout(() => focusFrameWebview(next.id), 360);
      }
    }
  };

  const handleTidyLayout = useCallback(() => {
    if (activeWorkspace.nodes.length <= 1) return;
    pushUndo('Tidy layout');
    const tidied = computeTidyTreeLayout(activeWorkspace.nodes, activeWorkspace.edges);
    updateActiveWorkspace((ws) => ({ ...ws, nodes: tidied }));
    const rect = viewportRef.current?.getBoundingClientRect();
    if (rect) {
      setZoomedNodeId(null);
      updateCamera(() => computeFitCamera(tidied, rect.width, rect.height));
    }
  }, [activeWorkspace.nodes, activeWorkspace.edges, updateActiveWorkspace, updateCamera]);

  // OS-gated Passwords modal (Windows Hello / Passkey on Windows, Polkit superuser on Linux)
  const handleOpenPasswords = useCallback(async () => {
    syncFrameBounds([], true);
    const res = await verifyWindowsPasskey();
    if (res.verified) {
      setPasskeyNotice(res.reason || `Unlocked via ${res.method || 'System Auth'}.`);
      setPasswordsOpen(true);
    } else {
      setExtToast({
        status: 'error',
        message: res.reason || 'System authentication required to view Passwords.',
      });
      if (extToastTimerRef.current) window.clearTimeout(extToastTimerRef.current);
      extToastTimerRef.current = window.setTimeout(() => setExtToast(null), 3200);
    }
  }, []);

  // Split-screen insert from FocusCarousel (supports unlimited saved split groups per canvas)
  const handleSplitInsert = useCallback(
    (nodeId: string, insertIndex: number) => {
      const prev = focusedNodeIdsRef.current;
      const filtered = prev.filter((id) => id !== nodeId);
      const clampedIdx = Math.max(0, Math.min(filtered.length, insertIndex));
      filtered.splice(clampedIdx, 0, nodeId);
      const anchorId = prev[0];
      focusedNodeIdsRef.current = filtered;
      setFocusedNodeIds(filtered);
      if (filtered.length >= 2) {
        updateActiveWorkspace((ws) => upsertSplitGroup(ws, filtered, anchorId));
      }
      setCarouselOpen(false);
    },
    [updateActiveWorkspace]
  );

  // Localhost HTTP bridge (127.0.0.1:47821) for the Flownet Stream Deck plugin
  useEffect(() => {
    const buildSnapshot = (override?: {
      workspaceId?: string;
      tabId?: string | null;
      inFocusMode?: boolean;
      inSplitView?: boolean;
      playingToggle?: boolean;
    }): StreamDeckStateSnapshot => {
      const curState = stateRef.current;
      const workspaces = curState.workspaces || [];
      const wsId = override?.workspaceId ?? curState.activeWorkspaceId;
      const wsIdx = Math.max(
        0,
        workspaces.findIndex((w) => w.id === wsId)
      );
      const ws = workspaces[wsIdx] || workspaces[0];
      const themeInfo = ws ? resolveWorkspaceTheme(ws) : { accent: '#818cf8' };

      const webNodes = (ws?.nodes || []).filter((n) => n.kind !== 'image');
      const curFocused = focusedNodeIdsRef.current;
      const inFocusMode =
        override?.inFocusMode !== undefined ? override.inFocusMode : curFocused.length > 0;
      const inSplitView =
        override?.inSplitView !== undefined ? override.inSplitView : curFocused.length >= 2;
      const tabPool = inSplitView
        ? curFocused
            .map((fid) => webNodes.find((n) => n.id === fid))
            .filter((n): n is CanvasFrameNode => Boolean(n))
        : webNodes;
      const activeTabId =
        override?.tabId !== undefined
          ? override.tabId
          : selectedNodeIdRef.current || curFocused[0] || tabPool[0]?.id || null;
      const tabIdx = Math.max(
        0,
        tabPool.findIndex((n) => n.id === activeTabId)
      );
      const activeTab = tabPool[tabIdx] || null;

      const mwState = musicWidgetRef.current?.getState();
      const nextVol = mwState ? mwState.volume : Math.round((curState.musicVolume ?? 0.8) * 100);
      const nextMuted = Boolean(mwState ? mwState.muted : curState.musicMuted);
      const nextPlaying = override?.playingToggle
        ? !mwState?.playing
        : Boolean(mwState?.playing);

      return {
        connected: true,
        workspace: {
          id: ws?.id || '',
          name: ws?.name || 'Canvas',
          icon: ws?.icon || '🧭',
          index: workspaces.length > 0 ? wsIdx : 0,
          count: workspaces.length,
          accent: themeInfo.accent,
        },
        tab: {
          inFocusMode,
          inSplitView,
          id: activeTab?.id || null,
          title: activeTab?.title || (activeTab ? getDisplayHost(activeTab.url) : 'No tabs'),
          host: activeTab ? getDisplayHost(activeTab.url) : '',
          index: tabPool.length > 0 ? tabIdx : 0,
          count: tabPool.length,
        },
        music: {
          enabled: !curState.hideMusicWidget,
          service: mwState?.service || curState.musicService || null,
          playing: nextPlaying,
          hasTrack: Boolean(mwState?.hasTrack),
          title: mwState?.title || '',
          artist: mwState?.artist || '',
          artwork: mwState?.artwork || '',
          volume: nextVol,
          muted: nextMuted,
          currentTime: Number(mwState?.currentTime || 0),
          duration: Number(mwState?.duration || 0),
        },
      };
    };

    const clearCanvasDialTimer = () => {
      if (canvasDialStateRef.current.timer !== null) {
        window.clearTimeout(canvasDialStateRef.current.timer);
        canvasDialStateRef.current.timer = null;
      }
    };
    const clearTabDialTimer = () => {
      if (tabDialStateRef.current.timer !== null) {
        window.clearTimeout(tabDialStateRef.current.timer);
        tabDialStateRef.current.timer = null;
      }
    };

    return startStreamDeckBridge({
      getState: () => buildSnapshot(),
      handleAction: ({ cmd, delta }) => {
        const curState = stateRef.current;
        const workspaces = curState.workspaces || [];

        if (cmd === 'canvas-step' || cmd === 'canvas-next' || cmd === 'canvas-prev') {
          if (workspaces.length === 0) return buildSnapshot();
          const step = cmd === 'canvas-prev' ? -1 : cmd === 'canvas-next' ? 1 : delta || 1;
          const ds = canvasDialStateRef.current;
          const baseIdx =
            canvasSwitcherOpenRef.current && ds.active
              ? ds.index
              : Math.max(
                  0,
                  workspaces.findIndex((w) => w.id === curState.activeWorkspaceId)
                );
          const nextIdx = (((baseIdx + step) % workspaces.length) + workspaces.length) % workspaces.length;
          const targetWs = workspaces[nextIdx];
          if (!canvasSwitcherOpenRef.current) {
            setCarouselOpen(false);
            setCanvasSwitcherOpen(true);
          }
          ds.active = true;
          ds.index = nextIdx;
          ds.seq += 1;
          ds.wsId = targetWs?.id || null;
          setCanvasDialNav({ seq: ds.seq, index: nextIdx });
          clearCanvasDialTimer();
          ds.timer = window.setTimeout(() => {
            ds.active = false;
            ds.timer = null;
            setCanvasSwitcherOpen(false);
          }, 2000);
          return buildSnapshot({ workspaceId: targetWs?.id });
        }

        if (cmd === 'canvas-confirm') {
          const ds = canvasDialStateRef.current;
          clearCanvasDialTimer();
          if (canvasSwitcherOpenRef.current && ds.active && ds.wsId) {
            const targetId = ds.wsId;
            ds.active = false;
            setCanvasSwitcherOpen(false);
            setSelectedNodeId(null);
            setSelectedNodeIds([]);
            setZoomedNodeId(null);
            setFocusedNodeIds([]);
            setState((prev) => ({ ...prev, activeWorkspaceId: targetId }));
            return buildSnapshot({
              workspaceId: targetId,
              inFocusMode: false,
              inSplitView: false,
              tabId: null,
            });
          }
          ds.active = false;
          setCanvasSwitcherOpen((v) => !v);
          return buildSnapshot();
        }

        if (cmd === 'canvas-switch-prev' || cmd === 'canvas-switch-next') {
          if (workspaces.length <= 1) return buildSnapshot();
          clearCanvasDialTimer();
          canvasDialStateRef.current.active = false;
          setCanvasSwitcherOpen(false);
          const step = cmd === 'canvas-switch-prev' ? -1 : 1;
          const curIdx = Math.max(
            0,
            workspaces.findIndex((w) => w.id === curState.activeWorkspaceId)
          );
          const nextIdx = (((curIdx + step) % workspaces.length) + workspaces.length) % workspaces.length;
          const targetWs = workspaces[nextIdx];
          if (targetWs) {
            setSelectedNodeId(null);
            setSelectedNodeIds([]);
            setZoomedNodeId(null);
            setFocusedNodeIds([]);
            setState((prev) => ({ ...prev, activeWorkspaceId: targetWs.id }));
            return buildSnapshot({
              workspaceId: targetWs.id,
              inFocusMode: false,
              inSplitView: false,
              tabId: null,
            });
          }
          return buildSnapshot();
        }

        if (cmd === 'canvas-toggle-switcher') {
          clearCanvasDialTimer();
          canvasDialStateRef.current.active = false;
          setCanvasSwitcherOpen((v) => !v);
          return buildSnapshot();
        }

        if (cmd === 'canvas-fit-view') {
          clearCanvasDialTimer();
          canvasDialStateRef.current.active = false;
          setCanvasSwitcherOpen(false);
          handleFitViewRef.current();
          return buildSnapshot();
        }

        if (cmd === 'tab-step' || cmd === 'tab-next' || cmd === 'tab-prev') {
          const ws = workspaces.find((w) => w.id === curState.activeWorkspaceId);
          const webNodes = (ws?.nodes || []).filter((n) => n.kind !== 'image');
          if (webNodes.length === 0) return buildSnapshot();
          const curFocused = focusedNodeIdsRef.current;
          const ds = tabDialStateRef.current;
          const baseIdx =
            carouselOpenRef.current && ds.active
              ? ds.index
              : Math.max(
                  0,
                  webNodes.findIndex(
                    (n) => n.id === (selectedNodeIdRef.current || curFocused[0])
                  )
                );
          const step = cmd === 'tab-prev' ? -1 : cmd === 'tab-next' ? 1 : delta || 1;
          const nextIdx = (((baseIdx + step) % webNodes.length) + webNodes.length) % webNodes.length;
          const target = webNodes[nextIdx];

          if (!carouselOpenRef.current) {
            setCanvasSwitcherOpen(false);
            void openCarouselRef.current();
          }
          ds.active = true;
          ds.index = nextIdx;
          ds.seq += 1;
          ds.nodeId = target.id;
          setTabDialNav({ seq: ds.seq, index: nextIdx });
          clearTabDialTimer();
          ds.timer = window.setTimeout(() => {
            ds.active = false;
            ds.timer = null;
            setCarouselOpen(false);
          }, 2000);
          return buildSnapshot({ tabId: target.id });
        }

        if (cmd === 'tab-confirm') {
          const ds = tabDialStateRef.current;
          clearTabDialTimer();
          if (carouselOpenRef.current && ds.active && ds.nodeId) {
            const targetId = ds.nodeId;
            ds.active = false;
            setCarouselOpen(false);
            setSelectedNodeId(targetId);
            setSelectedNodeIds([targetId]);
            selectGeckoFrameTab(targetId);
            enterFocusForNodeRef.current(targetId);
            window.setTimeout(() => focusFrameWebview(targetId), 80);
            return buildSnapshot({ tabId: targetId, inFocusMode: true });
          }
          ds.active = false;
          const curFocused = focusedNodeIdsRef.current;
          if (curFocused.length > 0) {
            focusedNodeIdsRef.current = [];
            setFocusedNodeIds([]);
            return buildSnapshot({ inFocusMode: false, inSplitView: false });
          }
          const ws = workspaces.find((w) => w.id === curState.activeWorkspaceId);
          const targetId =
            selectedNodeIdRef.current ||
            zoomedNodeIdRef.current ||
            ws?.nodes.find((n) => n.kind !== 'image')?.id;
          if (targetId) {
            enterFocusForNodeRef.current(targetId);
            return buildSnapshot({ tabId: targetId, inFocusMode: true });
          }
          return buildSnapshot();
        }

        if (cmd === 'tab-switch-prev' || cmd === 'tab-switch-next') {
          const ws = workspaces.find((w) => w.id === curState.activeWorkspaceId);
          const webNodes = (ws?.nodes || []).filter((n) => n.kind !== 'image');
          if (webNodes.length === 0) return buildSnapshot();
          clearTabDialTimer();
          tabDialStateRef.current.active = false;
          setCarouselOpen(false);
          const curFocused = focusedNodeIdsRef.current;
          const inFocus = curFocused.length > 0;
          const inSplit = curFocused.length >= 2;
          const pool = inSplit
            ? curFocused
                .map((fid) => webNodes.find((n) => n.id === fid))
                .filter((n): n is CanvasFrameNode => Boolean(n))
            : webNodes;
          if (pool.length === 0) return buildSnapshot();
          const curTabId = selectedNodeIdRef.current || curFocused[0] || pool[0].id;
          const curIdx = Math.max(
            0,
            pool.findIndex((n) => n.id === curTabId)
          );
          const step = cmd === 'tab-switch-prev' ? -1 : 1;
          const nextIdx = (((curIdx + step) % pool.length) + pool.length) % pool.length;
          const target = pool[nextIdx];
          setSelectedNodeId(target.id);
          setSelectedNodeIds([target.id]);
          selectGeckoFrameTab(target.id);
          if (inSplit) {
            window.setTimeout(() => focusFrameWebview(target.id), 40);
            return buildSnapshot({ tabId: target.id, inFocusMode: true, inSplitView: true });
          }
          if (inFocus) {
            focusedNodeIdsRef.current = [target.id];
            setFocusedNodeIds([target.id]);
            window.setTimeout(() => focusFrameWebview(target.id), 60);
            return buildSnapshot({ tabId: target.id, inFocusMode: true, inSplitView: false });
          }
          const rect = viewportRef.current?.getBoundingClientRect();
          if (rect) {
            setZoomedNodeId(target.id);
            animateCameraTo(computeZoomFitNodeCamera(target, rect.width, rect.height), 320);
          }
          return buildSnapshot({ tabId: target.id, inFocusMode: false, inSplitView: false });
        }

        if (cmd === 'tab-toggle-switcher') {
          clearTabDialTimer();
          tabDialStateRef.current.active = false;
          if (carouselOpenRef.current) {
            setCarouselOpen(false);
          } else {
            setCanvasSwitcherOpen(false);
            void openCarouselRef.current();
          }
          return buildSnapshot();
        }

        if (cmd === 'tab-toggle-fullscreen') {
          clearTabDialTimer();
          tabDialStateRef.current.active = false;
          setCarouselOpen(false);
          const curFocused = focusedNodeIdsRef.current;
          if (curFocused.length > 0) {
            focusedNodeIdsRef.current = [];
            setFocusedNodeIds([]);
            return buildSnapshot({ inFocusMode: false, inSplitView: false });
          }
          const ws = workspaces.find((w) => w.id === curState.activeWorkspaceId);
          const targetId =
            selectedNodeIdRef.current ||
            zoomedNodeIdRef.current ||
            ws?.nodes.find((n) => n.kind !== 'image')?.id;
          if (targetId) {
            enterFocusForNodeRef.current(targetId);
            return buildSnapshot({ tabId: targetId, inFocusMode: true });
          }
          return buildSnapshot();
        }

        if (cmd === 'music-volume') {
          const stepPct = typeof delta === 'number' && Number.isFinite(delta) ? delta : 5;
          musicWidgetRef.current?.adjustVolume(stepPct / 100);
          // handleAdjustVolume already updates volumeRef/mutedRef synchronously
          return buildSnapshot();
        }

        if (cmd === 'music-mute-toggle') {
          musicWidgetRef.current?.toggleMute();
          return buildSnapshot();
        }

        if (cmd === 'music-play-pause') {
          musicWidgetRef.current?.togglePlay();
          return buildSnapshot({ playingToggle: true });
        }

        if (cmd === 'music-next') {
          musicWidgetRef.current?.nextTrack();
          return buildSnapshot();
        }

        if (cmd === 'music-prev') {
          musicWidgetRef.current?.prevTrack();
          return buildSnapshot();
        }

        if (cmd === 'music-drawer-toggle') {
          musicWidgetRef.current?.toggleDrawer();
          return buildSnapshot();
        }

        if (cmd === 'music-pill-toggle') {
          musicWidgetRef.current?.togglePill();
          return buildSnapshot();
        }

        return buildSnapshot();
      },
    });
  }, [animateCameraTo]);

  // MMB Pan & LMB Box Select on Canvas
  const handleCanvasPointerDown = (e: React.PointerEvent) => {
    if (e.button === 1) {
      e.preventDefault();
      cancelWheelZoomAnim();
      viewportRef.current?.classList.add('panning');

      const startX = e.clientX;
      const startY = e.clientY;
      const origCam = { ...cameraRef.current };
      let panRafId: number | null = null;
      let latestX = startX;
      let latestY = startY;

      const flushPan = () => {
        panRafId = null;
        applyCameraDirect({
          ...origCam,
          x: origCam.x + (latestX - startX),
          y: origCam.y + (latestY - startY),
        });
      };

      const onMove = (ev: PointerEvent) => {
        latestX = ev.clientX;
        latestY = ev.clientY;
        if (panRafId === null) {
          panRafId = window.requestAnimationFrame(flushPan);
        }
      };
      const onUp = (ev: PointerEvent) => {
        if (panRafId !== null) {
          window.cancelAnimationFrame(panRafId);
          panRafId = null;
          latestX = ev.clientX;
          latestY = ev.clientY;
          flushPan();
        }
        viewportRef.current?.classList.remove('panning');
        setZoomedNodeId((prev) => (prev === null ? prev : null));
        commitCameraDirect();
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
      };

      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
      return;
    }

    if (e.button !== 0) return;
    e.preventDefault();
    const wasDirect = isDirectCameraActiveRef.current;
    cancelWheelZoomAnim();
    if (wasDirect) {
      commitCameraDirect();
    }
    setSelectedNodeId(null);
    setSelectedNodeIds([]);
    setZoomedNodeId(null);

    const rect = viewportRef.current?.getBoundingClientRect();
    if (!rect) return;
    const startX = e.clientX - rect.left;
    const startY = e.clientY - rect.top;

    const onMove = (ev: PointerEvent) => {
      const curX = ev.clientX - rect.left;
      const curY = ev.clientY - rect.top;
      const bx = Math.min(startX, curX);
      const by = Math.min(startY, curY);
      const bw = Math.abs(curX - startX);
      const bh = Math.abs(curY - startY);

      if (bw < 4 && bh < 4) return;
      setSelectionBox({ x: bx, y: by, width: bw, height: bh });

      const cam = cameraRef.current;
      const wx1 = (bx - cam.x) / cam.zoom;
      const wy1 = (by - cam.y) / cam.zoom;
      const wx2 = (bx + bw - cam.x) / cam.zoom;
      const wy2 = (by + bh - cam.y) / cam.zoom;

      const hits = activeNodesRef.current
        .filter((n) => {
          const topPad = n.kind === 'image' ? 0 : 60;
          return (
            n.x < wx2 &&
            n.x + n.width > wx1 &&
            n.y - topPad < wy2 &&
            n.y + n.height > wy1
          );
        })
        .map((n) => n.id);

      setSelectedNodeIds(hits);
      setSelectedNodeId(hits[0] ?? null);
    };

    const onUp = () => {
      setSelectionBox(null);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const createImageFrame = useCallback(
    (
      imageSrc: string,
      title: string,
      worldX: number,
      worldY: number,
      parentNodeId?: string
    ) => {
      if (!imageSrc) return;
      const id = `img-${Date.now()}-${Math.floor(Math.random() * 1000)}`;

      const commitNode = (w: number, h: number) => {
        pushUndo('Add image frame');
        const clampedW = Math.round(Math.max(200, Math.min(960, w)));
        const clampedH = Math.round(Math.max(160, Math.min(800, h)));
        const nx = Math.round(worldX - clampedW / 2);
        const ny = Math.round(worldY - clampedH / 2);

        updateActiveWorkspace((ws) => {
          const maxZ = ws.nodes.reduce((acc, n) => Math.max(acc, n.zIndex), 1);
          const parentExists = parentNodeId && ws.nodes.some((n) => n.id === parentNodeId);
          const newNode: CanvasFrameNode = {
            id,
            url: imageSrc,
            title: title || 'Image',
            kind: 'image',
            x: nx,
            y: ny,
            width: clampedW,
            height: clampedH,
            zIndex: maxZ + 1,
            parentId: parentExists ? parentNodeId : undefined,
            createdAt: Date.now(),
          };
          const nextEdges = parentExists
            ? [
                ...ws.edges,
                {
                  id: `edge-${parentNodeId}-${id}`,
                  sourceId: parentNodeId!,
                  targetId: id,
                  createdAt: Date.now(),
                },
              ]
            : ws.edges;

          return {
            ...ws,
            nodes: [...ws.nodes, newNode],
            edges: nextEdges,
          };
        });
        setSelectedNodeId(id);
      };

      const probe = new window.Image();
      probe.onload = () => {
        const nw = probe.naturalWidth || 560;
        const nh = probe.naturalHeight || 420;
        const maxSide = 640;
        const scale = Math.min(1, maxSide / Math.max(nw, nh));
        const finalScale = Math.max(scale, 280 / Math.max(nw, nh));
        commitNode(nw * finalScale, nh * finalScale);
      };
      probe.onerror = () => {
        commitNode(560, 420);
      };
      probe.src = imageSrc;
    },
    [updateActiveWorkspace]
  );

  const isInsideBrowserSurface = (target: EventTarget | null): boolean => {
    const el = target as Element | null;
    if (!el) return false;
    if (el.localName === 'browser' || el.classList?.contains('gecko-frame-browser')) {
      return true;
    }
    return Boolean(el.closest?.('.frame-surface'));
  };

  const handleCanvasDragOver = useCallback(
    (e: React.DragEvent<HTMLDivElement>) => {
      // Never preventDefault on <browser> inside .frame-surface, or Gecko won't forward
      // OS/web dragover & drop events (files, images, links) to the website inside the frame!
      if (isInsideBrowserSurface(e.target)) {
        setLinkDragPreview((prev) => (prev ? null : prev));
        return;
      }
      e.preventDefault();
      if (e.dataTransfer) {
        e.dataTransfer.dropEffect = 'copy';
      }
      const draggedLink = peekDraggedWebLink();
      const draggedBm = draggingBookmarkRef.current;
      const previewUrl = draggedBm?.url || draggedLink?.url || '';
      const previewFavicon = draggedBm?.favicon || (previewUrl ? getFallbackFavicon(previewUrl) : undefined);
      const rect = viewportRef.current?.getBoundingClientRect();
      if (previewUrl && rect) {
        const cam = cameraRef.current;
        const { width: frameW, height: frameH } = computeNewFrameDimensions(
          stateRef.current.defaultFrameWidth ?? DEFAULT_CARD_WIDTH,
          stateRef.current.defaultFrameHeight ?? DEFAULT_CARD_HEIGHT,
          Boolean(stateRef.current.matchWindowAspectRatio),
          rect.width || window.innerWidth,
          rect.height || window.innerHeight
        );
        const worldX = (e.clientX - rect.left - cam.x) / cam.zoom;
        const worldY = (e.clientY - rect.top - cam.y) / cam.zoom;
        const spawnX = Math.round(worldX - frameW / 2);
        const spawnY = Math.round(worldY - 24);
        const screenLeft = rect.left + cam.x + spawnX * cam.zoom;
        const screenTop = rect.top + cam.y + spawnY * cam.zoom;
        const screenW = frameW * cam.zoom;
        const screenH = frameH * cam.zoom;
        setLinkDragPreview((prev) => {
          if (
            prev &&
            prev.url === previewUrl &&
            Math.abs(prev.left - screenLeft) < 2 &&
            Math.abs(prev.top - screenTop) < 2 &&
            Math.abs(prev.width - screenW) < 2
          ) {
            return prev;
          }
          return {
            url: previewUrl,
            favicon: previewFavicon,
            left: screenLeft,
            top: screenTop,
            width: screenW,
            height: screenH,
          };
        });
      } else {
        setLinkDragPreview((prev) => (prev ? null : prev));
      }
    },
    []
  );

  const handleCanvasDragLeave = useCallback((e: React.DragEvent<HTMLDivElement>) => {
    if (e.currentTarget === e.target || !e.currentTarget.contains(e.relatedTarget as Node | null)) {
      setLinkDragPreview(null);
    }
  }, []);

  const handleCanvasDrop = useCallback(
    (e: React.DragEvent<HTMLDivElement>) => {
      setLinkDragPreview(null);
      // Let websites inside <browser> frames handle dropped files and content natively
      if (isInsideBrowserSurface(e.target)) return;
      const targetEl = e.target as HTMLElement | null;
      const rect = viewportRef.current?.getBoundingClientRect();
      if (!rect) return;
      const cam = cameraRef.current;
      const worldX = (e.clientX - rect.left - cam.x) / cam.zoom;
      const worldY = (e.clientY - rect.top - cam.y) / cam.zoom;

      // 0. Bookmark dragged out of the right bookmark bar onto the canvas
      const draggedBm = draggingBookmarkRef.current;
      if (draggedBm?.url) {
        draggingBookmarkRef.current = null;
        e.preventDefault();
        e.stopPropagation();
        createFrameRef.current(draggedBm.url, undefined, {
          zoomFit: false,
          animateZoom: false,
          at: { x: worldX, y: worldY },
        });
        return;
      }

      // 1. Local image files dropped from Windows File Explorer / Linux File Manager
      const files = Array.from(e.dataTransfer?.files || []);
      const imageFiles = files.filter(
        (f) =>
          f.type.startsWith('image/') ||
          /\.(png|jpe?g|gif|webp|bmp|svg|avif|ico)$/i.test(f.name)
      );
      if (imageFiles.length > 0) {
        e.preventDefault();
        e.stopPropagation();
        imageFiles.forEach((file, idx) => {
          const reader = new FileReader();
          reader.onload = () => {
            if (typeof reader.result === 'string') {
              createImageFrame(
                reader.result,
                file.name,
                worldX + idx * 44,
                worldY + idx * 44
              );
            }
          };
          reader.readAsDataURL(file);
        });
        return;
      }

      // 2. Picture dragged out of a web frame onto the canvas
      const draggedWebImg = consumeDraggedWebImage();
      let imageUrl = draggedWebImg?.imageUrl || '';
      let imageAlt = draggedWebImg?.alt || '';
      const sourceParentId = draggedWebImg?.parentId;

      if (!imageUrl) {
        const html = e.dataTransfer?.getData('text/html') || '';
        const imgMatch = html.match(/<img[^>]+src=["']([^"']+)["']/i);
        if (imgMatch?.[1]) {
          imageUrl = imgMatch[1];
        } else {
          const uri = (
            e.dataTransfer?.getData('text/uri-list') ||
            e.dataTransfer?.getData('text/plain') ||
            ''
          ).trim();
          if (
            /^(https?:|data:image\/)/i.test(uri) &&
            (/\.(png|jpe?g|gif|webp|bmp|svg|avif)(\?|$)/i.test(uri) ||
              uri.startsWith('data:image/'))
          ) {
            imageUrl = uri;
          }
        }
      }

      if (imageUrl) {
        // Ignore if dropped directly back onto the same source frame
        const droppedOnFrameId = (
          targetEl?.closest?.('[data-node-id]') as HTMLElement | null
        )?.dataset?.nodeId;
        if (sourceParentId && droppedOnFrameId === sourceParentId) {
          return;
        }
        e.preventDefault();
        e.stopPropagation();
        createImageFrame(
          imageUrl,
          imageAlt || 'Image',
          worldX,
          worldY,
          sourceParentId
        );
        return;
      }

      // 3. Hyperlink dragged out of a web frame onto the canvas
      const draggedLink = consumeDraggedWebLink();
      if (draggedLink?.url) {
        const droppedOnFrameId = (
          targetEl?.closest?.('[data-node-id]') as HTMLElement | null
        )?.dataset?.nodeId;
        if (draggedLink.parentId && droppedOnFrameId === draggedLink.parentId) {
          return;
        }
        e.preventDefault();
        e.stopPropagation();
        const parent = activeNodesRef.current.find((n) => n.id === draggedLink.parentId);
        createFrameRef.current(draggedLink.url, parent, {
          zoomFit: false,
          animateZoom: false,
          at: { x: worldX, y: worldY },
        });
      }
    },
    [createImageFrame]
  );

  const handleCanvasContextMenu = (e: React.MouseEvent) => {
    if ((e.target as HTMLElement)?.closest?.('.frame-surface')) return;
    e.preventDefault();
    if (e.ctrlKey) return;
    if (selectedNodeIdsRef.current.length > 1) {
      showSelectionContextMenu(selectedNodeIdsRef.current, e.clientX, e.clientY);
      return;
    }
    const now = Date.now();
    if (now - lastBgRightClickRef.current <= 360) {
      lastBgRightClickRef.current = 0;
      handleFitView();
    } else {
      lastBgRightClickRef.current = now;
    }
  };

  const wheelModalBlockingRef = useRef(false);
  wheelModalBlockingRef.current =
    workspaceMenuOpen ||
    paletteOpen ||
    bookmarksOpen ||
    Boolean(bookmarkPromptNode) ||
    passwordsOpen ||
    downloadsOpen ||
    extensionsOpen ||
    settingsOpen ||
    updateModalOpen ||
    Boolean(activeExtPopup) ||
    carouselOpen ||
    canvasSwitcherOpen;
  const isInFocusModeRef = useRef(false);
  isInFocusModeRef.current = isInFocusMode;

  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (wheelModalBlockingRef.current) {
        return;
      }
      const targetEl = e.target as HTMLElement | null;
      const overSurface = Boolean(targetEl?.closest?.('.frame-surface'));
      const overFrameEl = targetEl?.closest?.('[data-node-id]') as HTMLElement | null;
      const overFrameId = overFrameEl?.dataset?.nodeId || null;

      // Ctrl+Scroll (or touchpad pinch) inside any frame adjusts normal browser page scaling zoom
      if (e.ctrlKey && overSurface && overFrameId) {
        e.preventDefault();
        const isFinePinch = e.deltaMode === 0 && Math.abs(e.deltaY) < 40;
        const delta = isFinePinch
          ? Math.max(-0.1, Math.min(0.1, -e.deltaY * 0.008))
          : e.deltaY < 0
          ? 0.1
          : -0.1;
        const nextZoom = adjustFramePageZoom(overFrameId, delta);
        if (nextZoom !== null) {
          showFrameZoomHud(overFrameId, nextZoom);
        }
        return;
      }

      // Normal scroll inside any live frame scrolls the webpage only, never canvas zoom
      // (Hold Shift or middle mouse button while scrolling to force canvas zoom; paused frames also allow wheel zoom)
      const mmbHeld = (e.buttons & 4) !== 0;
      const overPausedFrame = Boolean(
        targetEl?.closest?.('.canvas-frame.paused-frame, .canvas-frame.canvas-composited')
      );
      if (overSurface && !overPausedFrame && !e.shiftKey && !mmbHeld) {
        return;
      }

      e.preventDefault();

      if (isInFocusModeRef.current) return;

      const rect = el.getBoundingClientRect();
      const px = e.clientX - rect.left;
      const py = e.clientY - rect.top;
      canvasZoomAtPointRef.current(px, py, e.deltaY, e.deltaMode);
    };
    const zoomCanvasAtPoint = (px: number, py: number, deltaY: number, deltaMode: number) => {
      if (isInFocusModeRef.current) return;
      const rawDeltaY =
        deltaMode === 1 ? deltaY * 14 : deltaMode === 2 ? deltaY * 180 : deltaY;
      const factor = Math.exp(-rawDeltaY * 0.0014);

      const anim = wheelZoomAnimRef.current;
      const baseZoom = anim.rafId !== null ? anim.targetZoom : cameraRef.current.zoom;
      anim.targetZoom = clampZoom(baseZoom * factor);
      anim.px = px;
      anim.py = py;

      if (navSettleTimerRef.current !== null) {
        window.clearTimeout(navSettleTimerRef.current);
        navSettleTimerRef.current = null;
      }

      if (anim.rafId === null) {
        anim.lastTime = performance.now();
        const step = (now: number) => {
          const dt = Math.min(0.05, Math.max(0.004, (now - anim.lastTime) / 1000));
          anim.lastTime = now;
          const cur = cameraRef.current;
          const diff = anim.targetZoom - cur.zoom;
          if (Math.abs(diff) < 0.0008) {
            const finalZoom = anim.targetZoom;
            const ratio = finalZoom / cur.zoom;
            applyCameraDirect({
              zoom: finalZoom,
              x: anim.px - (anim.px - cur.x) * ratio,
              y: anim.py - (anim.py - cur.y) * ratio,
            });
            anim.rafId = null;
            scheduleCameraCommit(220);
            return;
          }
          const alpha = 1 - Math.exp(-dt * 16);
          const nextZoom = clampZoom(cur.zoom + diff * alpha);
          const ratio = nextZoom / cur.zoom;
          applyCameraDirect({
            zoom: nextZoom,
            x: anim.px - (anim.px - cur.x) * ratio,
            y: anim.py - (anim.py - cur.y) * ratio,
          });
          anim.rafId = window.requestAnimationFrame(step);
        };
        anim.rafId = window.requestAnimationFrame(step);
      }
    };
    canvasZoomAtPointRef.current = zoomCanvasAtPoint;
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => {
      el.removeEventListener('wheel', onWheel);
      cancelWheelZoomAnim();
    };
  }, [
    applyCameraDirect,
    scheduleCameraCommit,
    cancelWheelZoomAnim,
    showFrameZoomHud,
  ]);

  // Live autocomplete search suggestions for the Command Palette
  useEffect(() => {
    if (!paletteOpen) {
      setPaletteSuggestions([]);
      setPaletteActiveIdx(-1);
      return;
    }
    const q = paletteQuery.trim();
    if (!q) {
      const recentHistory = [...history]
        .sort((a, b) => (b.visitedAt || 0) - (a.visitedAt || 0))
        .slice(0, 6)
        .map((h) => ({
          label: h.title || getDisplayHost(h.url),
          value: h.url,
          sub: getDisplayHost(h.url),
          kind: 'site' as const,
          favicon: getFallbackFavicon(h.url),
          badge: 'History',
        }));
      setPaletteSuggestions(recentHistory);
      setPaletteActiveIdx(-1);
      return;
    }

    const qLower = q.toLowerCase();
    const localMatches: Array<{
      label: string;
      value: string;
      sub?: string;
      kind: 'frame' | 'search' | 'site';
      nodeId?: string;
      workspaceId?: string;
      favicon?: string;
      badge?: string;
    }> = [];
    const seenUrls = new Set<string>();
    const seenNodeIds = new Set<string>();

    // 1. Already open frames (active canvas first, then other canvases)
    const orderedWorkspaces = [
      ...state.workspaces.filter((w) => w.id === activeWorkspace.id),
      ...state.workspaces.filter((w) => w.id !== activeWorkspace.id),
    ];
    let frameMatchesCount = 0;
    for (const ws of orderedWorkspaces) {
      for (const n of ws.nodes) {
        if (n.kind === 'image') continue;
        const title = (n.title || '').trim();
        const host = getDisplayHost(n.url);
        if (
          title.toLowerCase().includes(qLower) ||
          n.url.toLowerCase().includes(qLower) ||
          host.toLowerCase().includes(qLower)
        ) {
          if (!seenNodeIds.has(n.id)) {
            seenNodeIds.add(n.id);
            seenUrls.add(n.url);
            localMatches.push({
              label: title || host,
              value: n.url,
              sub: host,
              kind: 'frame',
              nodeId: n.id,
              workspaceId: ws.id,
              favicon: n.favicon || getFallbackFavicon(n.url),
              badge: ws.id === activeWorkspace.id ? 'Open' : `${ws.icon} ${ws.name}`,
            });
            frameMatchesCount++;
          }
          if (frameMatchesCount >= 4) break;
        }
      }
      if (frameMatchesCount >= 4) break;
    }

    // 2. Bookmarks & History
    let bmMatchesCount = 0;
    for (const b of state.bookmarks) {
      if (
        b.title.toLowerCase().includes(qLower) ||
        b.url.toLowerCase().includes(qLower)
      ) {
        if (!seenUrls.has(b.url)) {
          seenUrls.add(b.url);
          localMatches.push({
            label: b.title || getDisplayHost(b.url),
            value: b.url,
            sub: getDisplayHost(b.url),
            kind: 'site',
            favicon: getFallbackFavicon(b.url),
            badge: 'Bookmark',
          });
          bmMatchesCount++;
        }
        if (bmMatchesCount >= 3) break;
      }
    }
    let histMatchesCount = 0;
    for (const h of [...history].sort((a, b) => (b.visitedAt || 0) - (a.visitedAt || 0))) {
      if (
        (h.title || '').toLowerCase().includes(qLower) ||
        (h.url || '').toLowerCase().includes(qLower)
      ) {
        if (!seenUrls.has(h.url)) {
          seenUrls.add(h.url);
          localMatches.push({
            label: h.title || getDisplayHost(h.url),
            value: h.url,
            sub: getDisplayHost(h.url),
            kind: 'site',
            favicon: getFallbackFavicon(h.url),
            badge: 'History',
          });
          histMatchesCount++;
        }
        if (histMatchesCount >= 4) break;
      }
    }

    setPaletteSuggestions(localMatches);
    setPaletteActiveIdx(localMatches[0]?.kind === 'frame' ? 0 : -1);

    let cancelled = false;
    const timer = window.setTimeout(async () => {
      try {
        const res = await fetch(
          `https://suggestqueries.google.com/complete/search?client=firefox&q=${encodeURIComponent(q)}`
        );
        if (!res.ok || cancelled) return;
        const json = (await res.json()) as [string, string[]];
        const remote = Array.isArray(json?.[1]) ? json[1].slice(0, 6) : [];
        if (cancelled) return;
        const merged = [
          ...localMatches,
          ...remote.map((text) => ({
            label: text,
            value: text,
            kind: 'search' as const,
          })),
        ];
        setPaletteSuggestions(merged);
      } catch {
        // Offline or blocked; keep local matches
      }
    }, 110);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [paletteOpen, paletteQuery, state.workspaces, activeWorkspace.id, state.bookmarks, history]);

  // Global Hotkeys (remappable + Ctrl+Tab FocusCarousel)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'F12') {
        e.preventDefault();
        e.stopPropagation();
        toggleFirefoxBrowserConsole();
        return;
      }
      if (settingsOpen) return;
      const target = e.target as HTMLElement | null;
      const isEditable = Boolean(
        target &&
          (target.tagName === 'INPUT' ||
            target.tagName === 'TEXTAREA' ||
            target.isContentEditable)
      );

      if (e.key === 'Escape') {
        if (findState) {
          setFindState(null);
        } else if (updateModalOpen) {
          setUpdateModalOpen(false);
        } else if (frameExtMenu) {
          setFrameExtMenu(null);
        } else if (activeExtPopup) {
          closeExtensionPopup();
          setActiveExtPopup(null);
        } else if (carouselOpen) setCarouselOpen(false);
        else if (canvasSwitcherOpen) setCanvasSwitcherOpen(false);
        else if (paletteOpen) setPaletteOpen(false);
        else if (bookmarksOpen) setBookmarksOpen(false);
        else if (bookmarkPromptNode) setBookmarkPromptNode(null);
        else if (passwordsOpen) setPasswordsOpen(false);
        else if (downloadsOpen) setDownloadsOpen(false);
        else if (extensionsOpen) setExtensionsOpen(false);
        else if (syncOpen) setSyncOpen(false);
        else if (workspaceMenuOpen) setWorkspaceMenuOpen(false);
        else if (isInFocusMode) setFocusedNodeIds([]);
        return;
      }

      // Ctrl+Tab opens FocusCarousel in Focus / Split mode, or CanvasSwitcher in Canvas view
      if ((e.ctrlKey || e.metaKey) && e.key === 'Tab') {
        e.preventDefault();
        if (isInFocusMode) {
          if (activeWorkspace.nodes.some((n) => n.kind !== 'image')) {
            if (carouselOpen) setCarouselOpen(false);
            else void openCarouselWithFreshPreviews();
          }
        } else {
          setCanvasSwitcherOpen((v) => !v);
        }
        return;
      }

      // Ctrl+F toggles in-frame Find bar for the currently selected / focused frame
      if (
        (e.ctrlKey || e.metaKey) &&
        !e.shiftKey &&
        !e.altKey &&
        e.key.toLowerCase() === 'f'
      ) {
        const targetId = isInFocusMode
          ? selectedNodeId || focusedNodeIds[0] || activeWorkspace.nodes[0]?.id
          : zoomedNodeId || selectedNodeId || hoveredNodeIdRef.current || activeWorkspace.nodes[0]?.id;
        if (targetId) {
          e.preventDefault();
          e.stopPropagation();
          setFindState((prev) =>
            prev && prev.nodeId === targetId ? null : { nodeId: targetId, query: '' }
          );
          return;
        }
      }

      // Hold ` (backtick, without Ctrl/Alt/Shift/Meta) as the Music Widget modifier key.
      // Tab is never intercepted so native Tab / Shift+Tab focus navigation works 100%.
      if (
        (e.key === '`' || e.code === 'Backquote') &&
        !e.ctrlKey &&
        !e.altKey &&
        !e.metaKey &&
        !e.shiftKey &&
        !isEditable &&
        !carouselOpen &&
        !canvasSwitcherOpen &&
        !settingsOpen &&
        !paletteOpen &&
        !bookmarksOpen &&
        !downloadsOpen &&
        !passwordsOpen &&
        !extensionsOpen
      ) {
        backtickHeldRef.current = true;
        e.preventDefault();
        e.stopPropagation();
        return;
      }

      // Secondary standard Redo combo: Ctrl+Shift+Z (when not typing in an input)
      if (
        !isEditable &&
        (e.ctrlKey || e.metaKey) &&
        e.shiftKey &&
        !e.altKey &&
        e.key.toLowerCase() === 'z' &&
        state.hotkeys['toggle-frame-zoom']?.toLowerCase() !== 'ctrl+shift+z'
      ) {
        e.preventDefault();
        e.stopPropagation();
        handleRedo();
        return;
      }

      const action = matchHotkeyEvent(e, state.hotkeys, isEditable, backtickHeldRef.current);
      if (!action) return;

      // Never hijack native text undo/redo inside inputs/textareas
      if (isEditable && (action === 'undo' || action === 'redo')) return;

      e.preventDefault();
      e.stopPropagation();

      if (action === 'command-palette') {
        setPaletteQuery('');
        setPaletteOpen((v) => !v);
      } else if (action === 'undo') {
        handleUndo();
      } else if (action === 'redo') {
        handleRedo();
      } else if (action === 'toggle-frame-zoom') {
        handleToggleZoomAtCursor(true);
      } else if (action === 'bookmarks-vault') {
        setBookmarksOpen((v) => !v);
      } else if (action === 'fit-view') {
        setFocusedNodeIds([]);
        handleFitView();
      } else if (action === 'reset-zoom') {
        const targetZoomFrame = hoveredNodeIdRef.current || selectedNodeId;
        if (isInFocusMode) {
          setGlobalPageZoom(1);
          setState((prev) => ({ ...prev, globalPageZoom: 1 }));
          if (targetZoomFrame) showFrameZoomHud(targetZoomFrame, 1.0);
        } else {
          if (targetZoomFrame && framePageZoomHud[targetZoomFrame]) {
            handleResetFramePageZoom(targetZoomFrame);
          }
          updateCamera((c) => ({ ...c, zoom: 1 }));
        }
      } else if (action === 'frame-back' && !isEditable) {
        const targetId = zoomedNodeId || hoveredNodeIdRef.current || selectedNodeId;
        if (targetId) void frameAction(targetId, 'back');
      } else if (action === 'frame-forward' && !isEditable) {
        const targetId = zoomedNodeId || hoveredNodeIdRef.current || selectedNodeId;
        if (targetId) void frameAction(targetId, 'forward');
      } else if (action === 'music-play-pause') {
        musicWidgetRef.current?.togglePlay();
      } else if (action === 'music-prev') {
        musicWidgetRef.current?.prevTrack();
      } else if (action === 'music-next') {
        musicWidgetRef.current?.nextTrack();
      } else if (action === 'music-vol-up') {
        musicWidgetRef.current?.adjustVolume(0.08);
      } else if (action === 'music-vol-down') {
        musicWidgetRef.current?.adjustVolume(-0.08);
      } else if (action === 'music-mute') {
        musicWidgetRef.current?.toggleMute();
      } else if (action === 'music-drawer') {
        musicWidgetRef.current?.toggleDrawer();
      } else if (action === 'music-pill') {
        musicWidgetRef.current?.togglePill();
      } else if (action === 'toggle-focus') {
        if (isInFocusMode) {
          setFocusedNodeIds([]);
        } else {
          const targetId =
            zoomedNodeId ||
            selectedNodeId ||
            hoveredNodeIdRef.current ||
            activeWorkspace.nodes[0]?.id;
          if (targetId) enterFocusForNode(targetId);
        }
      } else if (
        action === 'nav-left' ||
        action === 'nav-right' ||
        action === 'nav-up' ||
        action === 'nav-down'
      ) {
        const current =
          activeWorkspace.nodes.find((n) => n.id === (zoomedNodeId || selectedNodeId)) ||
          activeWorkspace.nodes[0];
        if (!current) return;
        const dir = action.replace('nav-', '') as 'left' | 'right' | 'up' | 'down';
        const next = findNearestNodeInDirection(current, activeWorkspace.nodes, dir);
        if (next) {
          handleSelectNode(next.id);
          setZoomedNodeId(next.id);
          const rect = viewportRef.current?.getBoundingClientRect();
          if (rect) {
            updateCamera(() => computeZoomFitNodeCamera(next, rect.width, rect.height));
          }
          focusFrameWebview(next.id);
        }
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      if (e.key === '`' || e.code === 'Backquote') {
        backtickHeldRef.current = false;
      }
    };
    const onBlur = () => {
      backtickHeldRef.current = false;
    };
    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('keyup', onKeyUp, true);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('keyup', onKeyUp, true);
      window.removeEventListener('blur', onBlur);
    };
  }, [
    settingsOpen,
    updateModalOpen,
    activeExtPopup,
    carouselOpen,
    canvasSwitcherOpen,
    paletteOpen,
    bookmarksOpen,
    bookmarkPromptNode,
    passwordsOpen,
    downloadsOpen,
    extensionsOpen,
    frameExtMenu,
    workspaceMenuOpen,
    isInFocusMode,
    selectedNodeId,
    zoomedNodeId,
    activeWorkspace.nodes,
    state.hotkeys,
    handleFitView,
    handleSelectNode,
    handleToggleZoomAtCursor,
    handleResetFramePageZoom,
    handleUndo,
    handleRedo,
    enterFocusForNode,
    openCarouselWithFreshPreviews,
    showFrameZoomHud,
    framePageZoomHud,
    updateCamera,
  ]);

  // Bookmark & Vault helpers
  const saveBookmark = (payload: {
    title: string;
    url: string;
    folder: string;
    favicon?: string;
  }) => {
    pushUndo('Save bookmark');
    setState((prev) => {
      const folders = prev.bookmarkFolders.includes(payload.folder)
        ? prev.bookmarkFolders
        : [...prev.bookmarkFolders, payload.folder];
      const existing = prev.bookmarks.find((b) => b.url === payload.url);
      const bookmarks = existing
        ? prev.bookmarks.map((b) => (b.id === existing.id ? { ...b, ...payload } : b))
        : [
            ...prev.bookmarks,
            { id: `bm-${Date.now()}`, ...payload, createdAt: Date.now() },
          ];
      return { ...prev, bookmarkFolders: folders, bookmarks };
    });
  };

  const addCredential = (cred: { url: string; username: string; password: string }) => {
    const host = getDisplayHost(cred.url);
    const existingIdx = credentials.findIndex(
      (c) =>
        c.host.toLowerCase() === host.toLowerCase() &&
        c.username.toLowerCase() === cred.username.toLowerCase()
    );
    const next: SavedCredential[] =
      existingIdx >= 0
        ? credentials.map((c, idx) =>
            idx === existingIdx
              ? { ...c, url: cred.url, password: cred.password, updatedAt: Date.now() }
              : c
          )
        : [
            ...credentials,
            {
              id: `cred-${Date.now()}`,
              name: host,
              url: cred.url,
              host,
              username: cred.username,
              password: cred.password,
              createdAt: Date.now(),
              updatedAt: Date.now(),
            },
          ];
    setCredentials(next);
    void saveVaultFile(JSON.stringify(next));
  };

  const bulkImportCredentials = (
    items: Array<{ name?: string; url: string; username: string; password: string }>
  ) => {
    const existingKeys = new Set(
      credentials.map((c) => `${c.host}|${c.username}|${c.password}`)
    );
    const additions: SavedCredential[] = [];
    for (const it of items) {
      const host = getDisplayHost(it.url);
      const key = `${host}|${it.username}|${it.password}`;
      if (existingKeys.has(key)) continue;
      existingKeys.add(key);
      additions.push({
        id: `cred-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        name: it.name || host,
        url: it.url,
        host,
        username: it.username,
        password: it.password,
        createdAt: Date.now(),
        updatedAt: Date.now(),
      });
    }
    if (additions.length > 0) {
      const next = [...credentials, ...additions];
      setCredentials(next);
      void saveVaultFile(JSON.stringify(next));
    }
  };

  const deleteCredential = (id: string) => {
    const next = credentials.filter((c) => c.id !== id);
    setCredentials(next);
    void saveVaultFile(JSON.stringify(next));
  };

  const { background } = state;
  const dotSize = Math.max(14, 28 * activeWorkspace.camera.zoom);
  const dotOffsetX = ((activeWorkspace.camera.x % dotSize) + dotSize) % dotSize;
  const dotOffsetY = ((activeWorkspace.camera.y % dotSize) + dotSize) % dotSize;

  return (
    <div
      className={`flownet-root ${isWindows ? '' : 'no-titlebar'} ${
        resizingSplitIdx !== null ? 'is-split-resizing' : ''
      }`}
      style={
        {
          '--flownet-accent': theme.accent,
          '--flownet-accent-soft': theme.accentSoft,
          '--flownet-split-outline': (() => {
            const raw = theme.accent.trim().replace('#', '');
            const full =
              raw.length === 3
                ? raw[0] + raw[0] + raw[1] + raw[1] + raw[2] + raw[2]
                : raw.length === 6
                ? raw
                : '';
            if (!full) return '#f59e0b';
            const r = 255 - parseInt(full.slice(0, 2), 16);
            const g = 255 - parseInt(full.slice(2, 4), 16);
            const b = 255 - parseInt(full.slice(4, 6), 16);
            if (Number.isNaN(r) || Number.isNaN(g) || Number.isNaN(b)) return '#f59e0b';
            return `#${r.toString(16).padStart(2, '0')}${g.toString(16).padStart(2, '0')}${b.toString(16).padStart(2, '0')}`;
          })(),
          '--frame-inv-zoom': String(1 / Math.max(0.05, activeWorkspace.camera.zoom)),
        } as React.CSSProperties
      }
    >
      {/* Layer 1: Base / Image + Blur (transparent when Glass / Mica mode is active) */}
      <div
        className="bg-base-layer"
        style={{
          backgroundColor: background.mode === 'mica' ? 'transparent' : theme.bg,
          backgroundImage:
            background.mode === 'mica'
              ? 'none'
              : background.mode === 'image' && background.imageUrl
              ? `url("${background.imageUrl}")`
              : theme.glow,
          backgroundSize: background.mode === 'image' ? 'cover' : 'auto',
          backgroundPosition: 'center',
          filter:
            background.mode === 'image' && background.blurPx > 0
              ? `blur(${background.blurPx}px)`
              : 'none',
          transform:
            background.mode === 'image' && background.blurPx > 0 ? 'scale(1.04)' : 'none',
        }}
      />
      {/* Layer 2: HSL Color Overlay */}
      <div
        className="bg-overlay-layer"
        style={{
          backgroundColor: `hsla(${background.overlayHue}, ${background.overlaySaturation}%, ${background.overlayLightness}%, ${background.overlayAlpha})`,
        }}
      />
      {/* Layer 3: Dot Grid Overlay */}
      {background.showDotGrid && (
        <div
          className="bg-dot-grid-layer"
          style={{
            backgroundImage: `radial-gradient(${theme.dot} 1.35px, transparent 1.35px)`,
            backgroundSize: `${dotSize}px ${dotSize}px`,
            backgroundPosition: `${dotOffsetX}px ${dotOffsetY}px`,
          }}
        />
      )}

      {/* Infinite Canvas */}
      <div
        ref={viewportRef}
        className={`canvas-viewport ${isPanning ? 'panning' : ''} ${
          selectionBox ? 'box-selecting' : ''
        }`}
        onPointerDown={handleCanvasPointerDown}
        onContextMenu={handleCanvasContextMenu}
        onDragOver={handleCanvasDragOver}
        onDragLeave={handleCanvasDragLeave}
        onDrop={handleCanvasDrop}
      >
        {(() => {
          const activeFocusMode = isInFocusMode;
          const activeDomFs = Boolean(domFullscreenNodeId);
          const isSingleFrameZoom =
            Boolean(zoomedNodeId) && !activeFocusMode && !activeDomFs;
          const overviewZoom =
            !activeFocusMode && !activeDomFs && activeWorkspace.camera.zoom < 0.45;
          const useOverviewComposite = overviewZoom || isSingleFrameZoom;
          const selSet = new Set<string>(selectedNodeIds);
          if (selectedNodeId) selSet.add(selectedNodeId);
          const splitGroups = getWorkspaceSplitGroups(activeWorkspace);
          const splitGroupNumberMap = getSplitGroupNumberMap(splitGroups);
          const inSplitSet = new Set<string>(splitGroupNumberMap.keys());

          const isMultiSelectIdle =
            Boolean(selectionBox) || (selectedNodeIds.length > 1 && !draggingNodeId);

          let compositedSet: Set<string>;
          if (glideFrozenCompositedIds !== null && !activeFocusMode && !activeDomFs) {
            compositedSet = glideFrozenCompositedIds;
          } else {
            compositedSet = new Set<string>();
            if (useOverviewComposite) {
              for (const n of activeWorkspace.nodes) {
                const isSel = selSet.has(n.id);
                const keepCompositedDespiteSel = isMultiSelectIdle && overviewZoom;
                const isZoomTarget = zoomedNodeId === n.id;
                const isAud = Boolean(audibleMap[n.id]);
                const isWarm = Boolean(warmingNodeIds[n.id]);
                if (n.kind === 'image') {
                  if (
                    (!isSel || keepCompositedDespiteSel) &&
                    !isZoomTarget &&
                    draggingNodeId !== n.id
                  ) {
                    compositedSet.add(n.id);
                  }
                } else if (
                  Boolean(getFrameBitmap(n.id)) &&
                  !n.keepAlive &&
                  !isWarm &&
                  !isAud &&
                  (!isSel || keepCompositedDespiteSel) &&
                  !isZoomTarget &&
                  draggingNodeId !== n.id
                ) {
                  compositedSet.add(n.id);
                }
              }
            }
          }
          latestCompositedSetRef.current = compositedSet;
          const drawArrowsOnCanvas =
            overviewZoom && compositedSet.size > 0 && !draggingNodeId;
          const overviewCam = isDirectCameraActiveRef.current
            ? cameraRef.current
            : activeWorkspace.camera;

          return (
            <>
              <CanvasOverviewLayer
                ref={overviewLayerRef}
                nodes={activeWorkspace.nodes}
                edges={activeWorkspace.edges}
                camera={overviewCam}
                compositedIds={compositedSet}
                selectedIds={selSet}
                inSplitIds={inSplitSet}
                splitGroupNumbers={splitGroupNumberMap}
                hoveredNodeId={dockHoveredNodeId}
                ancestorEdgeIds={lineage.ancestorEdgeIds}
                descendantEdgeIds={lineage.descendantEdgeIds}
                hasFocusedNode={Boolean(selectedNodeId)}
                drawArrows={drawArrowsOnCanvas}
                accentColor={theme.accent}
                splitOutlineColor={(() => {
                  const raw = theme.accent.trim().replace('#', '');
                  const full =
                    raw.length === 3
                      ? raw[0] + raw[0] + raw[1] + raw[1] + raw[2] + raw[2]
                      : raw.length === 6
                      ? raw
                      : '';
                  if (!full) return '#f59e0b';
                  const r = 255 - parseInt(full.slice(0, 2), 16);
                  const g = 255 - parseInt(full.slice(2, 4), 16);
                  const b = 255 - parseInt(full.slice(4, 6), 16);
                  if (Number.isNaN(r) || Number.isNaN(g) || Number.isNaN(b)) return '#f59e0b';
                  return `#${r.toString(16).padStart(2, '0')}${g.toString(16).padStart(2, '0')}${b.toString(16).padStart(2, '0')}`;
                })()}
                isWorkspacePrivate={Boolean(activeWorkspace.isPrivate)}
                snapshotVersion={snapshotVersion}
              />
              {state.workspaces
                .filter(
                  (ws) =>
                    mountedWorkspaceIds.includes(ws.id) ||
                    (hydrated && ws.id === activeWorkspace.id)
                )
                .map((ws) => {
                  const isWsActive = ws.id === activeWorkspace.id;
                  const wsFocusMode = isWsActive && isInFocusMode;
                  const wsDomFullscreen = isWsActive && Boolean(domFullscreenNodeId);
                  const vpW = viewportRef.current?.clientWidth || window.innerWidth;
                  const vpH = viewportRef.current?.clientHeight || window.innerHeight;
                  const safeZoom = Math.max(0.1, ws.camera.zoom);
                  const cullMargin = 120 / safeZoom;
                  const viewLeft = -ws.camera.x / safeZoom - cullMargin;
                  const viewTop = -ws.camera.y / safeZoom - cullMargin;
                  const viewRight = (vpW - ws.camera.x) / safeZoom + cullMargin;
                  const viewBottom = (vpH - ws.camera.y) / safeZoom + cullMargin;
                  const pauseZoomedOut =
                    isWsActive &&
                    !wsFocusMode &&
                    !wsDomFullscreen &&
                    ws.camera.zoom < 0.45;
                  const isWsSingleFrameZoom =
                    isWsActive &&
                    !wsFocusMode &&
                    !wsDomFullscreen &&
                    Boolean(zoomedNodeId);

                  const renderCam =
                    isWsActive && isDirectCameraActiveRef.current ? cameraRef.current : ws.camera;

                  return (
                    <div
                      key={ws.id}
                      ref={isWsActive ? activeWorldRef : undefined}
                      className={`canvas-world ${isWsActive ? 'workspace-active' : 'workspace-inactive'}`}
                      aria-hidden={!isWsActive}
                      style={
                        wsFocusMode || wsDomFullscreen
                          ? { transform: 'none' }
                          : {
                              transform: `translate3d(${renderCam.x}px, ${renderCam.y}px, 0) scale(${renderCam.zoom})`,
                            }
                      }
                    >
                      {isWsActive && !isInFocusMode && !wsDomFullscreen && !drawArrowsOnCanvas && (
                        <ProvenanceArrows
                          nodes={ws.nodes}
                          edges={ws.edges}
                          ancestorEdgeIds={lineage.ancestorEdgeIds}
                          descendantEdgeIds={lineage.descendantEdgeIds}
                          hasFocusedNode={Boolean(selectedNodeId)}
                          accentColor={theme.accent}
                        />
                      )}
                      {isWsActive && !wsFocusMode && !wsDomFullscreen && (
                        <>
                          <div
                            ref={snapGuideXRef}
                            className="canvas-snap-guide"
                            style={{ display: 'none' }}
                            aria-hidden="true"
                          />
                          <div
                            ref={snapGuideYRef}
                            className="canvas-snap-guide"
                            style={{ display: 'none' }}
                            aria-hidden="true"
                          />
                        </>
                      )}

                      {ws.nodes.map((node) => {
                        const splitIdx = isWsActive ? focusedNodeIds.indexOf(node.id) : -1;
                        const isNodeDomFs = wsDomFullscreen && domFullscreenNodeId === node.id;
                        const hiddenByFocus =
                          (wsDomFullscreen && !isNodeDomFs) ||
                          (!wsDomFullscreen && wsFocusMode && splitIdx === -1);
                        const isNodeAudible = Boolean(audibleMap[node.id]);
                        const isNodeSelected =
                          isWsActive &&
                          (selectedNodeId === node.id || selectedNodeIds.includes(node.id));
                        const isNodeZoomTarget = isWsActive && zoomedNodeId === node.id;
                        const isNodeWarming = Boolean(warmingNodeIds[node.id]);
                        const snapshot = thumbnails[node.id];
                        const hasBitmap = Boolean(getFrameBitmap(node.id));
                        const hasSnapshot = hasBitmap || Boolean(snapshot);
                        const isInViewport =
                          wsFocusMode ||
                          wsDomFullscreen ||
                          (node.x + node.width >= viewLeft &&
                            node.x <= viewRight &&
                            node.y + node.height >= viewTop &&
                            node.y - 60 <= viewBottom);

                        // Freeze wake/pause transitions during camera glides; outside glides, never wake
                        // on passive hover and only wake the target frame when zoomed into a single frame.
                        const shouldPause =
                          isWsActive &&
                          !hiddenByFocus &&
                          node.kind !== 'image' &&
                          (glideFrozenCompositedIds !== null
                            ? glideFrozenCompositedIds.has(node.id)
                            : hasSnapshot &&
                              !node.keepAlive &&
                              !isNodeWarming &&
                              !isNodeAudible &&
                              (!isNodeSelected || (isMultiSelectIdle && pauseZoomedOut)) &&
                              !isNodeZoomTarget &&
                              (pauseZoomedOut || isWsSingleFrameZoom || !isInViewport));
                        const isBgWarming = isWsActive && Boolean(bgWarmingActiveIds[node.id]);
                        const frameIsActive =
                          (isWsActive && !hiddenByFocus && !shouldPause) || isBgWarming;
                        const isCanvasComposited = isWsActive && compositedSet.has(node.id);
                        const isBookmarked = state.bookmarks.some((b) => b.url === node.url);

                        return (
                          <CanvasFrame
                            key={node.id}
                            node={node}
                            preview={undefined}
                            snapshot={isWsActive ? snapshot : undefined}
                            hasBitmap={isWsActive && hasBitmap}
                            zoom={ws.camera.zoom}
                            isActive={frameIsActive}
                            isPaused={shouldPause && !isBgWarming}
                            canvasComposited={isCanvasComposited}
                            isBgWarming={isBgWarming}
                            isFrameReady={Boolean(frameReadyIds[node.id])}
                            deferMount={shouldPause && !bgBootedIds[node.id]}
                            isHidden={hiddenByFocus}
                            isSelected={isNodeSelected}
                            isDockHovered={isWsActive && dockHoveredNodeId === node.id}
                            isZoomFocused={isNodeZoomTarget}
                            isInSavedSplit={isWsActive && inSplitSet.has(node.id)}
                            splitGroupNumber={isWsActive ? (splitGroupNumberMap.get(node.id) ?? null) : null}
                      isInLineage={isWsActive && lineage.lineageNodeIds.has(node.id)}
                      hasSelection={isWsActive && Boolean(selectedNodeId)}
                      isAudible={Boolean(audibleMap[node.id])}
                      isBookmarked={isBookmarked}
                      isMenuOpen={
                        isWsActive && Boolean(frameExtMenu && frameExtMenu.nodeId === node.id)
                      }
                      splitSlot={
                        splitIdx !== -1
                          ? {
                              index: splitIdx,
                              count: focusedNodeIds.length,
                              leftFrac: effectiveSplitWeights
                                .slice(0, splitIdx)
                                .reduce((a, b) => a + b, 0),
                              widthFrac:
                                effectiveSplitWeights[splitIdx] ??
                                1 / Math.max(1, focusedNodeIds.length),
                            }
                          : null
                      }
                      isDomFullscreen={isNodeDomFs}
                      isPrivate={Boolean(ws.isPrivate || node.isPrivate)}
                      pageZoomHud={isWsActive ? framePageZoomHud[node.id] || null : null}
                      isFindOpen={isWsActive && findState?.nodeId === node.id}
                      findQuery={findState?.nodeId === node.id ? findState.query : ''}
                      onFindChange={(fid, q) => {
                        setFindState((prev) => (prev ? { ...prev, nodeId: fid, query: q } : { nodeId: fid, query: q }));
                        if (q) findInFrame(fid, q, false);
                      }}
                      onFindStep={(fid, q, backwards) => {
                        if (q) findInFrame(fid, q, backwards);
                      }}
                      onFindClose={() => setFindState(null)}
                      onResetPageZoom={handleResetFramePageZoom}
                      onToggleKeepAlive={(id) => {
                        pushUndo('Toggle keep frame alive');
                        setState((prev) => ({
                          ...prev,
                          workspaces: prev.workspaces.map((w) => ({
                            ...w,
                            nodes: w.nodes.map((n) =>
                              n.id === id ? { ...n, keepAlive: !n.keepAlive } : n
                            ),
                          })),
                        }));
                      }}
                      onHoverChange={(id, hovered) => {
                        if (hovered) {
                          hoveredNodeIdRef.current = id;
                        } else if (hoveredNodeIdRef.current === id) {
                          hoveredNodeIdRef.current = null;
                        }
                      }}
                      onSelect={handleSelectNode}
                      onSelectSingle={handleSelectSingleNode}
                      isInMultiSelect={
                        isWsActive &&
                        selectedNodeIds.length > 1 &&
                        selectedNodeIds.includes(node.id)
                      }
                      onMove={handleMoveNode}
                      onDragStart={handleFrameDragStart}
                      onDragPointerMove={handleFrameDragPointerMove}
                      onDragEnd={handleFrameDragEnd}
                      onFaviconDragStart={handleFaviconDragStart}
                      onResizeStart={handleResizeStart}
                      onResize={handleResizeNode}
                      onNavigate={(id, raw) => {
                        const url = normalizeUserInputToUrl(
                          raw,
                          state.searchEngine,
                          state.customSearchUrl
                        );
                        void navigateFrame(id, url);
                      }}
                      onAction={(id, act) => void frameAction(id, act)}
                      onToggleFrameMenu={handleToggleFrameExtensionsMenu}
                      pinnedExtensions={pinnedExtensions}
                      onToggleExtensionPopup={handleToggleExtensionPopup}
                      onBookmarkClick={(n) => setBookmarkPromptNode(n)}
                      onBranch={(parent) =>
                        createFrame('https://www.google.com', parent, {
                          zoomFit: true,
                          animateZoom: true,
                        })
                      }
                      onToggleFullscreen={(id) => {
                        if (isInFocusMode) {
                          setFocusedNodeIds([]);
                        } else {
                          enterFocusForNode(id);
                        }
                      }}
                      onRemoveFromSplit={handleRemoveFromSplit}
                      isSplitDragging={splitDrag?.dragId === node.id}
                      onSplitDragChange={(dragId, clientX) => {
                        if (!dragId) {
                          setSplitDrag(null);
                          return;
                        }
                        const count = focusedNodeIds.length;
                        if (count < 2) {
                          setSplitDrag(null);
                          return;
                        }
                        const ratio = Math.max(
                          0,
                          Math.min(0.9999, clientX / Math.max(1, window.innerWidth))
                        );
                        const targetSlot = Math.floor(ratio * count);
                        setSplitDrag((prev) =>
                          prev && prev.dragId === dragId && prev.targetSlot === targetSlot
                            ? prev
                            : { dragId, targetSlot }
                        );
                      }}
                      onSplitReorder={(dragId, clientX) => {
                        setSplitDrag(null);
                        const prev = focusedNodeIdsRef.current;
                        if (prev.length < 2) return;
                        const fromIdx = prev.indexOf(dragId);
                        if (fromIdx === -1) return;
                        const ratio = Math.max(
                          0,
                          Math.min(0.9999, clientX / Math.max(1, window.innerWidth))
                        );
                        const targetIdx = Math.floor(ratio * prev.length);
                        if (targetIdx === fromIdx) return;
                        const next = [...prev];
                        next.splice(fromIdx, 1);
                        next.splice(targetIdx, 0, dragId);
                        focusedNodeIdsRef.current = next;
                        setFocusedNodeIds(next);
                        setSplitWeights((wPrev) => {
                          if (wPrev.length !== prev.length) return wPrev;
                          const nextW = [...wPrev];
                          const [movedW] = nextW.splice(fromIdx, 1);
                          nextW.splice(targetIdx, 0, movedW);
                          return nextW;
                        });
                        updateActiveWorkspace((ws) => upsertSplitGroup(ws, next, dragId));
                      }}
                      onZoomFitToggle={handleZoomFitToggle}
                      onClose={handleCloseNode}
                    />
                  );
                })}
              </div>
            );
          })}
            </>
          );
        })()}

        {isInFocusMode && !domFullscreenNodeId && focusedNodeIds.length >= 2 && (() => {
          const gap = 8;
          const count = focusedNodeIds.length;
          const padAndGaps = 24 + gap * (count - 1);
          const dividers: React.ReactNode[] = [];
          let cumFrac = 0;
          for (let i = 0; i < count - 1; i++) {
            cumFrac += effectiveSplitWeights[i] ?? 1 / count;
            const dividerFrac = cumFrac;
            const leftExpr = `calc(12px + ${dividerFrac} * (100vw - ${padAndGaps}px) + ${i * gap + gap / 2}px)`;
            dividers.push(
              <div
                key={`split-divider-${i}`}
                className={`split-resize-divider ${resizingSplitIdx === i ? 'active' : ''}`}
                style={{ left: leftExpr }}
                title="Drag to resize split panes (double-click to reset)"
                onPointerDown={(e) => {
                  if (e.button !== 0) return;
                  e.preventDefault();
                  e.stopPropagation();
                  const el = e.currentTarget as HTMLElement;
                  const pid = e.pointerId;
                  try {
                    el.setPointerCapture(pid);
                  } catch {
                    // Ignore
                  }
                  const startX = e.clientX;
                  const startWeights = [...effectiveSplitWeights];
                  const usableW = Math.max(200, window.innerWidth - padAndGaps);
                  const pairSum = startWeights[i] + startWeights[i + 1];
                  const minFrac = Math.min(pairSum * 0.4, 180 / usableW);
                  let rafId: number | null = null;
                  let latestX = startX;
                  setResizingSplitIdx(i);
                  document.body.style.cursor = 'col-resize';

                  const flush = () => {
                    rafId = null;
                    const dxFrac = (latestX - startX) / usableW;
                    const nextLeft = Math.max(
                      minFrac,
                      Math.min(pairSum - minFrac, startWeights[i] + dxFrac)
                    );
                    const nextRight = pairSum - nextLeft;
                    const next = [...startWeights];
                    next[i] = nextLeft;
                    next[i + 1] = nextRight;
                    setSplitWeights(next);
                  };

                  const onMove = (ev: PointerEvent) => {
                    latestX = ev.clientX;
                    if (rafId === null) {
                      rafId = window.requestAnimationFrame(flush);
                    }
                  };

                  const onUp = () => {
                    if (rafId !== null) {
                      window.cancelAnimationFrame(rafId);
                      rafId = null;
                      flush();
                    }
                    window.removeEventListener('pointermove', onMove);
                    window.removeEventListener('pointerup', onUp);
                    window.removeEventListener('pointercancel', onUp);
                    try {
                      el.releasePointerCapture(pid);
                    } catch {
                      // Ignore
                    }
                    document.body.style.cursor = '';
                    setResizingSplitIdx(null);
                  };

                  window.addEventListener('pointermove', onMove);
                  window.addEventListener('pointerup', onUp);
                  window.addEventListener('pointercancel', onUp);
                }}
                onDoubleClick={(e) => {
                  e.stopPropagation();
                  setSplitWeights(Array.from({ length: count }, () => 1 / count));
                }}
              />
            );
          }
          return dividers;
        })()}

        {splitDrag && focusedNodeIds.length >= 2 && (() => {
          const fromIdx = focusedNodeIds.indexOf(splitDrag.dragId);
          const targetIdx = splitDrag.targetSlot;
          if (fromIdx === -1 || targetIdx === fromIdx) return null;
          const count = focusedNodeIds.length;
          const edgeIndex = targetIdx > fromIdx ? targetIdx + 1 : targetIdx;
          const pct = (edgeIndex / count) * 100;
          return (
            <div
              className="split-reorder-indicator"
              style={{
                left: `calc(${pct}% - 2px)`,
              }}
            />
          );
        })()}

        {linkDragPreview && (
          <div
            className="link-drag-ghost"
            style={{
              left: linkDragPreview.left,
              top: linkDragPreview.top,
              width: linkDragPreview.width,
              height: linkDragPreview.height,
            }}
          >
            <div className="link-drag-ghost-favicon">
              {linkDragPreview.favicon || getFallbackFavicon(linkDragPreview.url) ? (
                <img
                  src={linkDragPreview.favicon || getFallbackFavicon(linkDragPreview.url)!}
                  alt=""
                />
              ) : (
                <Globe size={22} />
              )}
            </div>
          </div>
        )}

        {selectionBox && (
          <div
            className="canvas-selection-box"
            style={{
              left: selectionBox.x,
              top: selectionBox.y,
              width: selectionBox.width,
              height: selectionBox.height,
            }}
          />
        )}

        {activeWorkspace.nodes.length === 0 && (
          <div className="empty-canvas-card" onPointerDown={(e) => e.stopPropagation()}>
            <div className="empty-emoji">{activeWorkspace.icon}</div>
            <h2>{activeWorkspace.name} is clear</h2>
            <div className="empty-actions">
              <button className="btn-accent" onClick={() => setPaletteOpen(true)}>
                + Open URL or Search ({state.hotkeys['command-palette']})
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Custom Themed Frameless Window Titlebar (Windows only) */}
      {isWindows && (
        <div
          className="app-titlebar"
          onPointerDown={(e) => {
            if (e.button !== 0) return;
            if ((e.target as HTMLElement).closest('button')) return;
            e.stopPropagation();
            if (e.detail === 2) {
              windowToggleMaximize();
            } else {
              windowDrag();
            }
          }}
        >
          <div className="app-titlebar-brand">
            <img
              src="chrome://flownet/content/logo.png"
              alt="Flownet"
              className="app-brand-logo"
              draggable={false}
            />
            <span className="app-brand-name">Flownet</span>
          </div>
          <div className="app-titlebar-controls">
            <button
              className="win-ctrl-btn"
              onClick={() => windowMinimize()}
              title="Minimize"
            >
              <Minus size={14} />
            </button>
            <button
              className="win-ctrl-btn"
              onClick={() => windowToggleMaximize()}
              title={isWindowMaximized ? 'Restore' : 'Maximize'}
            >
              {isWindowMaximized ? <Copy size={12} /> : <Square size={12} />}
            </button>
            <button
              className="win-ctrl-btn close"
              onClick={() => windowClose()}
              title="Close"
            >
              <X size={15} />
            </button>
          </div>
        </div>
      )}

      {/* Top Workspace Switcher Pill (hidden in Focus / Split mode so frame headers stay unobstructed) */}
      {!isInFocusMode && (
        <WorkspacePill
          workspaces={state.workspaces}
          activeWorkspace={activeWorkspace}
          open={workspaceMenuOpen}
          draggingFrame={Boolean(draggingNodeId)}
          hoverDropWorkspaceId={hoverDropWorkspaceId}
          onToggleOpen={setWorkspaceMenuOpen}
          onSelectWorkspace={(id) => {
            setSelectedNodeId(null);
            setZoomedNodeId(null);
            setFocusedNodeIds([]);
            setState((prev) => ({ ...prev, activeWorkspaceId: id }));
          }}
          onCreateWorkspace={(name, icon, wsTheme, isPrivate) => {
            pushUndo(`Create canvas "${name}"`);
            const id = `space-${Date.now()}`;
            setState((prev) => ({
              ...prev,
              activeWorkspaceId: id,
              workspaces: [
                ...prev.workspaces,
                {
                  id,
                  name,
                  icon,
                  theme: wsTheme,
                  isPrivate: isPrivate || undefined,
                  camera: { x: 60, y: 60, zoom: 0.72 },
                  nodes: [],
                  edges: [],
                  bookmarks: [],
                },
              ],
            }));
          }}
          onUpdateWorkspace={(id, patch) => {
            pushUndo('Edit canvas');
            setState((prev) => ({
              ...prev,
              workspaces: prev.workspaces.map((w) =>
                w.id === id ? { ...w, ...patch } : w
              ),
            }));
          }}
          onSendWorkspaceToPhone={(ws) => {
            const sentLive = peerSyncRef.current?.sendCanvasToPhone(ws);
            setExtToast({
              status: 'installed',
              message: sentLive
                ? `Sent canvas "${ws.name}" to Phone!`
                : `Queued canvas "${ws.name}" for Phone (will deliver on reconnect)`,
            });
            if (extToastTimerRef.current) window.clearTimeout(extToastTimerRef.current);
            extToastTimerRef.current = window.setTimeout(() => setExtToast(null), 3500);
          }}
          onDeleteWorkspace={(id) => {
            pushUndo('Delete canvas');
            setState((prev) => {
              if (prev.workspaces.length <= 1) return prev;
              const rem = prev.workspaces.filter((w) => w.id !== id);
              return {
                ...prev,
                activeWorkspaceId:
                  prev.activeWorkspaceId === id ? rem[0].id : prev.activeWorkspaceId,
                workspaces: rem,
              };
            });
          }}
        />
      )}

      {/* Left Floating Favicon Dock with Audio Metering, Hover Preview & Context Menu */}
      {!isInFocusMode && (
        <FaviconDock
          nodes={activeWorkspace.nodes}
          edges={activeWorkspace.edges}
          thumbnails={thumbnails}
          selectedNodeId={selectedNodeId}
          selectedNodeIds={selectedNodeIds}
          audibleMap={audibleMap}
          onHoverNode={(id) => {
            setDockHoveredNodeId(id);
            void refreshThumbnail(id);
          }}
          onHoverEnd={() => setDockHoveredNodeId(null)}
          onFocusNode={(node) => {
            handleSelectNode(node.id);
            const rect = viewportRef.current?.getBoundingClientRect();
            if (rect) {
              animateCameraTo(
                computeZoomFitNodeCamera(node, rect.width, rect.height),
                380
              );
              setZoomedNodeId(node.id);
            }
          }}
          onToggleMute={handleToggleMute}
          onCloseNode={handleCloseNode}
          onNewFrame={() => setPaletteOpen(true)}
          newFrameHotkey={state.hotkeys['command-palette']}
        />
      )}

      {/* Right Floating Canvas-Local Bookmark Bar */}
      {!isInFocusMode && (
        <CanvasBookmarkDock
          workspaceName={activeWorkspace.name}
          bookmarks={activeWorkspace.bookmarks || []}
          selectedWebNode={
            activeWorkspace.nodes.find(
              (n) => n.id === selectedNodeId && n.kind !== 'image'
            ) || null
          }
          draggingFavicon={Boolean(draggingFavicon?.active)}
          isDropOver={hoverBookmarkDock}
          onBookmarkDragStart={(bm) => {
            draggingBookmarkRef.current = bm;
          }}
          onBookmarkDragEnd={() => {
            draggingBookmarkRef.current = null;
            setLinkDragPreview(null);
          }}
          onOpenBookmark={(bm) =>
            createFrame(bm.url, undefined, { zoomFit: true, animateZoom: true })
          }
          onAddBookmarkFromInput={(rawUrl, title) => {
            const url = normalizeUserInputToUrl(
              rawUrl,
              state.searchEngine,
              state.customSearchUrl
            );
            addCanvasBookmark({ url, title });
          }}
          onPinNode={(node) =>
            addCanvasBookmark({
              url: node.url,
              title: node.title,
              favicon: node.favicon,
            })
          }
          onRemoveBookmark={removeCanvasBookmark}
        />
      )}

      {/* Pointer shield & floating ghost while dragging a frame favicon to the right bookmark bar */}
      {draggingFavicon?.active && (
        <>
          <div className="favicon-drag-overlay" />
          <div
            className={`favicon-drag-ghost ${hoverBookmarkDock ? 'over-dock' : ''}`}
            style={{ left: draggingFavicon.x, top: draggingFavicon.y }}
          >
            <span className="favicon-drag-ghost-icon">
              {draggingFavicon.node.favicon || getFallbackFavicon(draggingFavicon.node.url) ? (
                <img
                  src={
                    draggingFavicon.node.favicon || getFallbackFavicon(draggingFavicon.node.url)
                  }
                  alt=""
                />
              ) : (
                <Globe size={15} />
              )}
            </span>
            <span className="favicon-drag-ghost-label">
              {hoverBookmarkDock
                ? `Pin to ${activeWorkspace.name}`
                : draggingFavicon.node.title || getDisplayHost(draggingFavicon.node.url)}
            </span>
          </div>
        </>
      )}

      {/* Bottom HUD Controls */}
      {!isInFocusMode && (
        <>
          <div className="hud-bottom-left" onPointerDown={(e) => e.stopPropagation()}>
            <button className="hud-btn" onClick={handleFitView} title="Fit All (Ctrl+1)">
              <Maximize2 size={15} />
            </button>
            <button
              className="hud-btn"
              onClick={handleTidyLayout}
              title="Tidy Tree (90° horizontal roots, downward branches)"
            >
              <GitBranch size={15} />
            </button>
            <button
              className="hud-btn"
              onClick={() => setBookmarksOpen(true)}
              title="Bookmarks & Folders (Ctrl+B)"
            >
              <Bookmark size={15} />
            </button>
            <button
              className="hud-btn"
              onClick={() => setHistoryOpen(true)}
              title="Browsing History"
            >
              <History size={15} />
            </button>
            <button
              className={`hud-btn ${activeDownloadInfo.active ? 'dl-active' : ''}`}
              onClick={() => setDownloadsOpen(true)}
              title={
                activeDownloadInfo.active
                  ? `Downloads (${activeDownloadInfo.progress}%)`
                  : 'Downloads'
              }
              style={{ position: 'relative' }}
            >
              {activeDownloadInfo.active && (
                <svg
                  className="dl-progress-ring"
                  viewBox="0 0 36 36"
                  aria-hidden="true"
                >
                  <path
                    d="M 18 1 H 26 A 9 9 0 0 1 35 10 V 26 A 9 9 0 0 1 26 35 H 10 A 9 9 0 0 1 1 26 V 10 A 9 9 0 0 1 10 1 Z"
                    pathLength={100}
                    className="dl-ring-track"
                  />
                  <path
                    d="M 18 1 H 26 A 9 9 0 0 1 35 10 V 26 A 9 9 0 0 1 26 35 H 10 A 9 9 0 0 1 1 26 V 10 A 9 9 0 0 1 10 1 Z"
                    pathLength={100}
                    className="dl-ring-fill"
                    style={{
                      strokeDasharray: 100,
                      strokeDashoffset: 100 - Math.max(2, activeDownloadInfo.progress),
                    }}
                  />
                </svg>
              )}
              <Download size={15} />
            </button>
            <button
              className="hud-btn"
              onClick={() => void handleOpenPasswords()}
              title="Passwords Vault (Windows Hello)"
            >
              <KeyRound size={15} />
            </button>
            <button
              className="hud-btn"
              onClick={() => setExtensionsOpen(true)}
              title="Extensions Manager"
            >
              <Puzzle size={15} />
            </button>
            {SHOW_PHONE_SYNC_UI && (
            <button
              className="hud-btn"
              onClick={() => setSyncOpen(true)}
              title="Peer-to-Peer Sync & Shared History"
            >
              <Smartphone size={15} />
            </button>
            )}
            <button
              className="hud-btn"
              onClick={() => setSettingsOpen(true)}
              title="Theme, Search Engine & Hotkeys"
            >
              <Settings size={15} />
            </button>
          </div>

          <div className="hud-bottom-center" onPointerDown={(e) => e.stopPropagation()}>
            <button
              className="launcher-pill"
              onClick={() => {
                setPaletteQuery('');
                setPaletteOpen(true);
              }}
            >
              <Search size={15} />
              <span>Open URL or Search</span>
              <kbd>{state.hotkeys['command-palette']}</kbd>
            </button>
          </div>

          {!state.hideMinimap && (
            <CanvasMinimap
              nodes={activeWorkspace.nodes}
              edges={activeWorkspace.edges}
              camera={activeWorkspace.camera}
              viewportWidth={viewportRef.current?.clientWidth || window.innerWidth}
              viewportHeight={viewportRef.current?.clientHeight || window.innerHeight}
              selectedNodeId={selectedNodeId}
              accentColor={theme.accent}
              onPanToWorld={(worldX, worldY) => {
                cancelWheelZoomAnim();
                const vw = viewportRef.current?.clientWidth || window.innerWidth;
                const vh = viewportRef.current?.clientHeight || window.innerHeight;
                updateCamera((cam) => ({
                  ...cam,
                  x: vw / 2 - worldX * cam.zoom,
                  y: vh / 2 - worldY * cam.zoom,
                }));
              }}
              onFitView={handleFitView}
            />
          )}
        </>
      )}

      {/* Persistent Bottom-Left Music Widget (YouTube Music / Spotify) */}
      {!state.hideMusicWidget && (
        <MusicWidget
          ref={musicWidgetRef}
          hidden={false}
          service={state.musicService ?? null}
          initialVolume={state.musicVolume}
          initialMuted={state.musicMuted}
          savedSession={state.musicLastSession}
          onSelectService={(svc) =>
            setState((prev) => ({ ...prev, musicService: svc }))
          }
          onChangeVolume={(vol, muted) =>
            setState((prev) => ({ ...prev, musicVolume: vol, musicMuted: muted }))
          }
          onSaveSession={(session) =>
            setState((prev) => ({ ...prev, musicLastSession: session }))
          }
        />
      )}

      {/* First-Time Interactive Walkthrough */}
      <OnboardingWalkthrough
        isOpen={walkthroughOpen}
        hotkeys={state.hotkeys}
        paletteOpen={paletteOpen}
        onComplete={() => {
          setWalkthroughOpen(false);
          setState((prev) => ({ ...prev, onboardingCompleted: true }));
        }}
        onSkip={() => {
          setWalkthroughOpen(false);
          setState((prev) => ({ ...prev, onboardingCompleted: true }));
        }}
      />

      {/* Ctrl+Tab Focus Carousel & Split-Screen Switcher */}
      <FocusCarousel
        isOpen={carouselOpen}
        defaultViewMode={state.defaultSwitcherView || 'carousel'}
        nodes={carouselNodes}
        focusedNodeIds={focusedNodeIds}
        thumbnails={thumbnails}
        externalNav={tabDialNav}
        onSelectNode={(id) => {
          if (tabDialStateRef.current.timer !== null) {
            window.clearTimeout(tabDialStateRef.current.timer);
            tabDialStateRef.current.timer = null;
          }
          tabDialStateRef.current.active = false;
          setFocusedNodeIds([id]);
          setSelectedNodeId(id);
          setCarouselOpen(false);
        }}
        onSplitInsertNode={handleSplitInsert}
        onClose={() => {
          if (tabDialStateRef.current.timer !== null) {
            window.clearTimeout(tabDialStateRef.current.timer);
            tabDialStateRef.current.timer = null;
          }
          tabDialStateRef.current.active = false;
          setCarouselOpen(false);
        }}
      />

      {/* Ctrl+Tab Canvas Switcher (Canvas View) */}
      <CanvasSwitcher
        isOpen={canvasSwitcherOpen}
        workspaces={state.workspaces}
        activeWorkspaceId={activeWorkspace.id}
        externalNav={canvasDialNav}
        onSelectWorkspace={(id) => {
          if (canvasDialStateRef.current.timer !== null) {
            window.clearTimeout(canvasDialStateRef.current.timer);
            canvasDialStateRef.current.timer = null;
          }
          canvasDialStateRef.current.active = false;
          setSelectedNodeId(null);
          setSelectedNodeIds([]);
          setZoomedNodeId(null);
          setFocusedNodeIds([]);
          setState((prev) => ({ ...prev, activeWorkspaceId: id }));
          setCanvasSwitcherOpen(false);
        }}
        onClose={() => {
          if (canvasDialStateRef.current.timer !== null) {
            window.clearTimeout(canvasDialStateRef.current.timer);
            canvasDialStateRef.current.timer = null;
          }
          canvasDialStateRef.current.active = false;
          setCanvasSwitcherOpen(false);
        }}
      />

      {/* Command Palette */}
      {paletteOpen && (() => {
        const submitPaletteItem = (
          explicitItem?: (typeof paletteSuggestions)[number] | null
        ) => {
          const pickedItem =
            explicitItem !== undefined
              ? explicitItem
              : paletteActiveIdx >= 0
              ? paletteSuggestions[paletteActiveIdx]
              : paletteSuggestions.find((s) => s.kind === 'frame') || null;

          if (pickedItem?.kind === 'frame' && pickedItem.nodeId && pickedItem.workspaceId) {
            const targetWs = state.workspaces.find((w) => w.id === pickedItem.workspaceId);
            const targetNode = targetWs?.nodes.find((n) => n.id === pickedItem.nodeId);
            if (targetWs && targetNode) {
              setPalettePrivate(false);
              setPaletteOpen(false);
              const rect = viewportRef.current?.getBoundingClientRect();
              const vw = rect?.width || window.innerWidth;
              const vh = rect?.height || window.innerHeight;
              const targetCam = computeZoomFitNodeCamera(targetNode, vw, vh);

              if (targetWs.id !== activeWorkspace.id) {
                cancelWheelZoomAnim();
                cameraRef.current = targetCam;
                setFocusedNodeIds([]);
                setSelectedNodeIds([targetNode.id]);
                setSelectedNodeId(targetNode.id);
                setZoomedNodeId(targetNode.id);
                setState((prev) => ({
                  ...prev,
                  activeWorkspaceId: targetWs.id,
                  workspaces: prev.workspaces.map((w) =>
                    w.id === targetWs.id ? { ...w, camera: targetCam } : w
                  ),
                }));
                window.setTimeout(() => focusFrameWebview(targetNode.id), 220);
              } else if (isInFocusMode) {
                setFocusedNodeIds([targetNode.id]);
                setSelectedNodeId(targetNode.id);
                window.setTimeout(() => focusFrameWebview(targetNode.id), 120);
              } else {
                handleSelectNode(targetNode.id);
                setZoomedNodeId(targetNode.id);
                animateCameraTo(targetCam, 380);
                window.setTimeout(() => focusFrameWebview(targetNode.id), 430);
              }
              return;
            }
          }

          const picked = pickedItem ? pickedItem.value : paletteQuery.trim();
          if (!picked) return;
          createFrame(picked, undefined, {
            zoomFit: true,
            isPrivate: palettePrivate || Boolean(activeWorkspace.isPrivate),
          });
          setPalettePrivate(false);
          setPaletteOpen(false);
        };

        return (
        <div className="modal-backdrop" onPointerDown={() => setPaletteOpen(false)}>
          <div className="command-palette" onPointerDown={(e) => e.stopPropagation()}>
            <form
              className="palette-row"
              onSubmit={(e) => {
                e.preventDefault();
                submitPaletteItem();
              }}
            >
              <Search size={17} />
              <input
                ref={paletteInputRef}
                type="text"
                value={paletteQuery}
                onChange={(e) => setPaletteQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    e.stopPropagation();
                    submitPaletteItem();
                  } else if (e.key === 'ArrowDown' && paletteSuggestions.length > 0) {
                    e.preventDefault();
                    setPaletteActiveIdx((idx) => (idx + 1) % paletteSuggestions.length);
                  } else if (e.key === 'ArrowUp' && paletteSuggestions.length > 0) {
                    e.preventDefault();
                    setPaletteActiveIdx((idx) =>
                      idx <= 0 ? paletteSuggestions.length - 1 : idx - 1
                    );
                  }
                }}
                placeholder={
                  palettePrivate || activeWorkspace.isPrivate
                    ? 'Private search or URL...'
                    : 'Search or enter URL...'
                }
                autoFocus
              />
              {!activeWorkspace.isPrivate && (
                <button
                  type="button"
                  className={`palette-private-btn ${palettePrivate ? 'active' : ''}`}
                  onClick={() => setPalettePrivate((v) => !v)}
                  title="Open this frame in Private Browsing mode"
                >
                  <EyeOff size={13} />
                  <span>Private</span>
                </button>
              )}
              <kbd>ESC</kbd>
            </form>
            {paletteSuggestions.length > 0 && (
              <div className="palette-suggestions">
                {paletteSuggestions.map((item, idx) => (
                  <button
                    key={`${item.kind}-${item.value}-${idx}`}
                    type="button"
                    className={`palette-suggestion-item ${
                      idx === paletteActiveIdx ? 'active' : ''
                    }`}
                    onMouseEnter={() => setPaletteActiveIdx(idx)}
                    onClick={() => submitPaletteItem(item)}
                  >
                    <span className="palette-suggestion-icon">
                      {item.favicon ? (
                        <img src={item.favicon} alt="" />
                      ) : item.kind === 'frame' || item.kind === 'site' ? (
                        <Globe size={14} />
                      ) : (
                        <Search size={14} />
                      )}
                    </span>
                    <span className="palette-suggestion-text">{item.label}</span>
                    {item.badge && <span className="palette-open-badge">{item.badge}</span>}
                    {item.sub && <span className="palette-suggestion-sub">{item.sub}</span>}
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
        );
      })()}

      {/* History Panel */}
      <HistoryModal
        isOpen={historyOpen}
        entries={history}
        onOpenUrl={(url) =>
          createFrame(url, undefined, { zoomFit: true, animateZoom: true })
        }
        onDeleteEntry={(id) => {
          setHistory((prev) => {
            const next = prev.filter((h) => h.id !== id);
            void saveHistoryFile(JSON.stringify(next));
            return next;
          });
        }}
        onClearHistory={() => {
          setHistory([]);
          void saveHistoryFile(JSON.stringify([]));
        }}
        onClose={() => setHistoryOpen(false)}
      />

      {/* Bookmark Folder Prompt */}
      <BookmarkPromptModal
        node={bookmarkPromptNode}
        existingBookmark={
          bookmarkPromptNode
            ? state.bookmarks.find((b) => b.url === bookmarkPromptNode.url) || null
            : null
        }
        folders={state.bookmarkFolders}
        onClose={() => setBookmarkPromptNode(null)}
        onSave={saveBookmark}
        onRemove={(id) =>
          setState((prev) => ({
            ...prev,
            bookmarks: prev.bookmarks.filter((b) => b.id !== id),
          }))
        }
      />

      {/* Separate Bookmarks Modal */}
      <BookmarksModal
        isOpen={bookmarksOpen}
        bookmarks={state.bookmarks}
        folders={state.bookmarkFolders}
        onOpenUrl={(url) => createFrame(url)}
        onAddBookmark={saveBookmark}
        onDeleteBookmark={(id) => {
          pushUndo('Delete bookmark');
          setState((prev) => ({
            ...prev,
            bookmarks: prev.bookmarks.filter((b) => b.id !== id),
          }));
        }}
        onMoveBookmark={(id, folder) =>
          setState((prev) => ({
            ...prev,
            bookmarks: prev.bookmarks.map((b) => (b.id === id ? { ...b, folder } : b)),
          }))
        }
        onCreateFolder={(name) =>
          setState((prev) => ({
            ...prev,
            bookmarkFolders: prev.bookmarkFolders.includes(name)
              ? prev.bookmarkFolders
              : [...prev.bookmarkFolders, name],
          }))
        }
        onDeleteFolder={(name) =>
          setState((prev) => ({
            ...prev,
            bookmarkFolders: prev.bookmarkFolders.filter((f) => f !== name),
            bookmarks: prev.bookmarks.map((b) =>
              b.folder === name ? { ...b, folder: 'Bookmarks' } : b
            ),
          }))
        }
        onBulkImport={(items) =>
          setState((prev) => {
            const folderSet = new Set(prev.bookmarkFolders);
            const existingUrls = new Set(prev.bookmarks.map((b) => b.url));
            const additions = [];
            for (const it of items) {
              if (existingUrls.has(it.url)) continue;
              existingUrls.add(it.url);
              folderSet.add(it.folder);
              additions.push({
                id: `bm-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
                title: it.title,
                url: it.url,
                folder: it.folder,
                createdAt: Date.now(),
              });
            }
            return {
              ...prev,
              bookmarkFolders: Array.from(folderSet),
              bookmarks: [...prev.bookmarks, ...additions],
            };
          })
        }
        onClose={() => setBookmarksOpen(false)}
      />

      {/* Separate Windows Hello Passwords Modal */}
      <PasswordsModal
        isOpen={passwordsOpen}
        credentials={credentials}
        passkeyNotice={passkeyNotice}
        onAddCredential={addCredential}
        onBulkImportCredentials={bulkImportCredentials}
        onDeleteCredential={deleteCredential}
        onClose={() => setPasswordsOpen(false)}
      />

      {/* Peer-to-Peer Sync & Shared History Modal */}
      <SyncModal
        isOpen={syncOpen}
        peerStatus={peerStatus}
        workspaceCount={state.workspaces.length}
        bookmarkCount={state.bookmarks.length}
        credentialCount={credentials.length}
        history={history}
        activeNode={
          activeWorkspace.nodes.find((n) => n.id === selectedNodeId) ||
          activeWorkspace.nodes[0] ||
          null
        }
        onStartPairing={() => peerSyncRef.current?.startPairing()}
        onStopPairing={() => peerSyncRef.current?.stopPairing()}
        onAcceptPair={() => peerSyncRef.current?.acceptPendingPair()}
        onRejectPair={() => peerSyncRef.current?.rejectPendingPair()}
        onSendToPhone={(n) => {
          const sentLive = peerSyncRef.current?.sendTabToPhone(
            n.url,
            n.title || getDisplayHost(n.url)
          );
          setExtToast({
            status: 'installed',
            message: sentLive
              ? `Sent "${n.title || getDisplayHost(n.url)}" to Phone!`
              : `Queued "${n.title || getDisplayHost(n.url)}" for Phone (will deliver on reconnect)`,
          });
          if (extToastTimerRef.current) window.clearTimeout(extToastTimerRef.current);
          extToastTimerRef.current = window.setTimeout(() => setExtToast(null), 3500);
        }}
        onOpenUrl={(url) => createFrame(url, undefined, { zoomFit: true })}
        onClose={() => setSyncOpen(false)}
      />

      {/* Downloads Manager Modal */}
      <DownloadsModal
        isOpen={downloadsOpen}
        downloads={downloads}
        onClose={() => setDownloadsOpen(false)}
      />

      {/* Per-Frame Hamburger Menu Popover (Mute, Dark Mode, Send to Phone, Downloads, Extensions) */}
      {(() => {
        if (!frameExtMenu) return null;
        const targetNode = activeWorkspace.nodes.find((n) => n.id === frameExtMenu.nodeId);
        if (!targetNode) return null;
        const menuW = 290;
        const vw = window.innerWidth || 1280;
        const vh = window.innerHeight || 800;
        const topMin = isWindows ? 46 : 10;
        const left = Math.max(10, Math.min(Math.round(frameExtMenu.anchorRect.right - menuW), vw - menuW - 10));
        const top = Math.max(topMin, Math.min(Math.round(frameExtMenu.anchorRect.bottom + 8), vh - 360));
        const host = getDisplayHost(targetNode.url);
        const targetIsAudible = Boolean(audibleMap[targetNode.id]);
        const targetIsDark =
          targetNode.forceDark !== null && targetNode.forceDark !== undefined
            ? targetNode.forceDark
            : state.forceDarkSites;
        return (
          <div
            className="frame-ext-popover-backdrop"
            onPointerDown={(e) => {
              e.stopPropagation();
              setFrameExtMenu(null);
            }}
          >
            <div
              className="frame-ext-popover"
              style={{ left, top, width: menuW }}
              onPointerDown={(e) => e.stopPropagation()}
            >
              <div className="frame-ext-popover-header">
                <div className="frame-ext-popover-title">
                  <Menu size={14} />
                  <span>Frame Menu</span>
                </div>
                <span className="frame-ext-popover-host" title={targetNode.url}>
                  {host}
                </span>
              </div>

              <div className="frame-menu-actions">
                <button
                  type="button"
                  className={`frame-ext-popover-item ${
                    targetNode.muted ? 'muted-active' : targetIsAudible ? 'audible-active' : ''
                  }`}
                  onClick={() => handleToggleMute(targetNode)}
                >
                  <span className="frame-ext-popover-icon">
                    {targetNode.muted ? <VolumeX size={15} /> : <Volume2 size={15} />}
                  </span>
                  <span className="frame-ext-popover-name">
                    {targetNode.muted ? 'Unmute Frame' : 'Mute Frame'}
                  </span>
                  {targetNode.muted ? (
                    <span className="frame-menu-pill muted">Muted</span>
                  ) : targetIsAudible ? (
                    <span className="frame-menu-pill active">Playing</span>
                  ) : null}
                </button>

                <button
                  type="button"
                  className={`frame-ext-popover-item ${targetIsDark ? 'dark-active' : ''}`}
                  onClick={() => handleToggleDark(targetNode)}
                >
                  <span className="frame-ext-popover-icon">
                    <Moon size={15} />
                  </span>
                  <span className="frame-ext-popover-name">Dark Mode</span>
                  <span className={`frame-menu-pill ${targetIsDark ? 'active' : ''}`}>
                    {targetIsDark ? 'On' : 'Off'}
                  </span>
                </button>

                {SHOW_PHONE_SYNC_UI && (
                <button
                  type="button"
                  className="frame-ext-popover-item"
                  onClick={() => {
                    const sentLive = peerSyncRef.current?.sendTabToPhone(
                      targetNode.url,
                      targetNode.title || host
                    );
                    setExtToast({
                      status: 'installed',
                      message: sentLive
                        ? `Sent "${targetNode.title || host}" to Phone!`
                        : `Queued "${targetNode.title || host}" for Phone (will deliver on reconnect)`,
                    });
                    if (extToastTimerRef.current) window.clearTimeout(extToastTimerRef.current);
                    extToastTimerRef.current = window.setTimeout(() => setExtToast(null), 3500);
                    setFrameExtMenu(null);
                  }}
                >
                  <span className="frame-ext-popover-icon">
                    <Smartphone size={15} />
                  </span>
                  <span className="frame-ext-popover-name">Send to Phone</span>
                </button>
                )}

                <button
                  type="button"
                  className="frame-ext-popover-item"
                  onClick={() => {
                    setFrameExtMenu(null);
                    setDownloadsOpen(true);
                  }}
                >
                  <span className="frame-ext-popover-icon">
                    <Download size={15} />
                  </span>
                  <span className="frame-ext-popover-name">Downloads</span>
                  {activeDownloadInfo.active && (
                    <span className="frame-menu-pill active">
                      {activeDownloadInfo.progress}%
                    </span>
                  )}
                </button>
              </div>

              <div className="frame-menu-section-hdr">
                <Puzzle size={12} />
                <span>Extensions</span>
              </div>

              <div className="frame-ext-popover-list">
                {enabledExtensions.length === 0 ? (
                  <div className="frame-ext-popover-empty">
                    No extensions installed yet.
                  </div>
                ) : (
                  enabledExtensions.map((ext) => {
                    const isPinned = pinnedExtensionIds.includes(ext.id);
                    const canInvoke = Boolean(ext.popupUrl || ext.hasAction || ext.optionsUrl);
                    return (
                      <div key={ext.id} className="frame-ext-popover-row">
                        <button
                          type="button"
                          className="frame-ext-popover-item"
                          disabled={!canInvoke}
                          onClick={() =>
                            handleToggleExtensionPopup(targetNode, ext, frameExtMenu.anchorRect)
                          }
                          title={
                            canInvoke
                              ? `Run ${ext.name} on ${host}`
                              : `${ext.name} runs automatically on pages`
                          }
                        >
                          <span className="frame-ext-popover-icon">
                            {ext.iconDataUrl ? (
                              <img src={ext.iconDataUrl} alt="" />
                            ) : (
                              <Puzzle size={14} />
                            )}
                          </span>
                          <span className="frame-ext-popover-name">{ext.name}</span>
                        </button>
                        {canInvoke && (
                          <button
                            type="button"
                            className={`frame-ext-popover-pin ${isPinned ? 'pinned' : ''}`}
                            onClick={() => togglePinExtension(ext.id)}
                            title={isPinned ? 'Pinned' : 'Pin extension'}
                          >
                            <Pin size={12} />
                          </button>
                        )}
                      </div>
                    );
                  })
                )}
              </div>
              <div className="frame-ext-popover-footer">
                <button
                  type="button"
                  className="frame-ext-popover-manage"
                  onClick={() => {
                    setFrameExtMenu(null);
                    setExtensionsOpen(true);
                  }}
                >
                  <Settings size={13} />
                  <span>Manage Extensions...</span>
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {/* Firefox Extensions Manager Modal (Manager Only) */}
      <ExtensionsModal
        isOpen={extensionsOpen}
        pinnedExtensionIds={pinnedExtensionIds}
        onTogglePinExtension={togglePinExtension}
        onOpenStoreUrl={(url) => {
          setExtensionsOpen(false);
          createFrame(url, undefined, { zoomFit: true, animateZoom: true });
        }}
        onOpenExtensionOptions={openExtensionOptions}
        onExtensionsChanged={setInstalledExtensions}
        onClose={() => setExtensionsOpen(false)}
      />

      {pendingSaveCred && (
        <div
          className="cred-save-toast"
          onPointerDown={(e) => e.stopPropagation()}
        >
          <div className="cred-save-icon">
            <KeyRound size={15} />
          </div>
          <div className="cred-save-info">
            <div className="cred-save-title">
              Save login for {pendingSaveCred.host}?
            </div>
            <div className="cred-save-user">{pendingSaveCred.username}</div>
          </div>
          <button
            className="btn-accent-sm"
            onClick={() => {
              addCredential({
                url: pendingSaveCred.url,
                username: pendingSaveCred.username,
                password: pendingSaveCred.password,
              });
              setPendingSaveCred(null);
            }}
          >
            Save
          </button>
          <button
            className="frame-btn"
            onClick={() => setPendingSaveCred(null)}
            title="Dismiss"
          >
            <X size={14} />
          </button>
        </div>
      )}

      {extToast && (
        <div
          className={`ext-toast ${extToast.status}`}
          onPointerDown={(e) => e.stopPropagation()}
        >
          <Puzzle size={15} />
          <span>{extToast.message}</span>
          <button className="frame-btn" onClick={() => setExtToast(null)}>
            <X size={13} />
          </button>
        </div>
      )}

      {/* 3-Tab Settings Modal */}
      <SettingsModal
        isOpen={settingsOpen}
        background={state.background}
        searchEngine={state.searchEngine}
        customSearchUrl={state.customSearchUrl}
        forceDarkSites={state.forceDarkSites}
        defaultFrameWidth={state.defaultFrameWidth ?? DEFAULT_CARD_WIDTH}
        defaultFrameHeight={state.defaultFrameHeight ?? DEFAULT_CARD_HEIGHT}
        matchWindowAspectRatio={Boolean(state.matchWindowAspectRatio)}
        hideMinimap={Boolean(state.hideMinimap)}
        hideMusicWidget={Boolean(state.hideMusicWidget)}
        musicService={state.musicService ?? null}
        defaultSwitcherView={state.defaultSwitcherView || 'carousel'}
        hotkeys={state.hotkeys}
        updateResult={updateResult}
        checkingUpdates={checkingUpdates}
        onCheckForUpdates={() => void runUpdateCheck(false, true)}
        onOpenUpdateModal={() => {
          setSettingsOpen(false);
          setUpdateModalOpen(true);
        }}
        onDownloadUpdate={(upd) => void handleDownloadUpdate(upd)}
        onOpenExternalUrl={(url) => {
          setSettingsOpen(false);
          createFrame(url, undefined, { zoomFit: true, animateZoom: true });
        }}
        onUpdateBackground={(patch: Partial<CanvasBackgroundSettings>) =>
          setState((prev) => ({ ...prev, background: { ...prev.background, ...patch } }))
        }
        onUpdateSearchEngine={(engine: SearchEngineId, customUrl?: string) =>
          setState((prev) => ({
            ...prev,
            searchEngine: engine,
            customSearchUrl: customUrl !== undefined ? customUrl : prev.customSearchUrl,
          }))
        }
        onUpdateDefaultFrameSize={(width, height) =>
          setState((prev) => ({
            ...prev,
            defaultFrameWidth: Math.min(3840, Math.max(360, width)),
            defaultFrameHeight: Math.min(2160, Math.max(280, height)),
          }))
        }
        onToggleMatchWindowAspectRatio={(enabled) =>
          setState((prev) => ({ ...prev, matchWindowAspectRatio: enabled }))
        }
        onToggleHideMinimap={(hidden) =>
          setState((prev) => ({ ...prev, hideMinimap: hidden }))
        }
        onToggleHideMusicWidget={(hidden) =>
          setState((prev) => ({ ...prev, hideMusicWidget: hidden }))
        }
        onUpdateMusicService={(svc) =>
          setState((prev) => ({ ...prev, musicService: svc }))
        }
        onStartWalkthrough={() => {
          setSettingsOpen(false);
          setFocusedNodeIds([]);
          setWalkthroughOpen(true);
        }}
        onUpdateDefaultSwitcherView={(view) =>
          setState((prev) => ({ ...prev, defaultSwitcherView: view }))
        }
        onToggleForceDarkSites={(enabled) => {
          setState((prev) => ({ ...prev, forceDarkSites: enabled }));
          for (const ws of state.workspaces) {
            for (const n of ws.nodes) {
              if (n.forceDark === null || n.forceDark === undefined) {
                void setFrameDarkMode(n.id, enabled, FORCE_DARK_SITE_CSS);
              }
            }
          }
        }}
        onUpdateHotkey={(action: RemappableAction, combo: string) =>
          setState((prev) => ({
            ...prev,
            hotkeys: { ...prev.hotkeys, [action]: combo },
          }))
        }
        onResetHotkeys={() =>
          setState((prev) => ({ ...prev, hotkeys: { ...DEFAULT_HOTKEYS } }))
        }
        onClose={() => setSettingsOpen(false)}
      />

      {/* GitHub Releases Update Prompt Modal */}
      <UpdateModal
        isOpen={updateModalOpen}
        update={updateResult?.status === 'update-available' ? updateResult : null}
        downloading={downloadingUpdate}
        downloadProgress={updateDownloadProgress}
        onDownloadUpdate={(upd) => void handleDownloadUpdate(upd)}
        onOpenReleasePage={(url) => {
          setUpdateModalOpen(false);
          createFrame(url, undefined, { zoomFit: true, animateZoom: true });
        }}
        onSkipVersion={(ver) => {
          setState((prev) => ({ ...prev, dismissedUpdateVersion: ver }));
          setUpdateModalOpen(false);
        }}
        onClose={() => setUpdateModalOpen(false)}
      />
    </div>
  );
};

export default App;
