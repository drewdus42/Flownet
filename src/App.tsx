import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  Bookmark,
  Columns2,
  Copy,
  Download,
  EyeOff,
  GitBranch,
  Globe,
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
import { DownloadsModal } from './components/DownloadsModal';
import { ExtensionsModal } from './components/ExtensionsModal';
import { FaviconDock } from './components/FaviconDock';
import { FocusCarousel } from './components/FocusCarousel';
import { PasswordsModal } from './components/PasswordsModal';
import { ProvenanceArrows } from './components/ProvenanceArrows';
import { SettingsModal } from './components/SettingsModal';
import { SyncModal } from './components/SyncModal';
import { WorkspacePill } from './components/WorkspacePill';
import { createInitialState, WORKSPACE_THEMES } from './data/defaultState';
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
  clampZoom,
  computeChildSpawnPosition,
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
import { DEFAULT_HOTKEYS, matchHotkeyEvent } from './utils/hotkeys';
import {
  adjustFramePageZoom,
  captureFramePreview,
  clearPrivateBrowsingData,
  closeExtensionPopup,
  closeFrameWebview,
  consumeDraggedWebImage,
  CredentialDetectedPayload,
  DownloadItemInfo,
  ExtensionInstallStatusPayload,
  focusFrameWebview,
  frameAction,
  getWindowState,
  listBrowserExtensions,
  listenFrameEvents,
  loadHistoryFile,
  loadPersistedStateFile,
  loadVaultFile,
  navigateFrame,
  openExtensionPopup,
  pollFramesAudio,
  resetFramePageZoom,
  saveHistoryFile,
  savePersistedStateFile,
  saveVaultFile,
  selectGeckoFrameTab,
  setFrameDarkMode,
  setFrameMuted,
  setGlobalPageZoom,
  spawnFrameWebview,
  subscribeDownloads,
  syncFrameBounds,
  verifyWindowsPasskey,
  windowClose,
  windowDrag,
  windowMinimize,
  windowToggleMaximize,
} from './utils/nativeBridge';
import { DesktopPeerStatus, DesktopPeerSyncManager } from './utils/peerSync';
import { getDisplayHost, getFallbackFavicon, normalizeUserInputToUrl } from './utils/url';

