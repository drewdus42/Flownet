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
    currentWindowGlobal?: {
      getActor?: (name: string) => {
        sendAsyncMessage?: (name: string, data?: unknown) => void;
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
    nsIWebProgress: { NOTIFY_LOCATION: number; NOTIFY_STATE_DOCUMENT: number };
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
const progressListeners = new Map<string, unknown>();
const eventListeners = new Map<string, Set<(payload: unknown) => void>>();

let globalPageZoom = 1.0;
let actorBridgeInstalled = false;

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
    if (detail.event === 'frame-context-menu') {
      const p = (detail.payload || {}) as {
        id?: string;
        screenX?: number;
        screenY?: number;
        linkUrl?: string;
        imageUrl?: string;
        selectionText?: string;
        isEditable?: boolean;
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

function closeFlownetContextMenu(): void {
  if (activeContextMenuEl) {
    activeContextMenuEl.remove();
    activeContextMenuEl = null;
  }
}

function showFlownetContextMenu(
  id: string,
  browser: GeckoBrowserElement,
  data: {
    screenX?: number;
    screenY?: number;
    linkUrl?: string;
    imageUrl?: string;
    selectionText?: string;
    isEditable?: boolean;
  }
): void {
  closeFlownetContextMenu();

  const w = window as unknown as { mozInnerScreenX?: number; mozInnerScreenY?: number };
  const originX = typeof w.mozInnerScreenX === 'number' ? w.mozInnerScreenX : window.screenX;
  const originY = typeof w.mozInnerScreenY === 'number' ? w.mozInnerScreenY : window.screenY;
  const x = Math.max(8, Math.min(window.innerWidth - 260, (data.screenX || 0) - originX));
  const y = Math.max(8, Math.min(window.innerHeight - 300, (data.screenY || 0) - originY));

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

export const PRIVATE_USER_CONTEXT_ID = 999;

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
  browser.setAttribute('data-flownet-frame-id', id);
  browsers.set(id, browser);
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
          _req: unknown,
          location: { spec?: string } | null,
          flags?: number
        ) {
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
          }
          if (browser.contentTitle) {
            emitBridgeEvent('frame-title', { id, title: browser.contentTitle });
          }
        },
        onStateChange(wp: { isTopLevel?: boolean } | null) {
          if (!wp?.isTopLevel) return;
          if (browser.contentTitle) {
            emitBridgeEvent('frame-title', { id, title: browser.contentTitle });
          }
        },
        onProgressChange() {},
        onStatusChange() {},
        onSecurityChange() {},
        onContentBlockingEvent() {},
      };
      browser.addProgressListener(listener, Ci.nsIWebProgress.NOTIFY_LOCATION);
      progressListeners.set(id, listener);
    }
  } catch (_) {}

  // Also listen for DOMTitleChanged / pagetitlechanged on the <browser>
  const onTitleEvent = () => {
    try {
      const title = browser.contentTitle || browser.getAttribute('title') || '';
      if (title) {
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

  // Focus event
  browser.addEventListener('focus', () => {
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
}

export function setFrameActive(id: string, active: boolean): void {
  const browser = browsers.get(id);
  if (!browser) return;
  try {
    browser.docShellIsActive = active;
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
  unregisterGeckoBrowser(id);
}

export function focusFrameWebview(id: string): void {
  const browser = browsers.get(id);
  if (browser) {
    try {
      browser.focus();
    } catch (_) {}
  }
}

export async function pollFramesAudio(): Promise<Record<string, boolean>> {
  const result: Record<string, boolean> = {};
  for (const [id, browser] of browsers.entries()) {
    try {
      result[id] = Boolean(browser.audioPlaying);
    } catch (_) {
      result[id] = false;
    }
  }
  return result;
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
    const bitmap = await wg.drawSnapshot(null, 0.35, '#12131c');
    if (!bitmap || bitmap.width <= 0 || bitmap.height <= 0) {
      bitmap?.close?.();
      return null;
    }
    const maxW = 480;
    const ratio = bitmap.width > maxW ? maxW / bitmap.width : 1;
    const outW = Math.max(1, Math.round(bitmap.width * ratio));
    const outH = Math.max(1, Math.round(bitmap.height * ratio));
    const canvas = document.createElementNS(HTML_NS, 'canvas') as HTMLCanvasElement;
    canvas.width = outW;
    canvas.height = outH;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      bitmap.close?.();
      return null;
    }
    ctx.drawImage(bitmap, 0, 0, outW, outH);
    bitmap.close?.();
    return canvas.toDataURL('image/jpeg', 0.78);
  } catch {
    return null;
  }
}

interface GeckoIOUtils {
  readUTF8: (path: string) => Promise<string>;
  writeUTF8: (path: string, data: string, options?: { tmpPath?: string }) => Promise<number>;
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

// Gecko AddonManager integration for Firefox WebExtensions
async function getAddonManager(): Promise<Record<string, (...args: unknown[]) => Promise<unknown>> | null> {
  try {
    const mod = geckoWin.ChromeUtils?.importESModule('resource://gre/modules/AddonManager.sys.mjs');
    return (mod?.AddonManager as Record<string, (...args: unknown[]) => Promise<unknown>>) ?? null;
  } catch {
    return null;
  }
}

export async function listBrowserExtensions(): Promise<BrowserExtensionInfo[]> {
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
      isSystem?: boolean;
      hidden?: boolean;
    }>;
    return addons
      .filter((a) => !a.isSystem && !a.hidden)
      .map((a) => ({
        id: a.id,
        name: a.name || a.id,
        version: a.version || '',
        description: a.description || '',
        path: a.id,
        enabled: !a.userDisabled && a.isActive,
        iconUrl: a.iconURL || undefined,
      }));
  } catch {
    return [];
  }
}

export async function addBrowserExtension(
  _path: string
): Promise<{ ok: boolean; extension?: BrowserExtensionInfo; error?: string }> {
  return { ok: false, error: 'Install Firefox extensions directly from addons.mozilla.org.' };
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
  return null;
}

export async function detectBrowserExtensions(): Promise<DetectedBrowserExtension[]> {
  return [];
}

export async function installStoreExtension(
  _input: string
): Promise<{ ok: boolean; extension?: BrowserExtensionInfo; error?: string }> {
  return { ok: false, error: 'Browse addons.mozilla.org in a Flownet frame to install extensions.' };
}

export function openExtensionPopup(_params: {
  extId: string;
  cardId: string;
  url: string;
  pageUrl: string;
  pageTitle: string;
  screenX: number;
  screenY: number;
  width?: number;
  height?: number;
}): void {}

export function closeExtensionPopup(): void {}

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

export function windowClose(): void {
  clearPrivateBrowsingData();
  void flushWindowBoundsState().finally(() => {
    window.close();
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
  onTitle: (payload: { id: string; title: string }) => void;
  onSpawnChild: (payload: { parentId: string; url: string; isPrivate?: boolean }) => void;
  onOpenLinkInWorkspace?: (payload: {
    url: string;
    workspaceId?: string;
    createNewCanvas?: boolean;
    isPrivate?: boolean;
  }) => void;
  onDoubleRightClick: (payload: { id: string }) => void;
  onShortcutFromFrame: (payload: { id: string; shortcut: string }) => void;
  onFrameFocused: (payload: { id: string }) => void;
  onContextMenu: (payload: FrameContextMenuPayload) => void;
  onWebZoom: (payload: { delta: number }) => void;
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
    ['frame-title', (p) => handlers.onTitle(p as { id: string; title: string })],
    [
      'spawn-child-frame',
      (p) => handlers.onSpawnChild(p as { parentId: string; url: string; isPrivate?: boolean }),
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
    ['frame-dbl-right-click', (p) => handlers.onDoubleRightClick(p as { id: string })],
    [
      'frame-shortcut',
      (p) => handlers.onShortcutFromFrame(p as { id: string; shortcut: string }),
    ],
    ['frame-focused', (p) => handlers.onFrameFocused(p as { id: string })],
    ['frame-context-menu', (p) => handlers.onContextMenu(p as FrameContextMenuPayload)],
    ['frame-web-zoom', (p) => handlers.onWebZoom(p as { delta: number })],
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

function initWindowBoundsPersistence(): void {
  if (windowBoundsPersistenceInstalled) return;
  windowBoundsPersistenceInstalled = true;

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

  // Restore saved bounds & mode on startup
  void (async () => {
    try {
      const raw = await readProfileJson('flownet-window.json', 'flownet_firefox_window');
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

        try {
          window.resizeTo(w, h);
          window.moveTo(x, y);
        } catch (_) {}

        if (savedMode === 'maximized') {
          window.requestAnimationFrame(() => {
            try {
              geckoWin.maximize?.();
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

    // Locate Flownet.exe next to runtime/ (GreD.parent/Flownet.exe)
    let exePath = '';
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
    };

    applyIdentity();
    window.setTimeout(applyIdentity, 800);
  } catch (_) {}
}

initWindowsTaskbarIdentity();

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
