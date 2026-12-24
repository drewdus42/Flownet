import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Columns2,
  EyeOff,
  GitBranchPlus,
  Globe,
  Maximize2,
  Menu,
  Minimize2,
  Puzzle,
  RotateCw,
  Search,
  Star,
  Unlink2,
  X,
  Zap,
} from 'lucide-react';
import { BrowserExtensionInfo, CanvasFrameNode } from '../types';
import { MIN_CARD_HEIGHT, MIN_CARD_WIDTH } from '../utils/geometry';
import {
  GeckoBrowserElement,
  getFrameBitmap,
  PRIVATE_USER_CONTEXT_ID,
  registerGeckoBrowser,
  setFrameActive,
  showFrameHeaderContextMenu,
  unregisterGeckoBrowser,
} from '../utils/nativeBridge';
import { getDisplayHost, getFallbackFavicon } from '../utils/url';

interface CanvasFrameProps {
  node: CanvasFrameNode;
  preview?: string;
  zoom: number;
  isSelected: boolean;
  isDockHovered?: boolean;
  isZoomFocused?: boolean;
  isInSavedSplit?: boolean;
  splitGroupNumber?: number | null;
  isInLineage: boolean;
  hasSelection: boolean;
  isAudible: boolean;
  isBookmarked: boolean;
  isMenuOpen?: boolean;
  splitSlot?: { index: number; count: number; leftFrac?: number; widthFrac?: number } | null;
  isDomFullscreen?: boolean;
  isPrivate?: boolean;
  isActive?: boolean;
  isPaused?: boolean;
  canvasComposited?: boolean;
  isBgWarming?: boolean;
  isFrameReady?: boolean;
  deferMount?: boolean;
  hasBitmap?: boolean;
  snapshot?: string;
  isHidden?: boolean;
  pageZoomHud?: { pct: number; fading: boolean } | null;
  isFindOpen?: boolean;
  findQuery?: string;
  onFindChange?: (id: string, query: string) => void;
  onFindStep?: (id: string, query: string, backwards: boolean) => void;
  onFindClose?: () => void;
  onResetPageZoom?: (id: string) => void;
  onToggleKeepAlive?: (id: string) => void;
  onHoverChange?: (id: string, hovered: boolean) => void;
  onSelect: (id: string) => void;
  onSelectSingle?: (id: string) => void;
  isInMultiSelect?: boolean;
  onMove: (id: string, x: number, y: number, ignoreSnap?: boolean) => void;
  onDragStart?: (id: string) => void;
  onDragPointerMove?: (id: string, clientX: number, clientY: number) => void;
  onDragEnd?: (id: string, clientX: number, clientY: number) => void;
  onFaviconDragStart?: (node: CanvasFrameNode, clientX: number, clientY: number) => void;
  onResizeStart?: (id: string) => void;
  onResize: (id: string, x: number, y: number, width: number, height: number) => void;
  onNavigate: (id: string, rawInput: string) => void;
  onAction: (id: string, action: 'back' | 'forward' | 'reload') => void;
  onToggleFrameMenu: (node: CanvasFrameNode, anchorRect: DOMRect) => void;
  pinnedExtensions?: BrowserExtensionInfo[];
  onToggleExtensionPopup?: (
    node: CanvasFrameNode,
    ext: BrowserExtensionInfo,
    anchorRect: DOMRect
  ) => void;
  onBookmarkClick: (node: CanvasFrameNode) => void;
  onBranch: (node: CanvasFrameNode) => void;
  onToggleFullscreen: (id: string) => void;
  isSplitDragging?: boolean;
  onRemoveFromSplit?: (id: string) => void;
  onSplitDragChange?: (id: string | null, clientX: number) => void;
  onSplitReorder?: (id: string, clientX: number) => void;
  onZoomFitToggle: (node: CanvasFrameNode) => void;
  onClose: (id: string) => void;
}

type ResizeDir = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw';

