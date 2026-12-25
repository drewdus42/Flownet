import {
  BrowserExtensionInfo,
  DetectedBrowserExtension,
  DetectedBrowserSource,
  SyncInfo,
} from '../types';

export interface SyncFramePayload {
  id: string;
  screenX: number;
  screenY: number;
  logicalWidth: number;
  logicalHeight: number;
  scale: number;
  zIndex: number;
  visible: boolean;
}

export interface PasskeyVerifyResult {
  verified: boolean;
  method?: string;
  reason?: string;
}

export interface ExtensionInstallStatusPayload {
  status: 'downloading' | 'installed' | 'error';
  extId?: string;
  extension?: BrowserExtensionInfo;
  message: string;
}

export interface CredentialDetectedPayload {
  url: string;
  host: string;
  username: string;
  password: string;
}

export interface FrameContextMenuPayload {
  id: string;
  x: number;
  y: number;
  linkUrl: string;
  selectionText: string;
}

export interface DownloadItemInfo {
  id: string;
  filename: string;
  url: string;
  targetPath: string;
  state: 'downloading' | 'completed' | 'paused' | 'canceled' | 'failed';
  progress: number;
  currentBytes: number;
  totalBytes: number;
  startTime: number;
}

// Gecko XUL <browser> element interface (subset used by Flownet)
export interface GeckoBrowserElement extends HTMLElement {
  currentURI?: { spec?: string };
  contentTitle?: string;
  audioPlaying?: boolean;
  audioMuted?: boolean;
  fullZoom?: number;
  docShellIsActive?: boolean;
  browsingContext?: {
    mediaController?: {
      isAudible?: boolean;
      mute?: () => void;
      unmute?: () => void;
    };
    currentWindowGlobal?: {
      getActor?: (name: string) => {
        sendAsyncMessage?: (name: string, data?: unknown) => void;
        sendQuery?: (name: string, data?: unknown) => Promise<unknown>;
      };
    };
  };
  goBack?: () => void;
  goForward?: () => void;
  reload?: () => void;
  mute?: () => void;
  unmute?: () => void;
  addProgressListener?: (listener: unknown, flags?: number) => void;
  removeProgressListener?: (listener: unknown) => void;
}

interface GeckoGlobals {
  ChromeUtils?: {
    importESModule: (url: string) => Record<string, unknown>;
  };
  Ci?: {
    nsIWebProgress: {
      NOTIFY_LOCATION: number;
      NOTIFY_STATE_DOCUMENT: number;
      NOTIFY_STATE_NETWORK?: number;
    };
    nsIWebProgressListener: Record<string, number>;
  };
  windowState?: number;
  STATE_MAXIMIZED?: number;
  STATE_MINIMIZED?: number;
  STATE_NORMAL?: number;
  minimize?: () => void;
  maximize?: () => void;
  restore?: () => void;
}

const geckoWin = window as unknown as GeckoGlobals;
const browsers = new Map<string, GeckoBrowserElement>();
const browserAudibleState = new Map<string, boolean>();
const progressListeners = new Map<string, unknown>();
const eventListeners = new Map<string, Set<(payload: unknown) => void>>();

let globalPageZoom = 1.0;
let actorBridgeInstalled = false;
const lastMouseNavButtonAt = new Map<number, number>();

function shouldEmitMouseNavButton(button: number): boolean {
  const now = Date.now();
  const last = lastMouseNavButtonAt.get(button) || 0;
  if (now - last < 120) return false;
  lastMouseNavButtonAt.set(button, now);
  return true;
}

let lastDraggedWebImage: {
  parentId: string;
  imageUrl: string;
  alt: string;
  ts: number;
} | null = null;

export function consumeDraggedWebImage(): {
  parentId: string;
  imageUrl: string;
  alt: string;
} | null {
  const item = lastDraggedWebImage;
  lastDraggedWebImage = null;
  if (!item || Date.now() - item.ts > 15000) return null;
  return { parentId: item.parentId, imageUrl: item.imageUrl, alt: item.alt };
}

let lastDraggedWebLink: {
  parentId: string;
  url: string;
  title: string;
  ts: number;
} | null = null;

export function peekDraggedWebLink(): {
  parentId: string;
  url: string;
  title: string;
} | null {
  const item = lastDraggedWebLink;
  if (!item || Date.now() - item.ts > 15000) return null;
  return { parentId: item.parentId, url: item.url, title: item.title };
}

export function consumeDraggedWebLink(): {
  parentId: string;
  url: string;
  title: string;
} | null {
  const item = lastDraggedWebLink;
  lastDraggedWebLink = null;
  if (!item || Date.now() - item.ts > 15000) return null;
  return { parentId: item.parentId, url: item.url, title: item.title };
}

function ensureActorBridgeListener(): void {
  if (actorBridgeInstalled) return;
  actorBridgeInstalled = true;

  // Ensure FlownetContent JSWindowActor is registered (idempotent fallback if flownet.cfg ran early)
  try {
    const cu = (window as unknown as {
      ChromeUtils?: {
        registerWindowActor?: (name: string, options: unknown) => void;
      };
    }).ChromeUtils;
    cu?.registerWindowActor?.('FlownetContent', {
      parent: {
        esModuleURI: 'chrome://flownet/content/actors/FlownetContentParent.sys.mjs',
      },
      child: {
        esModuleURI: 'chrome://flownet/content/actors/FlownetContentChild.sys.mjs',
        events: {
          auxclick: { capture: true },
          mousedown: { capture: true },
          mouseup: { capture: true },
          contextmenu: { capture: true },
          keydown: { capture: true },
          submit: { capture: true },
          dragstart: { capture: true },
          focusin: { capture: true },
          click: { capture: true },
          input: { capture: true },
        },
      },
      allFrames: true,
      includeChrome: false,
      safeForUntrustedWebProcess: true,
    });
  } catch (_) {
    // Already registered by flownet.cfg
  }

  window.addEventListener('flownet-actor-event', (ev) => {
    const detail = (ev as CustomEvent<{ event?: string; payload?: unknown }>).detail;
    if (!detail?.event) return;
    if (detail.event === 'dismiss-context-menu') {
      closeFlownetContextMenu();
      return;
    }
    if (detail.event === 'image-drag-start') {
      const p = (detail.payload || {}) as {
        parentId?: string;
        imageUrl?: string;
        alt?: string;
      };
      if (p.parentId && p.imageUrl) {
        lastDraggedWebImage = {
          parentId: p.parentId,
          imageUrl: p.imageUrl,
          alt: p.alt || '',
          ts: Date.now(),
        };
      }
      return;
    }
    if (detail.event === 'link-drag-start') {
      const p = (detail.payload || {}) as {
        parentId?: string;
        url?: string;
        title?: string;
      };
      if (p.parentId && p.url) {
        lastDraggedWebLink = {
          parentId: p.parentId,
          url: p.url,
          title: p.title || '',
          ts: Date.now(),
        };
      }
      return;
    }
    if (detail.event === 'frame-nav') {
      const p = (detail.payload || {}) as { id?: string; action?: string };
      if (p.id && (p.action === 'back' || p.action === 'forward')) {
        frameAction(p.id, p.action);
      }
      return;
    }
    if (detail.event === 'frame-mouse-button') {
      const p = (detail.payload || {}) as {
        id?: string;
        button?: number;
        ctrlKey?: boolean;
        shiftKey?: boolean;
        altKey?: boolean;
        metaKey?: boolean;
      };
      if (typeof p.button === 'number' && shouldEmitMouseNavButton(p.button)) {
        emitBridgeEvent('frame-mouse-button', p);
      }
      return;
    }
    if (detail.event === 'frame-context-menu') {
      const p = (detail.payload || {}) as {
        id?: string;
        screenX?: number;
        screenY?: number;
        linkUrl?: string;
        linkText?: string;
        imageUrl?: string;
        selectionText?: string;
        isEditable?: boolean;
        inFrame?: boolean;
        frameUrl?: string;
        pageUrl?: string;
        docLang?: string;
      };
      const br = p.id ? browsers.get(p.id) : undefined;
      if (p.id && br) {
        showFlownetContextMenu(p.id, br, p);
      }
      return;
    }
    emitBridgeEvent(detail.event, detail.payload);
  });

  // Chrome-level Right-hold + Left-click rocker & Ctrl + 2-finger tap / Ctrl + Right-click zoom toggle
  let chromeRockerTriggered = false;
  window.addEventListener(
    'mousedown',
    (ev) => {
      if (ev.button === 3 || ev.button === 4) {
        if (document.querySelector('.hotkey-bind-btn.recording')) return;
        ev.preventDefault();
        ev.stopPropagation();
        if (!shouldEmitMouseNavButton(ev.button)) return;
        const el = document.elementFromPoint(ev.clientX, ev.clientY);
        const frameEl = el?.closest?.('[data-node-id]') as HTMLElement | null;
        const targetId = frameEl?.dataset?.nodeId || '';
        emitBridgeEvent('frame-mouse-button', {
          id: targetId,
          button: ev.button,
          ctrlKey: Boolean(ev.ctrlKey),
          shiftKey: Boolean(ev.shiftKey),
          altKey: Boolean(ev.altKey),
          metaKey: Boolean(ev.metaKey),
        });
        return;
      }
      if (ev.button === 2) {
        chromeRockerTriggered = false;
        if (ev.ctrlKey && !ev.altKey && !ev.metaKey) {
          const targetEl = ev.target as HTMLElement | null;
          if (!targetEl?.closest?.('.frame-surface')) {
            chromeRockerTriggered = true;
            ev.preventDefault();
            ev.stopPropagation();
            const el = document.elementFromPoint(ev.clientX, ev.clientY);
            const frameEl = el?.closest?.('[data-node-id]') as HTMLElement | null;
            const targetId = frameEl?.dataset?.nodeId || '';
            if (targetId) {
              emitBridgeEvent('frame-dbl-right-click', { id: targetId });
            } else {
              emitBridgeEvent('frame-shortcut', { id: '', shortcut: 'ctrl-1' });
            }
          }
        }
      } else if (ev.button === 0 && (ev.buttons & 2) !== 0) {
        chromeRockerTriggered = true;
        ev.preventDefault();
        ev.stopPropagation();
        const el = document.elementFromPoint(ev.clientX, ev.clientY);
        const frameEl = el?.closest?.('[data-node-id]') as HTMLElement | null;
        const targetId = frameEl?.dataset?.nodeId || '';
        if (targetId) {
          emitBridgeEvent('frame-dbl-right-click', { id: targetId });
        } else {
          emitBridgeEvent('frame-shortcut', { id: '', shortcut: 'ctrl-1' });
        }
      }
    },
    true
  );
  window.addEventListener(
    'AppCommand',
    (ev) => {
      const cmdEv = ev as Event & { command?: string };
      if (cmdEv.command !== 'Back' && cmdEv.command !== 'Forward') return;
      if (document.querySelector('.hotkey-bind-btn.recording')) return;
      ev.preventDefault();
      ev.stopPropagation();
      const button = cmdEv.command === 'Back' ? 3 : 4;
      if (!shouldEmitMouseNavButton(button)) return;
      emitBridgeEvent('frame-mouse-button', {
        id: '',
        button,
        ctrlKey: false,
        shiftKey: false,
        altKey: false,
        metaKey: false,
      });
    },
    true
  );

  window.addEventListener(
    'contextmenu',
    (ev) => {
      if (chromeRockerTriggered) {
        chromeRockerTriggered = false;
        ev.preventDefault();
        ev.stopPropagation();
      }
    },
    true
  );

  // Chrome-level 4-finger touch tap (for touchscreens / raw multi-touch devices)
  let chromeTouchGesture: {
    startTime: number;
    maxCount: number;
    moved: boolean;
    starts: Map<number, { x: number; y: number }>;
    avgX: number;
    avgY: number;
    inSurface: boolean;
  } | null = null;
  window.addEventListener(
    'touchstart',
    (ev) => {
      const count = ev.touches ? ev.touches.length : 0;
      const now = Date.now();
      const targetEl = ev.target as HTMLElement | null;
      const inSurface = Boolean(targetEl?.closest?.('.frame-surface'));
      if (!chromeTouchGesture || now - chromeTouchGesture.startTime > 600) {
        chromeTouchGesture = {
          startTime: now,
          maxCount: count,
          moved: false,
          starts: new Map(),
          avgX: 0,
          avgY: 0,
          inSurface,
        };
      }
      chromeTouchGesture.maxCount = Math.max(chromeTouchGesture.maxCount, count);
      let sx = 0;
      let sy = 0;
      for (const t of Array.from(ev.touches || [])) {
        if (!chromeTouchGesture.starts.has(t.identifier)) {
          chromeTouchGesture.starts.set(t.identifier, { x: t.clientX, y: t.clientY });
        }
        sx += t.clientX;
        sy += t.clientY;
      }
      if (count > 0) {
        chromeTouchGesture.avgX = sx / count;
        chromeTouchGesture.avgY = sy / count;
      }
    },
    true
  );
  window.addEventListener(
    'touchmove',
    (ev) => {
      if (!chromeTouchGesture) return;
      for (const t of Array.from(ev.touches || [])) {
        const origin = chromeTouchGesture.starts.get(t.identifier);
        if (origin && Math.hypot(t.clientX - origin.x, t.clientY - origin.y) > 32) {
          chromeTouchGesture.moved = true;
          break;
        }
      }
    },
    true
  );
  window.addEventListener(
    'touchend',
    (ev) => {
      if (!chromeTouchGesture) return;
      if (!ev.touches || ev.touches.length === 0) {
        const g = chromeTouchGesture;
        chromeTouchGesture = null;
        if (!g.inSurface && g.maxCount === 4 && !g.moved && Date.now() - g.startTime <= 450) {
          ev.preventDefault();
          ev.stopPropagation();
          const el = document.elementFromPoint(g.avgX, g.avgY);
          const frameEl = el?.closest?.('[data-node-id]') as HTMLElement | null;
          const targetId = frameEl?.dataset?.nodeId || '';
          if (targetId) {
            emitBridgeEvent('frame-dbl-right-click', { id: targetId });
          } else {
            emitBridgeEvent('frame-shortcut', { id: '', shortcut: 'ctrl-1' });
          }
        }
      }
    },
    true
  );
  window.addEventListener(
    'touchcancel',
    () => {
      chromeTouchGesture = null;
    },
    true
  );

  // Native Windows Precision Touchpad 4-finger tap trigger (F20 sent by Flownet.exe launcher)
  window.addEventListener(
    'keydown',
    (ev) => {
      if (ev.key === 'F20') {
        ev.preventDefault();
        ev.stopPropagation();
        emitBridgeEvent('frame-shortcut', { id: '', shortcut: 'four-finger-tap' });
      }
    },
    true
  );
}

export function isNativeRuntime(): boolean {
  return true;
}

export function emitBridgeEvent(event: string, payload: unknown): void {
  const set = eventListeners.get(event);
  if (!set) return;
  for (const fn of set) {
    try {
      fn(payload);
    } catch (_) {
      // ignore listener error
    }
  }
}

const HTML_NS = 'http://www.w3.org/1999/xhtml';
let activeContextMenuEl: HTMLDivElement | null = null;
let lastContextMenuClientPos: { x: number; y: number } | null = null;
let extPopupWinInterceptorInstalled = false;

interface CanvasMenuWorkspaceInfo {
  id: string;
  name: string;
  icon: string;
  isPrivate?: boolean;
}

interface FrameContextInfo {
  activeWorkspaceId: string;
  workspaces: CanvasMenuWorkspaceInfo[];
  keepAlive: boolean;
  inSavedSplit: boolean;
  branchNodeIds: string[];
  wholeBranchNodeIds: string[];
  selectedNodeIds: string[];
}

function getFrameContextInfo(frameId?: string): FrameContextInfo {
  const w = window as unknown as {
    __flownetGetFrameContextInfo?: (id?: string) => FrameContextInfo;
    __flownetGetWorkspaces?: () => CanvasMenuWorkspaceInfo[];
    __flownetGetFrameKeepAlive?: (id: string) => boolean;
  };
  if (typeof w.__flownetGetFrameContextInfo === 'function') {
    return w.__flownetGetFrameContextInfo(frameId);
  }
  return {
    activeWorkspaceId: '',
    workspaces: typeof w.__flownetGetWorkspaces === 'function' ? w.__flownetGetWorkspaces() : [],
    keepAlive: frameId && typeof w.__flownetGetFrameKeepAlive === 'function'
      ? w.__flownetGetFrameKeepAlive(frameId)
      : false,
    inSavedSplit: false,
    branchNodeIds: [],
    wholeBranchNodeIds: [],
    selectedNodeIds: [],
  };
}

function appendCanvasSubmenu(
  menu: HTMLDivElement,
  label: string,
  menuX: number,
  workspaces: CanvasMenuWorkspaceInfo[],
  onPickWorkspace: (workspaceId: string) => void,
  onCreateNew: (isPrivate: boolean) => void
): void {
  const subWrap = document.createElementNS(HTML_NS, 'div') as HTMLDivElement;
  subWrap.style.cssText = 'position: relative; width: 100%;';

  const subTrigger = document.createElementNS(HTML_NS, 'button') as HTMLButtonElement;
  subTrigger.type = 'button';
  subTrigger.style.cssText = `
    display: flex;
    align-items: center;
    justify-content: space-between;
    width: 100%;
    text-align: left;
    padding: 7px 10px;
    border: none;
    border-radius: 6px;
    background: transparent;
    color: #f3f4f6;
    font-size: 13px;
    cursor: pointer;
    white-space: nowrap;
  `;
  const subLabel = document.createElementNS(HTML_NS, 'span') as HTMLSpanElement;
  subLabel.textContent = label;
  const subArrow = document.createElementNS(HTML_NS, 'span') as HTMLSpanElement;
  subArrow.textContent = '▸';
  subArrow.style.cssText = 'color: #9ca3af; font-size: 11px; margin-left: 12px;';
  subTrigger.append(subLabel, subArrow);

  const openLeft = menuX + 470 > window.innerWidth;
  const subBridge = document.createElementNS(HTML_NS, 'div') as HTMLDivElement;
  subBridge.style.cssText = `
    display: none;
    position: absolute;
    top: -6px;
    ${openLeft ? 'right: 100%; padding-right: 6px;' : 'left: 100%; padding-left: 6px;'}
    z-index: 1000000;
  `;
  const subMenu = document.createElementNS(HTML_NS, 'div') as HTMLDivElement;
  subMenu.style.cssText = `
    min-width: 210px;
    max-width: 280px;
    max-height: 320px;
    overflow-y: auto;
    background: rgba(18, 20, 30, 0.98);
    border: 1px solid rgba(255, 255, 255, 0.16);
    border-radius: 10px;
    padding: 5px;
    box-shadow: 0 16px 40px rgba(0, 0, 0, 0.7);
  `;
  subBridge.appendChild(subMenu);

  const addSubItem = (
    itemLabel: string,
    onClick: () => void,
    color = '#f3f4f6',
    hoverBg = 'rgba(124, 140, 255, 0.24)'
  ) => {
    const b = document.createElementNS(HTML_NS, 'button') as HTMLButtonElement;
    b.type = 'button';
    b.textContent = itemLabel;
    b.style.cssText = `
      display: block;
      width: 100%;
      text-align: left;
      padding: 7px 10px;
      border: none;
      border-radius: 6px;
      background: transparent;
      color: ${color};
      font-size: 13px;
      cursor: pointer;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    `;
    b.addEventListener('mouseenter', () => {
      b.style.background = hoverBg;
    });
    b.addEventListener('mouseleave', () => {
      b.style.background = 'transparent';
    });
    b.addEventListener('click', (e) => {
      e.stopPropagation();
      closeFlownetContextMenu();
      onClick();
    });
    subMenu.appendChild(b);
  };

  for (const ws of workspaces) {
    const tag = ws.isPrivate ? ' (Private)' : '';
    addSubItem(
      `${ws.icon} ${ws.name}${tag}`,
      () => onPickWorkspace(ws.id),
      ws.isPrivate ? '#d8b4fe' : '#f3f4f6',
      ws.isPrivate ? 'rgba(168, 85, 247, 0.24)' : 'rgba(124, 140, 255, 0.24)'
    );
  }

  if (workspaces.length > 0) {
    const subSep = document.createElementNS(HTML_NS, 'div') as HTMLDivElement;
    subSep.style.cssText = 'height: 1px; background: rgba(255,255,255,0.1); margin: 4px 6px;';
    subMenu.appendChild(subSep);
  }

  addSubItem('+ New Canvas', () => onCreateNew(false));
  addSubItem(
    '+ New Private Canvas',
    () => onCreateNew(true),
    '#d8b4fe',
    'rgba(168, 85, 247, 0.24)'
  );

  let closeSubTimer: number | null = null;
  const openSub = () => {
    if (closeSubTimer !== null) {
      window.clearTimeout(closeSubTimer);
      closeSubTimer = null;
    }
    subTrigger.style.background = 'rgba(124, 140, 255, 0.24)';
    subBridge.style.display = 'block';
  };
  const scheduleCloseSub = () => {
    if (closeSubTimer !== null) window.clearTimeout(closeSubTimer);
    closeSubTimer = window.setTimeout(() => {
      closeSubTimer = null;
      subTrigger.style.background = 'transparent';
      subBridge.style.display = 'none';
    }, 220);
  };

  subWrap.addEventListener('mouseenter', openSub);
  subWrap.addEventListener('mouseleave', scheduleCloseSub);
  subBridge.addEventListener('mouseenter', openSub);
  subBridge.addEventListener('mouseleave', scheduleCloseSub);

  subWrap.append(subTrigger, subBridge);
  menu.appendChild(subWrap);
}

let activeExtContextMenuPopup: Element | null = null;

function resolveExtIdFromUrl(url: string): string {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'moz-extension:') return '';
    const uuid = parsed.hostname.toLowerCase();
    const w = window as unknown as {
      Services?: {
        prefs?: { getStringPref?: (key: string, def: string) => string };
        io?: { newURI?: (spec: string) => unknown };
      };
      WebExtensionPolicy?: {
        getByURI?: (uri: unknown) => { id?: string } | null;
      };
    };
    try {
      const uri = w.Services?.io?.newURI?.(url);
      const id = uri ? w.WebExtensionPolicy?.getByURI?.(uri)?.id : '';
      if (id) return id;
    } catch (_) {}
    const raw = w.Services?.prefs?.getStringPref?.('extensions.webextensions.uuids', '{}') || '{}';
    const map = JSON.parse(raw) as Record<string, string>;
    for (const [extId, extUuid] of Object.entries(map)) {
      if (String(extUuid).toLowerCase() === uuid) return extId;
    }
  } catch (_) {}
  return '';
}

function extractFirstUrlFromWindowArgs(win: Window): string {
  try {
    const args = (win as unknown as { arguments?: ArrayLike<unknown> }).arguments;
    if (!args || args.length === 0) return '';
    const first = args[0] as {
      data?: string;
      length?: number;
      queryElementAt?: (idx: number, iid: unknown) => { data?: string };
      QueryInterface?: (iid: unknown) => { data?: string };
    } | string | null;
    if (typeof first === 'string') return first;
    const Ci = (window as unknown as {
      Ci?: { nsISupportsString?: unknown; nsIArray?: unknown };
    }).Ci;
    if (first && typeof first === 'object') {
      if (typeof first.data === 'string' && first.data) return first.data;
      if (typeof first.QueryInterface === 'function' && Ci?.nsISupportsString) {
        try {
          const s = first.QueryInterface(Ci.nsISupportsString);
          if (typeof s?.data === 'string' && s.data) return s.data;
        } catch (_) {}
      }
      if (
        typeof first.queryElementAt === 'function' &&
        typeof first.length === 'number' &&
        first.length > 0 &&
        Ci?.nsISupportsString
      ) {
        try {
          const item = first.queryElementAt(0, Ci.nsISupportsString);
          if (typeof item?.data === 'string' && item.data) return item.data;
        } catch (_) {}
      }
    }
  } catch (_) {}
  return '';
}

function isWebExtPopupWindow(win: Window): boolean {
  try {
    const args = (win as unknown as { arguments?: ArrayLike<unknown> }).arguments;
    const bag = args?.[1] as { getPropertyAsBool?: (k: string) => boolean } | null | undefined;
    if (bag && typeof bag.getPropertyAsBool === 'function') {
      try {
        if (bag.getPropertyAsBool('web-extension-popup-window')) return true;
      } catch (_) {}
    }
  } catch (_) {}
  return false;
}

function installExtensionPopupWindowInterceptor(): void {
  if (extPopupWinInterceptorInstalled) return;
  extPopupWinInterceptorInstalled = true;
  try {
    const w = window as unknown as {
      Services?: {
        ww?: {
          registerNotification?: (obs: unknown) => void;
        };
      };
    };
    const observer = {
      observe(subject: unknown, topic?: string) {
        if (topic !== 'domwindowopened') return;
        const opened = subject as Window & {
          __flownetCheckedPopup?: boolean;
          outerWidth?: number;
          outerHeight?: number;
          moveTo?: (x: number, y: number) => void;
          close?: () => void;
        };
        if (!opened || opened === window || opened.__flownetCheckedPopup) return;
        opened.__flownetCheckedPopup = true;

        let handled = false;
        const handlePopup = () => {
          if (handled) return;
          try {
            const loc = String(opened.location?.href || '');
            // Ignore Flownet's own window
            if (loc.startsWith('chrome://flownet/')) return;
            const url = extractFirstUrlFromWindowArgs(opened);
            const isExtPopup =
              isWebExtPopupWindow(opened) &&
              Boolean(url && url.toLowerCase().startsWith('moz-extension://'));
            if (!isExtPopup) return;
            handled = true;

            const width =
              typeof opened.outerWidth === 'number' && opened.outerWidth >= 200
                ? opened.outerWidth
                : 410;
            const height =
              typeof opened.outerHeight === 'number' && opened.outerHeight >= 180
                ? opened.outerHeight
                : 560;

            // Hide the native OS window immediately BEFORE first paint so zero flash appears
            try {
              const Ci = (window as unknown as {
                Ci?: {
                  nsIInterfaceRequestor?: unknown;
                  nsIWebNavigation?: unknown;
                  nsIDocShellTreeItem?: unknown;
                  nsIBaseWindow?: unknown;
                };
              }).Ci;
              if (Ci?.nsIInterfaceRequestor && Ci?.nsIWebNavigation && Ci?.nsIDocShellTreeItem && Ci?.nsIBaseWindow) {
                const req = (opened as unknown as {
                  QueryInterface?: (iid: unknown) => { getInterface: (iid: unknown) => { QueryInterface: (iid: unknown) => { treeOwner?: { QueryInterface: (iid: unknown) => { visibility: boolean } } } } };
                }).QueryInterface?.(Ci.nsIInterfaceRequestor);
                const baseWin = req
                  ?.getInterface(Ci.nsIWebNavigation)
                  ?.QueryInterface(Ci.nsIDocShellTreeItem)
                  ?.treeOwner?.QueryInterface(Ci.nsIBaseWindow);
                if (baseWin) baseWin.visibility = false;
              }
            } catch (_) {}
            try {
              opened.moveTo?.(-32000, -32000);
              opened.resizeTo?.(1, 1);
            } catch (_) {}
            try {
              if (opened.document?.documentElement) {
                opened.document.documentElement.style.opacity = '0';
              }
            } catch (_) {}

            const extId = resolveExtIdFromUrl(url);
            const cardId = selectedFrameTabId || '';
            const targetBrowser = cardId ? browsers.get(cardId) : undefined;
            const pageUrl = targetBrowser?.currentURI?.spec || '';
            const pageTitle = targetBrowser?.contentTitle || '';

            // Anchor directly beneath the active frame's top bar (same spot as clicking the extension button)
            let posX = Math.round((window.innerWidth - width) / 2);
            let posY = 64;
            const frameEl = cardId
              ? (document.querySelector(`[data-node-id="${cardId}"]`) as HTMLElement | null)
              : null;
            const headerEl = frameEl?.querySelector('.frame-header') as HTMLElement | null;
            const pinnedBtn = extId
              ? (frameEl?.querySelector(`[data-ext-id="${extId}"]`) as HTMLElement | null)
              : null;
            const menuBtn = frameEl?.querySelector('.frame-right-btns') as HTMLElement | null;
            if (pinnedBtn) {
              const r = pinnedBtn.getBoundingClientRect();
              posX = Math.round(r.right - width);
              posY = Math.round(r.bottom + 8);
            } else if (menuBtn) {
              const r = menuBtn.getBoundingClientRect();
              posX = Math.round(r.right - width);
              posY = Math.round(r.bottom + 8);
            } else if (headerEl) {
              const r = headerEl.getBoundingClientRect();
              posX = Math.round(r.right - width - 12);
              posY = Math.round(r.bottom + 8);
            } else if (lastContextMenuClientPos) {
              posX = lastContextMenuClientPos.x;
              posY = lastContextMenuClientPos.y;
            }

            openExtensionPopup({
              extId,
              cardId,
              url,
              pageUrl,
              pageTitle,
              screenX: posX,
              screenY: posY,
              width,
              height,
              skipActionTrigger: true,
            });

            // Close the hidden temporary OS window as soon as DOMContentLoaded resolves
            let closed = false;
            const closeTemp = () => {
              if (closed) return;
              closed = true;
              try {
                opened.close?.();
              } catch (_) {}
            };
            try {
              opened.addEventListener('DOMContentLoaded', () => window.setTimeout(closeTemp, 0), { once: true });
            } catch (_) {}
            window.setTimeout(closeTemp, 40);
          } catch (_) {}
        };

        // Check immediately (arguments may already be attached), and also on DOMContentLoaded
        handlePopup();
        if (!handled) {
          try {
            opened.addEventListener('DOMContentLoaded', handlePopup, { once: true });
          } catch (_) {}
        }
      },
    };
    w.Services?.ww?.registerNotification?.(observer);
  } catch (err) {
    console.warn('[Flownet] Failed to install ext popup window interceptor:', err);
  }
}