export const App: React.FC = () => {
  const isWindows = useMemo(() => /win/i.test(navigator.platform || ''), []);
  const [state, setState] = useState<FlownetState>(() => createInitialState());
  const [hydrated, setHydrated] = useState(false);
  const [credentials, setCredentials] = useState<SavedCredential[]>([]);
  const [history, setHistory] = useState<HistoryEntry[]>([]);
  const [audibleMap, setAudibleMap] = useState<Record<string, boolean>>({});
  const [thumbnails, setThumbnails] = useState<Record<string, string>>({});

  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [selectedNodeIds, setSelectedNodeIds] = useState<string[]>([]);
  const [selectionBox, setSelectionBox] = useState<{
    x: number;
    y: number;
    width: number;
    height: number;
  } | null>(null);
  const [zoomedNodeId, setZoomedNodeId] = useState<string | null>(null);
  const [focusedNodeIds, setFocusedNodeIds] = useState<string[]>([]);
  const [domFullscreenNodeId, setDomFullscreenNodeId] = useState<string | null>(null);
  const [framePageZoomHud, setFramePageZoomHud] = useState<
    Record<string, { pct: number; fading: boolean }>
  >({});
  const framePageZoomTimersRef = useRef<
    Record<string, { fadeTimer: number; clearTimer: number }>
  >({});
  const hoveredNodeIdRef = useRef<string | null>(null);
  const lastFourFingerAtRef = useRef<number>(0);
  const [carouselOpen, setCarouselOpen] = useState(false);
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
    Array<{ label: string; value: string; sub?: string; kind: 'search' | 'site' }>
  >([]);
  const [paletteActiveIdx, setPaletteActiveIdx] = useState(-1);
  const [bookmarksOpen, setBookmarksOpen] = useState(false);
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
  const [mountedWorkspaceIds, setMountedWorkspaceIds] = useState<string[]>([]);

  const viewportRef = useRef<HTMLDivElement>(null);
  const paletteInputRef = useRef<HTMLInputElement>(null);
  const spawnedIdsRef = useRef<Set<string>>(new Set());
  const lastBgRightClickRef = useRef<number>(0);
  const saveTimerRef = useRef<number | null>(null);
  const activeNodesRef = useRef<CanvasFrameNode[]>([]);
  const workspacesRef = useRef<Workspace[]>([]);
  const selectedNodeIdsRef = useRef<string[]>([]);
  const dragGroupOriginsRef = useRef<Record<string, { x: number; y: number }> | null>(null);
  const createFrameRef = useRef<
    (
      rawUrl: string,
      parentNode?: CanvasFrameNode,
      options?: { zoomFit?: boolean; animateZoom?: boolean; isPrivate?: boolean }
    ) => void
  >(() => {});
  const openLinkInWorkspaceRef = useRef<
    (payload: {
      url: string;
      workspaceId?: string;
      createNewCanvas?: boolean;
      isPrivate?: boolean;
    }) => void
  >(() => {});
  const cameraTweenRef = useRef<number | null>(null);
  const zoomFitToggleRef = useRef<(node: CanvasFrameNode) => void>(() => {});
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

  const theme = WORKSPACE_THEMES[activeWorkspace.theme] || WORKSPACE_THEMES.obsidian;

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
    carouselOpen;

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
            setState({
              ...base,
              ...parsed,
              background: { ...base.background, ...(parsed.background || {}) },
              hotkeys: mergedHotkeys,
              hotkeysMigratedV2: true,
              bookmarks: parsed.bookmarks || base.bookmarks,
              bookmarkFolders:
                parsed.bookmarkFolders && parsed.bookmarkFolders.length > 0
                  ? parsed.bookmarkFolders
                  : base.bookmarkFolders,
            });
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
  }, [hydrated]);

  // Poll native WebView2 real audio playback (distinguishes silent video vs real audio!)
  useEffect(() => {
    const timer = window.setInterval(async () => {
      const map = await pollFramesAudio();
      setAudibleMap(map);
    }, 800);
    return () => window.clearInterval(timer);
  }, []);

  const refreshThumbnail = useCallback(async (id: string) => {
    const img = await captureFramePreview(id);
    if (img) {
      setThumbnails((prev) => (prev[id] === img ? prev : { ...prev, [id]: img }));
    }
  }, []);

  const refreshAllThumbnails = useCallback(async () => {
    for (const n of activeNodesRef.current) {
      if (!spawnedIdsRef.current.has(n.id)) continue;
      const img = await captureFramePreview(n.id);
      if (img) {
        setThumbnails((prev) => (prev[n.id] === img ? prev : { ...prev, [n.id]: img }));
      }
    }
  }, []);

  // Keep thumbnails warm in background for instant dock hover & Ctrl+Tab carousel previews
  useEffect(() => {
    if (!hydrated || overlayBlocking) return;
    const initial = window.setTimeout(() => void refreshAllThumbnails(), 1100);
    const interval = window.setInterval(() => void refreshAllThumbnails(), 4000);
    return () => {
      window.clearTimeout(initial);
      window.clearInterval(interval);
    };
  }, [hydrated, overlayBlocking, activeWorkspace.nodes.length, refreshAllThumbnails]);

  const openCarouselWithFreshPreviews = useCallback(async () => {
    // Capture live preview of the currently focused/visible web frame(s) BEFORE hiding cards
    const webIds = activeNodesRef.current
      .filter((n) => n.kind !== 'image')
      .map((n) => n.id);
    if (webIds.length === 0) return;
    const toCapture =
      focusedNodeIds.length > 0
        ? focusedNodeIds.filter((id) => webIds.includes(id))
        : webIds;
    await Promise.all(
      toCapture.map(async (id) => {
        const img = await captureFramePreview(id);
        if (img) {
          setThumbnails((prev) => (prev[id] === img ? prev : { ...prev, [id]: img }));
        }
      })
    );
    setCarouselOpen(true);
  }, [focusedNodeIds]);

  const updateActiveWorkspace = useCallback((updater: (ws: Workspace) => Workspace) => {
    setState((prev) => ({
      ...prev,
      workspaces: prev.workspaces.map((ws) =>
        ws.id === prev.activeWorkspaceId ? updater(ws) : ws
      ),
    }));
  }, []);

  const updateCamera = useCallback(
    (updater: (cam: Camera) => Camera) => {
      updateActiveWorkspace((ws) => ({ ...ws, camera: updater(ws.camera) }));
    },
    [updateActiveWorkspace]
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
  }, []);

  const animateCameraTo = useCallback(
    (target: { x: number; y: number; zoom: number }, durationMs = 460) => {
      cancelWheelZoomAnim();
      const startCam = { ...cameraRef.current };
      const startTime = performance.now();

      const step = (now: number) => {
        const rawT = Math.min(1, Math.max(0, (now - startTime) / durationMs));
        const eased =
          rawT < 0.5
            ? 4 * rawT * rawT * rawT
            : 1 - Math.pow(-2 * rawT + 2, 3) / 2;

        const nextCam = {
          x: startCam.x + (target.x - startCam.x) * eased,
          y: startCam.y + (target.y - startCam.y) * eased,
          zoom: startCam.zoom + (target.zoom - startCam.zoom) * eased,
        };
        cameraRef.current = nextCam;
        updateCamera(() => nextCam);

        if (rawT < 1) {
          cameraTweenRef.current = window.requestAnimationFrame(step);
        } else {
          cameraTweenRef.current = null;
        }
      };

      cameraTweenRef.current = window.requestAnimationFrame(step);
    },
    [cancelWheelZoomAnim, updateCamera]
  );

  const createFrame = useCallback(
    (
      rawUrl: string,
      parentNode?: CanvasFrameNode,
      options?: { zoomFit?: boolean; animateZoom?: boolean; isPrivate?: boolean }
    ) => {
      const url = normalizeUserInputToUrl(rawUrl, state.searchEngine, state.customSearchUrl);
      const id = `n${Date.now()}${Math.floor(Math.random() * 1000)}`;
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

      const existingNodes = activeNodesRef.current;
      const pos = parentNode
        ? computeChildSpawnPosition(parentNode, existingNodes, frameW, frameH)
        : computeRootSpawnPosition(existingNodes, frameW, frameH);
      const maxZ = existingNodes.reduce((acc, n) => Math.max(acc, n.zIndex), 1);

      const newNode: CanvasFrameNode = {
        id,
        url,
        title: getDisplayHost(url),
        isPrivate: isPrivate || undefined,
        x: pos.x,
        y: pos.y,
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

        return {
          ...ws,
          camera: targetCam && !options?.animateZoom ? targetCam : ws.camera,
          nodes: [...ws.nodes, newNode],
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
  cameraRef.current = activeWorkspace.camera;
  createFrameRef.current = createFrame;

  // Expose live workspace list to nativeBridge right-click context menu
  (window as unknown as {
    __flownetGetWorkspaces?: () => Array<{
      id: string;
      name: string;
      icon: string;
      isPrivate?: boolean;
    }>;
  }).__flownetGetWorkspaces = () =>
    workspacesRef.current.map((w) => ({
      id: w.id,
      name: w.name,
      icon: w.icon,
      isPrivate: w.isPrivate,
    }));

  openLinkInWorkspaceRef.current = ({
    url: rawUrl,
    workspaceId,
    createNewCanvas,
    isPrivate,
  }) => {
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
      onTitle: ({ id, title }) => {
        setState((prev) => ({
          ...prev,
          workspaces: prev.workspaces.map((ws) => ({
            ...ws,
            nodes: ws.nodes.map((n) => (n.id === id ? { ...n, title } : n)),
          })),
        }));
      },
      onSpawnChild: ({ parentId, url, isPrivate }) => {
        const now = Date.now();
        if (
          lastChildSpawnRef.current.url === url &&
          now - lastChildSpawnRef.current.ts < 500
        ) {
          return;
        }
        lastChildSpawnRef.current = { url, ts: now };
        const parent = activeNodesRef.current.find((n) => n.id === parentId);
        createFrameRef.current(url, parent, {
          zoomFit: true,
          animateZoom: true,
          isPrivate,
        });
      },
      onOpenLinkInWorkspace: (payload) => {
        openLinkInWorkspaceRef.current(payload);
      },
      onDoubleRightClick: ({ id }) => {
        const target = activeNodesRef.current.find((n) => n.id === id);
        if (target) zoomFitToggleRef.current(target);
      },
      onShortcutFromFrame: ({ id, shortcut }) => {
        frameShortcutRef.current(id, shortcut);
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

  // Synchronize 2x Retina Locked DirectComposition GPU visuals BEFORE paint on every pan/zoom/resize
  // so the GPU card and DOM border/header commit on the same VSync frame with zero lag.
  useLayoutEffect(() => {
    if (!hydrated) return;

    const rect = viewportRef.current?.getBoundingClientRect();
    const vw = rect?.width || window.innerWidth;
    const vh = rect?.height || window.innerHeight;
    const cam = activeWorkspace.camera;

    const activeIds = new Set(activeWorkspace.nodes.map((n) => n.id));
    const syncList: Array<{
      id: string;
      screenX: number;
      screenY: number;
      logicalWidth: number;
      logicalHeight: number;
      scale: number;
      zIndex: number;
      visible: boolean;
    }> = [];

    for (const id of spawnedIdsRef.current) {
      if (!activeIds.has(id)) {
        syncList.push({
          id,
          screenX: 0,
          screenY: 0,
          logicalWidth: 640,
          logicalHeight: 480,
          scale: 1,
          zIndex: 0,
          visible: false,
        });
      }
    }

    const gap = 8;
    const splitCount = focusedNodeIds.length;

    for (const node of activeWorkspace.nodes) {
      const splitIdx = focusedNodeIds.indexOf(node.id);
      const hiddenByFocus = isInFocusMode && splitIdx === -1;

      let screenX: number;
      let screenY: number;
      let logicalW: number;
      let logicalH: number;
      let scale: number;

      if (splitIdx !== -1) {
        const paneW = (vw - 24 - gap * (splitCount - 1)) / splitCount;
        screenX = 12 + splitIdx * (paneW + gap);
        screenY = 104;
        logicalW = Math.max(200, paneW);
        logicalH = Math.max(200, vh - 116);
        scale = 1.0;
      } else {
        screenX = node.x * cam.zoom + cam.x;
        screenY = node.y * cam.zoom + cam.y;
        logicalW = node.width;
        logicalH = node.height;
        scale = cam.zoom;
      }

      const screenW = logicalW * scale;
      const screenH = logicalH * scale;
      const inViewport =
        !hiddenByFocus &&
        screenX + screenW > 0 &&
        screenY + screenH > 0 &&
        screenX < vw &&
        screenY < vh;

      if (!spawnedIdsRef.current.has(node.id)) {
        spawnedIdsRef.current.add(node.id);
        void spawnFrameWebview({
          id: node.id,
          url: node.url,
          screenX,
          screenY,
          logicalWidth: logicalW,
          logicalHeight: logicalH,
          scale,
          zIndex: node.zIndex,
          muted: Boolean(node.muted),
        }).then(() => {
          const darkOn =
            node.forceDark !== null && node.forceDark !== undefined
              ? node.forceDark
              : state.forceDarkSites;
          if (darkOn) {
            setTimeout(() => setFrameDarkMode(node.id, true, FORCE_DARK_SITE_CSS), 700);
          }
        });
      }

      syncList.push({
        id: node.id,
        screenX,
        screenY,
        logicalWidth: logicalW,
        logicalHeight: logicalH,
        scale,
        zIndex: node.zIndex,
        visible: inViewport,
      });
    }

    syncFrameBounds(syncList, overlayBlocking, isInFocusMode);
  }, [
    hydrated,
    activeWorkspace,
    focusedNodeIds,
    isInFocusMode,
    overlayBlocking,
    state.forceDarkSites,
  ]);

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

  const handleMoveNode = useCallback(
    (id: string, x: number, y: number) => {
      const origins = dragGroupOriginsRef.current;
      if (origins && origins[id] && Object.keys(origins).length > 1) {
        const dx = x - origins[id].x;
        const dy = y - origins[id].y;
        updateActiveWorkspace((ws) => ({
          ...ws,
          nodes: ws.nodes.map((n) => {
            const orig = origins[n.id];
            return orig
              ? { ...n, x: Math.round(orig.x + dx), y: Math.round(orig.y + dy) }
              : n;
          }),
        }));
        return;
      }
      updateActiveWorkspace((ws) => ({
        ...ws,
        nodes: ws.nodes.map((n) => (n.id === id ? { ...n, x, y } : n)),
      }));
    },
    [updateActiveWorkspace]
  );

  const transferNodeToWorkspace = useCallback(
    (nodeId: string, targetWorkspaceId: string) => {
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
              return {
                ...ws,
                nodes: ws.nodes.filter((n) => n.id !== nodeId),
                edges: ws.edges.filter((e) => e.sourceId !== nodeId && e.targetId !== nodeId),
              };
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
    for (const n of activeNodesRef.current) {
      if (groupIds.includes(n.id)) {
        origins[n.id] = { x: n.x, y: n.y };
      }
    }
    dragGroupOriginsRef.current = origins;
  }, []);

  const handleFrameDragPointerMove = useCallback(
    (_id: string, clientX: number, clientY: number) => {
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
      hoverDropWsRef.current = null;
      dragGroupOriginsRef.current = null;
      setHoverDropWorkspaceId(null);
      setDraggingNodeId(null);
      if (dragOpenedWsMenuRef.current) {
        dragOpenedWsMenuRef.current = false;
        setWorkspaceMenuOpen(false);
      }
      if (targetWsId && targetWsId !== activeWorkspace.id) {
        transferNodeToWorkspace(id, targetWsId);
      }
    },
    [activeWorkspace.id, transferNodeToWorkspace]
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

  const handleResizeNode = useCallback(
    (id: string, x: number, y: number, width: number, height: number) => {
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
      const remainingNodes = activeWorkspace.nodes.filter((n) => n.id !== id);
      const wasZoomedOnThis = zoomedNodeId === id || focusedNodeIds.includes(id);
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
      updateActiveWorkspace((ws) => ({
        ...ws,
        nodes: ws.nodes.filter((n) => n.id !== id),
        edges: ws.edges.filter((e) => e.sourceId !== id && e.targetId !== id),
      }));

      if (!wasZoomedOnThis) {
        if (selectedNodeId === id) setSelectedNodeId(null);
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

  const handleFitView = useCallback(() => {
    const rect = viewportRef.current?.getBoundingClientRect();
    if (!rect) return;
    setZoomedNodeId(null);
    updateCamera(() => computeFitCamera(activeWorkspace.nodes, rect.width, rect.height));
  }, [activeWorkspace.nodes, updateCamera]);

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
      const rect = viewportRef.current?.getBoundingClientRect();
      if (!rect) return;
      if (zoomedNodeId === node.id) {
        setZoomedNodeId(null);
        updateCamera(() => computeFitCamera(activeWorkspace.nodes, rect.width, rect.height));
      } else {
        handleSelectNode(node.id);
        setZoomedNodeId(node.id);
        updateCamera(() => computeZoomFitNodeCamera(node, rect.width, rect.height));
        focusFrameWebview(node.id);
      }
    },
    [zoomedNodeId, activeWorkspace.nodes, handleSelectNode, updateCamera]
  );

  const handleToggleZoomAtCursor = useCallback(
    (preferSelected = false) => {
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
    [activeWorkspace.nodes, zoomedNodeId, selectedNodeId, handleZoomFitToggle, handleFitView]
  );

  zoomFitToggleRef.current = handleZoomFitToggle;

  frameShortcutRef.current = (id: string, shortcut: string) => {
    if (shortcut === 'ctrl-tab') {
      if (carouselOpen) setCarouselOpen(false);
      else void openCarouselWithFreshPreviews();
    } else if (shortcut === 'ctrl-f') {
      setFocusedNodeIds((prev) => (prev.length > 0 ? [] : [id]));
    } else if (shortcut === 'ctrl-shift-space' || shortcut === 'shift-s') {
      setPaletteQuery('');
      setPaletteOpen((v) => !v);
    } else if (shortcut === 'four-finger-tap') {
      const now = Date.now();
      if (now - lastFourFingerAtRef.current < 320) return;
      lastFourFingerAtRef.current = now;
      handleToggleZoomAtCursor(false);
    } else if (shortcut === 'ctrl-shift-z') {
      handleToggleZoomAtCursor(true);
    } else if (shortcut === 'ctrl-b') {
      setBookmarksOpen((v) => !v);
    } else if (shortcut === 'ctrl-1') {
      setFocusedNodeIds([]);
      handleFitView();
    } else if (shortcut === 'ctrl-0') {
      if (isInFocusMode) setState((prev) => ({ ...prev, globalPageZoom: 1 }));
      else updateCamera((c) => ({ ...c, zoom: 1 }));
    } else if (shortcut === 'escape') {
      if (carouselOpen) setCarouselOpen(false);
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
          updateCamera(() => computeZoomFitNodeCamera(next, rect.width, rect.height));
        }
        focusFrameWebview(next.id);
      }
    }
  };

  const handleTidyLayout = useCallback(() => {
    if (activeWorkspace.nodes.length <= 1) return;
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

  // Split-screen insert from FocusCarousel
  const handleSplitInsert = useCallback((nodeId: string, insertIndex: number) => {
    setFocusedNodeIds((prev) => {
      const filtered = prev.filter((id) => id !== nodeId);
      const clampedIdx = Math.max(0, Math.min(filtered.length, insertIndex));
      filtered.splice(clampedIdx, 0, nodeId);
      return filtered;
    });
    setCarouselOpen(false);
  }, []);

  // MMB Pan & LMB Box Select on Canvas
  const handleCanvasPointerDown = (e: React.PointerEvent) => {
    if (e.button === 1) {
      e.preventDefault();
      cancelWheelZoomAnim();
      setZoomedNodeId(null);
      setIsPanning(true);

      const startX = e.clientX;
      const startY = e.clientY;
      const origX = activeWorkspace.camera.x;
      const origY = activeWorkspace.camera.y;

      const onMove = (ev: PointerEvent) => {
        updateCamera((cam) => ({
          ...cam,
          x: origX + (ev.clientX - startX),
          y: origY + (ev.clientY - startY),
        }));
      };
      const onUp = () => {
        setIsPanning(false);
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
      };

      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
      return;
    }

    if (e.button !== 0) return;
    e.preventDefault();
    cancelWheelZoomAnim();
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

  const handleCanvasDragOver = useCallback((e: React.DragEvent<HTMLDivElement>) => {
    // Never preventDefault on <browser> inside .frame-surface, or Gecko won't forward
    // OS/web dragover & drop events (files, images, links) to the website inside the frame!
    if (isInsideBrowserSurface(e.target)) return;
    e.preventDefault();
    if (e.dataTransfer) {
      e.dataTransfer.dropEffect = 'copy';
    }
  }, []);

  const handleCanvasDrop = useCallback(
    (e: React.DragEvent<HTMLDivElement>) => {
      // Let websites inside <browser> frames handle dropped files and content natively
      if (isInsideBrowserSurface(e.target)) return;
      const targetEl = e.target as HTMLElement | null;
      const rect = viewportRef.current?.getBoundingClientRect();
      if (!rect) return;
      const cam = cameraRef.current;
      const worldX = (e.clientX - rect.left - cam.x) / cam.zoom;
      const worldY = (e.clientY - rect.top - cam.y) / cam.zoom;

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
      }
    },
    [createImageFrame]
  );

  const handleCanvasContextMenu = (e: React.MouseEvent) => {
    if ((e.target as HTMLElement)?.closest?.('.frame-surface')) return;
    e.preventDefault();
    const now = Date.now();
    if (now - lastBgRightClickRef.current <= 360) {
      lastBgRightClickRef.current = 0;
      handleFitView();
    } else {
      lastBgRightClickRef.current = now;
    }
  };

  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (
        workspaceMenuOpen ||
        paletteOpen ||
        bookmarksOpen ||
        Boolean(bookmarkPromptNode) ||
        passwordsOpen ||
        downloadsOpen ||
        extensionsOpen ||
        settingsOpen ||
        carouselOpen
      ) {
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

      // Normal scroll inside any frame scrolls the webpage only, never canvas zoom
      if (overSurface) {
        return;
      }

      e.preventDefault();

      if (isInFocusMode) return;

      const rect = el.getBoundingClientRect();
      const px = e.clientX - rect.left;
      const py = e.clientY - rect.top;
      const rawDeltaY =
        e.deltaMode === 1 ? e.deltaY * 14 : e.deltaMode === 2 ? e.deltaY * 180 : e.deltaY;
      const factor = Math.exp(-rawDeltaY * 0.0014);
      setZoomedNodeId(null);

      const anim = wheelZoomAnimRef.current;
      const baseZoom = anim.rafId !== null ? anim.targetZoom : cameraRef.current.zoom;
      anim.targetZoom = clampZoom(baseZoom * factor);
      anim.px = px;
      anim.py = py;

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
            updateCamera((cam) => ({
              zoom: finalZoom,
              x: anim.px - (anim.px - cam.x) * ratio,
              y: anim.py - (anim.py - cam.y) * ratio,
            }));
            anim.rafId = null;
            return;
          }
          const alpha = 1 - Math.exp(-dt * 16);
          const nextZoom = clampZoom(cur.zoom + diff * alpha);
          const ratio = nextZoom / cur.zoom;
          updateCamera((cam) => ({
            zoom: nextZoom,
            x: anim.px - (anim.px - cam.x) * ratio,
            y: anim.py - (anim.py - cam.y) * ratio,
          }));
          anim.rafId = window.requestAnimationFrame(step);
        };
        anim.rafId = window.requestAnimationFrame(step);
      }
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => {
      el.removeEventListener('wheel', onWheel);
      cancelWheelZoomAnim();
    };
  }, [
    workspaceMenuOpen,
    paletteOpen,
    bookmarksOpen,
    bookmarkPromptNode,
    passwordsOpen,
    downloadsOpen,
    extensionsOpen,
    settingsOpen,
    activeExtPopup,
    carouselOpen,
    isInFocusMode,
    updateCamera,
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
      setPaletteSuggestions([]);
      setPaletteActiveIdx(-1);
      return;
    }

    const qLower = q.toLowerCase();
    const localMatches: Array<{ label: string; value: string; sub?: string; kind: 'search' | 'site' }> = [];
    const seenUrls = new Set<string>();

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
          });
        }
        if (localMatches.length >= 3) break;
      }
    }
    if (localMatches.length < 3) {
      for (const h of history) {
        if (
          h.title.toLowerCase().includes(qLower) ||
          h.url.toLowerCase().includes(qLower)
        ) {
          if (!seenUrls.has(h.url)) {
            seenUrls.add(h.url);
            localMatches.push({
              label: h.title || getDisplayHost(h.url),
              value: h.url,
              sub: getDisplayHost(h.url),
              kind: 'site',
            });
          }
          if (localMatches.length >= 3) break;
        }
      }
    }

    setPaletteSuggestions(localMatches);
    setPaletteActiveIdx(-1);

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
  }, [paletteOpen, paletteQuery, state.bookmarks, history]);

  // Global Hotkeys (remappable + Ctrl+Tab FocusCarousel)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (settingsOpen) return;
      const target = e.target as HTMLElement | null;
      const isEditable = Boolean(
        target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')
      );

      if (e.key === 'Escape') {
        if (frameExtMenu) {
          setFrameExtMenu(null);
        } else if (activeExtPopup) {
          closeExtensionPopup();
          setActiveExtPopup(null);
        } else if (carouselOpen) setCarouselOpen(false);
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

      // Ctrl+Tab opens FocusCarousel / Grid Switcher over the current page
      if ((e.ctrlKey || e.metaKey) && e.key === 'Tab') {
        if (activeWorkspace.nodes.some((n) => n.kind !== 'image')) {
          e.preventDefault();
          if (carouselOpen) setCarouselOpen(false);
          else void openCarouselWithFreshPreviews();
        }
        return;
      }

      const action = matchHotkeyEvent(e, state.hotkeys, isEditable);
      if (!action) return;

      e.preventDefault();
      e.stopPropagation();

      if (action === 'command-palette') {
        setPaletteQuery('');
        setPaletteOpen((v) => !v);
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
      } else if (action === 'toggle-focus') {
        if (isInFocusMode) setFocusedNodeIds([]);
        else if (selectedNodeId) setFocusedNodeIds([selectedNodeId]);
        else if (activeWorkspace.nodes[0]) setFocusedNodeIds([activeWorkspace.nodes[0].id]);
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

    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [
    settingsOpen,
    activeExtPopup,
    carouselOpen,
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
      className={`flownet-root ${isWindows ? '' : 'no-titlebar'}`}
      style={
        {
          '--flownet-accent': theme.accent,
          '--flownet-accent-soft': theme.accentSoft,
        } as React.CSSProperties
      }
    >
      {/* Layer 1: Base / Image + Blur */}
      <div
        className="bg-base-layer"
        style={{
          backgroundColor: theme.bg,
          backgroundImage:
            background.mode === 'image' && background.imageUrl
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
        className={`canvas-viewport ${isPanning ? 'panning' : ''}`}
        onPointerDown={handleCanvasPointerDown}
        onContextMenu={handleCanvasContextMenu}
        onDragOver={handleCanvasDragOver}
        onDrop={handleCanvasDrop}
      >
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
            return (
              <div
                key={ws.id}
                className={`canvas-world ${isWsActive ? 'workspace-active' : 'workspace-inactive'}`}
                aria-hidden={!isWsActive}
                style={
                  wsFocusMode || wsDomFullscreen
                    ? { transform: 'none' }
                    : {
                        transform: `translate3d(${ws.camera.x}px, ${ws.camera.y}px, 0) scale(${ws.camera.zoom})`,
                      }
                }
              >
                {isWsActive && !isInFocusMode && !wsDomFullscreen && (
                  <ProvenanceArrows
                    nodes={ws.nodes}
                    edges={ws.edges}
                    ancestorEdgeIds={lineage.ancestorEdgeIds}
                    descendantEdgeIds={lineage.descendantEdgeIds}
                    hasFocusedNode={Boolean(selectedNodeId)}
                    accentColor={theme.accent}
                  />
                )}

                {ws.nodes.map((node) => {
                  const splitIdx = isWsActive ? focusedNodeIds.indexOf(node.id) : -1;
                  const isNodeDomFs = wsDomFullscreen && domFullscreenNodeId === node.id;
                  const hiddenByFocus =
                    (wsDomFullscreen && !isNodeDomFs) ||
                    (!wsDomFullscreen && wsFocusMode && splitIdx === -1);
                  const frameIsActive = isWsActive && !hiddenByFocus;
                  const isBookmarked = state.bookmarks.some((b) => b.url === node.url);

                  return (
                    <CanvasFrame
                      key={node.id}
                      node={node}
                      preview={isWsActive && overlayBlocking ? thumbnails[node.id] : undefined}
                      zoom={ws.camera.zoom}
                      isActive={frameIsActive}
                      isHidden={hiddenByFocus}
                      isSelected={
                        isWsActive &&
                        (selectedNodeId === node.id || selectedNodeIds.includes(node.id))
                      }
                      isInLineage={isWsActive && lineage.lineageNodeIds.has(node.id)}
                      hasSelection={isWsActive && Boolean(selectedNodeId)}
                      isAudible={Boolean(audibleMap[node.id])}
                      isBookmarked={isBookmarked}
                      isMenuOpen={
                        isWsActive && Boolean(frameExtMenu && frameExtMenu.nodeId === node.id)
                      }
                      splitSlot={
                        splitIdx !== -1
                          ? { index: splitIdx, count: focusedNodeIds.length }
                          : null
                      }
                      isDomFullscreen={isNodeDomFs}
                      isPrivate={Boolean(ws.isPrivate || node.isPrivate)}
                      pageZoomHud={isWsActive ? framePageZoomHud[node.id] || null : null}
                      onResetPageZoom={handleResetFramePageZoom}
                      onHoverChange={(id, hovered) => {
                        if (hovered) {
                          hoveredNodeIdRef.current = id;
                        } else if (hoveredNodeIdRef.current === id) {
                          hoveredNodeIdRef.current = null;
                        }
                      }}
                      onSelect={handleSelectNode}
                      onMove={handleMoveNode}
                      onDragStart={handleFrameDragStart}
                      onDragPointerMove={handleFrameDragPointerMove}
                      onDragEnd={handleFrameDragEnd}
                      onFaviconDragStart={handleFaviconDragStart}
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
                      onBookmarkClick={(n) => setBookmarkPromptNode(n)}
                      onBranch={(parent) =>
                        createFrame('https://www.google.com', parent, {
                          zoomFit: true,
                          animateZoom: true,
                        })
                      }
                      onToggleFullscreen={(id) =>
                        setFocusedNodeIds((prev) =>
                          prev.includes(id) ? prev.filter((x) => x !== id) : [id]
                        )
                      }
                      onZoomFitToggle={handleZoomFitToggle}
                      onClose={handleCloseNode}
                    />
                  );
                })}
              </div>
            );
          })}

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

      {/* Top Workspace Switcher Pill (or Split Switcher + Downloads in Focus Mode) */}
      {isInFocusMode ? (
        <div
          className="workspace-pill-wrap focus-topbar-group"
          onPointerDown={(e) => e.stopPropagation()}
        >
          <button
            className="workspace-pill"
            onClick={() => void openCarouselWithFreshPreviews()}
            title="Switch or drag frames into split screen (Ctrl+Tab)"
          >
            <Columns2 size={14} />
            <span>
              {focusedNodeIds.length > 1
                ? `${focusedNodeIds.length}-Way Split`
                : 'Focus Mode'}
            </span>
            <kbd className="mini-kbd">Ctrl+Tab</kbd>
          </button>
          <button
            type="button"
            className={`focus-dl-btn ${activeDownloadInfo.active ? 'dl-active' : ''}`}
            onClick={() => setDownloadsOpen(true)}
            title={
              activeDownloadInfo.active
                ? `Downloads (${activeDownloadInfo.progress}%)`
                : 'Downloads'
            }
          >
            {activeDownloadInfo.active && (
              <svg
                className="dl-progress-ring"
                viewBox="0 0 34 34"
                aria-hidden="true"
              >
                <path
                  d="M 17 1 A 16 16 0 1 1 16.999 1 Z"
                  pathLength={100}
                  className="dl-ring-track"
                />
                <path
                  d="M 17 1 A 16 16 0 1 1 16.999 1 Z"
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
        </div>
      ) : (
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
          thumbnails={thumbnails}
          selectedNodeId={selectedNodeId}
          audibleMap={audibleMap}
          onHoverNode={(id) => void refreshThumbnail(id)}
          onFocusNode={(node) => {
            handleSelectNode(node.id);
            const rect = viewportRef.current?.getBoundingClientRect();
            if (rect) {
              updateCamera(() =>
                computeZoomFitNodeCamera(node, rect.width, rect.height)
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
            <button
              className="hud-btn"
              onClick={() => setSyncOpen(true)}
              title="Peer-to-Peer Sync & Shared History"
            >
              <Smartphone size={15} />
            </button>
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

      {/* Ctrl+Tab Focus Carousel & Split-Screen Switcher */}
      <FocusCarousel
        isOpen={carouselOpen}
        nodes={carouselNodes}
        focusedNodeIds={focusedNodeIds}
        thumbnails={thumbnails}
        onSelectNode={(id) => {
          setFocusedNodeIds([id]);
          setSelectedNodeId(id);
          setCarouselOpen(false);
        }}
        onSplitInsertNode={handleSplitInsert}
        onClose={() => setCarouselOpen(false)}
      />

      {/* Command Palette */}
      {paletteOpen && (
        <div className="modal-backdrop" onPointerDown={() => setPaletteOpen(false)}>
          <div className="command-palette" onPointerDown={(e) => e.stopPropagation()}>
            <form
              className="palette-row"
              onSubmit={(e) => {
                e.preventDefault();
                const picked =
                  paletteActiveIdx >= 0 && paletteSuggestions[paletteActiveIdx]
                    ? paletteSuggestions[paletteActiveIdx].value
                    : paletteQuery.trim();
                if (!picked) return;
                createFrame(picked, undefined, {
                  zoomFit: true,
                  isPrivate: palettePrivate || Boolean(activeWorkspace.isPrivate),
                });
                setPalettePrivate(false);
                setPaletteOpen(false);
              }}
            >
              <Search size={17} />
              <input
                ref={paletteInputRef}
                type="text"
                value={paletteQuery}
                onChange={(e) => setPaletteQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'ArrowDown' && paletteSuggestions.length > 0) {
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
                    onClick={() => {
                      createFrame(item.value, undefined, {
                        zoomFit: true,
                        isPrivate: palettePrivate || Boolean(activeWorkspace.isPrivate),
                      });
                      setPalettePrivate(false);
                      setPaletteOpen(false);
                    }}
                  >
                    <span className="palette-suggestion-icon">
                      <Search size={14} />
                    </span>
                    <span className="palette-suggestion-text">{item.label}</span>
                    {item.sub && <span className="palette-suggestion-sub">{item.sub}</span>}
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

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
        onDeleteBookmark={(id) =>
          setState((prev) => ({
            ...prev,
            bookmarks: prev.bookmarks.filter((b) => b.id !== id),
          }))
        }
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
        onOpenStoreUrl={(url) => createFrame(url)}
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
        hotkeys={state.hotkeys}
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
    </div>
  );
};

export default App;