export const CanvasFrame: React.FC<CanvasFrameProps> = React.memo(({
  node,
  preview,
  zoom,
  isSelected,
  isDockHovered = false,
  isZoomFocused = false,
  isInSavedSplit = false,
  splitGroupNumber = null,
  isInLineage,
  hasSelection,
  isAudible,
  isBookmarked,
  isMenuOpen = false,
  splitSlot,
  isDomFullscreen = false,
  isPrivate = false,
  isActive = true,
  isPaused = false,
  canvasComposited = false,
  isBgWarming = false,
  isFrameReady = false,
  deferMount = false,
  hasBitmap = false,
  snapshot,
  isHidden = false,
  pageZoomHud = null,
  isFindOpen = false,
  findQuery = '',
  onFindChange,
  onFindStep,
  onFindClose,
  onResetPageZoom,
  onToggleKeepAlive,
  onHoverChange,
  onSelect,
  onSelectSingle,
  isInMultiSelect = false,
  onMove,
  onDragStart,
  onDragPointerMove,
  onDragEnd,
  onFaviconDragStart,
  onResizeStart,
  onResize,
  onNavigate,
  onAction,
  onToggleFrameMenu,
  pinnedExtensions,
  onToggleExtensionPopup,
  onBookmarkClick,
  onBranch,
  onToggleFullscreen,
  isSplitDragging = false,
  onRemoveFromSplit,
  onSplitDragChange,
  onSplitReorder,
  onZoomFitToggle,
  onClose,
}) => {
  const [urlDraft, setUrlDraft] = useState(node.url);
  const [editingUrl, setEditingUrl] = useState(false);
  const [browserMounted, setBrowserMounted] = useState(!deferMount);
  const mountedAtRef = useRef<number>(deferMount ? 0 : performance.now());
  const hasSnapshotAtMount = Boolean(hasBitmap || snapshot);
  const [veilVisible, setVeilVisible] = useState(node.kind !== 'image' && hasSnapshotAtMount && !isFrameReady);
  const [veilFading, setVeilFading] = useState(false);
  // Lock veil rendering mode ('bitmap' vs 'snapshot') while visible so swapping source
  // mid-fade never unmounts <img> and mounts a blank <canvas>.
  const [veilMode, setVeilMode] = useState<'bitmap' | 'snapshot' | null>(() =>
    hasBitmap ? 'bitmap' : snapshot ? 'snapshot' : null
  );
  const veilSnapshotUrlRef = useRef<string | undefined>(snapshot);
  const veilTimerRef = useRef<number | null>(null);
  const veilFadeTimerRef = useRef<number | null>(null);
  const veilSafetyTimerRef = useRef<number | null>(null);
  const veilRafRef = useRef<number | null>(null);
  const veilCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const veilDrawnRef = useRef(false);
  const surfaceRef = useRef<HTMLDivElement | null>(null);
  const findInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (isFindOpen) {
      window.setTimeout(() => {
        findInputRef.current?.focus();
        findInputRef.current?.select();
      }, 20);
    }
  }, [isFindOpen]);

  const favicon = node.favicon || getFallbackFavicon(node.url);
  const host = getDisplayHost(node.url);
  const isFullscreen = Boolean(splitSlot);
  const isInSplitView = Boolean(splitSlot && splitSlot.count > 1);
  const isImageFrame = node.kind === 'image';
  const isExtensionFrame = !isImageFrame && /^(chrome-extension|extension):\/\//i.test(node.url);

  // Lazily mount the live <xul:browser> the first time the frame is actually woken up
  useEffect(() => {
    if (!deferMount && !browserMounted) {
      setBrowserMounted(true);
    }
  }, [deferMount, browserMounted]);

  useEffect(() => {
    if (isImageFrame || !browserMounted) return;
    const container = surfaceRef.current;
    if (!container) return;
    const XUL_NS = 'http://www.mozilla.org/keymaster/gatekeeper/there.is.only.xul';
    const browser = document.createElementNS(XUL_NS, 'browser') as unknown as GeckoBrowserElement;
    browser.setAttribute('class', 'gecko-frame-browser');
    browser.setAttribute('type', 'content');
    browser.setAttribute('messagemanagergroup', 'browsers');
    browser.setAttribute('remote', 'true');
    browser.setAttribute('maychangeremoteness', 'true');
    browser.setAttribute('allowfullscreen', 'true');
    if (isPrivate) {
      browser.setAttribute('usercontextid', String(PRIVATE_USER_CONTEXT_ID));
      browser.setAttribute('data-flownet-private', 'true');
    }
    browser.setAttribute('flex', '1');
    container.appendChild(browser);
    mountedAtRef.current = performance.now();
    registerGeckoBrowser(node.id, browser, node.url, node.muted, isActive);
    return () => {
      unregisterGeckoBrowser(node.id, browser);
      browser.remove();
    };
    // Mount once per frame node id when browserMounted flips true
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [node.id, isImageFrame, browserMounted]);

  useEffect(() => {
    if (isImageFrame || !browserMounted) return;
    setFrameActive(node.id, isActive, false);
  }, [node.id, isImageFrame, browserMounted, isActive]);

  // Load-gated anti-flash crossfade veil:
  // - While paused, bg-warming (even when canvasComposited), or cold-loading with a cached screenshot,
  //   keep the frozen screenshot at opacity 1 covering the live <xul:browser>.
  // - Once Gecko completes STATE_STOP & WebRender snapshot (`isFrameReady`), wait 1 animation frame
  //   and smoothly crossfade out over 320ms without swapping the underlying DOM node or redrawing it.
  useEffect(() => {
    if (isImageFrame) return;
    const clearVeilTimers = () => {
      if (veilTimerRef.current !== null) {
        window.clearTimeout(veilTimerRef.current);
        veilTimerRef.current = null;
      }
      if (veilFadeTimerRef.current !== null) {
        window.clearTimeout(veilFadeTimerRef.current);
        veilFadeTimerRef.current = null;
      }
      if (veilSafetyTimerRef.current !== null) {
        window.clearTimeout(veilSafetyTimerRef.current);
        veilSafetyTimerRef.current = null;
      }
      if (veilRafRef.current !== null) {
        window.cancelAnimationFrame(veilRafRef.current);
        veilRafRef.current = null;
      }
    };
    clearVeilTimers();

    const hasSnap = Boolean(hasBitmap || snapshot);
    const armVeil = () => {
      if (!veilVisible) {
        veilDrawnRef.current = false;
        veilSnapshotUrlRef.current = snapshot;
        setVeilMode(hasBitmap ? 'bitmap' : 'snapshot');
      }
      setVeilFading(false);
      setVeilVisible(true);
    };
    const startCrossfade = (delayMs: number) => {
      veilTimerRef.current = window.setTimeout(() => {
        veilTimerRef.current = null;
        // Double-RAF guarantees browser layer & transition starting state are both committed
        veilRafRef.current = window.requestAnimationFrame(() => {
          veilRafRef.current = window.requestAnimationFrame(() => {
            veilRafRef.current = null;
            setVeilFading(true);
            veilFadeTimerRef.current = window.setTimeout(() => {
              veilFadeTimerRef.current = null;
              setVeilVisible(false);
              setVeilFading(false);
              veilDrawnRef.current = false;
            }, 350);
          });
        });
      }, delayMs);
    };

    if ((isPaused || isBgWarming) && hasSnap) {
      armVeil();
    } else if (!isFrameReady && hasSnap && !veilVisible && browserMounted && !canvasComposited) {
      armVeil();
    } else if (veilVisible) {
      if (isFrameReady && !isBgWarming) {
        const isAlreadyWarm =
          browserMounted && mountedAtRef.current > 0 && performance.now() - mountedAtRef.current > 1000;
        startCrossfade(isAlreadyWarm ? 60 : 120);
      } else if (browserMounted && !isBgWarming) {
        const waitMs = 5200;
        veilSafetyTimerRef.current = window.setTimeout(() => {
          veilSafetyTimerRef.current = null;
          startCrossfade(0);
        }, waitMs);
      }
    }

    return clearVeilTimers;
  }, [isImageFrame, isPaused, isFrameReady, isBgWarming, hasBitmap, snapshot, veilVisible, browserMounted, canvasComposited]);

  // Blit GPU ImageBitmap onto the temporary anti-flash veil canvas ONCE when the veil activates
  // (never redraw mid-fade so the frozen image cannot jump or flash transparent).
  useLayoutEffect(() => {
    if (!veilVisible || veilMode !== 'bitmap' || veilDrawnRef.current || preview) return;
    if (canvasComposited && !isBgWarming) return;
    const c = veilCanvasRef.current;
    const bmp = getFrameBitmap(node.id);
    if (!c || !bmp || bmp.width <= 0 || bmp.height <= 0) return;
    if (c.width !== bmp.width || c.height !== bmp.height) {
      c.width = bmp.width;
      c.height = bmp.height;
    }
    const ctx = c.getContext('2d');
    if (ctx) {
      ctx.drawImage(bmp, 0, 0);
      veilDrawnRef.current = true;
    }
  }, [veilVisible, veilMode, canvasComposited, isBgWarming, preview, node.id, hasBitmap]);

  useEffect(() => {
    if (!editingUrl) setUrlDraft(node.url);
  }, [node.url, editingUrl]);

  const handleHeaderPointerDown = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    if ((e.target as HTMLElement).closest('button, input, .frame-favicon-draggable')) return;

    if (isFullscreen) {
      if (!isInSplitView || !onSplitReorder) return;
      e.stopPropagation();
      onSelect(node.id);
      const captureEl = e.currentTarget as HTMLElement | null;
      const pointerId = e.pointerId;
      try {
        captureEl?.setPointerCapture(pointerId);
      } catch {
        // Ignore if capture is unsupported
      }
      const startX = e.clientX;
      let started = false;
      const onMove = (ev: PointerEvent) => {
        if (!started && Math.abs(ev.clientX - startX) > 6) {
          started = true;
          document.body.style.cursor = 'grabbing';
        }
        if (started) {
          onSplitDragChange?.(node.id, ev.clientX);
        }
      };
      const onUp = (ev: PointerEvent) => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        window.removeEventListener('pointercancel', onUp);
        try {
          captureEl?.releasePointerCapture(pointerId);
        } catch {
          // Ignore
        }
        document.body.style.cursor = '';
        onSplitDragChange?.(null, ev.clientX);
        if (started && Math.abs(ev.clientX - startX) > 20) {
          onSplitReorder(node.id, ev.clientX);
        }
      };
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
      window.addEventListener('pointercancel', onUp);
      return;
    }

    e.stopPropagation();
    const startX = e.clientX;
    const startY = e.clientY;
    const origX = node.x;
    const origY = node.y;
    let rafId: number | null = null;
    let latestClientX = startX;
    let latestClientY = startY;
    let latestAltKey = e.altKey;
    let dragStarted = !isInMultiSelect;

    if (dragStarted) {
      onSelect(node.id);
      onDragStart?.(node.id);
    }

    const flushMove = () => {
      rafId = null;
      const dx = (latestClientX - startX) / zoom;
      const dy = (latestClientY - startY) / zoom;
      onMove(node.id, Math.round(origX + dx), Math.round(origY + dy), latestAltKey);
      onDragPointerMove?.(node.id, latestClientX, latestClientY);
    };

    const onMoveEv = (ev: PointerEvent) => {
      latestClientX = ev.clientX;
      latestClientY = ev.clientY;
      latestAltKey = ev.altKey;
      if (!dragStarted) {
        if (Math.hypot(latestClientX - startX, latestClientY - startY) < 6) return;
        dragStarted = true;
        onSelect(node.id);
        onDragStart?.(node.id);
      }
      if (rafId === null) {
        rafId = window.requestAnimationFrame(flushMove);
      }
    };

    const onKeyToggle = (ev: KeyboardEvent) => {
      if (ev.key === 'Alt' && dragStarted) {
        latestAltKey = ev.altKey;
        if (rafId === null) {
          rafId = window.requestAnimationFrame(flushMove);
        }
      }
    };

    const onUpEv = (ev: PointerEvent) => {
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
        rafId = null;
        if (dragStarted) {
          latestClientX = ev.clientX;
          latestClientY = ev.clientY;
          latestAltKey = ev.altKey;
          flushMove();
        }
      }
      window.removeEventListener('pointermove', onMoveEv);
      window.removeEventListener('pointerup', onUpEv);
      window.removeEventListener('keydown', onKeyToggle, true);
      window.removeEventListener('keyup', onKeyToggle, true);
      if (dragStarted) {
        onDragEnd?.(node.id, ev.clientX, ev.clientY);
      } else {
        onSelectSingle?.(node.id);
      }
    };

    window.addEventListener('pointermove', onMoveEv);
    window.addEventListener('pointerup', onUpEv);
    window.addEventListener('keydown', onKeyToggle, true);
    window.addEventListener('keyup', onKeyToggle, true);
  };

  const handleResizePointerDown = (dir: ResizeDir) => (e: React.PointerEvent) => {
    if (e.button !== 0 || isFullscreen) return;
    if (zoom < 0.35 && !isSelected) return;
    e.preventDefault();
    e.stopPropagation();
    onSelect(node.id);
    onResizeStart?.(node.id);

    const startX = e.clientX;
    const startY = e.clientY;
    const origX = node.x;
    const origY = node.y;
    const origW = node.width;
    const origH = node.height;
    const aspect = origW / Math.max(1, origH);
    const minW = isImageFrame ? 120 : MIN_CARD_WIDTH;
    const minH = isImageFrame ? 100 : MIN_CARD_HEIGHT;
    let rafId: number | null = null;
    let latestEv: PointerEvent | null = null;

    const flushResize = () => {
      rafId = null;
      const ev = latestEv;
      if (!ev) return;
      const dx = (ev.clientX - startX) / zoom;
      const dy = (ev.clientY - startY) / zoom;

      let nextX = origX;
      let nextY = origY;
      let nextW = origW;
      let nextH = origH;

      const hasH = dir.includes('e') || dir.includes('w');
      const hasV = dir.includes('n') || dir.includes('s');

      if (dir.includes('e')) nextW = Math.max(minW, origW + dx);
      if (dir.includes('s')) nextH = Math.max(minH, origH + dy);
      if (dir.includes('w')) nextW = Math.max(minW, origW - dx);
      if (dir.includes('n')) nextH = Math.max(minH, origH - dy);

      if (ev.altKey) {
        if (hasH && hasV) {
          const wRatio = Math.abs(nextW - origW) / Math.max(1, origW);
          const hRatio = Math.abs(nextH - origH) / Math.max(1, origH);
          if (wRatio >= hRatio) {
            nextH = nextW / aspect;
          } else {
            nextW = nextH * aspect;
          }
        } else if (hasH) {
          nextH = nextW / aspect;
        } else if (hasV) {
          nextW = nextH * aspect;
        }

        if (nextW < minW) {
          nextW = minW;
          nextH = nextW / aspect;
        }
        if (nextH < minH) {
          nextH = minH;
          nextW = nextH * aspect;
        }
      }

      if (dir.includes('w')) nextX = origX + (origW - nextW);
      if (dir.includes('n')) nextY = origY + (origH - nextH);

      onResize(
        node.id,
        Math.round(nextX),
        Math.round(nextY),
        Math.round(nextW),
        Math.round(nextH)
      );
    };

    const onMoveEv = (ev: PointerEvent) => {
      latestEv = ev;
      if (rafId === null) {
        rafId = window.requestAnimationFrame(flushResize);
      }
    };

    const onUpEv = () => {
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
        rafId = null;
        flushResize();
      }
      window.removeEventListener('pointermove', onMoveEv);
      window.removeEventListener('pointerup', onUpEv);
    };

    window.addEventListener('pointermove', onMoveEv);
    window.addEventListener('pointerup', onUpEv);
  };

  const handleContextMenu = (e: React.MouseEvent) => {
    // Never preventDefault on a live <browser> inside .frame-surface, or Gecko won't forward contextmenu to the page!
    // If the frame is paused (snapshot overlay) or the click is on the header, open Flownet's frame context menu.
    if ((e.target as HTMLElement)?.closest?.('.frame-surface') && !isPaused) {
      e.stopPropagation();
      return;
    }
    e.preventDefault();
    e.stopPropagation();
    if (!e.ctrlKey) {
      onSelect(node.id);
      showFrameHeaderContextMenu(node.id, e.clientX, e.clientY);
    }
  };

  let frameStyle: React.CSSProperties;
  if (isDomFullscreen) {
    frameStyle = {
      position: 'fixed',
      left: 0,
      top: 0,
      width: '100vw',
      height: '100vh',
      zIndex: 999999,
      borderRadius: 0,
      border: 'none',
    };
  } else if (splitSlot) {
    const gap = 8;
    const count = splitSlot.count;
    const padAndGaps = 24 + gap * (count - 1);
    const widthFrac = splitSlot.widthFrac ?? 1 / count;
    const leftFrac = splitSlot.leftFrac ?? splitSlot.index / count;
    const widthExpr = `calc(${widthFrac} * (100vw - ${padAndGaps}px))`;
    const leftExpr = `calc(12px + ${leftFrac} * (100vw - ${padAndGaps}px) + ${splitSlot.index * gap}px)`;
    frameStyle = {
      position: 'fixed',
      left: leftExpr,
      top: 104,
      width: widthExpr,
      height: 'calc(100vh - 116px)',
      zIndex: 50,
    };
  } else {
    frameStyle = {
      left: node.x,
      top: node.y,
      width: node.width,
      height: node.height,
      zIndex: node.zIndex,
    };
  }

  return (
    <div
      data-node-id={node.id}
      className={`canvas-frame ${isImageFrame ? 'image-frame' : ''} ${
        isPrivate ? 'private-frame' : ''
      } ${
        isDomFullscreen ? 'dom-fullscreen' : ''
      } ${isSelected ? 'selected' : ''} ${
        isDockHovered ? 'dock-hovered' : ''
      } ${
        !isFullscreen && isInSavedSplit ? 'in-saved-split' : ''
      } ${isFullscreen ? 'fullscreen' : ''} ${
        isInSplitView ? 'in-split-view' : ''
      } ${
        isSplitDragging ? 'split-reordering' : ''
      } ${isHidden ? 'frame-hidden' : ''} ${
        isPaused && (hasBitmap || snapshot) ? 'paused-frame' : ''
      } ${canvasComposited ? 'canvas-composited' : ''} ${
        isBgWarming ? 'bg-warming' : ''
      } ${
        isAudible && !node.muted ? 'audible' : ''
      }`}
      style={frameStyle}
      onPointerDown={(e) => {
        if (e.button === 1) return;
        e.stopPropagation();
        if (e.button === 0 && (e.buttons & 2) === 0) {
          if (isInMultiSelect && !isFullscreen) {
            handleHeaderPointerDown(e);
          } else {
            onSelect(node.id);
          }
        }
      }}
      onMouseEnter={() => onHoverChange?.(node.id, true)}
      onMouseLeave={() => onHoverChange?.(node.id, false)}
      onContextMenu={handleContextMenu}
    >
      {isImageFrame ? (
        <div
          className="image-frame-body"
          onPointerDown={handleHeaderPointerDown}
          onDoubleClick={(e) => {
            e.stopPropagation();
            onZoomFitToggle(node);
          }}
        >
          <img
            src={node.url}
            alt={node.title || 'Image'}
            className="image-frame-img"
            draggable={false}
          />
          <div className="image-frame-overlay">
            <button
              type="button"
              className="image-frame-btn"
              onClick={(e) => {
                e.stopPropagation();
                onZoomFitToggle(node);
              }}
              title="Zoom to fit"
            >
              <Maximize2 size={13} />
            </button>
            <button
              type="button"
              className="image-frame-btn danger"
              onClick={(e) => {
                e.stopPropagation();
                onClose(node.id);
              }}
              title="Close image"
            >
              <X size={14} />
            </button>
          </div>
        </div>
      ) : (
        <>
      {/* Compact minimal drag bar for extension popups, or full floating header for web frames */}
      {isExtensionFrame ? (
        <div className="frame-header extension-header" onPointerDown={handleHeaderPointerDown}>
          <div className="ext-frame-title-group">
            <div className="frame-favicon">
              {favicon ? <img src={favicon} alt="" /> : <Globe size={15} />}
            </div>
            <span className="frame-title-text">{node.title || 'Extension'}</span>
          </div>
          <button
            className="frame-btn danger"
            onClick={() => onClose(node.id)}
            title="Close Extension"
          >
            <X size={16} />
          </button>
        </div>
      ) : (
      <div
        className={`frame-header ${
          !isImageFrame && (isBgWarming || (browserMounted && !isFrameReady && veilVisible))
            ? 'frame-loading'
            : ''
        }`}
        onPointerDown={handleHeaderPointerDown}
      >
        <div className="frame-nav-btns">
          <button
            className="frame-btn"
            onClick={() => onAction(node.id, 'back')}
            title="Back"
          >
            <ArrowLeft size={16} />
          </button>
          <button
            className="frame-btn"
            onClick={() => onAction(node.id, 'forward')}
            title="Forward"
          >
            <ArrowRight size={16} />
          </button>
          <button
            className="frame-btn"
            onClick={() => onAction(node.id, 'reload')}
            title="Reload"
          >
            <RotateCw size={15} />
          </button>
          <button
            className={`frame-btn ${isBookmarked ? 'star-active' : ''}`}
            onClick={() => onBookmarkClick(node)}
            title={isBookmarked ? 'Edit Bookmark' : 'Bookmark Frame'}
          >
            <Star size={16} fill={isBookmarked ? 'currentColor' : 'none'} />
          </button>
          {isPrivate && (
            <span
              className="private-frame-badge"
              title="Private Frame — isolated cookies, no history, no saved logins"
            >
              <EyeOff size={13} />
              <span>Private</span>
            </span>
          )}
          {!isFullscreen && splitGroupNumber != null && (
            <span
              className="split-group-badge"
              title={`Split View Group ${splitGroupNumber}`}
            >
              <Columns2 size={11} />
              <span>{splitGroupNumber}</span>
            </span>
          )}
          {node.keepAlive && (
            <button
              type="button"
              className="keep-alive-badge"
              onClick={(e) => {
                e.stopPropagation();
                onToggleKeepAlive?.(node.id);
              }}
              title="Keep Frame Alive enabled — click to allow pausing when zoomed out"
            >
              <Zap size={12} />
              <span>Alive</span>
            </button>
          )}
        </div>

        <form
          className="frame-url-bar"
          onSubmit={(e) => {
            e.preventDefault();
            setEditingUrl(false);
            onNavigate(node.id, urlDraft);
          }}
        >
          <div
            className={`frame-favicon ${!isFullscreen ? 'frame-favicon-draggable' : ''}`}
            title={
              isFullscreen
                ? node.title || host
                : 'Drag favicon to right bookmark bar to save on this canvas'
            }
            onPointerDown={(e) => {
              if (e.button !== 0 || isFullscreen) return;
              e.stopPropagation();
              e.preventDefault();
              onSelect(node.id);
              onFaviconDragStart?.(node, e.clientX, e.clientY);
            }}
          >
            {favicon ? <img src={favicon} alt="" draggable={false} /> : <Globe size={15} />}
          </div>
          {editingUrl ? (
            <input
              type="text"
              value={urlDraft}
              onChange={(e) => setUrlDraft(e.target.value)}
              onBlur={() => setEditingUrl(false)}
              autoFocus
            />
          ) : (
            <button
              type="button"
              className="frame-url-display"
              onClick={() => {
                setUrlDraft(node.url);
                setEditingUrl(true);
              }}
              title={node.url}
            >
              <span className="frame-title-text">{node.title || host}</span>
              <span className="frame-host-text">{host}</span>
            </button>
          )}
        </form>

        <div
          className="frame-drag-spacer"
          title={isInSplitView ? 'Drag to rearrange split order' : 'Drag to move frame'}
        />

        {pinnedExtensions && pinnedExtensions.length > 0 && (
          <div className="frame-pinned-exts">
            {pinnedExtensions.map((ext) => (
              <button
                key={ext.id}
                data-ext-id={ext.id}
                type="button"
                className="frame-btn frame-pinned-ext-btn"
                onClick={(e) => {
                  e.stopPropagation();
                  onToggleExtensionPopup?.(node, ext, e.currentTarget.getBoundingClientRect());
                }}
                title={ext.name}
              >
                {ext.iconDataUrl ? (
                  <img src={ext.iconDataUrl} alt="" />
                ) : (
                  <Puzzle size={14} />
                )}
              </button>
            ))}
          </div>
        )}

        <div className="frame-right-btns">
          {!isFullscreen && (
            <button
              className="frame-btn"
              onClick={() => onBranch(node)}
              title="Branch new linked frame"
            >
              <GitBranchPlus size={16} />
            </button>
          )}
          {isInSplitView && (
            <button
              className="frame-btn danger"
              onClick={() => onRemoveFromSplit?.(node.id)}
              title="Remove from Split View"
            >
              <Unlink2 size={16} />
            </button>
          )}
          <button
            className="frame-btn"
            onClick={() => onToggleFullscreen(node.id)}
            title={
              isFullscreen
                ? 'Exit Fullscreen / Split (Ctrl+F)'
                : 'Fullscreen Focus (Ctrl+F, Ctrl+Tab to switch or split)'
            }
          >
            {isFullscreen ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
          </button>
          <button
            className={`frame-btn ${isMenuOpen ? 'ext-active' : ''}`}
            onClick={(e) => {
              e.stopPropagation();
              onToggleFrameMenu(node, e.currentTarget.getBoundingClientRect());
            }}
            title="Frame Menu (Mute, Dark Mode, Send to Phone, Downloads, Extensions)"
          >
            <Menu size={16} />
          </button>
          <button
            className="frame-btn danger"
            onClick={() => onClose(node.id)}
            title="Close Frame"
          >
            <X size={17} />
          </button>
        </div>
      </div>
      )}

      {/* Live Gecko <browser> surface */}
      <div className="frame-surface" ref={surfaceRef}>
        {!canvasComposited && preview && (
          <img
            src={preview}
            alt=""
            className="frame-preview-img"
            decoding="async"
            draggable={false}
          />
        )}
        {(!canvasComposited || isBgWarming) && !preview && veilVisible && veilMode === 'bitmap' && (
          <canvas
            ref={veilCanvasRef}
            className={`frame-preview-img ${veilFading ? 'veil-fading' : ''}`}
            aria-hidden="true"
          />
        )}
        {(!canvasComposited || isBgWarming) && !preview && veilVisible && veilMode === 'snapshot' && (veilSnapshotUrlRef.current || snapshot) && (
          <img
            src={veilSnapshotUrlRef.current || snapshot}
            alt=""
            className={`frame-preview-img ${veilFading ? 'veil-fading' : ''}`}
            decoding="async"
            draggable={false}
          />
        )}
        {pageZoomHud && pageZoomHud.pct !== 100 && (
          <button
            type="button"
            className={`frame-zoom-hud ${pageZoomHud.fading ? 'fading' : ''}`}
            onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation();
              onResetPageZoom?.(node.id);
            }}
            title="Click to reset webpage zoom to 100%"
          >
            {pageZoomHud.pct}%
          </button>
        )}
        {isFindOpen && (
          <div
            className="frame-find-bar"
            onPointerDown={(e) => e.stopPropagation()}
            onWheel={(e) => e.stopPropagation()}
            onClick={(e) => e.stopPropagation()}
          >
            <Search size={14} className="frame-find-icon" />
            <input
              ref={findInputRef}
              type="text"
              className="frame-find-input"
              placeholder="Find in frame..."
              value={findQuery}
              onChange={(e) => onFindChange?.(node.id, e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  e.stopPropagation();
                  if (findQuery) onFindStep?.(node.id, findQuery, e.shiftKey);
                } else if (e.key === 'Escape') {
                  e.preventDefault();
                  e.stopPropagation();
                  onFindClose?.();
                }
              }}
            />
            <button
              type="button"
              className="frame-find-btn"
              title="Previous match (Shift+Enter)"
              onClick={() => onFindStep?.(node.id, findQuery, true)}
            >
              ↑
            </button>
            <button
              type="button"
              className="frame-find-btn"
              title="Next match (Enter)"
              onClick={() => onFindStep?.(node.id, findQuery, false)}
            >
              ↓
            </button>
            <button
              type="button"
              className="frame-find-btn"
              title="Close (Esc)"
              onClick={() => onFindClose?.()}
            >
              <X size={13} />
            </button>
          </div>
        )}
      </div>
        </>
      )}

      {!isFullscreen && !isDomFullscreen &&
        (['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw'] as ResizeDir[]).map((dir) => (
          <div
            key={dir}
            className={`resize-handle resize-${dir}`}
            onPointerDown={handleResizePointerDown(dir)}
          />
        ))}
    </div>
  );
}, (prev, next) =>
  prev.node === next.node &&
  prev.preview === next.preview &&
  prev.snapshot === next.snapshot &&
  prev.zoom === next.zoom &&
  prev.isSelected === next.isSelected &&
  prev.isDockHovered === next.isDockHovered &&
  prev.isZoomFocused === next.isZoomFocused &&
  prev.isInSavedSplit === next.isInSavedSplit &&
  prev.splitGroupNumber === next.splitGroupNumber &&
  prev.isInLineage === next.isInLineage &&
  prev.hasSelection === next.hasSelection &&
  prev.isAudible === next.isAudible &&
  prev.isBookmarked === next.isBookmarked &&
  prev.isMenuOpen === next.isMenuOpen &&
  prev.isDomFullscreen === next.isDomFullscreen &&
  prev.isPrivate === next.isPrivate &&
  prev.isActive === next.isActive &&
  prev.isPaused === next.isPaused &&
  prev.canvasComposited === next.canvasComposited &&
  prev.isBgWarming === next.isBgWarming &&
  prev.isFrameReady === next.isFrameReady &&
  prev.deferMount === next.deferMount &&
  prev.hasBitmap === next.hasBitmap &&
  prev.isHidden === next.isHidden &&
  prev.splitSlot?.index === next.splitSlot?.index &&
  prev.splitSlot?.count === next.splitSlot?.count &&
  prev.splitSlot?.leftFrac === next.splitSlot?.leftFrac &&
  prev.splitSlot?.widthFrac === next.splitSlot?.widthFrac &&
  prev.pageZoomHud?.pct === next.pageZoomHud?.pct &&
  prev.pageZoomHud?.fading === next.pageZoomHud?.fading &&
  prev.isFindOpen === next.isFindOpen &&
  prev.findQuery === next.findQuery &&
  prev.isSplitDragging === next.isSplitDragging &&
  prev.pinnedExtensions === next.pinnedExtensions &&
  prev.isInMultiSelect === next.isInMultiSelect
);