function ensureExtContextMenuHost(): Element | null {
  try {
    const existing = document.getElementById('contentAreaContextMenu');
    if (existing) return existing;

    const host = document.createElementNS(HTML_NS, 'div') as HTMLDivElement;
    host.id = 'flownet-ext-menu-shim-host';
    host.style.cssText = 'position:fixed;left:-9999px;top:-9999px;width:0;height:0;overflow:hidden;pointer-events:none;visibility:hidden;';

    const makePopup = (popupId: string) => {
      const p = document.createElementNS(
        'http://www.mozilla.org/keymaster/gatekeeper/there.is.only.xul',
        'menupopup'
      ) as Element & {
        documentGlobal?: Window;
      };
      p.id = popupId;
      if (!('documentGlobal' in p)) {
        Object.defineProperty(p, 'documentGlobal', {
          configurable: true,
          get() {
            return window;
          },
        });
      }
      host.appendChild(p);
      return p;
    };

    const mainPopup = makePopup('contentAreaContextMenu');
    // Stubs expected by Firefox's ext-menus.js menuTracker.onWindowOpen
    for (const stubId of [
      'placesContext',
      'menu_ToolsPopup',
      'tabContextMenu',
      'sidebar-bookmarks-context-menu',
    ]) {
      if (!document.getElementById(stubId)) {
        makePopup(stubId);
      }
    }
    (document.body || document.documentElement).appendChild(host);
    return mainPopup;
  } catch {
    return null;
  }
}

function notifyExtContextMenuHidden(): void {
  if (!activeExtContextMenuPopup) return;
  const popup = activeExtContextMenuPopup;
  activeExtContextMenuPopup = null;
  try {
    popup.dispatchEvent(new Event('popuphidden', { bubbles: false }));
  } catch (_) {}
}

function appendWebExtensionMenuItems(
  menu: HTMLDivElement,
  menuX: number,
  frameId: string,
  browser: GeckoBrowserElement,
  data: {
    linkUrl?: string;
    linkText?: string;
    imageUrl?: string;
    selectionText?: string;
    isEditable?: boolean;
    inFrame?: boolean;
    frameUrl?: string;
    pageUrl?: string;
  }
): void {
  try {
    ensureGBrowserShim();
    const xulMenu = ensureExtContextMenuHost();
    if (!xulMenu) return;
    // Clear any leftovers before asking ext-menus.js to populate
    try {
      xulMenu.dispatchEvent(new Event('popuphidden', { bubbles: false }));
    } catch (_) {}
    while (xulMenu.firstChild) {
      xulMenu.firstChild.remove();
    }

    const w = window as unknown as GeckoGlobals & {
      Services?: {
        obs?: {
          notifyObservers?: (subject: unknown, topic: string, data?: string) => void;
        };
      };
    };
    const obs = w.Services?.obs;
    if (!obs?.notifyObservers) return;

    const nativeTab = frameTabs.get(frameId) || browserToTab.get(browser) || null;
    const pageUrl = data.pageUrl || browser.currentURI?.spec || '';
    const contextData: Record<string, unknown> = {
      menu: xulMenu,
      tab: nativeTab,
      pageUrl,
      onLink: Boolean(data.linkUrl),
      onImage: Boolean(data.imageUrl),
      onVideo: false,
      onAudio: false,
      onPassword: false,
      onEditable: Boolean(data.isEditable),
      isTextSelected: Boolean(data.selectionText),
      inFrame: Boolean(data.inFrame),
    };
    if (data.linkUrl) {
      contextData.linkUrl = data.linkUrl;
      contextData.linkText = data.linkText || '';
    }
    if (data.imageUrl) {
      contextData.srcUrl = data.imageUrl;
      contextData.mediaType = 'image';
    }
    if (data.selectionText) {
      contextData.selectionText = data.selectionText;
    }
    if (data.inFrame && data.frameUrl) {
      contextData.frameUrl = data.frameUrl;
    }

    obs.notifyObservers({ wrappedJSObject: contextData }, 'on-build-contextmenu');

    const rawChildren = Array.from(xulMenu.children);
    if (rawChildren.length === 0) return;

    activeExtContextMenuPopup = xulMenu;

    const triggerXulCommand = (xulEl: Element) => {
      try {
        const ev = new MouseEvent('command', {
          bubbles: false,
          cancelable: true,
          button: 0,
        });
        xulEl.dispatchEvent(ev);
      } catch {
        try {
          xulEl.dispatchEvent(new Event('command', { bubbles: false, cancelable: true }));
        } catch (_) {}
      }
      closeFlownetContextMenu();
    };

    const renderList = (container: HTMLDivElement, nodes: Element[], depth: number) => {
      let emittedAny = false;
      let pendingSep = false;

      for (const el of nodes) {
        const tag = (el.localName || el.tagName || '').toLowerCase();
        if (tag === 'menuseparator') {
          if (emittedAny) pendingSep = true;
          continue;
        }
        const label = el.getAttribute('label') || '';
        if (!label) continue;
        const hidden = el.getAttribute('hidden') === 'true';
        if (hidden) continue;

        if (pendingSep) {
          const sep = document.createElementNS(HTML_NS, 'div') as HTMLDivElement;
          sep.style.cssText = 'height: 1px; background: rgba(255,255,255,0.1); margin: 4px 6px;';
          container.appendChild(sep);
          pendingSep = false;
        }

        const disabled = el.getAttribute('disabled') === 'true';
        const iconUrl = el.getAttribute('image') || '';
        const itemType = el.getAttribute('type') || '';
        const checked = el.getAttribute('checked') === 'true';

        const makeRowContent = (btn: HTMLButtonElement, isSub: boolean) => {
          btn.style.cssText = `
            display: flex;
            align-items: center;
            gap: 8px;
            width: 100%;
            text-align: left;
            padding: 7px 10px;
            border: none;
            border-radius: 6px;
            background: transparent;
            color: ${disabled ? 'rgba(243,244,246,0.42)' : '#f3f4f6'};
            font-size: 13px;
            cursor: ${disabled ? 'default' : 'pointer'};
            white-space: nowrap;
            overflow: hidden;
          `;
          if (itemType === 'checkbox' || itemType === 'radio') {
            const mark = document.createElementNS(HTML_NS, 'span') as HTMLSpanElement;
            mark.textContent = checked ? (itemType === 'radio' ? '●' : '✓') : '';
            mark.style.cssText = 'width:16px;height:16px;flex-shrink:0;display:inline-flex;align-items:center;justify-content:center;font-size:12px;color:#a5b4fc;';
            btn.appendChild(mark);
          } else if (iconUrl) {
            const img = document.createElementNS(HTML_NS, 'img') as HTMLImageElement;
            img.src = iconUrl;
            img.alt = '';
            img.style.cssText = 'width:16px;height:16px;flex-shrink:0;object-fit:contain;border-radius:3px;';
            btn.appendChild(img);
          }
          const span = document.createElementNS(HTML_NS, 'span') as HTMLSpanElement;
          span.textContent = label;
          span.style.cssText = 'flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;';
          btn.appendChild(span);
          if (isSub) {
            const arrow = document.createElementNS(HTML_NS, 'span') as HTMLSpanElement;
            arrow.textContent = '▸';
            arrow.style.cssText = 'font-size:11px;opacity:0.7;flex-shrink:0;';
            btn.appendChild(arrow);
          }
        };

        if (tag === 'menu' && el.firstElementChild) {
          const childNodes = Array.from(el.firstElementChild.children);
          const subWrap = document.createElementNS(HTML_NS, 'div') as HTMLDivElement;
          subWrap.style.cssText = 'position: relative; width: 100%;';

          const trigger = document.createElementNS(HTML_NS, 'button') as HTMLButtonElement;
          trigger.type = 'button';
          trigger.disabled = disabled;
          makeRowContent(trigger, true);

          const openLeft = menuX > window.innerWidth - 520;
          const bridge = document.createElementNS(HTML_NS, 'div') as HTMLDivElement;
          bridge.style.cssText = `
            display: none;
            position: absolute;
            top: -5px;
            ${openLeft ? 'right: 100%; padding-right: 6px;' : 'left: 100%; padding-left: 6px;'}
            z-index: 1000000;
          `;
          const panel = document.createElementNS(HTML_NS, 'div') as HTMLDivElement;
          panel.style.cssText = `
            min-width: 210px;
            max-width: 300px;
            max-height: 70vh;
            overflow-y: auto;
            background: rgba(18, 20, 30, 0.98);
            border: 1px solid rgba(255, 255, 255, 0.16);
            border-radius: 10px;
            padding: 5px;
            box-shadow: 0 16px 40px rgba(0, 0, 0, 0.68);
          `;
          if (depth < 3) {
            renderList(panel, childNodes, depth + 1);
          }
          bridge.appendChild(panel);

          let timer: number | null = null;
          const openSub = () => {
            if (disabled) return;
            if (timer !== null) {
              window.clearTimeout(timer);
              timer = null;
            }
            trigger.style.background = 'rgba(124, 140, 255, 0.24)';
            bridge.style.display = 'block';
          };
          const closeSub = () => {
            if (timer !== null) window.clearTimeout(timer);
            timer = window.setTimeout(() => {
              timer = null;
              trigger.style.background = 'transparent';
              bridge.style.display = 'none';
            }, 220);
          };
          subWrap.addEventListener('mouseenter', openSub);
          subWrap.addEventListener('mouseleave', closeSub);
          bridge.addEventListener('mouseenter', openSub);
          bridge.addEventListener('mouseleave', closeSub);

          subWrap.append(trigger, bridge);
          container.appendChild(subWrap);
          emittedAny = true;
        } else if (tag === 'menuitem') {
          const btn = document.createElementNS(HTML_NS, 'button') as HTMLButtonElement;
          btn.type = 'button';
          btn.disabled = disabled;
          makeRowContent(btn, false);
          if (!disabled) {
            btn.addEventListener('mouseenter', () => {
              btn.style.background = 'rgba(124, 140, 255, 0.24)';
            });
            btn.addEventListener('mouseleave', () => {
              btn.style.background = 'transparent';
            });
            btn.addEventListener('click', (e) => {
              e.stopPropagation();
              triggerXulCommand(el);
            });
          }
          container.appendChild(btn);
          emittedAny = true;
        }
      }
    };

    const temp = document.createElementNS(HTML_NS, 'div') as HTMLDivElement;
    renderList(temp, rawChildren, 0);
    if (temp.children.length > 0) {
      const sep = document.createElementNS(HTML_NS, 'div') as HTMLDivElement;
      sep.style.cssText = 'height: 1px; background: rgba(255,255,255,0.1); margin: 4px 6px;';
      menu.appendChild(sep);
      while (temp.firstChild) {
        menu.appendChild(temp.firstChild);
      }
    }
  } catch (err) {
    console.warn('[Flownet] ext context menu build error:', err);
  }
}

function closeFlownetContextMenu(): void {
  if (activeContextMenuEl) {
    activeContextMenuEl.remove();
    activeContextMenuEl = null;
  }
  notifyExtContextMenuHidden();
}

interface TranslationsActorLike {
  languageState?: {
    detectedLanguages?: {
      docLangTag?: string;
      userLangTag?: string;
    };
    requestedLanguagePair?: {
      sourceLanguage?: string;
      targetLanguage?: string;
    } | null;
  };
  getLangTags?: () => Promise<{
    docLangTag?: string;
    userLangTag?: string;
    isDocLangTagSupported?: boolean;
  } | null>;
  translate?: (
    pair: { sourceLanguage: string; targetLanguage: string },
    reportAsAutoTranslate?: boolean
  ) => Promise<void>;
  restorePage?: () => void;
}

const TRANSLATE_TARGET_LANGUAGES: Array<{ code: string; label: string }> = [
  { code: 'en', label: 'English' },
  { code: 'es', label: 'Spanish' },
  { code: 'fr', label: 'French' },
  { code: 'de', label: 'German' },
  { code: 'it', label: 'Italian' },
  { code: 'pt', label: 'Portuguese' },
  { code: 'nl', label: 'Dutch' },
  { code: 'pl', label: 'Polish' },
  { code: 'ru', label: 'Russian' },
  { code: 'uk', label: 'Ukrainian' },
  { code: 'tr', label: 'Turkish' },
  { code: 'ja', label: 'Japanese' },
  { code: 'ko', label: 'Korean' },
  { code: 'zh-Hans', label: 'Chinese (Simplified)' },
];

function getLangDisplayName(code: string): string {
  const match = TRANSLATE_TARGET_LANGUAGES.find(
    (l) => l.code.toLowerCase() === code.toLowerCase()
  );
  if (match) return match.label;
  try {
    const dn = new Intl.DisplayNames(['en'], { type: 'language' });
    return dn.of(code) || code.toUpperCase();
  } catch {
    return code.toUpperCase();
  }
}

let cachedTranslationsParent: {
  onLocationChange?: (
    win: Window,
    locationURI: unknown,
    webProgress: unknown,
    flags: number
  ) => void;
} | null | undefined;

function getTranslationsParentModule() {
  if (cachedTranslationsParent !== undefined) return cachedTranslationsParent;
  try {
    const mod = geckoWin.ChromeUtils?.importESModule('resource://gre/actors/TranslationsParent.sys.mjs');
    cachedTranslationsParent =
      (mod?.TranslationsParent as typeof cachedTranslationsParent) || null;
  } catch (_) {
    cachedTranslationsParent = null;
  }
  return cachedTranslationsParent;
}

function getTranslationsActor(browser: GeckoBrowserElement): TranslationsActorLike | null {
  try {
    const actor = browser.browsingContext?.currentWindowGlobal?.getActor?.('Translations');
    return (actor as unknown as TranslationsActorLike) || null;
  } catch (_) {
    return null;
  }
}

async function translateFramePage(
  browser: GeckoBrowserElement,
  targetLanguage: string,
  fallbackDocLang?: string
): Promise<void> {
  const targetLabel = getLangDisplayName(targetLanguage);
  const actor = getTranslationsActor(browser);
  if (!actor || typeof actor.translate !== 'function') {
    emitBridgeEvent('extension-install-status', {
      status: 'error',
      message: 'Built-in page translation is unavailable on this page.',
    });
    return;
  }

  const cleanTarget = targetLanguage.trim();
  const baseTarget = cleanTarget.split('-')[0].toLowerCase();

  // Always call Firefox's native neural language detector first so actor.languageState
  // is initialized from the actual page text (GitHub pages have <html lang="en"> even for Chinese READMEs!).
  const detected = await actor.getLangTags?.().catch(() => null);
  let sourceLanguage =
    detected?.docLangTag ||
    actor.languageState?.detectedLanguages?.docLangTag ||
    '';

  const cleanFallback = (fallbackDocLang || '').trim();
  const baseFallback = cleanFallback.split('-')[0].toLowerCase();
  if (
    (!sourceLanguage || sourceLanguage.split('-')[0].toLowerCase() === baseTarget) &&
    cleanFallback &&
    baseFallback !== baseTarget
  ) {
    sourceLanguage = cleanFallback;
  }

  const cleanSrc = sourceLanguage.trim();
  const baseSrc = cleanSrc.split('-')[0].toLowerCase();

  if (!cleanSrc) {
    emitBridgeEvent('extension-install-status', {
      status: 'error',
      message: 'Could not detect this page’s source language.',
    });
    return;
  }
  if (baseSrc === baseTarget && cleanSrc.toLowerCase() === cleanTarget.toLowerCase()) {
    emitBridgeEvent('extension-install-status', {
      status: 'installed',
      message: `This page is already in ${targetLabel}.`,
    });
    return;
  }

  try {
    emitBridgeEvent('extension-install-status', {
      status: 'downloading',
      message: `Translating page to ${targetLabel}...`,
    });
    await actor.translate(
      { sourceLanguage: cleanSrc, targetLanguage: cleanTarget },
      false
    );
    emitBridgeEvent('extension-install-status', {
      status: 'installed',
      message: `Translated page to ${targetLabel}`,
    });
  } catch (e) {
    // Retry once with base language tag (e.g. "es-MX" -> "es")
    if (baseSrc !== cleanSrc.toLowerCase()) {
      try {
        await actor.translate(
          { sourceLanguage: baseSrc, targetLanguage: cleanTarget },
          false
        );
        emitBridgeEvent('extension-install-status', {
          status: 'installed',
          message: `Translated page to ${targetLabel}`,
        });
        return;
      } catch (_) {}
    }
    emitBridgeEvent('extension-install-status', {
      status: 'error',
      message: `Could not translate page (${cleanSrc} → ${targetLabel}).`,
    });
    void e;
  }
}

function restoreFrameTranslation(browser: GeckoBrowserElement): void {
  const actor = getTranslationsActor(browser);
  if (actor && typeof actor.restorePage === 'function') {
    try {
      actor.restorePage();
      emitBridgeEvent('extension-install-status', {
        status: 'installed',
        message: 'Restored original page language',
      });
      return;
    } catch (_) {}
  }
  try {
    browser.reload?.();
  } catch (_) {}
}

function appendTranslateSubmenu(
  menu: HTMLDivElement,
  label: string,
  menuX: number,
  browser: GeckoBrowserElement,
  fallbackDocLang?: string
): void {
  const subWrap = document.createElementNS(HTML_NS, 'div') as HTMLDivElement;
  subWrap.style.cssText = 'position: relative; width: 100%;';

  const subTrigger = document.createElementNS(HTML_NS, 'button') as HTMLButtonElement;
  subTrigger.type = 'button';
  subTrigger.style.cssText = `
    display: flex;
    align-items: center;
    justify-content: space-between;
    width: 100%;
    text-align: left;
    padding: 7px 10px;
    border: none;
    border-radius: 6px;
    background: transparent;
    color: #f3f4f6;
    font-size: 13px;
    cursor: pointer;
    white-space: nowrap;
  `;
  const triggerLabel = document.createElementNS(HTML_NS, 'span');
  triggerLabel.textContent = label;
  const triggerArrow = document.createElementNS(HTML_NS, 'span');
  triggerArrow.textContent = '▸';
  triggerArrow.style.cssText = 'color: rgba(255,255,255,0.45); font-size: 11px; margin-left: 12px;';
  subTrigger.append(triggerLabel, triggerArrow);

  const openLeft = menuX + 430 > window.innerWidth;
  const subBridge = document.createElementNS(HTML_NS, 'div') as HTMLDivElement;
  subBridge.style.cssText = `
    display: none;
    position: absolute;
    top: -12px;
    ${openLeft ? 'right: 100%; padding-right: 10px;' : 'left: 100%; padding-left: 10px;'}
    padding-top: 6px;
    padding-bottom: 6px;
    z-index: 1000000;
  `;

  const subMenu = document.createElementNS(HTML_NS, 'div') as HTMLDivElement;
  subMenu.style.cssText = `
    min-width: 185px;
    max-height: 300px;
    overflow-y: auto;
    padding: 6px;
    border-radius: 10px;
    background: rgba(18, 19, 28, 0.98);
    border: 1px solid rgba(255, 255, 255, 0.16);
    box-shadow: 0 14px 36px rgba(0, 0, 0, 0.6);
  `;
  subBridge.appendChild(subMenu);

  for (const lang of TRANSLATE_TARGET_LANGUAGES) {
    const b = document.createElementNS(HTML_NS, 'button') as HTMLButtonElement;
    b.type = 'button';
    b.textContent = lang.label;
    b.style.cssText = `
      display: block;
      width: 100%;
      text-align: left;
      padding: 6px 10px;
      border: none;
      border-radius: 6px;
      background: transparent;
      color: #f3f4f6;
      font-size: 13px;
      cursor: pointer;
      white-space: nowrap;
    `;
    b.addEventListener('mouseenter', () => {
      b.style.background = 'rgba(124, 140, 255, 0.24)';
    });
    b.addEventListener('mouseleave', () => {
      b.style.background = 'transparent';
    });
    b.addEventListener('click', (e) => {
      e.stopPropagation();
      closeFlownetContextMenu();
      void translateFramePage(browser, lang.code, fallbackDocLang);
    });
    subMenu.appendChild(b);
  }

  let closeSubTimer: number | null = null;
  const openSub = () => {
    if (closeSubTimer !== null) {
      window.clearTimeout(closeSubTimer);
      closeSubTimer = null;
    }
    subTrigger.style.background = 'rgba(124, 140, 255, 0.24)';
    subBridge.style.display = 'block';
  };
  const scheduleCloseSub = () => {
    if (closeSubTimer !== null) window.clearTimeout(closeSubTimer);
    closeSubTimer = window.setTimeout(() => {
      closeSubTimer = null;
      subTrigger.style.background = 'transparent';
      subBridge.style.display = 'none';
    }, 220);
  };

  subWrap.addEventListener('mouseenter', openSub);
  subWrap.addEventListener('mouseleave', scheduleCloseSub);
  subBridge.addEventListener('mouseenter', openSub);
  subBridge.addEventListener('mouseleave', scheduleCloseSub);

  subWrap.append(subTrigger, subBridge);
  menu.appendChild(subWrap);
}

function guessImageExtFromMime(mime: string): string {
  const m = mime.toLowerCase();
  if (m.includes('png')) return 'png';
  if (m.includes('jpeg') || m.includes('jpg')) return 'jpg';
  if (m.includes('webp')) return 'webp';
  if (m.includes('gif')) return 'gif';
  if (m.includes('svg')) return 'svg';
  if (m.includes('avif')) return 'avif';
  if (m.includes('bmp')) return 'bmp';
  return 'png';
}

function inferImageFilename(imageUrl: string, mime: string): string {
  try {
    if (/^https?:/i.test(imageUrl)) {
      const u = new URL(imageUrl);
      const rawName = decodeURIComponent(u.pathname.split('/').pop() || '').trim();
      const cleaned = rawName.replace(/[<>:"/\\|?*\x00-\x1f]/g, '_');
      if (cleaned && /\.(png|jpe?g|webp|gif|svg|avif|bmp|ico)$/i.test(cleaned)) {
        return cleaned;
      }
      const ext = guessImageExtFromMime(mime);
      if (cleaned && cleaned !== '_') {
        return `${cleaned}.${ext}`;
      }
    }
  } catch (_) {}
  return `image.${guessImageExtFromMime(mime)}`;
}

async function fetchImageBlob(imageUrl: string): Promise<Blob | null> {
  try {
    const res = await fetch(imageUrl);
    if (!res.ok && !imageUrl.startsWith('data:')) return null;
    return await res.blob();
  } catch {
    return null;
  }
}

async function copyImageToClipboard(imageUrl: string): Promise<void> {
  const blob = await fetchImageBlob(imageUrl);
  if (!blob) return;

  // Convert any web image format (webp/jpeg/avif/gif/svg) to PNG for universal OS pasting
  let pngBlob: Blob | null = blob.type === 'image/png' ? blob : null;
  if (!pngBlob) {
    try {
      const bmp = await createImageBitmap(blob);
      const canvas = document.createElementNS(HTML_NS, 'canvas') as HTMLCanvasElement;
      canvas.width = Math.max(1, bmp.width);
      canvas.height = Math.max(1, bmp.height);
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.drawImage(bmp, 0, 0);
        pngBlob = await new Promise<Blob | null>((resolve) =>
          canvas.toBlob((b) => resolve(b), 'image/png')
        );
      }
      bmp.close?.();
    } catch (_) {}
  }

  const finalBlob = pngBlob || blob;
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.write && typeof ClipboardItem !== 'undefined') {
      await navigator.clipboard.write([
        new ClipboardItem({ [finalBlob.type || 'image/png']: finalBlob }),
      ]);
      return;
    }
  } catch (_) {}

  // Gecko native clipboard fallback via imgITools + nsITransferable
  try {
    const w = window as unknown as {
      Cc?: Record<string, { createInstance: (iid: unknown) => Record<string, unknown>; getService: (iid: unknown) => Record<string, unknown> }>;
      Ci?: {
        imgITools: unknown;
        nsITransferable: unknown;
        nsIClipboard: { kGlobalClipboard: number };
      };
      Services?: {
        clipboard?: {
          setData?: (trans: unknown, owner: unknown, which: number) => void;
        };
      };
    };
    if (!w.Cc || !w.Ci?.imgITools || !w.Ci?.nsITransferable || !w.Services?.clipboard?.setData) {
      return;
    }
    const bytes = new Uint8Array(await finalBlob.arrayBuffer());
    const imgTools = w.Cc['@mozilla.org/image/tools;1'].getService(w.Ci.imgITools) as {
      decodeImageFromArrayBuffer?: (buf: ArrayBuffer, mime: string) => unknown;
    };
    const imgContainer = imgTools.decodeImageFromArrayBuffer?.(bytes.buffer, finalBlob.type || 'image/png');
    if (!imgContainer) return;
    const trans = w.Cc['@mozilla.org/widget/transferable;1'].createInstance(w.Ci.nsITransferable) as {
      init: (ctx: unknown) => void;
      addDataFlavor: (flavor: string) => void;
      setTransferData: (flavor: string, data: unknown) => void;
    };
    trans.init(null);
    const flavor = 'application/x-moz-nativeimage';
    trans.addDataFlavor(flavor);
    trans.setTransferData(flavor, imgContainer);
    w.Services.clipboard.setData(trans, null, w.Ci.nsIClipboard.kGlobalClipboard);
  } catch (_) {}
}

async function saveImageAs(imageUrl: string): Promise<void> {
  const blob = await fetchImageBlob(imageUrl);
  if (!blob) return;
  const filename = inferImageFilename(imageUrl, blob.type || '');
  try {
    const w = window as unknown as {
      Cc?: Record<string, { createInstance: (iid: unknown) => Record<string, unknown> }>;
      Ci?: {
        nsIFilePicker: {
          modeSave: number;
          filterImages: number;
          filterAll: number;
          returnOK: number;
          returnReplace: number;
        };
      };
      IOUtils?: { write: (path: string, data: Uint8Array) => Promise<void> };
    };
    if (!w.Cc || !w.Ci?.nsIFilePicker || !w.IOUtils?.write) return;
    const fp = w.Cc['@mozilla.org/filepicker;1'].createInstance(w.Ci.nsIFilePicker) as {
      init: (bc: unknown, title: string, mode: number) => void;
      defaultString: string;
      appendFilters: (mask: number) => void;
      open: (cb: (res: number) => void) => void;
      file?: { path?: string };
    };
    fp.init(
      (window as unknown as { browsingContext?: unknown }).browsingContext ?? window,
      'Save Image As',
      w.Ci.nsIFilePicker.modeSave
    );
    fp.defaultString = filename;
    fp.appendFilters(w.Ci.nsIFilePicker.filterImages | w.Ci.nsIFilePicker.filterAll);
    const result = await new Promise<number>((resolve) => {
      fp.open((res) => resolve(res));
    });
    if (
      (result === w.Ci.nsIFilePicker.returnOK || result === w.Ci.nsIFilePicker.returnReplace) &&
      fp.file?.path
    ) {
      const bytes = new Uint8Array(await blob.arrayBuffer());
      await w.IOUtils.write(fp.file.path, bytes);
    }
  } catch (_) {}
}

function showFlownetContextMenu(
  id: string,
  browser: GeckoBrowserElement,
  data: {
    screenX?: number;
    screenY?: number;
    linkUrl?: string;
    linkText?: string;
    imageUrl?: string;
    selectionText?: string;
    isEditable?: boolean;
    inFrame?: boolean;
    frameUrl?: string;
    pageUrl?: string;
    docLang?: string;
  }
): void {
  closeFlownetContextMenu();

  const w = window as unknown as { mozInnerScreenX?: number; mozInnerScreenY?: number };
  const originX = typeof w.mozInnerScreenX === 'number' ? w.mozInnerScreenX : window.screenX;
  const originY = typeof w.mozInnerScreenY === 'number' ? w.mozInnerScreenY : window.screenY;
  const x = Math.max(8, Math.min(window.innerWidth - 260, (data.screenX || 0) - originX));
  const y = Math.max(8, Math.min(window.innerHeight - 300, (data.screenY || 0) - originY));
  lastContextMenuClientPos = { x, y };

  const menu = document.createElementNS(HTML_NS, 'div') as HTMLDivElement;
  menu.style.cssText = `
    position: fixed;
    left: ${x}px;
    top: ${y}px;
    min-width: 230px;
    max-width: 320px;
    background: rgba(18, 20, 30, 0.98);
    border: 1px solid rgba(255, 255, 255, 0.16);
    border-radius: 10px;
    padding: 5px;
    box-shadow: 0 16px 40px rgba(0, 0, 0, 0.68);
    z-index: 999999;
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
    font-size: 13px;
    color: #f3f4f6;
  `;

  const addItem = (label: string, onClick: () => void) => {
    const btn = document.createElementNS(HTML_NS, 'button') as HTMLButtonElement;
    btn.type = 'button';
    btn.textContent = label;
    btn.style.cssText = `
      display: block;
      width: 100%;
      text-align: left;
      padding: 7px 10px;
      border: none;
      border-radius: 6px;
      background: transparent;
      color: #f3f4f6;
      font-size: 13px;
      cursor: pointer;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    `;
    btn.addEventListener('mouseenter', () => {
      btn.style.background = 'rgba(124, 140, 255, 0.24)';
    });
    btn.addEventListener('mouseleave', () => {
      btn.style.background = 'transparent';
    });
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      closeFlownetContextMenu();
      onClick();
    });
    menu.appendChild(btn);
  };

  const addSep = () => {
    const sep = document.createElementNS(HTML_NS, 'div') as HTMLDivElement;
    sep.style.cssText = 'height: 1px; background: rgba(255,255,255,0.1); margin: 4px 6px;';
    menu.appendChild(sep);
  };

  if (data.linkUrl) {
    const link = data.linkUrl;
    addItem('Open Link in New Branched Frame', () => {
      emitBridgeEvent('spawn-child-frame', { parentId: id, url: link });
    });

    const privBtn = document.createElementNS(HTML_NS, 'button') as HTMLButtonElement;
    privBtn.type = 'button';
    privBtn.textContent = 'Open Link in Private Frame';
    privBtn.style.cssText = `
      display: block;
      width: 100%;
      text-align: left;
      padding: 7px 10px;
      border: none;
      border-radius: 6px;
      background: transparent;
      color: #d8b4fe;
      font-size: 13px;
      cursor: pointer;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    `;
    privBtn.addEventListener('mouseenter', () => {
      privBtn.style.background = 'rgba(168, 85, 247, 0.24)';
    });
    privBtn.addEventListener('mouseleave', () => {
      privBtn.style.background = 'transparent';
    });
    privBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      closeFlownetContextMenu();
      emitBridgeEvent('spawn-child-frame', { parentId: id, url: link, isPrivate: true });
    });
    menu.appendChild(privBtn);

    // "Open Link in Canvas ▸" submenu listing all available canvases + New Canvas
    const wsGetter = (window as unknown as {
      __flownetGetWorkspaces?: () => Array<{
        id: string;
        name: string;
        icon: string;
        isPrivate?: boolean;
      }>;
    }).__flownetGetWorkspaces;
    const allWorkspaces = wsGetter ? wsGetter() : [];

    const subWrap = document.createElementNS(HTML_NS, 'div') as HTMLDivElement;
    subWrap.style.cssText = 'position: relative; width: 100%;';

    const subTrigger = document.createElementNS(HTML_NS, 'button') as HTMLButtonElement;
    subTrigger.type = 'button';
    subTrigger.style.cssText = `
      display: flex;
      align-items: center;
      justify-content: space-between;
      width: 100%;
      text-align: left;
      padding: 7px 10px;
      border: none;
      border-radius: 6px;
      background: transparent;
      color: #f3f4f6;
      font-size: 13px;
      cursor: pointer;
      white-space: nowrap;
    `;
    const subLabel = document.createElementNS(HTML_NS, 'span') as HTMLSpanElement;
    subLabel.textContent = 'Open Link in Canvas';
    const subArrow = document.createElementNS(HTML_NS, 'span') as HTMLSpanElement;
    subArrow.textContent = '▸';
    subArrow.style.cssText = 'color: #9ca3af; font-size: 11px; margin-left: 12px;';
    subTrigger.append(subLabel, subArrow);

    const openLeft = x + 460 > window.innerWidth;
    const subBridge = document.createElementNS(HTML_NS, 'div') as HTMLDivElement;
    subBridge.style.cssText = `
      display: none;
      position: absolute;
      top: -6px;
      ${openLeft ? 'right: 100%; padding-right: 6px;' : 'left: 100%; padding-left: 6px;'}
      z-index: 1000000;
    `;
    const subMenu = document.createElementNS(HTML_NS, 'div') as HTMLDivElement;
    subMenu.style.cssText = `
      min-width: 210px;
      max-width: 280px;
      max-height: 320px;
      overflow-y: auto;
      background: rgba(18, 20, 30, 0.98);
      border: 1px solid rgba(255, 255, 255, 0.16);
      border-radius: 10px;
      padding: 5px;
      box-shadow: 0 16px 40px rgba(0, 0, 0, 0.7);
    `;
    subBridge.appendChild(subMenu);

    const addSubItem = (
      label: string,
      onClick: () => void,
      color = '#f3f4f6',
      hoverBg = 'rgba(124, 140, 255, 0.24)'
    ) => {
      const b = document.createElementNS(HTML_NS, 'button') as HTMLButtonElement;
      b.type = 'button';
      b.textContent = label;
      b.style.cssText = `
        display: block;
        width: 100%;
        text-align: left;
        padding: 7px 10px;
        border: none;
        border-radius: 6px;
        background: transparent;
        color: ${color};
        font-size: 13px;
        cursor: pointer;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
      `;
      b.addEventListener('mouseenter', () => {
        b.style.background = hoverBg;
      });
      b.addEventListener('mouseleave', () => {
        b.style.background = 'transparent';
      });
      b.addEventListener('click', (e) => {
        e.stopPropagation();
        closeFlownetContextMenu();
        onClick();
      });
      subMenu.appendChild(b);
    };

    for (const ws of allWorkspaces) {
      const tag = ws.isPrivate ? ' (Private)' : '';
      addSubItem(
        `${ws.icon} ${ws.name}${tag}`,
        () => {
          emitBridgeEvent('open-link-in-workspace', {
            url: link,
            workspaceId: ws.id,
          });
        },
        ws.isPrivate ? '#d8b4fe' : '#f3f4f6',
        ws.isPrivate ? 'rgba(168, 85, 247, 0.24)' : 'rgba(124, 140, 255, 0.24)'
      );
    }

    if (allWorkspaces.length > 0) {
      const subSep = document.createElementNS(HTML_NS, 'div') as HTMLDivElement;
      subSep.style.cssText = 'height: 1px; background: rgba(255,255,255,0.1); margin: 4px 6px;';
      subMenu.appendChild(subSep);
    }

    addSubItem('+ New Canvas', () => {
      emitBridgeEvent('open-link-in-workspace', {
        url: link,
        createNewCanvas: true,
        isPrivate: false,
      });
    });
    addSubItem(
      '+ New Private Canvas',
      () => {
        emitBridgeEvent('open-link-in-workspace', {
          url: link,
          createNewCanvas: true,
          isPrivate: true,
        });
      },
      '#d8b4fe',
      'rgba(168, 85, 247, 0.24)'
    );

    let closeSubTimer: number | null = null;
    const openSub = () => {
      if (closeSubTimer !== null) {
        window.clearTimeout(closeSubTimer);
        closeSubTimer = null;
      }
      subTrigger.style.background = 'rgba(124, 140, 255, 0.24)';
      subBridge.style.display = 'block';
    };
    const scheduleCloseSub = () => {
      if (closeSubTimer !== null) window.clearTimeout(closeSubTimer);
      closeSubTimer = window.setTimeout(() => {
        closeSubTimer = null;
        subTrigger.style.background = 'transparent';
        subBridge.style.display = 'none';
      }, 220);
    };

    subWrap.addEventListener('mouseenter', openSub);
    subWrap.addEventListener('mouseleave', scheduleCloseSub);
    subBridge.addEventListener('mouseenter', openSub);
    subBridge.addEventListener('mouseleave', scheduleCloseSub);

    subWrap.append(subTrigger, subBridge);
    menu.appendChild(subWrap);

    addItem('Copy Link Address', () => {
      navigator.clipboard?.writeText(link).catch(() => {});
    });
    addSep();
  }

  if (data.imageUrl) {
    const img = data.imageUrl;
    addItem('Open Image in New Frame', () => {
      emitBridgeEvent('spawn-child-frame', { parentId: id, url: img });
    });
    addItem('Save Image As…', () => {
      void saveImageAs(img);
    });
    addItem('Copy Image', () => {
      void copyImageToClipboard(img);
    });
    addItem('Copy Image Address', () => {
      navigator.clipboard?.writeText(img).catch(() => {});
    });
    addSep();
  }

  if (data.selectionText) {
    const sel = data.selectionText;
    const preview = sel.length > 24 ? sel.slice(0, 24) + '…' : sel;
    addItem(`Search "${preview}" in New Frame`, () => {
      emitBridgeEvent('spawn-child-frame', {
        parentId: id,
        url: 'https://www.google.com/search?q=' + encodeURIComponent(sel),
      });
    });
    addItem('Copy', () => {
      navigator.clipboard?.writeText(sel).catch(() => {});
    });
    addSep();
  }

  addItem('Back', () => {
    try { browser.goBack?.(); } catch (_) {}
  });
  addItem('Forward', () => {
    try { browser.goForward?.(); } catch (_) {}
  });
  addItem('Reload', () => {
    try { browser.reload?.(); } catch (_) {}
  });
  addSep();
  addItem('Copy Page URL', () => {
    const u = browser.currentURI?.spec || '';
    if (u) navigator.clipboard?.writeText(u).catch(() => {});
  });
  const transActor = getTranslationsActor(browser);
  const langState = transActor?.languageState;
  const activePair = langState?.requestedLanguagePair;
  if (activePair?.targetLanguage) {
    addItem('Restore Original Page', () => {
      restoreFrameTranslation(browser);
    });
  }
  const userLang = (
    langState?.detectedLanguages?.userLangTag ||
    navigator.language ||
    'en'
  )
    .split('-')[0]
    .toLowerCase();
  const docLang = (
    langState?.detectedLanguages?.docLangTag ||
    data.docLang ||
    ''
  ).trim();
  const docBase = docLang.split('-')[0].toLowerCase();
  if (docBase && docBase !== userLang) {
    const targetName = getLangDisplayName(userLang);
    addItem(`Translate Page to ${targetName}`, () => {
      void translateFramePage(browser, userLang, docLang);
    });
  }
  appendTranslateSubmenu(menu, 'Translate Page to…', x, browser, docLang);
  addSep();
  const ctxInfo = getFrameContextInfo(id);
  const otherWorkspaces = ctxInfo.workspaces.filter((ws) => ws.id !== ctxInfo.activeWorkspaceId);

  if (ctxInfo.selectedNodeIds.length > 1) {
    const moveIds = [...ctxInfo.selectedNodeIds];
    appendCanvasSubmenu(
      menu,
      `Move ${moveIds.length} Selected Frames to Canvas`,
      x,
      otherWorkspaces,
      (workspaceId) => {
        emitBridgeEvent('move-frames-to-workspace', {
          nodeIds: moveIds,
          workspaceId,
          label: `${moveIds.length} frames`,
        });
      },
      (isPrivate) => {
        emitBridgeEvent('move-frames-to-workspace', {
          nodeIds: moveIds,
          createNewCanvas: true,
          isPrivate,
          label: `${moveIds.length} frames`,
        });
      }
    );
  }

  if (ctxInfo.branchNodeIds.length > 1) {
    const branchIds = [...ctxInfo.branchNodeIds];
    appendCanvasSubmenu(
      menu,
      `Move Branch (${branchIds.length} frames) to Canvas`,
      x,
      otherWorkspaces,
      (workspaceId) => {
        emitBridgeEvent('move-frames-to-workspace', {
          nodeIds: branchIds,
          workspaceId,
          rootId: id,
          label: `branch (${branchIds.length} frames)`,
        });
      },
      (isPrivate) => {
        emitBridgeEvent('move-frames-to-workspace', {
          nodeIds: branchIds,
          createNewCanvas: true,
          isPrivate,
          rootId: id,
          label: `branch (${branchIds.length} frames)`,
        });
      }
    );
  }

  if (ctxInfo.wholeBranchNodeIds.length > 1) {
    const wholeIds = [...ctxInfo.wholeBranchNodeIds];
    const selBranchBtn = document.createElementNS(HTML_NS, 'button') as HTMLButtonElement;
    selBranchBtn.type = 'button';
    selBranchBtn.textContent = `Select Branch (${wholeIds.length} frames)`;
    selBranchBtn.style.cssText = `
      display: block;
      width: 100%;
      text-align: left;
      padding: 7px 10px;
      border: none;
      border-radius: 6px;
      background: transparent;
      color: #f3f4f6;
      font-size: 13px;
      cursor: pointer;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    `;
    selBranchBtn.addEventListener('mouseenter', () => {
      selBranchBtn.style.background = 'rgba(124, 140, 255, 0.24)';
    });
    selBranchBtn.addEventListener('mouseleave', () => {
      selBranchBtn.style.background = 'transparent';
    });
    selBranchBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      closeFlownetContextMenu();
      emitBridgeEvent('select-frames', { nodeIds: wholeIds });
    });
    menu.appendChild(selBranchBtn);
  }

  if (
    ctxInfo.selectedNodeIds.length > 1 ||
    ctxInfo.branchNodeIds.length > 1 ||
    ctxInfo.wholeBranchNodeIds.length > 1
  ) {
    addSep();
  }

  const isKeepAlive = ctxInfo.keepAlive;
  const keepBtn = document.createElementNS(HTML_NS, 'button') as HTMLButtonElement;
  keepBtn.type = 'button';
  keepBtn.textContent = isKeepAlive ? '✓ Keep Frame Alive' : 'Keep Frame Alive';
  keepBtn.style.cssText = `
    display: block;
    width: 100%;
    text-align: left;
    padding: 7px 10px;
    border: none;
    border-radius: 6px;
    background: transparent;
    color: ${isKeepAlive ? '#34d399' : '#f3f4f6'};
    font-size: 13px;
    font-weight: ${isKeepAlive ? '600' : '400'};
    cursor: pointer;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  `;
  keepBtn.addEventListener('mouseenter', () => {
    keepBtn.style.background = isKeepAlive
      ? 'rgba(52, 211, 153, 0.2)'
      : 'rgba(124, 140, 255, 0.24)';
  });
  keepBtn.addEventListener('mouseleave', () => {
    keepBtn.style.background = 'transparent';
  });
  keepBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    closeFlownetContextMenu();
    emitBridgeEvent('toggle-frame-keep-alive', { id });
  });
  menu.appendChild(keepBtn);

  if (ctxInfo.inSavedSplit) {
    const removeSplitBtn = document.createElementNS(HTML_NS, 'button') as HTMLButtonElement;
    removeSplitBtn.type = 'button';
    removeSplitBtn.textContent = 'Remove from Split';
    removeSplitBtn.style.cssText = `
      display: block;
      width: 100%;
      text-align: left;
      padding: 7px 10px;
      border: none;
      border-radius: 6px;
      background: transparent;
      color: #fca5a5;
      font-size: 13px;
      cursor: pointer;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    `;
    removeSplitBtn.addEventListener('mouseenter', () => {
      removeSplitBtn.style.background = 'rgba(239, 68, 68, 0.2)';
    });
    removeSplitBtn.addEventListener('mouseleave', () => {
      removeSplitBtn.style.background = 'transparent';
    });
    removeSplitBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      closeFlownetContextMenu();
      emitBridgeEvent('remove-frame-from-split', { id });
    });
    menu.appendChild(removeSplitBtn);
  }

  addSep();

  if (ctxInfo.selectedNodeIds.length > 1) {
    const delSelectedIds = [...ctxInfo.selectedNodeIds];
    const delSelBtn = document.createElementNS(HTML_NS, 'button') as HTMLButtonElement;
    delSelBtn.type = 'button';
    delSelBtn.textContent = `Delete ${delSelectedIds.length} Selected Frames`;
    delSelBtn.style.cssText = `
      display: block;
      width: 100%;
      text-align: left;
      padding: 7px 10px;
      border: none;
      border-radius: 6px;
      background: transparent;
      color: #fca5a5;
      font-size: 13px;
      font-weight: 600;
      cursor: pointer;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    `;
    delSelBtn.addEventListener('mouseenter', () => {
      delSelBtn.style.background = 'rgba(239, 68, 68, 0.22)';
    });
    delSelBtn.addEventListener('mouseleave', () => {
      delSelBtn.style.background = 'transparent';
    });
    delSelBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      closeFlownetContextMenu();
      emitBridgeEvent('delete-frames', { nodeIds: delSelectedIds });
    });
    menu.appendChild(delSelBtn);
  }

  const delBtn = document.createElementNS(HTML_NS, 'button') as HTMLButtonElement;
  delBtn.type = 'button';
  delBtn.textContent = 'Delete Frame';
  delBtn.style.cssText = `
    display: block;
    width: 100%;
    text-align: left;
    padding: 7px 10px;
    border: none;
    border-radius: 6px;
    background: transparent;
    color: #fca5a5;
    font-size: 13px;
    cursor: pointer;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  `;
  delBtn.addEventListener('mouseenter', () => {
    delBtn.style.background = 'rgba(239, 68, 68, 0.22)';
  });
  delBtn.addEventListener('mouseleave', () => {
    delBtn.style.background = 'transparent';
  });
  delBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    closeFlownetContextMenu();
    emitBridgeEvent('delete-frames', { nodeIds: [id] });
  });
  menu.appendChild(delBtn);

  // Append WebExtension browser.menus / browser.contextMenus items (e.g. Linker, uBlock Origin)
  appendWebExtensionMenuItems(menu, x, id, browser, data);

  const mountTarget = document.getElementById('root') || document.documentElement;
  mountTarget.appendChild(menu);
  activeContextMenuEl = menu;

  // Clamp final menu position so tall menus with extension items stay inside the viewport
  try {
    const rect = menu.getBoundingClientRect();
    const clampedLeft = Math.max(8, Math.min(window.innerWidth - rect.width - 8, rect.left));
    const clampedTop = Math.max(8, Math.min(window.innerHeight - rect.height - 8, rect.top));
    menu.style.left = `${clampedLeft}px`;
    menu.style.top = `${clampedTop}px`;
  } catch (_) {}

  const cleanup = () => {
    closeFlownetContextMenu();
    window.removeEventListener('mousedown', onDismiss, true);
    window.removeEventListener('keydown', onKey, true);
  };
  const onDismiss = (ev: MouseEvent) => {
    if (!menu.contains(ev.target as Node)) cleanup();
  };
  const onKey = (ev: KeyboardEvent) => {
    if (ev.key === 'Escape') cleanup();
  };
  setTimeout(() => {
    window.addEventListener('mousedown', onDismiss, true);
    window.addEventListener('keydown', onKey, true);
  }, 0);
}

export function showSelectionContextMenu(
  nodeIds: string[],
  clientX: number,
  clientY: number
): void {
  if (nodeIds.length === 0) return;
  closeFlownetContextMenu();

  const ctxInfo = getFrameContextInfo();
  const otherWorkspaces = ctxInfo.workspaces.filter((ws) => ws.id !== ctxInfo.activeWorkspaceId);
  const x = Math.max(8, Math.min(window.innerWidth - 280, clientX));
  const y = Math.max(8, Math.min(window.innerHeight - 120, clientY));

  const menu = document.createElementNS(HTML_NS, 'div') as HTMLDivElement;
  menu.style.cssText = `
    position: fixed;
    left: ${x}px;
    top: ${y}px;
    min-width: 245px;
    max-width: 340px;
    background: rgba(18, 20, 30, 0.98);
    border: 1px solid rgba(255, 255, 255, 0.16);
    border-radius: 10px;
    padding: 5px;
    box-shadow: 0 16px 40px rgba(0, 0, 0, 0.68);
    z-index: 999999;
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
    font-size: 13px;
    color: #f3f4f6;
  `;

  const moveIds = [...nodeIds];
  appendCanvasSubmenu(
    menu,
    `Move ${moveIds.length} Selected Frames to Canvas`,
    x,
    otherWorkspaces,
    (workspaceId) => {
      emitBridgeEvent('move-frames-to-workspace', {
        nodeIds: moveIds,
        workspaceId,
        label: `${moveIds.length} frames`,
      });
    },
    (isPrivate) => {
      emitBridgeEvent('move-frames-to-workspace', {
        nodeIds: moveIds,
        createNewCanvas: true,
        isPrivate,
        label: `${moveIds.length} frames`,
      });
    }
  );

  const sep = document.createElementNS(HTML_NS, 'div') as HTMLDivElement;
  sep.style.cssText = 'height: 1px; background: rgba(255,255,255,0.1); margin: 4px 6px;';
  menu.appendChild(sep);

  const delSelBtn = document.createElementNS(HTML_NS, 'button') as HTMLButtonElement;
  delSelBtn.type = 'button';
  delSelBtn.textContent = `Delete ${moveIds.length} Selected Frames`;
  delSelBtn.style.cssText = `
    display: block;
    width: 100%;
    text-align: left;
    padding: 7px 10px;
    border: none;
    border-radius: 6px;
    background: transparent;
    color: #fca5a5;
    font-size: 13px;
    font-weight: 600;
    cursor: pointer;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  `;
  delSelBtn.addEventListener('mouseenter', () => {
    delSelBtn.style.background = 'rgba(239, 68, 68, 0.22)';
  });
  delSelBtn.addEventListener('mouseleave', () => {
    delSelBtn.style.background = 'transparent';
  });
  delSelBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    closeFlownetContextMenu();
    emitBridgeEvent('delete-frames', { nodeIds: moveIds });
  });
  menu.appendChild(delSelBtn);

  const mountTarget = document.getElementById('root') || document.documentElement;
  mountTarget.appendChild(menu);
  activeContextMenuEl = menu;

  const cleanup = () => {
    closeFlownetContextMenu();
    window.removeEventListener('mousedown', onDismiss, true);
    window.removeEventListener('keydown', onKey, true);
  };
  const onDismiss = (ev: MouseEvent) => {
    if (!menu.contains(ev.target as Node)) cleanup();
  };
  const onKey = (ev: KeyboardEvent) => {
    if (ev.key === 'Escape') cleanup();
  };
  setTimeout(() => {
    window.addEventListener('mousedown', onDismiss, true);
    window.addEventListener('keydown', onKey, true);
  }, 0);
}

export function showFrameHeaderContextMenu(
  id: string,
  clientX: number,
  clientY: number
): void {
  const browser = browsers.get(id);
  if (!browser) {
    const info = getFrameContextInfo(id);
    closeFlownetContextMenu();
    const otherWorkspaces = info.workspaces.filter((ws) => ws.id !== info.activeWorkspaceId);
    const x = Math.max(8, Math.min(window.innerWidth - 280, clientX));
    const y = Math.max(8, Math.min(window.innerHeight - 200, clientY));
    const menu = document.createElementNS(HTML_NS, 'div') as HTMLDivElement;
    menu.style.cssText = `
      position: fixed;
      left: ${x}px;
      top: ${y}px;
      min-width: 230px;
      max-width: 340px;
      background: rgba(18, 20, 30, 0.98);
      border: 1px solid rgba(255, 255, 255, 0.16);
      border-radius: 10px;
      padding: 5px;
      box-shadow: 0 16px 40px rgba(0, 0, 0, 0.68);
      z-index: 999999;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      font-size: 13px;
      color: #f3f4f6;
    `;
    const addCompactBtn = (label: string, danger: boolean, onClick: () => void) => {
      const btn = document.createElementNS(HTML_NS, 'button') as HTMLButtonElement;
      btn.type = 'button';
      btn.textContent = label;
      btn.style.cssText = `
        display: block;
        width: 100%;
        text-align: left;
        padding: 7px 10px;
        border: none;
        border-radius: 6px;
        background: transparent;
        color: ${danger ? '#fca5a5' : '#f3f4f6'};
        font-size: 13px;
        cursor: pointer;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
      `;
      btn.addEventListener('mouseenter', () => {
        btn.style.background = danger
          ? 'rgba(239, 68, 68, 0.22)'
          : 'rgba(124, 140, 255, 0.24)';
      });
      btn.addEventListener('mouseleave', () => {
        btn.style.background = 'transparent';
      });
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        closeFlownetContextMenu();
        onClick();
      });
      menu.appendChild(btn);
    };

    if (info.selectedNodeIds.length > 1) {
      const moveIds = [...info.selectedNodeIds];
      appendCanvasSubmenu(
        menu,
        `Move ${moveIds.length} Selected Frames to Canvas`,
        x,
        otherWorkspaces,
        (workspaceId) => {
          emitBridgeEvent('move-frames-to-workspace', {
            nodeIds: moveIds,
            workspaceId,
            label: `${moveIds.length} frames`,
          });
        },
        (isPrivate) => {
          emitBridgeEvent('move-frames-to-workspace', {
            nodeIds: moveIds,
            createNewCanvas: true,
            isPrivate,
            label: `${moveIds.length} frames`,
          });
        }
      );
    }
    if (info.wholeBranchNodeIds.length > 1) {
      const wholeIds = [...info.wholeBranchNodeIds];
      addCompactBtn(`Select Branch (${wholeIds.length} frames)`, false, () => {
        emitBridgeEvent('select-frames', { nodeIds: wholeIds });
      });
    }
    if (info.selectedNodeIds.length > 1) {
      const delIds = [...info.selectedNodeIds];
      addCompactBtn(`Delete ${delIds.length} Selected Frames`, true, () => {
        emitBridgeEvent('delete-frames', { nodeIds: delIds });
      });
    }
    addCompactBtn('Delete Frame', true, () => {
      emitBridgeEvent('delete-frames', { nodeIds: [id] });
    });

    const mountTarget = document.getElementById('root') || document.documentElement;
    mountTarget.appendChild(menu);
    activeContextMenuEl = menu;
    const cleanup = () => {
      closeFlownetContextMenu();
      window.removeEventListener('mousedown', onDismiss, true);
      window.removeEventListener('keydown', onKey, true);
    };
    const onDismiss = (ev: MouseEvent) => {
      if (!menu.contains(ev.target as Node)) cleanup();
    };
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') cleanup();
    };
    setTimeout(() => {
      window.addEventListener('mousedown', onDismiss, true);
      window.addEventListener('keydown', onKey, true);
    }, 0);
    return;
  }
  const w = window as unknown as {
    mozInnerScreenX?: number;
    mozInnerScreenY?: number;
  };
  showFlownetContextMenu(id, browser, {
    screenX: clientX + (w.mozInnerScreenX ?? window.screenX ?? 0),
    screenY: clientY + (w.mozInnerScreenY ?? window.screenY ?? 0),
  });
}

export const PRIVATE_USER_CONTEXT_ID = 999;
// Dedicated persistent container for the built-in Music Widget so its Google / YouTube
// or Spotify login stays completely isolated from regular canvas frames across restarts.
export const MUSIC_USER_CONTEXT_ID = 900;

export function allowMusicContainerAutoplay(): void {
  try {
    const w = window as unknown as {
      Services?: {
        io?: { newURI?: (spec: string) => unknown };
        scriptSecurityManager?: {
          createContentPrincipal?: (uri: unknown, attrs: { userContextId: number }) => unknown;
        };
        perms?: {
          ALLOW_ACTION?: number;
          addFromPrincipal?: (principal: unknown, type: string, permission: number) => void;
        };
      };
    };
    const io = w.Services?.io;
    const ssm = w.Services?.scriptSecurityManager;
    const perms = w.Services?.perms;
    if (!io?.newURI || !ssm?.createContentPrincipal || !perms?.addFromPrincipal) return;
    const allow = perms.ALLOW_ACTION ?? 1;
    for (const origin of ['https://music.youtube.com', 'https://open.spotify.com']) {
      try {
        const uri = io.newURI(origin);
        const principal = ssm.createContentPrincipal(uri, {
          userContextId: MUSIC_USER_CONTEXT_ID,
        });
        perms.addFromPrincipal(principal, 'autoplay-media', allow);
      } catch (_) {}
    }
  } catch (_) {}
}

export function clearPrivateBrowsingData(): void {
  try {
    const w = window as unknown as {
      Services?: {
        clearData?: {
          deleteDataFromOriginAttributesPattern: (
            pattern: { userContextId: number },
            callback?: { onDataDeleted: () => void }
          ) => void;
        };
      };
      Cc?: Record<
        string,
        {
          getService: (iid: unknown) => {
            deleteDataFromOriginAttributesPattern?: (
              pattern: { userContextId: number },
              callback?: { onDataDeleted: () => void }
            ) => void;
          };
        }
      >;
      Ci?: { nsIClearDataService?: unknown };
    };
    const svc =
      w.Services?.clearData ||
      w.Cc?.['@mozilla.org/clear-data-service;1']?.getService(w.Ci?.nsIClearDataService);
    svc?.deleteDataFromOriginAttributesPattern?.(
      { userContextId: PRIVATE_USER_CONTEXT_ID },
      { onDataDeleted() {} }
    );
  } catch (_) {}
}

clearPrivateBrowsingData();

function isTrackableFrameUrl(spec: string | undefined | null): spec is string {
  if (!spec) return false;
  const lower = spec.toLowerCase();
  if (
    lower === 'about:blank' ||
    lower.startsWith('about:blank?') ||
    lower.startsWith('about:blank#') ||
    lower === 'about:srcdoc' ||
    lower.startsWith('about:neterror') ||
    lower.startsWith('about:certerror') ||
    lower.startsWith('about:blocked') ||
    lower.startsWith('javascript:')
  ) {
    return false;
  }
  return true;
}

export function registerGeckoBrowser(
  id: string,
  browser: GeckoBrowserElement,
  initialUrl: string,
  muted?: boolean,
  active: boolean = true
): void {
  ensureActorBridgeListener();
  ensureGBrowserShim();
  browser.setAttribute('data-flownet-frame-id', id);
  browsers.set(id, browser);
  const nativeTab = registerFrameTab(id, browser, Boolean(muted));
  try {
    if (typeof browser.fullZoom === 'number') {
      browser.fullZoom = globalPageZoom;
    }
    if (muted && typeof browser.mute === 'function') {
      browser.mute();
    }
    browser.docShellIsActive = active;
  } catch (_) {}

  let lastTopUrl = '';

  // Attach nsIWebProgressListener for live top-level URL & title updates
  try {
    const Ci = geckoWin.Ci;
    if (Ci && typeof browser.addProgressListener === 'function') {
      const listener = {
        QueryInterface: (_iid: unknown) => {
          return listener;
        },
        onLocationChange(
          wp: { isTopLevel?: boolean; browsingContext?: { parent?: unknown } } | null,
          req: unknown,
          location: { spec?: string } | null,
          flags?: number
        ) {
          notifyTabsProgressListeners('onLocationChange', browser, wp, req, location, flags ?? 0);
          // Ignore subframe (iframe) navigations such as Google RotateCookiesPage,
          // consentmanager crossdomain frames, Cloudflare Turnstile, and hidden embeds.
          if (!wp?.isTopLevel) return;
          if (wp.browsingContext && wp.browsingContext.parent) return;

          const errorFlag = Ci.nsIWebProgressListener?.LOCATION_CHANGE_ERROR_PAGE ?? 0;
          if (errorFlag && typeof flags === 'number' && (flags & errorFlag) !== 0) {
            return;
          }

          const spec = location?.spec;
          if (isTrackableFrameUrl(spec)) {
            lastTopUrl = spec;
            emitBridgeEvent('frame-navigated', { id, url: spec });
            try {
              getTranslationsParentModule()?.onLocationChange?.(window, location, wp, flags ?? 0);
            } catch (_) {}
          }
          if (browser.contentTitle) {
            nativeTab.label = browser.contentTitle;
            emitBridgeEvent('frame-title', { id, title: browser.contentTitle });
          }
        },
        onStateChange(
          wp: { isTopLevel?: boolean } | null,
          req: unknown,
          stateFlags: number,
          status: number
        ) {
          notifyTabsProgressListeners('onStateChange', browser, wp, req, stateFlags, status);
          if (!wp?.isTopLevel) return;
          const isStart = (stateFlags & 0x1) !== 0;
          const isStop = (stateFlags & 0x10) !== 0;
          const isDocOrNet = (stateFlags & (0x20000 | 0x40000)) !== 0;
          if (isStart) nativeTab.setAttribute('busy', 'true');
          else if (isStop) {
            nativeTab.removeAttribute('busy');
            if (isDocOrNet) {
              const spec = browser.currentURI?.spec || '';
              if (spec && !spec.startsWith('about:blank')) {
                emitBridgeEvent('frame-loaded', { id, url: spec });
                try {
                  void getTranslationsActor(browser)?.getLangTags?.().catch(() => {});
                } catch (_) {}
              }
            }
          }
          if (browser.contentTitle) {
            nativeTab.label = browser.contentTitle;
            emitBridgeEvent('frame-title', { id, title: browser.contentTitle });
          }
        },
        onProgressChange() {},
        onStatusChange() {},
        onSecurityChange() {},
        onContentBlockingEvent() {},
      };
      browser.addProgressListener(
        listener,
        (Ci.nsIWebProgress.NOTIFY_LOCATION || 0) |
          (Ci.nsIWebProgress.NOTIFY_STATE_DOCUMENT || 0) |
          (Ci.nsIWebProgress.NOTIFY_STATE_NETWORK || 0)
      );
      progressListeners.set(id, listener);
    }
  } catch (_) {}

  // Also listen for DOMTitleChanged / pagetitlechanged on the <browser>
  const onTitleEvent = () => {
    try {
      const title = browser.contentTitle || browser.getAttribute('title') || '';
      if (title) {
        nativeTab.label = title;
        emitBridgeEvent('frame-title', { id, title });
      }
      const spec = browser.currentURI?.spec;
      if (isTrackableFrameUrl(spec) && spec !== lastTopUrl) {
        lastTopUrl = spec;
        emitBridgeEvent('frame-navigated', { id, url: spec });
      }
    } catch (_) {}
  };
  browser.addEventListener('pagetitlechanged', onTitleEvent);
  browser.addEventListener('DOMTitleChanged', onTitleEvent);

  // Track native Gecko audible state directly on standalone <xul:browser> elements
  browser.addEventListener('DOMAudioPlaybackStarted', () => {
    browserAudibleState.set(id, true);
  });
  browser.addEventListener('DOMAudioPlaybackStopped', () => {
    browserAudibleState.set(id, false);
  });

  // Focus event
  browser.addEventListener('focus', () => {
    selectGeckoFrameTab(id);
    emitBridgeEvent('frame-focused', { id });
  });

  // Load initial URL
  if (initialUrl) {
    browser.setAttribute('src', initialUrl);
  }
}

export function unregisterGeckoBrowser(id: string, expectedBrowser?: GeckoBrowserElement): void {
  const current = browsers.get(id);
  const browser = expectedBrowser || current;
  if (expectedBrowser && current && current !== expectedBrowser) {
    // A newer <browser> for the same node id (e.g. transferred across workspaces) is already registered.
    return;
  }
  const listener = progressListeners.get(id);
  if (browser && listener && typeof browser.removeProgressListener === 'function') {
    try {
      browser.removeProgressListener(listener);
    } catch (_) {}
  }
  progressListeners.delete(id);
  browsers.delete(id);
  browserAudibleState.delete(id);
  unregisterFrameTab(id, browser);
}

const frameActiveState = new Map<string, { active: boolean; preserve: boolean }>();

export function setFrameActive(
  id: string,
  active: boolean,
  preserveLayers = false
): void {
  const browser = browsers.get(id);
  if (!browser) return;
  const prev = frameActiveState.get(id);
  if (prev && prev.active === active && prev.preserve === preserveLayers) return;
  frameActiveState.set(id, { active, preserve: preserveLayers });
  try {
    const b = browser as unknown as {
      preserveLayers?: (p: boolean) => void;
      docShellIsActive?: boolean;
      browsingContext?: {
        mediaController?: {
          pause?: () => void;
          isPlaying?: boolean;
        };
        getAllBrowsingContextsInSubtree?: () => Array<{
          currentWindowGlobal?: {
            getActor?: (name: string) => {
              sendAsyncMessage?: (name: string, data?: unknown) => void;
            };
          };
        }>;
        currentWindowGlobal?: {
          getActor?: (name: string) => {
            sendAsyncMessage?: (name: string, data?: unknown) => void;
          };
        };
      };
    };
    const sendFrozenToSubtree = (frozen: boolean) => {
      try {
        const bc = b.browsingContext;
        if (frozen && bc?.mediaController?.isPlaying) {
          try {
            bc.mediaController.pause?.();
          } catch (_) {}
        }
        const contexts = bc?.getAllBrowsingContextsInSubtree
          ? bc.getAllBrowsingContextsInSubtree()
          : bc
          ? [bc]
          : [];
        for (const ctx of contexts) {
          try {
            const actor = ctx?.currentWindowGlobal?.getActor?.('FlownetContent');
            actor?.sendAsyncMessage?.('Flownet:SetFrozen', { frozen });
          } catch (_) {}
        }
      } catch (_) {}
    };
    if (active) {
      b.docShellIsActive = true;
      b.preserveLayers?.(false);
      sendFrozenToSubtree(false);
    } else {
      sendFrozenToSubtree(true);
      b.preserveLayers?.(preserveLayers);
      b.docShellIsActive = false;
    }
  } catch (_) {}
}

export function spawnFrameWebview(_params: {
  id: string;
  url: string;
  screenX: number;
  screenY: number;
  logicalWidth: number;
  logicalHeight: number;
  scale: number;
  zIndex: number;
  muted?: boolean;
}): Promise<void> {
  // In Flownet-Firefox, <browser> elements are mounted directly inside CanvasFrame.
  return Promise.resolve();
}

export function syncFrameBounds(
  _frames: SyncFramePayload[],
  _overlayBlocking: boolean,
  _focusMode: boolean = false
): void {
  // Handled natively by Gecko's CSS/DOM compositor!
}

export function navigateFrame(id: string, url: string): void {
  const browser = browsers.get(id);
  if (browser) {
    try {
      browser.setAttribute('src', url);
    } catch (_) {}
  }
}

export function frameAction(id: string, action: 'back' | 'forward' | 'reload'): void {
  const browser = browsers.get(id);
  if (!browser) return;
  try {
    if (action === 'back') browser.goBack?.();
    else if (action === 'forward') browser.goForward?.();
    else if (action === 'reload') browser.reload?.();
  } catch (_) {}
}

export function setFrameMuted(id: string, muted: boolean): void {
  const browser = browsers.get(id);
  if (!browser) return;
  try {
    if (muted) browser.mute?.();
    else browser.unmute?.();
    const tab = frameTabs.get(id);
    if (tab) tab.muted = muted;
  } catch (_) {}
}

export function setFrameDarkMode(id: string, enabled: boolean, css: string): void {
  const browser = browsers.get(id);
  if (!browser) return;
  try {
    const actor = browser.browsingContext?.currentWindowGlobal?.getActor?.('FlownetContent');
    actor?.sendAsyncMessage?.('Flownet:SetDarkMode', { enabled, css });
  } catch (_) {}
}

export function setGlobalPageZoom(zoom: number): void {
  globalPageZoom = zoom;
  for (const browser of browsers.values()) {
    try {
      if (typeof browser.fullZoom === 'number') {
        browser.fullZoom = zoom;
      }
    } catch (_) {}
  }
}

export function adjustFramePageZoom(id: string, delta: number): number | null {
  const browser = browsers.get(id);
  if (!browser) return null;
  try {
    const cur = typeof browser.fullZoom === 'number' ? browser.fullZoom : 1.0;
    let next = Math.min(3.0, Math.max(0.3, Math.round((cur + delta) * 100) / 100));
    if (Math.abs(next - 1.0) <= 0.015) next = 1.0;
    browser.fullZoom = next;
    return next;
  } catch (_) {
    return null;
  }
}

export function resetFramePageZoom(id: string): void {
  const browser = browsers.get(id);
  if (!browser) return;
  try {
    browser.fullZoom = 1.0;
  } catch (_) {}
}

export function closeFrameWebview(id: string): void {
  frameActiveState.delete(id);
  const oldBmp = frameBitmaps.get(id);
  if (oldBmp) {
    try { oldBmp.close(); } catch (_) {}
    frameBitmaps.delete(id);
  }
  const oldUrl = frameBlobUrls.get(id);
  if (oldUrl) {
    try { URL.revokeObjectURL(oldUrl); } catch (_) {}
    frameBlobUrls.delete(id);
  }
  void deleteDiskThumbnail(id);
  unregisterGeckoBrowser(id);
}

export function focusFrameWebview(id: string): void {
  selectGeckoFrameTab(id);
  const browser = browsers.get(id);
  if (browser) {
    try {
      browser.focus();
    } catch (_) {}
  }
}

export function findInFrame(id: string, query: string, backwards = false): void {
  if (!query) return;
  const browser = browsers.get(id);
  if (!browser) return;
  try {
    const actor = browser.browsingContext?.currentWindowGlobal?.getActor?.('FlownetContent');
    actor?.sendAsyncMessage?.('Flownet:Find', { query, backwards, caseSensitive: false });
  } catch (_) {}
}

export interface MusicPlaybackState {
  url?: string;
  title: string;
  artist: string;
  album: string;
  artwork: string;
  isPlaying: boolean;
  currentTime: number;
  duration: number;
  hasTrack: boolean;
}

export async function queryMusicBrowserState(
  browser: GeckoBrowserElement
): Promise<MusicPlaybackState | null> {
  try {
    const actor = browser.browsingContext?.currentWindowGlobal?.getActor?.('FlownetContent');
    if (!actor?.sendQuery) return null;
    const res = await actor.sendQuery('Flownet:GetMusicState', {});
    return (res as MusicPlaybackState | null) || null;
  } catch (_) {
    return null;
  }
}

export function sendMusicBrowserControl(
  browser: GeckoBrowserElement,
  command: 'toggle' | 'pause' | 'next' | 'prev' | 'seek' | 'volume',
  payload?: number | { ratio?: number; volume?: number; muted?: boolean; commit?: boolean }
): void {
  try {
    const actor = browser.browsingContext?.currentWindowGlobal?.getActor?.('FlownetContent');
    const data =
      typeof payload === 'number'
        ? { command, ratio: payload }
        : { command, ...(payload || {}) };
    actor?.sendAsyncMessage?.('Flownet:MusicControl', data);
  } catch (_) {}
}

export function setMusicBrowserMuted(browser: GeckoBrowserElement, muted: boolean): void {
  try {
    if (muted) browser.mute?.();
    else browser.unmute?.();
  } catch (_) {}
  try {
    const mc = browser.browsingContext?.mediaController;
    if (muted) mc?.mute?.();
    else mc?.unmute?.();
  } catch (_) {}
}

export async function pollFramesAudio(): Promise<Record<string, boolean>> {
  const result: Record<string, boolean> = {};
  for (const [id, browser] of browsers.entries()) {
    try {
      const muted = Boolean(browser.audioMuted);
      const isAudible = Boolean(browser.browsingContext?.mediaController?.isAudible);
      // Only treat genuinely audible (non-muted) media as active audio;
      // silent autoplaying hero <video muted> elements must still freeze when zoomed out!
      result[id] =
        !muted && Boolean(browser.audioPlaying || browserAudibleState.get(id) || isAudible);
    } catch (_) {
      result[id] = false;
    }
  }
  return result;
}

const frameBitmaps = new Map<string, ImageBitmap>();
const frameBlobUrls = new Map<string, string>();

export function isGeckoBrowserMounted(id: string): boolean {
  return browsers.has(id);
}

export function getFrameBitmap(id: string): ImageBitmap | null {
  return frameBitmaps.get(id) || null;
}

function getThumbnailFilePath(id: string): string | null {
  const safeId = id.replace(/[^a-zA-Z0-9_-]/g, '_');
  try {
    const w = window as unknown as { PathUtils?: GeckoPathUtils };
    if (w.PathUtils?.profileDir) {
      return w.PathUtils.join(w.PathUtils.profileDir, 'thumbnails', `${safeId}.jpg`);
    }
  } catch (_) {}
  return null;
}

async function persistBitmapToDisk(id: string, bitmap: ImageBitmap): Promise<void> {
  const path = getThumbnailFilePath(id);
  const io = (window as unknown as { IOUtils?: GeckoIOUtils }).IOUtils;
  if (!path || !io?.write) return;
  try {
    const maxW = 1280;
    const ratio = bitmap.width > maxW ? maxW / bitmap.width : 1;
    const outW = Math.max(1, Math.round(bitmap.width * ratio));
    const outH = Math.max(1, Math.round(bitmap.height * ratio));
    const canvas = document.createElementNS(HTML_NS, 'canvas') as HTMLCanvasElement;
    canvas.width = outW;
    canvas.height = outH;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.drawImage(bitmap, 0, 0, outW, outH);
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob((b) => resolve(b), 'image/jpeg', 0.86)
    );
    if (!blob) return;
    const bytes = new Uint8Array(await blob.arrayBuffer());
    await io.write(path, bytes, { createAncestors: true });
  } catch (_) {}
}

async function deleteDiskThumbnail(id: string): Promise<void> {
  const path = getThumbnailFilePath(id);
  const io = (window as unknown as { IOUtils?: GeckoIOUtils }).IOUtils;
  if (!path || !io?.remove) return;
  try {
    await io.remove(path, { ignoreAbsent: true });
  } catch (_) {}
}

/**
 * Parallel-loads persisted JPEG thumbnails from profile/thumbnails/ straight into
 * GPU ImageBitmaps (~40-80ms for 20+ frames) so cold launches start at full FPS
 * with lazy browser booting.
 */
export async function preloadDiskThumbnails(
  ids: string[]
): Promise<Record<string, string>> {
  const io = (window as unknown as { IOUtils?: GeckoIOUtils }).IOUtils;
  const readFn = io?.read;
  const existsFn = io?.exists;
  if (!readFn || !existsFn || ids.length === 0) return {};
  const loadedUrls: Record<string, string> = {};
  await Promise.all(
    ids.map(async (id) => {
      if (frameBitmaps.has(id)) {
        const existingUrl = frameBlobUrls.get(id);
        if (existingUrl) loadedUrls[id] = existingUrl;
        return;
      }
      const path = getThumbnailFilePath(id);
      if (!path) return;
      try {
        if (!(await existsFn(path))) return;
        const bytes = await readFn(path);
        if (!bytes || bytes.byteLength === 0) return;
        const blob = new Blob([bytes.buffer as ArrayBuffer], { type: 'image/jpeg' });
        const bmp = await createImageBitmap(blob);
        frameBitmaps.set(id, bmp);
        const url = URL.createObjectURL(blob);
        frameBlobUrls.set(id, url);
        loadedUrls[id] = url;
      } catch (_) {}
    })
  );
  return loadedUrls;
}

/**
 * Fast GPU-only snapshot for frame hibernation (no blocking JPEG encode on hot path).
 * Persists to profile/thumbnails/<id>.jpg asynchronously when `persistToDisk` is true.
 * Safe to invoke in parallel via Promise.all across Gecko's out-of-process content workers!
 */
function isBlankSnapshotBitmap(bitmap: ImageBitmap): boolean {
  try {
    const sampleSize = 16;
    const c = document.createElementNS(HTML_NS, 'canvas') as HTMLCanvasElement;
    c.width = sampleSize;
    c.height = sampleSize;
    const ctx = c.getContext('2d', { willReadFrequently: true });
    if (!ctx) return false;
    ctx.drawImage(bitmap, 0, 0, sampleSize, sampleSize);
    const data = ctx.getImageData(0, 0, sampleSize, sampleSize).data;
    // Reject any solid/uniform unpainted frame (#12131c fallback, #1c1b21 about:blank, etc.)
    const r0 = data[0];
    const g0 = data[1];
    const b0 = data[2];
    for (let i = 4; i < data.length; i += 4) {
      const a = data[i + 3];
      if (a > 10 && (Math.abs(data[i] - r0) > 4 || Math.abs(data[i + 1] - g0) > 4 || Math.abs(data[i + 2] - b0) > 4)) {
        return false;
      }
    }
    return true;
  } catch {
    return false;
  }
}

export async function captureFrameBitmapOnly(
  id: string,
  persistToDisk = false
): Promise<boolean> {
  const browser = browsers.get(id);
  if (!browser) return false;
  try {
    const wg = (browser.browsingContext as unknown as {
      currentWindowGlobal?: {
        drawSnapshot?: (
          rect: DOMRect | null,
          scale: number,
          backgroundColor: string
        ) => Promise<ImageBitmap>;
      };
    })?.currentWindowGlobal;
    if (!wg?.drawSnapshot) return false;
    const bitmap = await wg.drawSnapshot(null, 1.0, '#12131c');
    if (!bitmap || bitmap.width <= 0 || bitmap.height <= 0 || isBlankSnapshotBitmap(bitmap)) {
      bitmap?.close?.();
      return false;
    }
    const prevBmp = frameBitmaps.get(id);
    frameBitmaps.set(id, bitmap);
    if (prevBmp && prevBmp !== bitmap) {
      // Defer closing the previous ImageBitmap so any active veil canvas or overview
      // blit finishes drawing without flashing a transparent frame.
      window.setTimeout(() => {
        try { prevBmp.close(); } catch (_) {}
      }, 1000);
    }
    if (persistToDisk) {
      void persistBitmapToDisk(id, bitmap);
    }
    return true;
  } catch {
    return false;
  }
}

export async function getFramePreviewFromBitmap(id: string): Promise<string | null> {
  const existing = frameBlobUrls.get(id);
  if (existing) return existing;
  const bitmap = frameBitmaps.get(id);
  if (!bitmap || bitmap.width <= 0 || bitmap.height <= 0) return null;
  try {
    const maxW = 1280;
    const ratio = bitmap.width > maxW ? maxW / bitmap.width : 1;
    const outW = Math.max(1, Math.round(bitmap.width * ratio));
    const outH = Math.max(1, Math.round(bitmap.height * ratio));
    const canvas = document.createElementNS(HTML_NS, 'canvas') as HTMLCanvasElement;
    canvas.width = outW;
    canvas.height = outH;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.drawImage(bitmap, 0, 0, outW, outH);
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob((b) => resolve(b), 'image/jpeg', 0.88)
    );
    if (!blob) return null;
    const url = URL.createObjectURL(blob);
    frameBlobUrls.set(id, url);
    return url;
  } catch {
    return null;
  }
}

export async function captureFramePreview(id: string): Promise<string | null> {
  const browser = browsers.get(id);
  if (!browser) return null;
  try {
    const wg = (browser.browsingContext as unknown as {
      currentWindowGlobal?: {
        drawSnapshot?: (
          rect: DOMRect | null,
          scale: number,
          backgroundColor: string
        ) => Promise<ImageBitmap>;
      };
    })?.currentWindowGlobal;
    if (!wg?.drawSnapshot) return null;
    const bitmap = await wg.drawSnapshot(null, 1.0, '#12131c');
    if (!bitmap || bitmap.width <= 0 || bitmap.height <= 0) {
      bitmap?.close?.();
      return null;
    }

    // Keep a GPU-resident ImageBitmap directly for the hardware <canvas> overview compositor
    const prevBmp = frameBitmaps.get(id);
    frameBitmaps.set(id, bitmap);
    if (prevBmp && prevBmp !== bitmap) {
      // Defer closing the previous ImageBitmap so any active veil canvas or overview
      // blit finishes drawing without flashing a transparent frame.
      window.setTimeout(() => {
        try { prevBmp.close(); } catch (_) {}
      }, 1000);
    }

    const maxW = 1280;
    const ratio = bitmap.width > maxW ? maxW / bitmap.width : 1;
    const outW = Math.max(1, Math.round(bitmap.width * ratio));
    const outH = Math.max(1, Math.round(bitmap.height * ratio));
    const canvas = document.createElementNS(HTML_NS, 'canvas') as HTMLCanvasElement;
    canvas.width = outW;
    canvas.height = outH;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      return null;
    }
    ctx.drawImage(bitmap, 0, 0, outW, outH);

    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob((b) => resolve(b), 'image/jpeg', 0.88)
    );
    if (!blob) return null;
    const objectUrl = URL.createObjectURL(blob);
    const prevUrl = frameBlobUrls.get(id);
    frameBlobUrls.set(id, objectUrl);
    if (prevUrl) {
      window.setTimeout(() => {
        try { URL.revokeObjectURL(prevUrl); } catch (_) {}
      }, 1500);
    }
    return objectUrl;
  } catch {
    return null;
  }
}

interface GeckoIOUtils {
  readUTF8: (path: string) => Promise<string>;
  writeUTF8: (path: string, data: string, options?: { tmpPath?: string }) => Promise<number>;
  read?: (path: string) => Promise<Uint8Array>;
  write?: (
    path: string,
    data: Uint8Array,
    options?: { createAncestors?: boolean; tmpPath?: string }
  ) => Promise<number>;
  remove?: (path: string, options?: { ignoreAbsent?: boolean }) => Promise<void>;
  exists: (path: string) => Promise<boolean>;
}

interface GeckoPathUtils {
  profileDir: string;
  join: (...parts: string[]) => string;
}

function getProfileFilePath(filename: string): string | null {
  try {
    const w = window as unknown as { PathUtils?: GeckoPathUtils };
    if (w.PathUtils?.profileDir) {
      return w.PathUtils.join(w.PathUtils.profileDir, filename);
    }
  } catch (_) {}
  try {
    const w = window as unknown as {
      Cc?: Record<string, { getService: (iid: unknown) => { get: (k: string, iid: unknown) => { clone: () => { append: (n: string) => void; path: string } } } }>;
      Ci?: { nsIProperties: unknown; nsIFile: unknown };
    };
    const dirsvc = w.Cc?.['@mozilla.org/file/directory_service;1']?.getService(w.Ci?.nsIProperties);
    const profDir = dirsvc?.get('ProfD', w.Ci?.nsIFile);
    if (profDir) {
      const f = profDir.clone();
      f.append(filename);
      return f.path;
    }
  } catch (_) {}
  return null;
}

async function readProfileJson(filename: string, fallbackKey: string): Promise<string | null> {
  const path = getProfileFilePath(filename);
  const io = (window as unknown as { IOUtils?: GeckoIOUtils }).IOUtils;
  if (path && io) {
    try {
      if (await io.exists(path)) {
        return await io.readUTF8(path);
      }
    } catch (_) {}
  }
  try {
    return localStorage.getItem(fallbackKey);
  } catch {
    return null;
  }
}

async function writeProfileJson(filename: string, fallbackKey: string, json: string): Promise<void> {
  const path = getProfileFilePath(filename);
  const io = (window as unknown as { IOUtils?: GeckoIOUtils }).IOUtils;
  if (path && io) {
    try {
      await io.writeUTF8(path, json, { tmpPath: `${path}.tmp` });
      return;
    } catch (_) {}
  }
  try {
    localStorage.setItem(fallbackKey, json);
  } catch (_) {}
}

export async function loadPersistedStateFile(): Promise<string | null> {
  return readProfileJson('flownet-state.json', 'flownet_firefox_state');
}

export async function savePersistedStateFile(json: string): Promise<void> {
  await writeProfileJson('flownet-state.json', 'flownet_firefox_state', json);
}

interface VaultCredLite {
  name?: string;
  host?: string;
  url?: string;
  username?: string;
  password?: string;
}

let cachedVaultCreds: VaultCredLite[] = [];

function updateVaultCredCache(json: string | null): void {
  if (!json) {
    cachedVaultCreds = [];
    return;
  }
  try {
    const parsed = JSON.parse(json);
    if (Array.isArray(parsed)) {
      cachedVaultCreds = parsed;
    }
  } catch {
    // ignore malformed
  }
}

function getBaseDomain(host: string): string {
  const clean = (host || '').toLowerCase().replace(/^www\./, '').trim();
  const parts = clean.split('.').filter(Boolean);
  if (parts.length <= 2) return clean;
  return parts.slice(-2).join('.');
}

function matchCredentialsForHost(rawHost: string): Array<{
  name: string;
  host: string;
  username: string;
  password: string;
}> {
  const host = (rawHost || '').toLowerCase().replace(/^www\./, '').trim();
  if (!host) return [];
  const base = getBaseDomain(host);
  const out: Array<{ name: string; host: string; username: string; password: string }> = [];
  const seen = new Set<string>();
  for (const c of cachedVaultCreds) {
    const ch = (c.host || '').toLowerCase().replace(/^www\./, '').trim();
    let credHost = ch;
    if (!credHost && c.url) {
      try {
        credHost = new URL(c.url).hostname.toLowerCase().replace(/^www\./, '');
      } catch {
        credHost = '';
      }
    }
    if (!credHost) continue;
    const credBase = getBaseDomain(credHost);
    if (
      credHost === host ||
      credBase === base ||
      host.endsWith('.' + credHost) ||
      credHost.endsWith('.' + host)
    ) {
      const user = (c.username || '').trim();
      const pass = c.password || '';
      const key = `${credHost}|${user}`;
      if (!seen.has(key) && (user || pass)) {
        seen.add(key);
        out.push({
          name: c.name || credHost,
          host: credHost,
          username: user,
          password: pass,
        });
      }
    }
  }
  return out;
}

(window as unknown as {
  __flownetGetCredentialsForHost?: typeof matchCredentialsForHost;
}).__flownetGetCredentialsForHost = matchCredentialsForHost;

export async function loadVaultFile(): Promise<string | null> {
  const raw = await readProfileJson('flownet-vault.json', 'flownet_firefox_vault');
  updateVaultCredCache(raw);
  return raw;
}

export async function saveVaultFile(json: string): Promise<void> {
  updateVaultCredCache(json);
  await writeProfileJson('flownet-vault.json', 'flownet_firefox_vault', json);
}

export async function loadHistoryFile(): Promise<string | null> {
  return readProfileJson('flownet-history.json', 'flownet_firefox_history');
}

export async function saveHistoryFile(json: string): Promise<void> {
  await writeProfileJson('flownet-history.json', 'flownet_firefox_history', json);
}

export async function getSyncInfo(): Promise<SyncInfo | null> {
  return null;
}

export async function regeneratePairCode(): Promise<SyncInfo | null> {
  return null;
}

export async function sendTabToPhone(
  _url: string,
  _title: string
): Promise<{ ok: boolean; queued?: number }> {
  return { ok: false };
}

export async function verifyWindowsPasskey(): Promise<PasskeyVerifyResult> {
  const w = window as unknown as {
    Cc?: Record<
      string,
      {
        getService: (iid: unknown) => {
          asyncReauthenticateUser?: (
            prompt: string,
            caption: string,
            parentWindow: Window
          ) => Promise<unknown[]>;
        };
      }
    >;
    Ci?: { nsIOSReauthenticator?: unknown };
    ChromeUtils?: {
      importESModule: (url: string) => Record<string, unknown>;
    };
  };

  let platform = 'win';
  try {
    const appMod = w.ChromeUtils?.importESModule('resource://gre/modules/AppConstants.sys.mjs');
    const appConst = appMod?.AppConstants as { platform?: string } | undefined;
    if (appConst?.platform) platform = appConst.platform;
  } catch {
    if (/linux/i.test(navigator.platform)) platform = 'linux';
    else if (/mac/i.test(navigator.platform)) platform = 'macosx';
  }

  // Linux: require superuser password via native Polkit (pkexec)
  if (platform === 'linux') {
    try {
      const subMod = w.ChromeUtils?.importESModule('resource://gre/modules/Subprocess.sys.mjs');
      const Subprocess = subMod?.Subprocess as {
        call: (opts: { command: string; arguments?: string[] }) => Promise<{
          wait: () => Promise<{ exitCode: number }>;
        }>;
      } | undefined;
      if (!Subprocess) {
        return { verified: false, reason: 'Linux Polkit authentication service unavailable.' };
      }
      const proc = await Subprocess.call({
        command: '/usr/bin/pkexec',
        arguments: ['/bin/true'],
      });
      const { exitCode } = await proc.wait();
      if (exitCode === 0) {
        return {
          verified: true,
          method: 'Linux Superuser (Polkit)',
          reason: 'Unlocked via Linux superuser authentication.',
        };
      }
      return { verified: false, reason: 'Superuser authentication cancelled or denied.' };
    } catch (e) {
      return {
        verified: false,
        reason: `Linux superuser authentication failed: ${String(e)}`,
      };
    }
  }

  // Windows (Windows Hello / Passkey / OS Credentials) & macOS (Touch ID / Password)
  try {
    const ksMod = w.ChromeUtils?.importESModule('resource://gre/modules/OSKeyStore.sys.mjs');
    const OSKeyStore = ksMod?.OSKeyStore as {
      ensureLoggedIn?: (
        reauth: string,
        dialogCaption: string,
        parentWindow: Window | null,
        generateKeyIfNotAvailable?: boolean
      ) => Promise<{ authenticated?: boolean; auth_details?: string }>;
    } | undefined;

    if (OSKeyStore?.ensureLoggedIn) {
      const res = await OSKeyStore.ensureLoggedIn(
        'Authenticate to unlock Flownet Passwords',
        'Flownet Password Vault',
        window,
        false
      );
      if (res && res.authenticated) {
        const method = platform === 'win' ? 'Windows Hello / Passkey' : 'macOS Authentication';
        return {
          verified: true,
          method,
          reason: `Unlocked via ${method}.`,
        };
      }
      return { verified: false, reason: 'System authentication cancelled.' };
    }

    const reauthSvc = w.Cc?.['@mozilla.org/security/osreauthenticator;1']?.getService(
      w.Ci?.nsIOSReauthenticator
    );
    if (!reauthSvc?.asyncReauthenticateUser) {
      return { verified: false, reason: 'OS authentication service unavailable.' };
    }
    const result = (await reauthSvc.asyncReauthenticateUser(
      'Authenticate to unlock Flownet Passwords',
      'Flownet Password Vault',
      window
    )) as unknown;
    const first =
      result && typeof result === 'object'
        ? (result as Record<number, unknown>)[0]
        : result;
    if (Boolean(first)) {
      const method = platform === 'win' ? 'Windows Hello / Passkey' : 'macOS Authentication';
      return {
        verified: true,
        method,
        reason: `Unlocked via ${method}.`,
      };
    }
    return { verified: false, reason: 'System authentication cancelled.' };
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    return {
      verified: false,
      reason: msg.includes('canceled') || msg.includes('cancelled')
        ? 'System authentication cancelled.'
        : `Authentication failed: ${msg}`,
    };
  }
}

export async function detectBrowserBookmarks(): Promise<DetectedBrowserSource[]> {
  return [];
}

export async function importBrowserBookmarks(
  _filePath: string
): Promise<Array<{ title: string; url: string; folder: string }>> {
  return [];
}

// ============================================================
// Gecko gBrowser Tab Shim & Per-Frame WebExtension Integration
// ============================================================
interface FlownetNativeTab extends HTMLDivElement {
  flownetFrameId: string;
  linkedBrowser: GeckoBrowserElement;
  linkedPanel: string;
  selected: boolean;
  pinned: boolean;
  hidden: boolean;
  muted: boolean;
  muteReason: string | null;
  soundPlaying: boolean;
  lastAccessed: number;
  userContextId: number;
  openerTab: FlownetNativeTab | null;
  undiscardable: boolean;
  label: string;
  image: string;
  documentGlobal: Window;
  readonly index: number;
}

interface GeckoExtensionRuntime {
  id: string;
  name?: string;
  remote?: boolean;
  remoteType?: string;
  principal?: unknown;
  policy?: { browsingContextGroupId?: number };
  baseURI?: { resolve: (rel: string) => string; spec?: string };
  manifest?: {
    action?: { default_popup?: string; default_icon?: string | Record<string, string>; default_title?: string };
    browser_action?: { default_popup?: string; default_icon?: string | Record<string, string>; default_title?: string };
    page_action?: { default_popup?: string; default_icon?: string | Record<string, string>; default_title?: string };
    options_ui?: { page?: string };
    options_page?: string;
    icons?: Record<string, string>;
  };
  tabManager?: {
    addActiveTabPermission?: (tab: FlownetNativeTab) => void;
    activateScripts?: (tab: FlownetNativeTab) => void;
  };
  apiManager?: {
    global?: {
      browserAction?: { for?: (ext: GeckoExtensionRuntime) => { action?: { triggerClickOrPopup?: (tab: FlownetNativeTab, info?: unknown) => string | null; getPopupUrl?: (tab: FlownetNativeTab) => string | null; dispatchClick?: (tab: FlownetNativeTab, info?: unknown) => void } } };
      action?: { for?: (ext: GeckoExtensionRuntime) => { action?: { triggerClickOrPopup?: (tab: FlownetNativeTab, info?: unknown) => string | null; getPopupUrl?: (tab: FlownetNativeTab) => string | null; dispatchClick?: (tab: FlownetNativeTab, info?: unknown) => void } } };
    };
  };
}

const frameTabs = new Map<string, FlownetNativeTab>();
const browserToTab = new WeakMap<GeckoBrowserElement, FlownetNativeTab>();
const tabsProgressListeners = new Set<Record<string, (...args: unknown[]) => void>>();
let selectedFrameTabId: string | null = null;
let tabShimContainer: HTMLDivElement | null = null;
let gBrowserShimInstalled = false;
let addonObserversInstalled = false;

function getTabList(): FlownetNativeTab[] {
  return Array.from(frameTabs.values());
}

function getSelectedNativeTab(): FlownetNativeTab | null {
  if (selectedFrameTabId) {
    const t = frameTabs.get(selectedFrameTabId);
    if (t) return t;
  }
  const first = frameTabs.values().next().value;
  return first ?? null;
}

function notifyTabsProgressListeners(method: string, ...args: unknown[]): void {
  for (const listener of tabsProgressListeners) {
    try {
      const fn = listener?.[method];
      if (typeof fn === 'function') {
        fn.apply(listener, args);
      }
    } catch (_) {}
  }
}

function ensureGBrowserShim(): void {
  if (gBrowserShimInstalled) return;
  gBrowserShimInstalled = true;

  if (!tabShimContainer && document.body) {
    const div = document.createElement('div');
    div.id = 'flownet-tab-shim-container';
    div.style.display = 'none';
    document.body.appendChild(div);
    tabShimContainer = div;
  }

  const gBrowserObj = {
    get tabs(): FlownetNativeTab[] {
      return getTabList();
    },
    get visibleTabs(): FlownetNativeTab[] {
      return getTabList();
    },
    get browsers(): GeckoBrowserElement[] {
      return getTabList().map((t) => t.linkedBrowser);
    },
    get selectedTab(): FlownetNativeTab | null {
      return getSelectedNativeTab();
    },
    set selectedTab(tab: FlownetNativeTab | null) {
      if (tab?.flownetFrameId) {
        selectGeckoFrameTab(tab.flownetFrameId);
      }
    },
    get selectedTabs(): FlownetNativeTab[] {
      const cur = getSelectedNativeTab();
      return cur ? [cur] : [];
    },
    get multiSelectedTabs(): FlownetNativeTab[] {
      const cur = getSelectedNativeTab();
      return cur ? [cur] : [];
    },
    get selectedBrowser(): GeckoBrowserElement | null {
      return getSelectedNativeTab()?.linkedBrowser ?? null;
    },
    getTabForBrowser(browser: GeckoBrowserElement | null): FlownetNativeTab | null {
      if (!browser) return null;
      const direct = browserToTab.get(browser);
      if (direct) return direct;
      const fid = browser.getAttribute?.('data-flownet-frame-id');
      return fid ? frameTabs.get(fid) ?? null : null;
    },
    getBrowserForTab(tab: FlownetNativeTab | null): GeckoBrowserElement | null {
      return tab?.linkedBrowser ?? null;
    },
    getCachedFindBar(): null {
      return null;
    },
    tabContainer: {
      addEventListener(): void {},
      removeEventListener(): void {},
    },
    getIcon(tab: FlownetNativeTab | null): string {
      return tab?.image || '';
    },
    setIcon(tab: FlownetNativeTab | null, iconURL?: string | null): void {
      if (tab) {
        tab.image = typeof iconURL === 'string' ? iconURL : '';
      }
    },
    getSuccessor(): FlownetNativeTab | null {
      return null;
    },
    addTabsProgressListener(listener: Record<string, (...args: unknown[]) => void>): void {
      if (listener) tabsProgressListeners.add(listener);
    },
    removeTabsProgressListener(listener: Record<string, (...args: unknown[]) => void>): void {
      if (listener) tabsProgressListeners.delete(listener);
    },
    addTab(url: string, options?: { inBackground?: boolean; userContextId?: number }): FlownetNativeTab | null {
      const targetUrl = typeof url === 'string' && url ? url : 'about:blank';
      const newId = `n${Date.now()}${Math.floor(Math.random() * 1000)}`;
      const nativeTab = createPendingFrameTab(newId, targetUrl);
      if (typeof options?.userContextId === 'number') {
        nativeTab.userContextId = options.userContextId;
      }
      if (targetUrl && targetUrl !== 'about:blank') {
        emitBridgeEvent('spawn-child-frame', {
          parentId: selectedFrameTabId || '',
          url: targetUrl,
          id: newId,
          isPrivate: Boolean(options?.userContextId === PRIVATE_USER_CONTEXT_ID),
        });
      }
      try {
        nativeTab.dispatchEvent(new Event('TabOpen', { bubbles: true }));
      } catch (_) {}
      return nativeTab;
    },
    removeTab(tab: FlownetNativeTab): void {
      if (tab?.flownetFrameId) {
        emitBridgeEvent('close-frame', { id: tab.flownetFrameId });
      }
    },
    loadURI(uri: { spec?: string } | string): void {
      const spec = typeof uri === 'string' ? uri : uri?.spec;
      const b = getSelectedNativeTab()?.linkedBrowser;
      if (b && spec) {
        try {
          b.setAttribute('src', spec);
        } catch (_) {}
      }
    },
  };

  const w = window as unknown as Record<string, unknown>;
  if (!w.gBrowser) {
    w.gBrowser = gBrowserObj;
  }
  if (!w.gBrowserInit) {
    w.gBrowserInit = {
      isAdoptingTab: () => false,
      getTabToAdopt: () => null,
      delayedStartupFinished: true,
    };
  }
  ensureExtContextMenuHost();
  notifyWebExtensionsBrowserReady();
  installExtensionPopupWindowInterceptor();
}

function createPendingFrameTab(id: string, url: string): FlownetNativeTab {
  if (!tabShimContainer && document.body) {
    const div = document.createElement('div');
    div.id = 'flownet-tab-shim-container';
    div.style.display = 'none';
    document.body.appendChild(div);
    tabShimContainer = div;
  }
  const existing = frameTabs.get(id);
  if (existing) return existing;

  const stubBrowser = {
    currentURI: { spec: url || 'about:blank' },
    contentTitle: '',
    ownerGlobal: window,
    getAttribute: (name: string) => (name === 'data-flownet-frame-id' ? id : ''),
    setAttribute: () => {},
    hasAttribute: (name: string) => name === 'data-flownet-frame-id',
  } as unknown as GeckoBrowserElement;

  const el = document.createElement('div') as FlownetNativeTab;
  el.setAttribute('data-flownet-tab-id', id);
  el.flownetFrameId = id;
  el.linkedBrowser = stubBrowser;
  el.linkedPanel = `flownet-panel-${id}`;
  el.selected = frameTabs.size === 0;
  el.pinned = false;
  el.hidden = false;
  el.muted = false;
  el.muteReason = null;
  el.soundPlaying = false;
  el.lastAccessed = Date.now();
  el.userContextId = 0;
  el.openerTab = null;
  el.undiscardable = true;
  el.label = '';
  el.image = '';
  Object.defineProperty(el, 'documentGlobal', {
    configurable: true,
    get() {
      return window;
    },
  });
  Object.defineProperty(el, 'index', {
    configurable: true,
    get() {
      const idx = getTabList().indexOf(el);
      return idx >= 0 ? idx : 0;
    },
  });
  tabShimContainer?.appendChild(el);
  frameTabs.set(id, el);
  return el;
}

function registerFrameTab(
  id: string,
  browser: GeckoBrowserElement,
  muted: boolean
): FlownetNativeTab {
  ensureGBrowserShim();
  const existing = frameTabs.get(id);
  if (existing) {
    existing.linkedBrowser = browser;
    browserToTab.set(browser, existing);
    return existing;
  }

  const el = document.createElement('div') as FlownetNativeTab;
  el.setAttribute('data-flownet-tab-id', id);
  el.flownetFrameId = id;
  el.linkedBrowser = browser;
  el.linkedPanel = `flownet-panel-${id}`;
  el.selected = frameTabs.size === 0;
  el.pinned = false;
  el.hidden = false;
  el.muted = muted;
  el.muteReason = null;
  el.soundPlaying = false;
  el.lastAccessed = Date.now();
  el.userContextId = Number(browser.getAttribute('usercontextid') || 0);
  el.openerTab = null;
  el.undiscardable = true;
  el.label = '';
  el.image = '';
  if (!('documentGlobal' in el)) {
    Object.defineProperty(el, 'documentGlobal', {
      configurable: true,
      get() {
        return window;
      },
    });
  }
  Object.defineProperty(el, 'index', {
    configurable: true,
    get() {
      const idx = getTabList().indexOf(el);
      return idx >= 0 ? idx : 0;
    },
  });

  if (!tabShimContainer && document.body) {
    const div = document.createElement('div');
    div.id = 'flownet-tab-shim-container';
    div.style.display = 'none';
    document.body.appendChild(div);
    tabShimContainer = div;
  }
  tabShimContainer?.appendChild(el);

  frameTabs.set(id, el);
  browserToTab.set(browser, el);
  if (!selectedFrameTabId) {
    selectedFrameTabId = id;
    el.selected = true;
  }

  try {
    el.dispatchEvent(new CustomEvent('TabOpen', { bubbles: true, detail: { adoptedTab: null } }));
  } catch (_) {}

  return el;
}

function unregisterFrameTab(id: string, browser?: GeckoBrowserElement): void {
  const tab = frameTabs.get(id);
  if (!tab) return;
  try {
    tab.dispatchEvent(new CustomEvent('TabClose', { bubbles: true, detail: { adoptedBy: null } }));
  } catch (_) {}
  frameTabs.delete(id);
  if (browser) browserToTab.delete(browser);
  tab.remove();
  if (selectedFrameTabId === id) {
    const next = frameTabs.keys().next().value ?? null;
    selectedFrameTabId = next;
    if (next) {
      const nextTab = frameTabs.get(next);
      if (nextTab) {
        nextTab.selected = true;
        try {
          nextTab.dispatchEvent(new CustomEvent('TabSelect', { bubbles: true }));
        } catch (_) {}
      }
    }
  }
}

export function selectGeckoFrameTab(id: string): FlownetNativeTab | null {
  ensureGBrowserShim();
  const target = frameTabs.get(id);
  if (!target) return null;
  const changed = selectedFrameTabId !== id;
  selectedFrameTabId = id;
  for (const [fid, tab] of frameTabs.entries()) {
    tab.selected = fid === id;
  }
  target.lastAccessed = Date.now();
  if (changed) {
    try {
      target.dispatchEvent(new CustomEvent('TabSelect', { bubbles: true }));
    } catch (_) {}
  }
  return target;
}

// Gecko AddonManager integration for Firefox WebExtensions
async function getAddonManager(): Promise<Record<string, (...args: unknown[]) => unknown> | null> {
  try {
    const mod = geckoWin.ChromeUtils?.importESModule('resource://gre/modules/AddonManager.sys.mjs');
    return (mod?.AddonManager as Record<string, (...args: unknown[]) => unknown>) ?? null;
  } catch {
    return null;
  }
}

function getExtensionParent(): {
  GlobalManager?: { extensionMap?: Map<string, GeckoExtensionRuntime> };
  apiManager?: { emit?: (event: string, ...args: unknown[]) => void };
} | null {
  try {
    const mod = geckoWin.ChromeUtils?.importESModule('resource://gre/modules/ExtensionParent.sys.mjs');
    return (
      (mod?.ExtensionParent as {
        GlobalManager?: { extensionMap?: Map<string, GeckoExtensionRuntime> };
        apiManager?: { emit?: (event: string, ...args: unknown[]) => void };
      }) ?? null
    );
  } catch {
    return null;
  }
}

function getLiveGeckoExtension(extId: string): GeckoExtensionRuntime | null {
  try {
    const w = window as unknown as {
      WebExtensionPolicy?: { getByID?: (id: string) => { extension?: GeckoExtensionRuntime } | null };
    };
    const fromPolicy = w.WebExtensionPolicy?.getByID?.(extId)?.extension;
    if (fromPolicy) return fromPolicy;
  } catch (_) {}
  try {
    const ep = getExtensionParent();
    return ep?.GlobalManager?.extensionMap?.get(extId) ?? null;
  } catch {
    return null;
  }
}

function resolveExtAssetUrl(ext: GeckoExtensionRuntime | null, relPath?: string | null): string | null {
  if (!relPath) return null;
  if (/^(moz-extension|chrome|data|https?):/i.test(relPath)) return relPath;
  try {
    return ext?.baseURI?.resolve(relPath) ?? null;
  } catch {
    return null;
  }
}

function pickManifestIcon(ext: GeckoExtensionRuntime | null): string | null {
  const m = ext?.manifest;
  if (!m) return null;
  const actionIcon = m.action?.default_icon ?? m.browser_action?.default_icon ?? m.page_action?.default_icon;
  if (typeof actionIcon === 'string') {
    return resolveExtAssetUrl(ext, actionIcon);
  }
  const iconDict = (actionIcon && typeof actionIcon === 'object' ? actionIcon : null) ?? m.icons;
  if (iconDict && typeof iconDict === 'object') {
    const preferred = ['64', '48', '32', '128', '96', '24', '16'];
    for (const k of preferred) {
      if (iconDict[k]) return resolveExtAssetUrl(ext, iconDict[k]);
    }
    const firstVal = Object.values(iconDict)[0];
    if (firstVal) return resolveExtAssetUrl(ext, firstVal);
  }
  return null;
}

function buildExtensionInfoFromAddon(a: {
  id: string;
  name?: string;
  version?: string;
  description?: string;
  isActive?: boolean;
  userDisabled?: boolean;
  iconURL?: string;
  icon64URL?: string;
  optionsURL?: string;
}): BrowserExtensionInfo {
  const ext = getLiveGeckoExtension(a.id);
  const manifest = ext?.manifest;
  const actionObj = manifest?.action ?? manifest?.browser_action ?? manifest?.page_action;
  const rawPopup = actionObj?.default_popup ?? null;
  const popupUrl = resolveExtAssetUrl(ext, rawPopup);
  const rawOptions = manifest?.options_ui?.page ?? manifest?.options_page ?? a.optionsURL ?? null;
  const optionsUrl = resolveExtAssetUrl(ext, rawOptions);
  const iconDataUrl = a.icon64URL || a.iconURL || pickManifestIcon(ext) || null;
  const hasAction = Boolean(actionObj || popupUrl);

  return {
    id: a.id,
    name: a.name || ext?.name || a.id,
    version: a.version || '',
    description: a.description || '',
    path: a.id,
    enabled: !a.userDisabled && Boolean(a.isActive),
    iconDataUrl,
    popupUrl,
    optionsUrl,
    hasAction,
  };
}

function showFlownetAddonConfirmModal(opts: {
  title: string;
  message: string;
  iconUrl?: string;
  permissions?: string[];
  confirmLabel?: string;
}): Promise<boolean> {
  return new Promise((resolve) => {
    const existing = document.getElementById('flownet-addon-confirm-modal');
    if (existing) existing.remove();

    const backdrop = document.createElementNS(HTML_NS, 'div') as HTMLDivElement;
    backdrop.id = 'flownet-addon-confirm-modal';
    backdrop.style.cssText = `
      position: fixed;
      inset: 0;
      z-index: 1000001;
      background: rgba(6, 7, 12, 0.62);
      backdrop-filter: blur(8px);
      display: flex;
      align-items: center;
      justify-content: center;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
    `;

    const card = document.createElementNS(HTML_NS, 'div') as HTMLDivElement;
    card.style.cssText = `
      width: min(410px, calc(100vw - 32px));
      border-radius: 16px;
      background: #13141e;
      border: 1px solid rgba(255, 255, 255, 0.16);
      box-shadow: 0 24px 64px rgba(0, 0, 0, 0.72);
      color: #f3f4f6;
      overflow: hidden;
    `;

    const header = document.createElementNS(HTML_NS, 'div') as HTMLDivElement;
    header.style.cssText = `
      display: flex;
      align-items: center;
      gap: 10px;
      padding: 14px 18px;
      border-bottom: 1px solid rgba(255, 255, 255, 0.08);
    `;

    const brandImg = document.createElementNS(HTML_NS, 'img') as HTMLImageElement;
    brandImg.src = opts.iconUrl || 'chrome://flownet/content/logo.png';
    brandImg.alt = 'Flownet';
    brandImg.style.cssText = 'width: 24px; height: 24px; border-radius: 6px; object-fit: contain; flex-shrink: 0;';

    const titleEl = document.createElementNS(HTML_NS, 'div') as HTMLDivElement;
    titleEl.textContent = opts.title;
    titleEl.style.cssText = 'font-size: 14.5px; font-weight: 600; flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;';
    header.append(brandImg, titleEl);

    const body = document.createElementNS(HTML_NS, 'div') as HTMLDivElement;
    body.style.cssText = 'padding: 16px 18px; display: flex; flex-direction: column; gap: 10px;';

    const msgEl = document.createElementNS(HTML_NS, 'div') as HTMLDivElement;
    msgEl.textContent = opts.message;
    msgEl.style.cssText = 'font-size: 13.5px; line-height: 1.45; color: #e5e7eb;';
    body.appendChild(msgEl);

    const perms = (opts.permissions || []).filter(Boolean).slice(0, 8);
    if (perms.length > 0) {
      const permWrap = document.createElementNS(HTML_NS, 'div') as HTMLDivElement;
      permWrap.style.cssText = `
        padding: 10px 12px;
        border-radius: 10px;
        background: rgba(255, 255, 255, 0.04);
        border: 1px solid rgba(255, 255, 255, 0.08);
        font-size: 12px;
        color: #cbd5e1;
      `;
      const permHdr = document.createElementNS(HTML_NS, 'div') as HTMLDivElement;
      permHdr.textContent = 'Permissions requested:';
      permHdr.style.cssText = 'font-weight: 600; color: #94a3b8; margin-bottom: 6px; font-size: 11px; text-transform: uppercase; letter-spacing: 0.04em;';
      permWrap.appendChild(permHdr);
      for (const p of perms) {
        const line = document.createElementNS(HTML_NS, 'div') as HTMLDivElement;
        line.textContent = `• ${p}`;
        line.style.cssText = 'padding: 1.5px 0;';
        permWrap.appendChild(line);
      }
      body.appendChild(permWrap);
    }

    const footer = document.createElementNS(HTML_NS, 'div') as HTMLDivElement;
    footer.style.cssText = `
      display: flex;
      justify-content: flex-end;
      gap: 8px;
      padding: 12px 18px 16px;
      border-top: 1px solid rgba(255, 255, 255, 0.06);
    `;

    let settled = false;
    const finish = (ok: boolean) => {
      if (settled) return;
      settled = true;
      window.removeEventListener('keydown', onKey, true);
      backdrop.remove();
      resolve(ok);
    };
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        ev.preventDefault();
        ev.stopPropagation();
        finish(false);
      } else if (ev.key === 'Enter') {
        ev.preventDefault();
        ev.stopPropagation();
        finish(true);
      }
    };

    const cancelBtn = document.createElementNS(HTML_NS, 'button') as HTMLButtonElement;
    cancelBtn.type = 'button';
    cancelBtn.textContent = 'Cancel';
    cancelBtn.style.cssText = `
      height: 34px;
      padding: 0 14px;
      border-radius: 9px;
      border: 1px solid rgba(255, 255, 255, 0.14);
      background: rgba(255, 255, 255, 0.05);
      color: #e5e7eb;
      font-size: 13px;
      font-weight: 500;
      cursor: pointer;
    `;
    cancelBtn.addEventListener('click', () => finish(false));

    const confirmBtn = document.createElementNS(HTML_NS, 'button') as HTMLButtonElement;
    confirmBtn.type = 'button';
    confirmBtn.textContent = opts.confirmLabel || 'Add';
    confirmBtn.style.cssText = `
      height: 34px;
      padding: 0 16px;
      border-radius: 9px;
      border: none;
      background: #6366f1;
      color: #ffffff;
      font-size: 13px;
      font-weight: 600;
      cursor: pointer;
    `;
    confirmBtn.addEventListener('click', () => finish(true));

    footer.append(cancelBtn, confirmBtn);
    card.append(header, body, footer);
    backdrop.appendChild(card);
    backdrop.addEventListener('pointerdown', (e) => {
      if (e.target === backdrop) finish(false);
    });
    window.addEventListener('keydown', onKey, true);
    (document.body || document.documentElement).appendChild(backdrop);
    confirmBtn.focus();
  });
}

function ensureAddonObservers(): void {
  if (addonObserversInstalled) return;
  addonObserversInstalled = true;

  // Listen to AddonManager lifecycle changes so newly installed/removed extensions show up live
  void getAddonManager().then((AM) => {
    if (!AM || typeof AM.addAddonListener !== 'function') return;
    try {
      const notify = (status: 'installed' | 'error', addon?: { id?: string; name?: string }) => {
        emitBridgeEvent('extension-install-status', {
          status,
          message: addon?.name ? `Extension updated: ${addon.name}` : 'Extensions updated',
        });
      };
      AM.addAddonListener({
        onInstalled: (addon: { id?: string; name?: string }) => notify('installed', addon),
        onUninstalled: (addon: { id?: string; name?: string }) => notify('installed', addon),
        onEnabled: (addon: { id?: string; name?: string }) => notify('installed', addon),
        onDisabled: (addon: { id?: string; name?: string }) => notify('installed', addon),
      });
    } catch (_) {}
  });

  // Handle "Add to Firefox" confirmation & permission prompts from addons.mozilla.org inside frames
  try {
    const w = window as unknown as {
      Services?: {
        obs?: {
          addObserver?: (obs: { observe: (subject: unknown, topic: string) => void }, topic: string) => void;
        };
      };
    };
    const obs = w.Services?.obs;
    if (obs?.addObserver) {
      const unwrapInfo = (subject: unknown): Record<string, unknown> | null => {
        const raw =
          (subject as { wrappedJSObject?: Record<string, unknown> })?.wrappedJSObject ??
          (subject as Record<string, unknown>);
        if (!raw) return null;
        return (raw.info as Record<string, unknown> | undefined) ?? raw;
      };
      const triggerInstalls = (info: Record<string, unknown>) => {
        const installFn = info.install as (() => void) | undefined;
        if (typeof installFn === 'function') {
          installFn();
          return;
        }
        const installs = info.installs as Array<{ install?: () => void }> | undefined;
        if (Array.isArray(installs)) {
          for (const inst of installs) {
            try {
              inst?.install?.();
            } catch (_) {}
          }
        }
      };

      const installObserver = {
        observe(subject: unknown, topic: string) {
          try {
            const info = unwrapInfo(subject);
            if (!info) return;
            if (
              topic === 'webextension-permission-prompt' ||
              topic === 'webextension-optional-permission-prompt' ||
              topic === 'webextension-update-permission-prompt'
            ) {
              const addon = info.addon as { name?: string; iconURL?: string } | undefined;
              const name = addon?.name || 'this extension';
              const resolveFn = info.resolve as (() => void) | undefined;
              const rejectFn = info.reject as (() => void) | undefined;
              const infoPerms = info.info as { permissions?: { permissions?: string[]; origins?: string[] } } | undefined;
              const perms = [
                ...(infoPerms?.permissions?.permissions || []),
                ...(infoPerms?.permissions?.origins || []),
              ];
              const isUpdate = topic === 'webextension-update-permission-prompt';
              const isOptional = topic === 'webextension-optional-permission-prompt';
              const titleText = isUpdate
                ? 'Update Extension Permissions'
                : isOptional
                ? 'Extension Permission Request'
                : 'Add Extension to Flownet';
              const promptText = isUpdate
                ? `Allow updated permissions for "${name}"?`
                : isOptional
                ? `Allow additional permissions for "${name}"?`
                : `Install "${name}" in Flownet?`;
              void showFlownetAddonConfirmModal({
                title: titleText,
                message: promptText,
                iconUrl: addon?.iconURL,
                permissions: perms,
                confirmLabel: isUpdate || isOptional ? 'Allow' : 'Install',
              }).then((ok) => {
                if (ok) {
                  emitBridgeEvent('extension-install-status', {
                    status: 'downloading',
                    message: `Installing ${name}...`,
                  });
                  resolveFn?.();
                } else {
                  rejectFn?.();
                }
              });
            } else if (topic === 'addon-install-confirmation') {
              const addon = info.addon as { name?: string; iconURL?: string } | undefined;
              const confirmFn = info.confirm as (() => void) | undefined;
              const cancelFn = info.cancel as (() => void) | undefined;
              const name = addon?.name || 'this extension';
              void showFlownetAddonConfirmModal({
                title: 'Add Extension to Flownet',
                message: `Install "${name}" in Flownet?`,
                iconUrl: addon?.iconURL,
                confirmLabel: 'Install',
              }).then((ok) => {
                if (ok) {
                  emitBridgeEvent('extension-install-status', {
                    status: 'downloading',
                    message: `Installing ${name}...`,
                  });
                  if (typeof confirmFn === 'function') confirmFn();
                  else triggerInstalls(info);
                } else {
                  cancelFn?.();
                }
              });
            } else if (topic === 'addon-install-blocked') {
              triggerInstalls(info);
            } else if (topic === 'addon-install-complete') {
              emitBridgeEvent('extension-install-status', {
                status: 'installed',
                message: 'Extension installed!',
              });
            } else if (topic === 'addon-install-failed') {
              emitBridgeEvent('extension-install-status', {
                status: 'error',
                message: 'Extension installation failed.',
              });
            }
          } catch (_) {}
        },
      };
      for (const topic of [
        'webextension-permission-prompt',
        'webextension-optional-permission-prompt',
        'webextension-update-permission-prompt',
        'addon-install-confirmation',
        'addon-install-blocked',
        'addon-install-failed',
        'addon-install-complete',
      ]) {
        obs.addObserver(installObserver, topic);
      }
    }
  } catch (_) {}
}

ensureAddonObservers();

export async function listBrowserExtensions(): Promise<BrowserExtensionInfo[]> {
  ensureGBrowserShim();
  ensureAddonObservers();
  const AM = await getAddonManager();
  if (!AM) return [];
  try {
    const addons = (await AM.getAddonsByTypes(['extension'])) as Array<{
      id: string;
      name: string;
      version?: string;
      description?: string;
      isActive: boolean;
      userDisabled: boolean;
      iconURL?: string;
      icon64URL?: string;
      optionsURL?: string;
      isSystem?: boolean;
      hidden?: boolean;
    }>;
    return addons
      .filter((a) => !a.isSystem && !a.hidden)
      .map((a) => buildExtensionInfoFromAddon(a));
  } catch {
    return [];
  }
}

export async function addBrowserExtension(
  filePath: string
): Promise<{ ok: boolean; extension?: BrowserExtensionInfo; error?: string }> {
  const AM = await getAddonManager();
  if (!AM) return { ok: false, error: 'AddonManager unavailable.' };
  try {
    const w = window as unknown as {
      Cc?: Record<string, { createInstance: (iid: unknown) => { initWithPath: (p: string) => void; isDirectory: () => boolean; exists: () => boolean } }>;
      Ci?: { nsIFile?: unknown };
    };
    const file = w.Cc?.['@mozilla.org/file/local;1']?.createInstance(w.Ci?.nsIFile);
    if (!file) return { ok: false, error: 'File access unavailable.' };
    file.initWithPath(filePath);
    if (!file.exists()) {
      return { ok: false, error: `Path does not exist: ${filePath}` };
    }
    if (file.isDirectory()) {
      const addon = (await AM.installTemporaryAddon(file)) as {
        id: string;
        name?: string;
        version?: string;
        description?: string;
        isActive?: boolean;
        userDisabled?: boolean;
        iconURL?: string;
        icon64URL?: string;
        optionsURL?: string;
      };
      return { ok: true, extension: buildExtensionInfoFromAddon(addon) };
    }
    const install = (await AM.getInstallForFile(file)) as {
      install: () => Promise<void>;
      addon?: {
        id: string;
        name?: string;
        version?: string;
        description?: string;
        isActive?: boolean;
        userDisabled?: boolean;
        iconURL?: string;
        icon64URL?: string;
        optionsURL?: string;
      };
    };
    await install.install();
    const extension = install.addon ? buildExtensionInfoFromAddon(install.addon) : undefined;
    return { ok: true, extension };
  } catch (e) {
    return { ok: false, error: String(e) };
  }
}

export async function setBrowserExtensionEnabled(
  id: string,
  enabled: boolean
): Promise<{ ok: boolean; error?: string }> {
  const AM = await getAddonManager();
  if (!AM) return { ok: false, error: 'AddonManager unavailable.' };
  try {
    const addon = (await AM.getAddonByID(id)) as {
      enable?: () => Promise<void>;
      disable?: () => Promise<void>;
    } | null;
    if (!addon) return { ok: false, error: 'Extension not found.' };
    if (enabled) await addon.enable?.();
    else await addon.disable?.();
    return { ok: true };
  } catch (e) {
    return { ok: false, error: String(e) };
  }
}

export async function removeBrowserExtension(
  id: string
): Promise<{ ok: boolean; error?: string }> {
  const AM = await getAddonManager();
  if (!AM) return { ok: false, error: 'AddonManager unavailable.' };
  try {
    const addon = (await AM.getAddonByID(id)) as { uninstall?: () => Promise<void> } | null;
    if (!addon) return { ok: false, error: 'Extension not found.' };
    await addon.uninstall?.();
    return { ok: true };
  } catch (e) {
    return { ok: false, error: String(e) };
  }
}

export async function pickExtensionFolder(): Promise<string | null> {
  try {
    const w = window as unknown as {
      Cc?: Record<string, { createInstance: (iid: unknown) => {
        init: (bc: unknown, title: string, mode: number) => void;
        appendFilter: (title: string, filter: string) => void;
        open: (cb: (result: number) => void) => void;
        file?: { path?: string };
      } }>;
      Ci?: { nsIFilePicker?: { modeOpen: number; returnOK: number } };
      browsingContext?: unknown;
    };
    const fp = w.Cc?.['@mozilla.org/filepicker;1']?.createInstance(w.Ci?.nsIFilePicker);
    const modeOpen = w.Ci?.nsIFilePicker?.modeOpen ?? 0;
    const returnOK = w.Ci?.nsIFilePicker?.returnOK ?? 0;
    if (!fp) return null;
    fp.init(w.browsingContext ?? window, 'Select Firefox Extension (.xpi)', modeOpen);
    fp.appendFilter('Firefox Extension (*.xpi)', '*.xpi');
    return await new Promise<string | null>((resolve) => {
      fp.open((res) => {
        resolve(res === returnOK ? fp.file?.path ?? null : null);
      });
    });
  } catch {
    return null;
  }
}

export async function detectBrowserExtensions(): Promise<DetectedBrowserExtension[]> {
  return [];
}

export async function installStoreExtension(
  input: string
): Promise<{ ok: boolean; extension?: BrowserExtensionInfo; error?: string }> {
  const trimmed = input.trim();
  if (!trimmed) return { ok: false, error: 'Enter a Firefox Add-ons URL, slug, or .xpi URL.' };
  const AM = await getAddonManager();
  if (!AM) return { ok: false, error: 'AddonManager unavailable.' };

  try {
    let xpiUrl = '';
    if (/^https?:\/\/.*\.xpi(\?.*)?$/i.test(trimmed)) {
      xpiUrl = trimmed;
    } else {
      const amoMatch = trimmed.match(/addons\.mozilla\.org\/(?:[^/]+\/)?(?:firefox\/)?addon\/([^/?#]+)/i);
      const slug = amoMatch ? amoMatch[1] : trimmed.replace(/^\/+|\/+$/g, '');
      if (!slug || /\s/.test(slug)) {
        return {
          ok: false,
          error: 'Paste a Firefox Add-ons (addons.mozilla.org) URL, add-on slug, or .xpi link.',
        };
      }
      const resp = await fetch(
        `https://addons.mozilla.org/api/v5/addons/addon/${encodeURIComponent(slug)}/`
      );
      if (!resp.ok) {
        return {
          ok: false,
          error: `Could not find "${slug}" on addons.mozilla.org (HTTP ${resp.status}).`,
        };
      }
      const meta = (await resp.json()) as {
        current_version?: { file?: { url?: string }; files?: Array<{ url?: string }> };
      };
      xpiUrl =
        meta.current_version?.file?.url ||
        meta.current_version?.files?.[0]?.url ||
        '';
      if (!xpiUrl) {
        return { ok: false, error: `No downloadable .xpi file found for "${slug}".` };
      }
    }

    const install = (await AM.getInstallForURL(xpiUrl)) as {
      install: () => Promise<void>;
      addon?: {
        id: string;
        name?: string;
        version?: string;
        description?: string;
        isActive?: boolean;
        userDisabled?: boolean;
        iconURL?: string;
        icon64URL?: string;
        optionsURL?: string;
      };
    };
    await install.install();
    const extension = install.addon ? buildExtensionInfoFromAddon(install.addon) : undefined;
    return { ok: true, extension };
  } catch (e) {
    return { ok: false, error: String(e) };
  }
}

// ============================================================
// Floating Per-Frame Gecko WebExtension Popup Host
// ============================================================
let activePopupOverlay: HTMLDivElement | null = null;
let extensionStartupNotified = false;

function notifyWebExtensionsBrowserReady(): void {
  if (extensionStartupNotified) return;
  extensionStartupNotified = true;
  try {
    const w = window as unknown as {
      Services?: {
        obs?: {
          addObserver?: (obs: unknown, topic: string) => void;
          removeObserver?: (obs: unknown, topic: string) => void;
          notifyObservers?: (subject: unknown, topic: string, data?: string) => void;
        };
      };
    };
    const obs = w.Services?.obs;
    if (!obs?.notifyObservers) return;
    // Register matching shutdown completion notice so CrashMonitor does not wait
    // ~5–7s on profile-before-change for Firefox's SessionStore (which Flownet replaces).
    if (obs.addObserver) {
      const shutdownObserver = {
        observe(_subject: unknown, topic: string) {
          if (topic === 'profile-change-teardown' || topic === 'profile-before-change') {
            try {
              obs.notifyObservers?.(null, 'sessionstore-final-state-write-complete');
            } catch (_) {}
            try {
              obs.removeObserver?.(shutdownObserver, 'profile-change-teardown');
            } catch (_) {}
            try {
              obs.removeObserver?.(shutdownObserver, 'profile-before-change');
            } catch (_) {}
          }
        },
      };
      try {
        obs.addObserver(shutdownObserver, 'profile-change-teardown');
        obs.addObserver(shutdownObserver, 'profile-before-change');
      } catch (_) {}
    }
    // Resolve ExtensionParent.browserPaintedPromise & ExtensionParent.browserStartupPromise
    // so installed extensions' background scripts / MV3 event pages actually start on APP_STARTUP!
    window.setTimeout(() => {
      try {
        obs.notifyObservers?.(window, 'browser-delayed-startup-finished');
      } catch (_) {}
      try {
        obs.notifyObservers?.(window, 'sessionstore-windows-restored');
      } catch (_) {}
    }, 300);
  } catch (_) {}
}
let activePopupCleanup: (() => void) | null = null;

export function closeExtensionPopup(): void {
  if (activePopupCleanup) {
    const fn = activePopupCleanup;
    activePopupCleanup = null;
    fn();
  }
  if (activePopupOverlay) {
    activePopupOverlay.remove();
    activePopupOverlay = null;
  }
}

export function openExtensionPopup(params: {
  extId: string;
  cardId: string;
  url: string;
  pageUrl: string;
  pageTitle: string;
  screenX: number;
  screenY: number;
  width?: number;
  height?: number;
  skipActionTrigger?: boolean;
}): void {
  closeExtensionPopup();
  ensureGBrowserShim();

  // Switch gBrowser.selectedTab to THIS specific frame so browser.tabs.query({ active: true })
  // and activeTab permissions target this frame's page!
  const targetTab = selectGeckoFrameTab(params.cardId);
  const ext = getLiveGeckoExtension(params.extId);

  if (ext && targetTab) {
    try {
      ext.tabManager?.addActiveTabPermission?.(targetTab);
      ext.tabManager?.activateScripts?.(targetTab);
    } catch (_) {}
  }

  // Check if this extension has a live browserAction/action controller in Gecko
  let resolvedPopupUrl = params.url || '';
  if (!params.skipActionTrigger && ext && targetTab) {
    try {
      const apiGlobal = ext.apiManager?.global;
      const actionCtrl =
        apiGlobal?.action?.for?.(ext)?.action ??
        apiGlobal?.browserAction?.for?.(ext)?.action;
      if (actionCtrl?.triggerClickOrPopup) {
        const triggered = actionCtrl.triggerClickOrPopup(targetTab, { button: 0, modifiers: [] });
        if (triggered) {
          resolvedPopupUrl = triggered;
        } else if (!resolvedPopupUrl) {
          // Click-only extension (action.onClicked fired, no popup UI to show)
          emitBridgeEvent('ext-popup-closed', {});
          return;
        }
      }
    } catch (_) {}
  }

  if (!resolvedPopupUrl) {
    emitBridgeEvent('ext-popup-closed', {});
    return;
  }

  const initialW = Math.min(760, Math.max(280, params.width ?? 380));
  const initialH = Math.min(600, Math.max(220, params.height ?? 480));
  const margin = 10;

  const topMin = /win/i.test(navigator.platform || '') ? 46 : 10;
  const clampPos = (x: number, y: number, w: number, h: number) => {
    const vw = window.innerWidth || 1280;
    const vh = window.innerHeight || 800;
    const left = Math.max(margin, Math.min(x, vw - w - margin));
    const top = Math.max(topMin, Math.min(y, vh - h - margin));
    return { left, top };
  };

  const backdrop = document.createElement('div');
  backdrop.id = 'flownet-ext-popup-host';
  backdrop.className = 'ext-popup-backdrop';

  const card = document.createElement('div');
  card.className = 'ext-popup-window';
  const pos = clampPos(params.screenX, params.screenY, initialW, initialH);
  card.style.left = `${pos.left}px`;
  card.style.top = `${pos.top}px`;
  card.style.width = `${initialW}px`;
  card.style.height = `${initialH}px`;

  const XUL_NS = 'http://www.mozilla.org/keymaster/gatekeeper/there.is.only.xul';
  const browser = document.createElementNS(XUL_NS, 'browser') as unknown as GeckoBrowserElement & {
    messageManager?: {
      loadFrameScript?: (url: string, allowDelayedLoad: boolean, runInGlobalScope?: boolean) => void;
      sendAsyncMessage?: (name: string, data?: unknown) => void;
      addMessageListener?: (name: string, listener: { receiveMessage: (msg: { name: string; data?: Record<string, unknown> }) => void }) => void;
      removeMessageListener?: (name: string, listener: { receiveMessage: (msg: { name: string; data?: Record<string, unknown> }) => void }) => void;
    };
    fixupAndLoadURIString?: (uri: string, opts?: Record<string, unknown>) => void;
  };
  browser.setAttribute('type', 'content');
  browser.setAttribute('class', 'gecko-ext-popup-browser');
  browser.setAttribute('disableglobalhistory', 'true');
  browser.setAttribute('messagemanagergroup', 'webext-browsers');
  browser.setAttribute('webextension-view-type', 'popup');
  browser.setAttribute('constrainpopups', 'false');
  browser.setAttribute('flex', '1');

  if (ext?.policy?.browsingContextGroupId) {
    browser.setAttribute(
      'initialBrowsingContextGroupId',
      String(ext.policy.browsingContextGroupId)
    );
  }
  if (ext?.remote !== false) {
    browser.setAttribute('remote', 'true');
    if (ext?.remoteType) {
      browser.setAttribute('remoteType', ext.remoteType);
    }
    browser.setAttribute('maychangeremoteness', 'true');
  }

  card.appendChild(browser);
  backdrop.appendChild(card);
  document.body.appendChild(backdrop);
  activePopupOverlay = backdrop;

  const dismiss = () => {
    closeExtensionPopup();
    emitBridgeEvent('ext-popup-closed', {});
  };

  const onBackdropPointerDown = (e: PointerEvent) => {
    if (e.target === backdrop) {
      e.stopPropagation();
      dismiss();
    }
  };
  const onCardPointerDown = (e: PointerEvent) => {
    e.stopPropagation();
  };
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.stopPropagation();
      dismiss();
    }
  };

  backdrop.addEventListener('pointerdown', onBackdropPointerDown);
  card.addEventListener('pointerdown', onCardPointerDown);
  window.addEventListener('keydown', onKeyDown, true);

  const msgListener = {
    receiveMessage(msg: { name: string; data?: Record<string, unknown> }) {
      if (msg.name === 'Extension:BrowserResized' && msg.data) {
        const w = Number(msg.data.width);
        const h = Number(msg.data.height);
        if (Number.isFinite(w) && w > 80 && Number.isFinite(h) && h > 60) {
          const nextW = Math.min(760, Math.max(260, Math.ceil(w) + 2));
          const nextH = Math.min(600, Math.max(160, Math.ceil(h) + 2));
          const nextPos = clampPos(params.screenX + (initialW - nextW), params.screenY, nextW, nextH);
          card.style.width = `${nextW}px`;
          card.style.height = `${nextH}px`;
          card.style.left = `${nextPos.left}px`;
          card.style.top = `${nextPos.top}px`;
        }
      }
    },
  };

  const onDomWindowClose = (e: Event) => {
    e.preventDefault();
    dismiss();
  };

  let initDone = false;
  const initPopupBrowser = () => {
    if (initDone) return;
    initDone = true;
    try {
      const ep = getExtensionParent();
      ep?.apiManager?.emit?.('extension-browser-inserted', browser);
      const mm = browser.messageManager;
      if (mm) {
        mm.addMessageListener?.('Extension:BrowserResized', msgListener);
        mm.loadFrameScript?.('chrome://extensions/content/ext-browser-content.js', false, true);
        mm.sendAsyncMessage?.('Extension:InitBrowser', {
          allowScriptsToClose: true,
          blockParser: false,
          fixedWidth: false,
          maxWidth: 760,
          maxHeight: 600,
          stylesheets: [],
        });
      }
      browser.addEventListener('DOMWindowClose', onDomWindowClose);
      if (typeof browser.fixupAndLoadURIString === 'function' && ext?.principal) {
        browser.fixupAndLoadURIString(resolvedPopupUrl, {
          triggeringPrincipal: ext.principal,
        });
      } else {
        browser.setAttribute('src', resolvedPopupUrl);
      }
    } catch (_) {
      try {
        browser.setAttribute('src', resolvedPopupUrl);
      } catch (_) {}
    }
  };

  browser.addEventListener('XULFrameLoaderCreated', initPopupBrowser, { once: true });
  // Fallback if frame loader was already created synchronously
  window.setTimeout(initPopupBrowser, 40);

  activePopupCleanup = () => {
    backdrop.removeEventListener('pointerdown', onBackdropPointerDown);
    card.removeEventListener('pointerdown', onCardPointerDown);
    window.removeEventListener('keydown', onKeyDown, true);
    try {
      browser.removeEventListener('DOMWindowClose', onDomWindowClose);
      browser.messageManager?.removeMessageListener?.('Extension:BrowserResized', msgListener);
    } catch (_) {}
  };
}

export function windowDrag(): void {}

export function windowMinimize(): void {
  try {
    geckoWin.minimize?.();
    void flushWindowBoundsState('minimized');
  } catch (_) {}
}

export function windowToggleMaximize(): void {
  try {
    const stateMax = geckoWin.STATE_MAXIMIZED ?? 1;
    if (geckoWin.windowState === stateMax) {
      geckoWin.restore?.();
      emitBridgeEvent('window-state', { maximized: false });
      void flushWindowBoundsState('normal');
    } else {
      geckoWin.maximize?.();
      emitBridgeEvent('window-state', { maximized: true });
      void flushWindowBoundsState('maximized');
    }
  } catch (_) {}
}

let appQuitRequested = false;

export function requestAppQuit(): void {
  if (appQuitRequested) return;
  appQuitRequested = true;
  try {
    const w = window as unknown as {
      Services?: {
        wm?: {
          getEnumerator?: (type: string | null) => {
            hasMoreElements: () => boolean;
            getNext: () => Window & { close?: () => void };
          };
        };
        startup?: {
          quit: (mode: number) => void;
        };
      };
      Ci?: {
        nsIAppStartup?: {
          eAttemptQuit?: number;
        };
      };
    };
    const enm = w.Services?.wm?.getEnumerator?.(null);
    if (enm) {
      while (enm.hasMoreElements()) {
        const win = enm.getNext();
        if (win && win !== window) {
          try {
            win.close?.();
          } catch (_) {}
        }
      }
    }
    if (w.Services?.startup?.quit) {
      try {
        (w.Services as unknown as { obs?: { notifyObservers?: (s: unknown, t: string) => void } })
          .obs?.notifyObservers?.(null, 'sessionstore-final-state-write-complete');
      } catch (_) {}
      w.Services.startup.quit(w.Ci?.nsIAppStartup?.eAttemptQuit ?? 0x01);
      return;
    }
  } catch (_) {}
  try {
    window.close();
  } catch (_) {}
}

export function windowClose(): void {
  clearPrivateBrowsingData();
  let closed = false;
  const finish = () => {
    if (closed) return;
    closed = true;
    requestAppQuit();
  };
  const fallback = window.setTimeout(finish, 180);
  void flushWindowBoundsState().finally(() => {
    window.clearTimeout(fallback);
    finish();
  });
}

export async function getWindowState(): Promise<{ maximized: boolean }> {
  try {
    return { maximized: geckoWin.windowState === geckoWin.STATE_MAXIMIZED };
  } catch {
    return { maximized: false };
  }
}

export function listenFrameEvents(handlers: {
  onNavigated: (payload: { id: string; url: string }) => void;
  onFrameLoaded?: (payload: { id: string; url: string }) => void;
  onTitle: (payload: { id: string; title: string }) => void;
  onSpawnChild: (payload: { parentId: string; url: string; id?: string; isPrivate?: boolean }) => void;
  onCloseFrame?: (payload: { id: string }) => void;
  onOpenLinkInWorkspace?: (payload: {
    url: string;
    workspaceId?: string;
    createNewCanvas?: boolean;
    isPrivate?: boolean;
  }) => void;
  onToggleFrameKeepAlive?: (payload: { id: string }) => void;
  onRemoveFromSplit?: (payload: { id: string }) => void;
  onSelectFrames?: (payload: { nodeIds: string[] }) => void;
  onDeleteFrames?: (payload: { nodeIds: string[] }) => void;
  onMoveFramesToWorkspace?: (payload: {
    nodeIds: string[];
    workspaceId?: string;
    createNewCanvas?: boolean;
    isPrivate?: boolean;
    rootId?: string;
    label?: string;
  }) => void;
  onDoubleRightClick: (payload: { id: string }) => void;
  onShortcutFromFrame: (payload: { id: string; shortcut: string }) => void;
  onMouseButton?: (payload: {
    id: string;
    button: number;
    ctrlKey?: boolean;
    shiftKey?: boolean;
    altKey?: boolean;
    metaKey?: boolean;
  }) => void;
  onFrameFocused: (payload: { id: string }) => void;
  onContextMenu: (payload: FrameContextMenuPayload) => void;
  onWebZoom: (payload: { delta: number }) => void;
  onCanvasZoom?: (payload: {
    id: string;
    deltaY: number;
    deltaMode: number;
    screenX: number;
    screenY: number;
  }) => void;
  onExtensionInstallStatus?: (payload: ExtensionInstallStatusPayload) => void;
  onWindowState?: (payload: { maximized: boolean }) => void;
  onExtPopupClosed?: () => void;
  onCredentialDetected?: (payload: CredentialDetectedPayload) => void;
  onSyncTabReceived?: (payload: { url: string; title?: string }) => void;
  onSyncStateApplied?: (payload: { peerDevice?: string; merged?: unknown }) => void;
  onDomFullscreenChange?: (payload: { frameId: string | null }) => void;
}): () => void {
  const entries: Array<[string, (p: unknown) => void]> = [
    ['frame-navigated', (p) => handlers.onNavigated(p as { id: string; url: string })],
    ['frame-loaded', (p) => handlers.onFrameLoaded?.(p as { id: string; url: string })],
    ['frame-title', (p) => handlers.onTitle(p as { id: string; title: string })],
    [
      'spawn-child-frame',
      (p) =>
        handlers.onSpawnChild(
          p as { parentId: string; url: string; id?: string; isPrivate?: boolean }
        ),
    ],
    [
      'close-frame',
      (p) => handlers.onCloseFrame?.(p as { id: string }),
    ],
    [
      'open-link-in-workspace',
      (p) =>
        handlers.onOpenLinkInWorkspace?.(
          p as {
            url: string;
            workspaceId?: string;
            createNewCanvas?: boolean;
            isPrivate?: boolean;
          }
        ),
    ],
    [
      'toggle-frame-keep-alive',
      (p) => handlers.onToggleFrameKeepAlive?.(p as { id: string }),
    ],
    [
      'remove-frame-from-split',
      (p) => handlers.onRemoveFromSplit?.(p as { id: string }),
    ],
    [
      'select-frames',
      (p) => handlers.onSelectFrames?.(p as { nodeIds: string[] }),
    ],
    [
      'delete-frames',
      (p) => handlers.onDeleteFrames?.(p as { nodeIds: string[] }),
    ],
    [
      'move-frames-to-workspace',
      (p) =>
        handlers.onMoveFramesToWorkspace?.(
          p as {
            nodeIds: string[];
            workspaceId?: string;
            createNewCanvas?: boolean;
            isPrivate?: boolean;
            rootId?: string;
            label?: string;
          }
        ),
    ],
    ['frame-dbl-right-click', (p) => handlers.onDoubleRightClick(p as { id: string })],
    [
      'frame-shortcut',
      (p) => handlers.onShortcutFromFrame(p as { id: string; shortcut: string }),
    ],
    [
      'frame-mouse-button',
      (p) =>
        handlers.onMouseButton?.(
          p as {
            id: string;
            button: number;
            ctrlKey?: boolean;
            shiftKey?: boolean;
            altKey?: boolean;
            metaKey?: boolean;
          }
        ),
    ],
    ['frame-focused', (p) => handlers.onFrameFocused(p as { id: string })],
    ['frame-context-menu', (p) => handlers.onContextMenu(p as FrameContextMenuPayload)],
    ['frame-web-zoom', (p) => handlers.onWebZoom(p as { delta: number })],
    [
      'frame-canvas-zoom',
      (p) =>
        handlers.onCanvasZoom?.(
          p as {
            id: string;
            deltaY: number;
            deltaMode: number;
            screenX: number;
            screenY: number;
          }
        ),
    ],
    [
      'extension-install-status',
      (p) => handlers.onExtensionInstallStatus?.(p as ExtensionInstallStatusPayload),
    ],
    ['window-state', (p) => handlers.onWindowState?.(p as { maximized: boolean })],
    ['ext-popup-closed', () => handlers.onExtPopupClosed?.()],
    [
      'credential-detected',
      (p) => handlers.onCredentialDetected?.(p as CredentialDetectedPayload),
    ],
    [
      'sync-tab-received',
      (p) => handlers.onSyncTabReceived?.(p as { url: string; title?: string }),
    ],
    [
      'sync-state-applied',
      (p) => handlers.onSyncStateApplied?.(p as { peerDevice?: string; merged?: unknown }),
    ],
    [
      'dom-fullscreen-change',
      (p) => handlers.onDomFullscreenChange?.(p as { frameId: string | null }),
    ],
  ];

  for (const [ev, fn] of entries) {
    let set = eventListeners.get(ev);
    if (!set) {
      set = new Set();
      eventListeners.set(ev, set);
    }
    set.add(fn);
  }

  return () => {
    for (const [ev, fn] of entries) {
      eventListeners.get(ev)?.delete(fn);
    }
  };
}

// ============================================================
// Gecko Native Downloads Manager (Downloads.sys.mjs)
// ============================================================
interface GeckoDownload {
  source?: { url?: string };
  target?: { path?: string };
  succeeded?: boolean;
  canceled?: boolean;
  stopped?: boolean;
  error?: unknown;
  hasPartialData?: boolean;
  progress?: number;
  currentBytes?: number;
  totalBytes?: number;
  startTime?: Date | number;
  launch?: () => Promise<void>;
  showContainingDirectory?: () => Promise<void>;
  cancel?: () => Promise<void>;
  start?: () => Promise<void>;
  finalize?: (removePartialData?: boolean) => Promise<void>;
}

interface GeckoDownloadList {
  getAll: () => Promise<GeckoDownload[]>;
  addView: (view: {
    onDownloadAdded?: (d: GeckoDownload) => void;
    onDownloadChanged?: (d: GeckoDownload) => void;
    onDownloadRemoved?: (d: GeckoDownload) => void;
  }) => Promise<void>;
  remove: (d: GeckoDownload) => Promise<void>;
  removeFinished: () => void;
}

const downloadObjToId = new WeakMap<GeckoDownload, string>();
const downloadIdToObj = new Map<string, GeckoDownload>();
const downloadSubscribers = new Set<(items: DownloadItemInfo[]) => void>();
let downloadIdSeq = 1;
let downloadListCache: GeckoDownloadList | null = null;
let downloadViewInstalled = false;

function getDownloadId(d: GeckoDownload): string {
  let id = downloadObjToId.get(d);
  if (!id) {
    id = `dl-${downloadIdSeq++}`;
    downloadObjToId.set(d, id);
  }
  downloadIdToObj.set(id, d);
  return id;
}

function serializeDownload(d: GeckoDownload): DownloadItemInfo {
  const id = getDownloadId(d);
  const targetPath = d.target?.path || '';
  const url = d.source?.url || '';
  const parts = targetPath.split(/[\\/]/).filter(Boolean);
  let filename = parts[parts.length - 1] || '';
  if (!filename && url) {
    try {
      const u = new URL(url);
      const segs = u.pathname.split('/').filter(Boolean);
      filename = decodeURIComponent(segs[segs.length - 1] || u.hostname);
    } catch {
      filename = url;
    }
  }
  if (!filename) filename = 'Download';

  let state: DownloadItemInfo['state'] = 'downloading';
  if (d.succeeded) state = 'completed';
  else if (d.error) state = 'failed';
  else if (d.canceled && d.hasPartialData) state = 'paused';
  else if (d.canceled) state = 'canceled';
  else if (d.stopped) state = 'paused';

  const currentBytes = Number(d.currentBytes || 0);
  const totalBytes = Number(d.totalBytes || 0);
  const progress =
    state === 'completed'
      ? 100
      : typeof d.progress === 'number' && d.progress >= 0
      ? Math.min(100, Math.round(d.progress))
      : totalBytes > 0
      ? Math.min(100, Math.round((currentBytes / totalBytes) * 100))
      : 0;

  const startTime =
    d.startTime instanceof Date
      ? d.startTime.getTime()
      : typeof d.startTime === 'number'
      ? d.startTime
      : Date.now();

  return {
    id,
    filename,
    url,
    targetPath,
    state,
    progress,
    currentBytes,
    totalBytes,
    startTime,
  };
}

async function getDownloadsList(): Promise<GeckoDownloadList | null> {
  if (downloadListCache) return downloadListCache;
  try {
    const mod = geckoWin.ChromeUtils?.importESModule(
      'resource://gre/modules/Downloads.sys.mjs'
    );
    const Downloads = mod?.Downloads as {
      ALL: unknown;
      getList: (kind: unknown) => Promise<GeckoDownloadList>;
    } | undefined;
    if (!Downloads?.getList) return null;
    downloadListCache = await Downloads.getList(Downloads.ALL);
    return downloadListCache;
  } catch {
    return null;
  }
}

async function broadcastDownloads(): Promise<DownloadItemInfo[]> {
  const list = await getDownloadsList();
  if (!list) return [];
  try {
    const all = await list.getAll();
    const items = all
      .map(serializeDownload)
      .sort((a, b) => b.startTime - a.startTime);
    for (const fn of downloadSubscribers) {
      try {
        fn(items);
      } catch (_) {}
    }
    return items;
  } catch {
    return [];
  }
}

export function subscribeDownloads(
  listener: (items: DownloadItemInfo[]) => void
): () => void {
  downloadSubscribers.add(listener);
  void (async () => {
    const list = await getDownloadsList();
    if (list && !downloadViewInstalled) {
      downloadViewInstalled = true;
      try {
        await list.addView({
          onDownloadAdded: () => void broadcastDownloads(),
          onDownloadChanged: () => void broadcastDownloads(),
          onDownloadRemoved: () => void broadcastDownloads(),
        });
      } catch (_) {}
    }
    await broadcastDownloads();
  })();
  return () => {
    downloadSubscribers.delete(listener);
  };
}

export async function openDownloadFile(id: string): Promise<void> {
  const dl = downloadIdToObj.get(id);
  try {
    await dl?.launch?.();
  } catch (_) {}
}

export async function showDownloadInFolder(id: string): Promise<void> {
  const dl = downloadIdToObj.get(id);
  try {
    await dl?.showContainingDirectory?.();
  } catch (_) {}
}

export async function cancelDownload(id: string): Promise<void> {
  const dl = downloadIdToObj.get(id);
  try {
    await dl?.cancel?.();
    await broadcastDownloads();
  } catch (_) {}
}

export async function retryDownload(id: string): Promise<void> {
  const dl = downloadIdToObj.get(id);
  try {
    await dl?.start?.();
    await broadcastDownloads();
  } catch (_) {}
}

export async function removeDownloadItem(id: string): Promise<void> {
  const dl = downloadIdToObj.get(id);
  const list = await getDownloadsList();
  if (!dl || !list) return;
  try {
    await list.remove(dl);
    await dl.finalize?.(true);
    downloadIdToObj.delete(id);
    await broadcastDownloads();
  } catch (_) {}
}

export async function clearCompletedDownloads(): Promise<void> {
  const list = await getDownloadsList();
  if (!list) return;
  try {
    list.removeFinished();
    await broadcastDownloads();
  } catch (_) {}
}

export async function startNativeDownload(
  url: string,
  fileName?: string | null
): Promise<boolean> {
  try {
    const geckoWin = window as unknown as GeckoGlobals & {
      PathUtils?: GeckoPathUtils;
    };
    const mod = geckoWin.ChromeUtils?.importESModule('resource://gre/modules/Downloads.sys.mjs');
    const Downloads = mod?.Downloads as {
      ALL: unknown;
      getList: (kind: unknown) => Promise<GeckoDownloadList & { add?: (d: GeckoDownload) => Promise<void> }>;
      getPreferredDownloadsDirectory?: () => Promise<string>;
      createDownload?: (opts: { source: string; target: string }) => Promise<GeckoDownload>;
    } | undefined;
    if (!Downloads?.createDownload || !Downloads?.getPreferredDownloadsDirectory) {
      return false;
    }
    const downloadsDir = await Downloads.getPreferredDownloadsDirectory();
    const rawName =
      fileName ||
      decodeURIComponent((url.split('/').pop() || 'flownet-update').split('?')[0]) ||
      'flownet-update';
    const safeName = rawName.replace(/[<>:"/\\|?*]/g, '_');
    const targetPath = geckoWin.PathUtils?.join
      ? geckoWin.PathUtils.join(downloadsDir, safeName)
      : `${downloadsDir}/${safeName}`;

    const list = await Downloads.getList(Downloads.ALL);
    const dl = await Downloads.createDownload({ source: url, target: targetPath });
    if (list?.add) {
      await list.add(dl);
    }
    void dl.start?.();
    await broadcastDownloads();
    return true;
  } catch {
    return false;
  }
}

export function toggleFirefoxBrowserConsole(): void {
  try {
    const w = window as unknown as GeckoGlobals;
    const loaderMod = w.ChromeUtils?.importESModule(
      'resource://devtools/shared/loader/Loader.sys.mjs'
    ) as
      | {
          require?: (id: string) => {
            BrowserConsoleManager?: {
              toggleBrowserConsole?: () => unknown;
              openBrowserConsoleOrFocus?: () => unknown;
            };
          };
        }
      | undefined;
    const requireFn = loaderMod?.require;
    if (requireFn) {
      const { BrowserConsoleManager } = requireFn(
        'devtools/client/webconsole/browser-console-manager'
      );
      if (BrowserConsoleManager?.toggleBrowserConsole) {
        void BrowserConsoleManager.toggleBrowserConsole();
        return;
      }
      if (BrowserConsoleManager?.openBrowserConsoleOrFocus) {
        void BrowserConsoleManager.openBrowserConsoleOrFocus();
        return;
      }
    }
  } catch (err) {
    console.warn('[Flownet] Failed to toggle Browser Console:', err);
  }
}

export interface StreamDeckPluginStatus {
  supported: boolean;
  bundleFound: boolean;
  streamDeckFound: boolean;
  installed: boolean;
  targetPath?: string;
}

const STREAM_DECK_PLUGIN_ID = 'com.flownet.controller.sdPlugin';

function resolveStreamDeckPaths(): {
  supported: boolean;
  srcDir: string | null;
  pluginsRoot: string | null;
  dstDir: string | null;
} {
  try {
    const w = window as unknown as {
      Services?: {
        appinfo?: { OS?: string };
        dirsvc?: {
          get: (key: string, iid: unknown) => {
            path: string;
            parent?: { clone: () => { append: (s: string) => void; path: string } };
            clone: () => { append: (s: string) => void; path: string };
          };
        };
      };
      Ci?: { nsIFile?: unknown };
    };
    const dirsvc = w.Services?.dirsvc;
    const nsIFile = w.Ci?.nsIFile;
    const os = w.Services?.appinfo?.OS || '';
    if (!dirsvc || !nsIFile) {
      return { supported: false, srcDir: null, pluginsRoot: null, dstDir: null };
    }

    const greDir = dirsvc.get('GreD', nsIFile);
    const rootDir = greDir.parent?.clone();
    if (!rootDir) {
      return { supported: false, srcDir: null, pluginsRoot: null, dstDir: null };
    }
    rootDir.append('streamdeck-plugin');
    rootDir.append(STREAM_DECK_PLUGIN_ID);
    const srcDir = rootDir.path;

    let pluginsRoot: { append: (s: string) => void; path: string } | null = null;
    if (os === 'WINNT') {
      const appData = dirsvc.get('AppData', nsIFile).clone();
      appData.append('Elgato');
      appData.append('StreamDeck');
      appData.append('Plugins');
      pluginsRoot = appData;
    } else if (os === 'Darwin') {
      const ulib = dirsvc.get('ULibDir', nsIFile).clone();
      ulib.append('Application Support');
      ulib.append('com.elgato.StreamDeck');
      ulib.append('Plugins');
      pluginsRoot = ulib;
    } else {
      return { supported: false, srcDir, pluginsRoot: null, dstDir: null };
    }

    const dst = (pluginsRoot as unknown as { clone: () => { append: (s: string) => void; path: string } }).clone();
    dst.append(STREAM_DECK_PLUGIN_ID);
    return {
      supported: true,
      srcDir,
      pluginsRoot: pluginsRoot.path,
      dstDir: dst.path,
    };
  } catch {
    return { supported: false, srcDir: null, pluginsRoot: null, dstDir: null };
  }
}

export async function getStreamDeckPluginStatus(): Promise<StreamDeckPluginStatus> {
  const paths = resolveStreamDeckPaths();
  if (!paths.supported || !paths.srcDir || !paths.pluginsRoot || !paths.dstDir) {
    return { supported: false, bundleFound: false, streamDeckFound: false, installed: false };
  }
  const io = (window as unknown as {
    IOUtils?: { exists: (p: string) => Promise<boolean> };
  }).IOUtils;
  if (!io?.exists) {
    return { supported: false, bundleFound: false, streamDeckFound: false, installed: false };
  }
  try {
    const [bundleFound, streamDeckFound, installed] = await Promise.all([
      io.exists(paths.srcDir),
      io.exists(paths.pluginsRoot),
      io.exists(paths.dstDir),
    ]);
    return {
      supported: true,
      bundleFound,
      streamDeckFound,
      installed,
      targetPath: paths.dstDir,
    };
  } catch {
    return { supported: true, bundleFound: false, streamDeckFound: false, installed: false };
  }
}

export async function installStreamDeckPlugin(): Promise<{
  ok: boolean;
  message: string;
  targetPath?: string;
}> {
  const paths = resolveStreamDeckPaths();
  if (!paths.supported || !paths.srcDir || !paths.pluginsRoot || !paths.dstDir) {
    return {
      ok: false,
      message: 'Elgato Stream Deck plugin install is supported on Windows and macOS.',
    };
  }
  const io = (window as unknown as {
    IOUtils?: {
      exists: (p: string) => Promise<boolean>;
      makeDirectory: (p: string, opts?: { ignoreExisting?: boolean; createAncestors?: boolean }) => Promise<void>;
      remove: (p: string, opts?: { recursive?: boolean; ignoreAbsent?: boolean }) => Promise<void>;
      copy: (src: string, dst: string, opts?: { recursive?: boolean }) => Promise<void>;
    };
  }).IOUtils;
  if (!io?.exists || !io?.copy) {
    return { ok: false, message: 'File APIs are unavailable in this runtime.' };
  }
  try {
    const hasBundle = await io.exists(paths.srcDir);
    if (!hasBundle) {
      return {
        ok: false,
        message: 'Bundled Stream Deck plugin folder was not found in the Flownet directory.',
      };
    }
    await io.makeDirectory(paths.pluginsRoot, {
      ignoreExisting: true,
      createAncestors: true,
    });
    await io.remove(paths.dstDir, { recursive: true, ignoreAbsent: true });
    await io.copy(paths.srcDir, paths.dstDir, { recursive: true });
    return {
      ok: true,
      message: 'Installed! Restart Elgato Stream Deck (from the system tray) to load Flownet.',
      targetPath: paths.dstDir,
    };
  } catch (err) {
    return { ok: false, message: `Install failed: ${String(err)}` };
  }
}

export async function downloadAndInstallWindowsUpdate(
  url: string,
  fileName?: string | null,
  onProgress?: (info: { percent: number; currentBytes: number; totalBytes: number; status: string }) => void
): Promise<{ ok: boolean; reason?: string }> {
  let pollTimer: number | null = null;
  try {
    const geckoWin = window as unknown as GeckoGlobals & {
      PathUtils?: GeckoPathUtils;
      Cc?: Record<string, { createInstance: (iface: unknown) => {
        initWithPath: (path: string) => void;
        exists: () => boolean;
        init: (file: unknown) => void;
        runAsync: (args: string[], count: number) => void;
      } }>;
      Ci?: { nsIFile: unknown; nsIProcess: unknown; nsIAppStartup: { eAttemptQuit: number } };
      Services?: { startup?: { quit: (mode: number) => void } };
    };
    const mod = geckoWin.ChromeUtils?.importESModule('resource://gre/modules/Downloads.sys.mjs');
    const Downloads = mod?.Downloads as {
      ALL: unknown;
      getList: (kind: unknown) => Promise<GeckoDownloadList & { add?: (d: GeckoDownload) => Promise<void> }>;
      getPreferredDownloadsDirectory?: () => Promise<string>;
      createDownload?: (opts: { source: string; target: string }) => Promise<GeckoDownload>;
    } | undefined;
    if (!Downloads?.createDownload || !Downloads?.getPreferredDownloadsDirectory) {
      return { ok: false, reason: 'downloads-unavailable' };
    }
    const downloadsDir = await Downloads.getPreferredDownloadsDirectory();
    const rawName =
      fileName ||
      decodeURIComponent((url.split('/').pop() || 'Flownet-Setup.exe').split('?')[0]) ||
      'Flownet-Setup.exe';
    const safeName = rawName.replace(/[<>:"/\\|?*]/g, '_');
    const targetPath = geckoWin.PathUtils?.join
      ? geckoWin.PathUtils.join(downloadsDir, safeName)
      : `${downloadsDir}\\${safeName}`;

    const list = await Downloads.getList(Downloads.ALL);
    const dl = await Downloads.createDownload({ source: url, target: targetPath });
    if (list?.add) {
      await list.add(dl);
    }
    await broadcastDownloads();

    onProgress?.({ percent: 0, currentBytes: 0, totalBytes: 0, status: 'downloading' });
    pollTimer = window.setInterval(() => {
      const cur = Number(dl.currentBytes || 0);
      const tot = Number(dl.totalBytes || 0);
      const pct = tot > 0 ? Math.min(100, Math.round((cur / tot) * 100)) : Number(dl.progress || 0);
      onProgress?.({
        percent: pct,
        currentBytes: cur,
        totalBytes: tot,
        status: 'downloading',
      });
    }, 180);

    await dl.start?.();
    if (pollTimer !== null) {
      window.clearInterval(pollTimer);
      pollTimer = null;
    }
    onProgress?.({
      percent: 100,
      currentBytes: Number(dl.totalBytes || dl.currentBytes || 0),
      totalBytes: Number(dl.totalBytes || dl.currentBytes || 0),
      status: 'installing',
    });
    await broadcastDownloads();

    const file = geckoWin.Cc?.['@mozilla.org/file/local;1']?.createInstance(
      geckoWin.Ci?.nsIFile
    );
    const proc = geckoWin.Cc?.['@mozilla.org/process/util;1']?.createInstance(
      geckoWin.Ci?.nsIProcess
    );
    if (!file || !proc) {
      return { ok: false, reason: 'process-unavailable' };
    }
    file.initWithPath(targetPath);
    if (!file.exists()) {
      return { ok: false, reason: 'file-missing' };
    }
    proc.init(file);
    const args = ['/SILENT', '/CLOSEAPPLICATIONS', '/NORESTART'];
    proc.runAsync(args, args.length);

    window.setTimeout(() => {
      requestAppQuit();
    }, 150);
    return { ok: true };
  } catch (err) {
    if (pollTimer !== null) {
      window.clearInterval(pollTimer);
      pollTimer = null;
    }
    return { ok: false, reason: String(err) };
  }
}

// ============================================================
// Window Bounds (Position, Size & Normal/Maximized/Minimized State) Persistence
// ============================================================
type SavedWindowMode = 'normal' | 'maximized' | 'minimized';

interface SavedWindowBounds {
  x: number;
  y: number;
  width: number;
  height: number;
  mode: SavedWindowMode;
  maximized: boolean;
}

let windowBoundsPersistenceInstalled = false;
let flushWindowBoundsHandler: ((overrideMode?: SavedWindowMode) => Promise<void>) | null = null;

async function flushWindowBoundsState(overrideMode?: SavedWindowMode): Promise<void> {
  if (flushWindowBoundsHandler) {
    await flushWindowBoundsHandler(overrideMode);
  }
}

function isTilingLinuxCompositor(): boolean {
  try {
    const w = window as unknown as {
      Cc?: Record<string, { getService: (iid: unknown) => { get?: (name: string) => string } }>;
      Ci?: { nsIEnvironment?: unknown };
    };
    const envSvc = w.Cc?.['@mozilla.org/process/environment;1']?.getService(w.Ci?.nsIEnvironment);
    if (!envSvc?.get) return false;
    if (
      envSvc.get('HYPRLAND_INSTANCE_SIGNATURE') ||
      envSvc.get('SWAYSOCK') ||
      envSvc.get('NIRI_SOCKET')
    ) {
      return true;
    }
    const desktop = envSvc.get('XDG_CURRENT_DESKTOP') || '';
    return /(Hyprland|sway|river|niri|i3|bspwm|dwm|awesome|qtile)/i.test(desktop);
  } catch {
    return false;
  }
}

function initWindowBoundsPersistence(): void {
  if (windowBoundsPersistenceInstalled) return;
  windowBoundsPersistenceInstalled = true;

  const isTilingWM = isTilingLinuxCompositor();

  let lastNormal: { x: number; y: number; width: number; height: number } = {
    x: window.screenX > -10000 ? Math.round(window.screenX || 80) : 80,
    y: window.screenY > -10000 ? Math.round(window.screenY || 60) : 60,
    width: Math.max(800, Math.round(window.outerWidth || 1440)),
    height: Math.max(600, Math.round(window.outerHeight || 900)),
  };
  let saveTimer: number | null = null;
  let restored = false;

  const getCurrentMode = (): SavedWindowMode => {
    try {
      const ws = geckoWin.windowState;
      const stateMax = geckoWin.STATE_MAXIMIZED ?? 1;
      const stateMin = geckoWin.STATE_MINIMIZED ?? 2;
      if (ws === stateMax) return 'maximized';
      if (ws === stateMin) return 'minimized';
      return 'normal';
    } catch {
      return 'normal';
    }
  };

  const captureCurrent = (overrideMode?: SavedWindowMode): SavedWindowBounds => {
    const mode = overrideMode ?? getCurrentMode();
    if (
      mode === 'normal' &&
      window.outerWidth >= 400 &&
      window.outerHeight >= 300 &&
      window.screenX > -10000 &&
      window.screenY > -10000
    ) {
      lastNormal = {
        x: Math.round(window.screenX),
        y: Math.round(window.screenY),
        width: Math.round(window.outerWidth),
        height: Math.round(window.outerHeight),
      };
    }
    return {
      ...lastNormal,
      mode,
      maximized: mode === 'maximized',
    };
  };

  const persistNow = async (overrideMode?: SavedWindowMode) => {
    if (!restored) return;
    const payload = captureCurrent(overrideMode);
    await writeProfileJson(
      'flownet-window.json',
      'flownet_firefox_window',
      JSON.stringify(payload)
    );
  };

  flushWindowBoundsHandler = persistNow;

  const schedulePersist = () => {
    if (!restored) return;
    if (saveTimer !== null) window.clearTimeout(saveTimer);
    saveTimer = window.setTimeout(() => {
      saveTimer = null;
      void persistNow();
    }, 220);
  };

  // Restore saved bounds & mode on startup (skip on tiling Linux WMs like Hyprland/Sway
  // where the compositor owns window geometry and resizeTo/maximize fights tiling & CSD)
  void (async () => {
    try {
      const raw = isTilingWM
        ? null
        : await readProfileJson('flownet-window.json', 'flownet_firefox_window');
      if (raw) {
        const saved = JSON.parse(raw) as Partial<SavedWindowBounds>;
        const w =
          typeof saved.width === 'number' && saved.width >= 500
            ? Math.round(saved.width)
            : 1440;
        const h =
          typeof saved.height === 'number' && saved.height >= 400
            ? Math.round(saved.height)
            : 900;
        const x =
          typeof saved.x === 'number' && Number.isFinite(saved.x) && saved.x > -10000
            ? Math.round(saved.x)
            : 80;
        const y =
          typeof saved.y === 'number' && Number.isFinite(saved.y) && saved.y > -10000
            ? Math.round(saved.y)
            : 60;
        lastNormal = { x, y, width: w, height: h };

        const savedMode: SavedWindowMode =
          saved.mode === 'maximized' || saved.mode === 'minimized' || saved.mode === 'normal'
            ? saved.mode
            : saved.maximized
            ? 'maximized'
            : 'normal';

        if (savedMode === 'maximized') {
          window.requestAnimationFrame(() => {
            try {
              if (geckoWin.windowState !== (geckoWin.STATE_MAXIMIZED ?? 1)) {
                geckoWin.maximize?.();
              }
              emitBridgeEvent('window-state', { maximized: true });
            } catch (_) {}
          });
        } else if (savedMode === 'minimized') {
          window.requestAnimationFrame(() => {
            try {
              geckoWin.minimize?.();
              emitBridgeEvent('window-state', { maximized: false });
            } catch (_) {}
          });
        } else {
          try {
            window.resizeTo(w, h);
            window.moveTo(x, y);
          } catch (_) {}
          window.requestAnimationFrame(() => {
            try {
              if (geckoWin.windowState === (geckoWin.STATE_MAXIMIZED ?? 1)) {
                geckoWin.restore?.();
              }
              window.resizeTo(w, h);
              window.moveTo(x, y);
              emitBridgeEvent('window-state', { maximized: false });
            } catch (_) {}
          });
        }
      }
    } catch (_) {}
    window.setTimeout(() => {
      restored = true;
    }, 300);
  })();

  window.addEventListener('resize', schedulePersist);
  window.addEventListener('sizemodechange', () => {
    const mode = getCurrentMode();
    emitBridgeEvent('window-state', { maximized: mode === 'maximized' });
    schedulePersist();
  });
  window.addEventListener('beforeunload', () => {
    void persistNow();
    try {
      const obs = (window as unknown as {
        Services?: { obs?: { notifyObservers?: (s: unknown, t: string) => void } };
      }).Services?.obs;
      obs?.notifyObservers?.(null, 'sessionstore-final-state-write-complete');
    } catch (_) {}
  });
  window.addEventListener('unload', () => {
    requestAppQuit();
  });

  let lastSeenX = window.screenX;
  let lastSeenY = window.screenY;
  let lastSeenState = geckoWin.windowState;
  window.setInterval(() => {
    if (!restored) return;
    if (
      window.screenX !== lastSeenX ||
      window.screenY !== lastSeenY ||
      geckoWin.windowState !== lastSeenState
    ) {
      lastSeenX = window.screenX;
      lastSeenY = window.screenY;
      lastSeenState = geckoWin.windowState;
      emitBridgeEvent('window-state', {
        maximized: lastSeenState === (geckoWin.STATE_MAXIMIZED ?? 1),
      });
      schedulePersist();
    }
  }, 500);
}

initWindowBoundsPersistence();

// ============================================================
// Windows Taskbar Identity & Pinning (in-process IPropertyStore)
// ============================================================
function initWindowsTaskbarIdentity(): void {
  try {
    const w = window as unknown as {
      ChromeUtils?: { importESModule: (url: string) => Record<string, unknown> };
      Cc?: Record<string, { getService: (iid: unknown) => Record<string, unknown> }>;
      Ci?: Record<string, unknown>;
      docShell?: {
        treeOwner?: {
          QueryInterface?: (iid: unknown) => {
            nativeHandle?: string;
            getInterface?: (iid: unknown) => { nativeHandle?: string };
          };
        };
      };
    };

    const appMod = w.ChromeUtils?.importESModule('resource://gre/modules/AppConstants.sys.mjs');
    const appConst = appMod?.AppConstants as { platform?: string } | undefined;
    if (appConst?.platform !== 'win') return;

    const Cc = w.Cc;
    const Ci = w.Ci;
    if (!Cc || !Ci || !w.ChromeUtils) return;

    const APP_ID = 'Flownet.Browser';

    // Locate Flownet.exe and app.ico next to runtime/ (GreD.parent)
    let exePath = '';
    let icoPath = '';
    let storedIconHandles: unknown[] = [];
    try {
      const dirsvc = Cc['@mozilla.org/file/directory_service;1']?.getService(Ci.nsIProperties) as {
        get?: (k: string, iid: unknown) => {
          parent?: { clone: () => { append: (n: string) => void; exists: () => boolean; path: string } };
        };
      };
      const greDir = dirsvc?.get?.('GreD', Ci.nsIFile);
      const cand = greDir?.parent?.clone();
      if (cand) {
        cand.append('Flownet.exe');
        if (cand.exists()) {
          exePath = cand.path;
        }
      }
      const icoCand = greDir?.parent?.clone();
      if (icoCand) {
        icoCand.append('app.ico');
        if (icoCand.exists()) {
          icoPath = icoCand.path;
        }
      }
      if (!icoPath) {
        const fallbackIco = greDir?.parent?.clone();
        if (fallbackIco) {
          fallbackIco.append('chrome');
          fallbackIco.append('icons');
          fallbackIco.append('default');
          fallbackIco.append('flownet-canvas-window.ico');
          if (fallbackIco.exists()) {
            icoPath = fallbackIco.path;
          }
        }
      }
    } catch (_) {}

    const applyIdentity = () => {
      // 1. Set Gecko's own taskbar group ID so Firefox won't stamp its own AppID on this window
      try {
        const taskbar = Cc['@mozilla.org/windows-taskbar;1']?.getService(Ci.nsIWinTaskbar) as {
          setGroupIdForWindow?: (win: Window, id: string) => void;
        };
        taskbar?.setGroupIdForWindow?.(window, APP_ID);
      } catch (_) {}

      if (!exePath) return;

      // 2. Get native Win32 HWND of this chrome window
      let nativeHandle = '';
      try {
        const treeOwner = w.docShell?.treeOwner;
        try {
          nativeHandle = treeOwner?.QueryInterface?.(Ci.nsIBaseWindow)?.nativeHandle || '';
        } catch (_) {}
        if (!nativeHandle) {
          nativeHandle =
            treeOwner
              ?.QueryInterface?.(Ci.nsIInterfaceRequestor)
              ?.getInterface?.(Ci.nsIBaseWindow)?.nativeHandle || '';
        }
      } catch (_) {}
      if (!nativeHandle) return;

      // 3. Call SHGetPropertyStoreForWindow IN-PROCESS via js-ctypes
      // (Windows rejects cross-process SHGetPropertyStoreForWindow calls)
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const ctMod = w.ChromeUtils?.importESModule('resource://gre/modules/ctypes.sys.mjs') as any;
      const ctypes = ctMod?.ctypes;
      if (!ctypes) return;

      const shell32 = ctypes.open('shell32.dll');
      try {
        const GUID = new ctypes.StructType('GUID', [
          { data1: ctypes.uint32_t },
          { data2: ctypes.uint16_t },
          { data3: ctypes.uint16_t },
          { data4: ctypes.uint8_t.array(8) },
        ]);
        const PROPERTYKEY = new ctypes.StructType('PROPERTYKEY', [
          { fmtid: GUID },
          { pid: ctypes.uint32_t },
        ]);
        const PROPVARIANT = new ctypes.StructType('PROPVARIANT', [
          { vt: ctypes.uint16_t },
          { wReserved1: ctypes.uint16_t },
          { wReserved2: ctypes.uint16_t },
          { wReserved3: ctypes.uint16_t },
          { pwszVal: ctypes.char16_t.ptr },
          { pad: ctypes.uintptr_t },
        ]);

        const ReleaseFn = ctypes.FunctionType(ctypes.winapi_abi, ctypes.uint32_t, [
          ctypes.voidptr_t,
        ]);
        const SetValueFn = ctypes.FunctionType(ctypes.winapi_abi, ctypes.int32_t, [
          ctypes.voidptr_t,
          PROPERTYKEY.ptr,
          PROPVARIANT.ptr,
        ]);
        const CommitFn = ctypes.FunctionType(ctypes.winapi_abi, ctypes.int32_t, [
          ctypes.voidptr_t,
        ]);
        const IPropertyStoreVtbl = new ctypes.StructType('IPropertyStoreVtbl', [
          { QueryInterface: ctypes.voidptr_t },
          { AddRef: ctypes.voidptr_t },
          { Release: ReleaseFn.ptr },
          { GetCount: ctypes.voidptr_t },
          { GetAt: ctypes.voidptr_t },
          { GetValue: ctypes.voidptr_t },
          { SetValue: SetValueFn.ptr },
          { Commit: CommitFn.ptr },
        ]);
        const IPropertyStore = new ctypes.StructType('IPropertyStore', [
          { lpVtbl: IPropertyStoreVtbl.ptr },
        ]);

        const SHGetPropertyStoreForWindow = shell32.declare(
          'SHGetPropertyStoreForWindow',
          ctypes.winapi_abi,
          ctypes.int32_t,
          ctypes.voidptr_t,
          GUID.ptr,
          ctypes.voidptr_t.ptr
        );

        const iidPropertyStore = new GUID(
          0x886d8eeb,
          0x8cf2,
          0x4446,
          [0x8d, 0x02, 0xcd, 0xba, 0x1d, 0xbd, 0xcf, 0x99]
        );
        const fmtidAppUserModel = new GUID(
          0x9f4c2855,
          0x9f79,
          0x4b39,
          [0xa8, 0xd0, 0xe1, 0xd4, 0x2d, 0xe1, 0xd5, 0xf3]
        );

        const hwndPtr = ctypes.voidptr_t(ctypes.UInt64(nativeHandle));
        const rawStore = ctypes.voidptr_t(0);
        const hr = SHGetPropertyStoreForWindow(
          hwndPtr,
          iidPropertyStore.address(),
          rawStore.address()
        );
        if (hr >= 0 && !rawStore.isNull()) {
          const store = ctypes.cast(rawStore, IPropertyStore.ptr);
          const vtbl = store.contents.lpVtbl.contents;
          const setPropStr = (pid: number, text: string) => {
            const pkey = new PROPERTYKEY(fmtidAppUserModel, pid);
            const buf = ctypes.char16_t.array()(text);
            const pv = new PROPVARIANT(31 /* VT_LPWSTR */, 0, 0, 0, buf.addressOfElement(0), 0);
            vtbl.SetValue(rawStore, pkey.address(), pv.address());
          };

          setPropStr(5, APP_ID); // PKEY_AppUserModel_ID
          setPropStr(2, `"${exePath}"`); // PKEY_AppUserModel_RelaunchCommand
          setPropStr(4, 'Flownet'); // PKEY_AppUserModel_RelaunchDisplayNameResource
          setPropStr(3, `${exePath},0`); // PKEY_AppUserModel_RelaunchIconResource
          vtbl.Commit(rawStore);
          vtbl.Release(rawStore);
        }
      } finally {
        shell32.close();
      }

      // 4. Explicitly set native Win32 window icons (WM_SETICON + class icons) so Alt+Tab shows Flownet instead of Firefox
      if (icoPath) {
        const user32 = ctypes.open('user32.dll');
        try {
          const LoadImageW = user32.declare(
            'LoadImageW',
            ctypes.winapi_abi,
            ctypes.voidptr_t,
            ctypes.voidptr_t,
            ctypes.char16_t.ptr,
            ctypes.uint32_t,
            ctypes.int32_t,
            ctypes.int32_t,
            ctypes.uint32_t
          );
          const SendMessageW = user32.declare(
            'SendMessageW',
            ctypes.winapi_abi,
            ctypes.intptr_t,
            ctypes.voidptr_t,
            ctypes.uint32_t,
            ctypes.uintptr_t,
            ctypes.intptr_t
          );
          const hBig = LoadImageW(
            ctypes.voidptr_t(0),
            icoPath,
            1 /* IMAGE_ICON */,
            256,
            256,
            0x0010 /* LR_LOADFROMFILE */
          );
          const hSmall = LoadImageW(
            ctypes.voidptr_t(0),
            icoPath,
            1 /* IMAGE_ICON */,
            32,
            32,
            0x0010 /* LR_LOADFROMFILE */
          );
          const hwndPtr2 = ctypes.voidptr_t(ctypes.UInt64(nativeHandle));
          if (hBig && !hBig.isNull()) {
            const hBigInt = ctypes.cast(hBig, ctypes.intptr_t);
            SendMessageW(hwndPtr2, 0x0080 /* WM_SETICON */, 1 /* ICON_BIG */, hBigInt);
            storedIconHandles.push(hBig);
            try {
              const SetClassLongPtrW = user32.declare(
                'SetClassLongPtrW',
                ctypes.winapi_abi,
                ctypes.uintptr_t,
                ctypes.voidptr_t,
                ctypes.int32_t,
                ctypes.intptr_t
              );
              SetClassLongPtrW(hwndPtr2, -14 /* GCLP_HICON */, hBigInt);
            } catch (_) {}
          }
          if (hSmall && !hSmall.isNull()) {
            const hSmallInt = ctypes.cast(hSmall, ctypes.intptr_t);
            SendMessageW(hwndPtr2, 0x0080 /* WM_SETICON */, 0 /* ICON_SMALL */, hSmallInt);
            storedIconHandles.push(hSmall);
            try {
              const SetClassLongPtrW = user32.declare(
                'SetClassLongPtrW',
                ctypes.winapi_abi,
                ctypes.uintptr_t,
                ctypes.voidptr_t,
                ctypes.int32_t,
                ctypes.intptr_t
              );
              SetClassLongPtrW(hwndPtr2, -34 /* GCLP_HICONSM */, hSmallInt);
            } catch (_) {}
          }
        } catch (_) {
        } finally {
          user32.close();
        }
      }
      void storedIconHandles;
    };

    applyIdentity();
    window.setTimeout(applyIdentity, 800);
  } catch (_) {}
}

initWindowsTaskbarIdentity();

// ============================================================
// Suppress native Windows Alt+Space System Menu (Restore/Move/Size/Minimize/Maximize/Close)
// so Alt+Space works cleanly as the Music Widget Play/Pause hotkey.
// ============================================================
let pinnedAltSpaceComctl: { close: () => void } | null = null;
let pinnedAltSpaceCallback: unknown = null;

function initWindowsBlockAltSpaceSystemMenu(): void {
  try {
    const w = window as unknown as {
      ChromeUtils?: { importESModule: (url: string) => Record<string, unknown> };
      Ci?: Record<string, unknown>;
      docShell?: {
        treeOwner?: {
          QueryInterface?: (iid: unknown) => {
            nativeHandle?: string;
            getInterface?: (iid: unknown) => { nativeHandle?: string };
          };
        };
      };
    };
    const appMod = w.ChromeUtils?.importESModule('resource://gre/modules/AppConstants.sys.mjs');
    const appConst = appMod?.AppConstants as { platform?: string } | undefined;
    if (appConst?.platform !== 'win' || !w.ChromeUtils || !w.Ci) return;

    const ctypesMod = w.ChromeUtils.importESModule('resource://gre/modules/ctypes.sys.mjs');
    const ctypes = ctypesMod?.ctypes as {
      open: (name: string) => {
        declare: (...args: unknown[]) => (...callArgs: unknown[]) => unknown;
        close: () => void;
      };
      winapi_abi: unknown;
      voidptr_t: unknown;
      uint32_t: unknown;
      uintptr_t: unknown;
      intptr_t: unknown;
      int32_t: unknown;
      UInt64: (v: string) => unknown;
      FunctionType: (abi: unknown, ret: unknown, args: unknown[]) => {
        ptr: new (fn: (...args: unknown[]) => unknown) => unknown;
      };
    } & ((...args: unknown[]) => unknown);
    if (!ctypes) return;

    const getHwnd = (): string => {
      try {
        const treeOwner = w.docShell?.treeOwner;
        let h = '';
        try {
          h = treeOwner?.QueryInterface?.(w.Ci?.nsIBaseWindow)?.nativeHandle || '';
        } catch (_) {}
        if (!h) {
          h =
            treeOwner
              ?.QueryInterface?.(w.Ci?.nsIInterfaceRequestor)
              ?.getInterface?.(w.Ci?.nsIBaseWindow)?.nativeHandle || '';
        }
        return h;
      } catch (_) {
        return '';
      }
    };

    let installed = false;
    const install = () => {
      if (installed) return;
      const hwndStr = getHwnd();
      if (!hwndStr || hwndStr === '0' || hwndStr === '0x0') return;
      installed = true;

      try {
        const comctl = ctypes.open('comctl32.dll');
        const DefSubclassProc = comctl.declare(
          'DefSubclassProc',
          ctypes.winapi_abi,
          ctypes.intptr_t,
          ctypes.voidptr_t,
          ctypes.uint32_t,
          ctypes.uintptr_t,
          ctypes.intptr_t
        );
        const SetWindowSubclass = comctl.declare(
          'SetWindowSubclass',
          ctypes.winapi_abi,
          ctypes.int32_t,
          ctypes.voidptr_t,
          ctypes.voidptr_t,
          ctypes.uintptr_t,
          ctypes.uintptr_t
        );
        const RemoveWindowSubclass = comctl.declare(
          'RemoveWindowSubclass',
          ctypes.winapi_abi,
          ctypes.int32_t,
          ctypes.voidptr_t,
          ctypes.voidptr_t,
          ctypes.uintptr_t
        );

        const SubclassProcType = ctypes.FunctionType(ctypes.winapi_abi, ctypes.intptr_t, [
          ctypes.voidptr_t,
          ctypes.uint32_t,
          ctypes.uintptr_t,
          ctypes.intptr_t,
          ctypes.uintptr_t,
          ctypes.uintptr_t,
        ]);

        const WM_SYSCOMMAND = 0x0112;
        const SC_KEYMENU = 0xf100;
        const VK_SPACE = 0x20;
        const SUBCLASS_ID = 0x464c4e54; // 'FLNT'

        const toNum = (v: unknown): number => {
          if (typeof v === 'number') return v;
          try {
            return Number(String(v));
          } catch (_) {
            return 0;
          }
        };

        const callbackPtr = new SubclassProcType.ptr(
          (hWnd: unknown, uMsg: unknown, wParam: unknown, lParam: unknown) => {
            const msg = toNum(uMsg);
            if (msg === WM_SYSCOMMAND) {
              const cmd = toNum(wParam) & 0xfff0;
              const ch = toNum(lParam);
              if (cmd === SC_KEYMENU && ch === VK_SPACE) {
                return 0;
              }
            }
            return DefSubclassProc(hWnd, uMsg, wParam, lParam);
          }
        );

        const hwndPtr = (ctypes.voidptr_t as unknown as (v: unknown) => unknown)(
          ctypes.UInt64(hwndStr)
        );
        SetWindowSubclass(hwndPtr, callbackPtr, SUBCLASS_ID, 0);
        pinnedAltSpaceComctl = comctl;
        pinnedAltSpaceCallback = callbackPtr;

        window.addEventListener('unload', () => {
          try {
            RemoveWindowSubclass(hwndPtr, callbackPtr, SUBCLASS_ID);
          } catch (_) {}
          try {
            comctl.close();
          } catch (_) {}
          pinnedAltSpaceComctl = null;
          pinnedAltSpaceCallback = null;
        });
      } catch (_) {}
    };

    install();
    window.setTimeout(install, 400);
    window.setTimeout(install, 1200);
    void pinnedAltSpaceComctl;
    void pinnedAltSpaceCallback;
  } catch (_) {}
}

initWindowsBlockAltSpaceSystemMenu();

// ============================================================
// Native Window Backdrop Material (Windows 11 Mica / Acrylic / Mica Alt + Linux/macOS transparency)
// ============================================================
export function setWindowBackdropMaterial(
  style: 'none' | 'mica' | 'acrylic' | 'mica-alt'
): void {
  const enabled = style !== 'none';
  try {
    document.documentElement.classList.toggle('flownet-mica-mode', enabled);
    document.body?.classList.toggle('flownet-mica-mode', enabled);
  } catch (_) {}

  try {
    const w = window as unknown as {
      ChromeUtils?: { importESModule: (url: string) => Record<string, unknown> };
      Services?: {
        prefs?: {
          setIntPref?: (name: string, val: number) => void;
        };
      };
      Ci?: Record<string, unknown>;
      docShell?: {
        treeOwner?: {
          QueryInterface?: (iid: unknown) => {
            nativeHandle?: string;
            getInterface?: (iid: unknown) => { nativeHandle?: string };
          };
        };
      };
    };

    const appMod = w.ChromeUtils?.importESModule('resource://gre/modules/AppConstants.sys.mjs');
    const appConst = appMod?.AppConstants as { platform?: string } | undefined;
    if (appConst?.platform !== 'win') return;

    // DWM_SYSTEMBACKDROP_TYPE values: 1 = None, 2 = Mica, 3 = Acrylic, 4 = Tabbed (Mica Alt)
    const backdropVal =
      style === 'mica' ? 2 : style === 'acrylic' ? 3 : style === 'mica-alt' ? 4 : 1;

    try {
      w.Services?.prefs?.setIntPref?.(
        'widget.windows.mica.toplevel-backdrop',
        enabled ? backdropVal : 0
      );
    } catch (_) {}

    const Ci = w.Ci;
    if (!Ci || !w.ChromeUtils) return;

    let nativeHandle = '';
    try {
      const treeOwner = w.docShell?.treeOwner;
      try {
        nativeHandle = treeOwner?.QueryInterface?.(Ci.nsIBaseWindow)?.nativeHandle || '';
      } catch (_) {}
      if (!nativeHandle) {
        nativeHandle =
          treeOwner
            ?.QueryInterface?.(Ci.nsIInterfaceRequestor)
            ?.getInterface?.(Ci.nsIBaseWindow)?.nativeHandle || '';
      }
    } catch (_) {}
    if (!nativeHandle) return;

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const ctMod = w.ChromeUtils.importESModule('resource://gre/modules/ctypes.sys.mjs') as any;
    const ctypes = ctMod?.ctypes;
    if (!ctypes) return;

    const dwmapi = ctypes.open('dwmapi.dll');
    try {
      const MARGINS = new ctypes.StructType('MARGINS', [
        { cxLeftWidth: ctypes.int32_t },
        { cxRightWidth: ctypes.int32_t },
        { cyTopHeight: ctypes.int32_t },
        { cyBottomHeight: ctypes.int32_t },
      ]);
      const DwmSetWindowAttribute = dwmapi.declare(
        'DwmSetWindowAttribute',
        ctypes.winapi_abi,
        ctypes.int32_t,
        ctypes.voidptr_t,
        ctypes.uint32_t,
        ctypes.voidptr_t,
        ctypes.uint32_t
      );
      const DwmExtendFrameIntoClientArea = dwmapi.declare(
        'DwmExtendFrameIntoClientArea',
        ctypes.winapi_abi,
        ctypes.int32_t,
        ctypes.voidptr_t,
        MARGINS.ptr
      );

      const hwndNum = BigInt(nativeHandle);
      const hwndPtr = ctypes.voidptr_t(ctypes.UInt64(hwndNum.toString()));

      // Always keep immersive dark mode enabled so Mica/Acrylic uses dark glass tint
      const darkVal = ctypes.int32_t(1);
      DwmSetWindowAttribute(hwndPtr, 20, darkVal.address(), 4);

      // Extend DWM glass frame across the full client area when glass mode is active
      const margins = enabled ? MARGINS(-1, -1, -1, -1) : MARGINS(0, 0, 0, 0);
      DwmExtendFrameIntoClientArea(hwndPtr, margins.address());

      // Set DWMWA_SYSTEMBACKDROP_TYPE (attribute 38, Windows 11 22H2+)
      const bdVal = ctypes.int32_t(backdropVal);
      DwmSetWindowAttribute(hwndPtr, 38, bdVal.address(), 4);
    } finally {
      dwmapi.close();
    }
  } catch (_) {}
}

// ============================================================
// Gecko HTML5 DOM Fullscreen Support (YouTube, Video Players, Web Apps)
// ============================================================
interface GeckoDOMFullscreenActor {
  browsingContext?: {
    parent?: GeckoBrowsingContextLike | null;
    currentWindowGlobal?: {
      osPid?: number;
      getActor?: (name: string) => GeckoDOMFullscreenActor;
    };
  };
  windowContext?: { isInBFCache?: boolean };
  requestOrigin?: GeckoDOMFullscreenActor | null;
  nextMsgRecipient?: [GeckoDOMFullscreenActor, unknown] | null;
  waitingForChildEnterFullscreen?: boolean;
  waitingForChildExitFullscreen?: boolean;
  hasBeenDestroyed?: () => boolean;
  sendAsyncMessage?: (name: string, data?: unknown) => void;
}

interface GeckoBrowsingContextLike {
  parent?: GeckoBrowsingContextLike | null;
  currentWindowGlobal?: {
    osPid?: number;
    getActor?: (name: string) => GeckoDOMFullscreenActor;
  };
}

let domFullscreenControllerInstalled = false;

function initDomFullscreenController(): void {
  if (domFullscreenControllerInstalled) return;
  domFullscreenControllerInstalled = true;

  const win = window as unknown as Record<string, unknown>;

  // Required by Firefox's DOMFullscreenParent.sys.mjs
  win.PointerlockFsWarning = {
    showFullScreen() {},
    showPointerLock() {},
    close() {},
  };

  const fullScreenController = {
    permissionsFullScreenAllowed: true,

    _getNextMsgRecipientActor(
      aActor: GeckoDOMFullscreenActor,
      aUseCache: boolean
    ): [GeckoDOMFullscreenActor | null, unknown] {
      if (aUseCache && aActor?.nextMsgRecipient) {
        let nextMsgRecipient: [GeckoDOMFullscreenActor, unknown] | null | undefined =
          aActor.nextMsgRecipient;
        while (nextMsgRecipient) {
          const actor: GeckoDOMFullscreenActor = nextMsgRecipient[0];
          if (
            actor &&
            !actor.hasBeenDestroyed?.() &&
            actor.windowContext &&
            !actor.windowContext.isInBFCache
          ) {
            return nextMsgRecipient;
          }
          nextMsgRecipient = actor?.nextMsgRecipient;
        }
      }

      if (!aActor || aActor.hasBeenDestroyed?.()) {
        return [null, null];
      }

      let childBC: GeckoBrowsingContextLike | null | undefined = aActor.browsingContext;
      let parentBC: GeckoBrowsingContextLike | null | undefined = childBC?.parent;

      while (parentBC) {
        if (!childBC?.currentWindowGlobal || !parentBC.currentWindowGlobal) {
          break;
        }
        const childPid = childBC.currentWindowGlobal.osPid;
        const parentPid = parentBC.currentWindowGlobal.osPid;
        if (childPid === parentPid) {
          childBC = parentBC;
          parentBC = childBC.parent;
        } else {
          break;
        }
      }

      let target: GeckoDOMFullscreenActor | null = null;
      let inProcessBC: unknown = null;

      if (parentBC && parentBC.currentWindowGlobal?.getActor) {
        try {
          target = parentBC.currentWindowGlobal.getActor('DOMFullscreen');
          inProcessBC = childBC;
          aActor.nextMsgRecipient = [target, inProcessBC];
        } catch {
          target = null;
        }
      } else {
        target = aActor.requestOrigin ?? null;
      }

      if (
        !target ||
        target.hasBeenDestroyed?.() ||
        target.windowContext?.isInBFCache
      ) {
        return [null, null];
      }
      return [target, inProcessBC];
    },

    _abortEnterFullscreen(aActor: GeckoDOMFullscreenActor) {
      window.setTimeout(() => {
        try {
          void document.exitFullscreen?.().catch(() => {});
        } catch (_) {}
      }, 0);
      if (aActor) {
        aActor.requestOrigin = null;
      }
    },

    enterDomFullscreen(aBrowser: HTMLElement | null, aActor: GeckoDOMFullscreenActor) {
      if (!document.fullscreenElement) {
        if (aActor) aActor.requestOrigin = null;
        return;
      }

      if (aBrowser && aBrowser.hasAttribute('remote')) {
        const [targetActor, inProcessBC] = fullScreenController._getNextMsgRecipientActor(
          aActor,
          false
        );
        if (!targetActor) {
          fullScreenController._abortEnterFullscreen(aActor);
          return;
        }
        targetActor.waitingForChildEnterFullscreen = true;
        targetActor.sendAsyncMessage?.('DOMFullscreen:Entered', {
          remoteFrameBC: inProcessBC,
        });
        if (inProcessBC) {
          return;
        }
      }

      if (!aBrowser) {
        fullScreenController._abortEnterFullscreen(aActor);
        return;
      }

      document.documentElement.setAttribute('inDOMFullscreen', 'true');
      const frameId = aBrowser.getAttribute('data-flownet-frame-id') || null;
      emitBridgeEvent('dom-fullscreen-change', { frameId });
    },

    cleanupDomFullscreen(aActor: GeckoDOMFullscreenActor): boolean {
      let needToWaitForChildExit = false;
      const [target, inProcessBC] = fullScreenController._getNextMsgRecipientActor(aActor, true);
      if (target) {
        needToWaitForChildExit = true;
        target.waitingForChildExitFullscreen = true;
        target.sendAsyncMessage?.('DOMFullscreen:CleanUp', {
          remoteFrameBC: inProcessBC,
        });
        if (inProcessBC) {
          return needToWaitForChildExit;
        }
      }

      document.documentElement.removeAttribute('inDOMFullscreen');
      emitBridgeEvent('dom-fullscreen-change', { frameId: null });
      return needToWaitForChildExit;
    },

    exitDomFullScreen() {
      try {
        if (document.fullscreenElement) {
          void document.exitFullscreen?.().catch(() => {});
        }
      } catch (_) {}
    },
  };

  win.FullScreen = fullScreenController;
}

initDomFullscreenController();
