import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  EyeOff,
  GitBranchPlus,
  Globe,
  Maximize2,
  Minimize2,
  Moon,
  Puzzle,
  RotateCw,
  Smartphone,
  Star,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { BrowserExtensionInfo, CanvasFrameNode } from '../types';
import { MIN_CARD_HEIGHT, MIN_CARD_WIDTH } from '../utils/geometry';
import {
  GeckoBrowserElement,
  PRIVATE_USER_CONTEXT_ID,
  registerGeckoBrowser,
  setFrameActive,
  unregisterGeckoBrowser,
} from '../utils/nativeBridge';
import { getDisplayHost, getFallbackFavicon } from '../utils/url';

interface CanvasFrameProps {
  node: CanvasFrameNode;
  preview?: string;
  zoom: number;
  isSelected: boolean;
  isInLineage: boolean;
  hasSelection: boolean;
  isAudible: boolean;
  isBookmarked: boolean;
  isDarkForced: boolean;
  extensions: BrowserExtensionInfo[];
  enabledExtensionCount: number;
  activeExtPopupId: string | null;
  isExtMenuOpen?: boolean;
  splitSlot?: { index: number; count: number } | null;
  isDomFullscreen?: boolean;
  isPrivate?: boolean;
  isActive?: boolean;
  isHidden?: boolean;
  pageZoomHud?: { pct: number; fading: boolean } | null;
  onResetPageZoom?: (id: string) => void;
  onHoverChange?: (id: string, hovered: boolean) => void;
  onSelect: (id: string) => void;
  onMove: (id: string, x: number, y: number) => void;
  onDragStart?: (id: string) => void;
  onDragPointerMove?: (id: string, clientX: number, clientY: number) => void;
  onDragEnd?: (id: string, clientX: number, clientY: number) => void;
  onFaviconDragStart?: (node: CanvasFrameNode, clientX: number, clientY: number) => void;
  onResize: (id: string, x: number, y: number, width: number, height: number) => void;
  onNavigate: (id: string, rawInput: string) => void;
  onAction: (id: string, action: 'back' | 'forward' | 'reload') => void;
  onToggleExtensionPopup: (
    node: CanvasFrameNode,
    ext: BrowserExtensionInfo,
    anchorRect: DOMRect
  ) => void;
  onToggleExtensionsMenu: (node: CanvasFrameNode, anchorRect: DOMRect) => void;
  onToggleMute: (node: CanvasFrameNode) => void;
  onToggleDark: (node: CanvasFrameNode) => void;
  onBookmarkClick: (node: CanvasFrameNode) => void;
  onSendToPhone: (node: CanvasFrameNode) => void;
  onBranch: (node: CanvasFrameNode) => void;
  onToggleFullscreen: (id: string) => void;
  onZoomFitToggle: (node: CanvasFrameNode) => void;
  onClose: (id: string) => void;
}

type ResizeDir = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw';

export const CanvasFrame: React.FC<CanvasFrameProps> = ({
  node,
  preview,
  zoom,
  isSelected,
  isInLineage,
  hasSelection,
  isAudible,
  isBookmarked,
  isDarkForced,
  extensions,
  enabledExtensionCount,
  activeExtPopupId,
  isExtMenuOpen = false,
  splitSlot,
  isDomFullscreen = false,
  isPrivate = false,
  isActive = true,
  isHidden = false,
  pageZoomHud = null,
  onResetPageZoom,
  onHoverChange,
  onSelect,
  onMove,
  onDragStart,
  onDragPointerMove,
  onDragEnd,
  onFaviconDragStart,
  onResize,
  onNavigate,
  onAction,
  onToggleExtensionPopup,
  onToggleExtensionsMenu,
  onToggleMute,
  onToggleDark,
  onBookmarkClick,
  onSendToPhone,
  onBranch,
  onToggleFullscreen,
  onZoomFitToggle,
  onClose,
}) => {
  const [urlDraft, setUrlDraft] = useState(node.url);
  const [editingUrl, setEditingUrl] = useState(false);
  const surfaceRef = useRef<HTMLDivElement | null>(null);

  const favicon = node.favicon || getFallbackFavicon(node.url);
  const host = getDisplayHost(node.url);
  const isFullscreen = Boolean(splitSlot);
  const isImageFrame = node.kind === 'image';
  const isExtensionFrame = !isImageFrame && /^(chrome-extension|extension):\/\//i.test(node.url);

  useEffect(() => {
    if (isImageFrame) return;
    const container = surfaceRef.current;
    if (!container) return;
    const XUL_NS = 'http://www.mozilla.org/keymaster/gatekeeper/there.is.only.xul';
    const browser = document.createElementNS(XUL_NS, 'browser') as unknown as GeckoBrowserElement;
    browser.setAttribute('class', 'gecko-frame-browser');
    browser.setAttribute('type', 'content');
    browser.setAttribute('remote', 'true');
    browser.setAttribute('maychangeremoteness', 'true');
    browser.setAttribute('allowfullscreen', 'true');
    if (isPrivate) {
      browser.setAttribute('usercontextid', String(PRIVATE_USER_CONTEXT_ID));
      browser.setAttribute('data-flownet-private', 'true');
    }
    browser.setAttribute('flex', '1');
    container.appendChild(browser);
    registerGeckoBrowser(node.id, browser, node.url, node.muted, isActive);
    return () => {
      unregisterGeckoBrowser(node.id, browser);
      browser.remove();
    };
    // Mount once per frame node id
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [node.id, isImageFrame]);

  useEffect(() => {
    if (isImageFrame) return;
    setFrameActive(node.id, isActive);
  }, [node.id, isImageFrame, isActive]);

  useEffect(() => {
    if (!editingUrl) setUrlDraft(node.url);
  }, [node.url, editingUrl]);

  const handleHeaderPointerDown = (e: React.PointerEvent) => {
    if (e.button !== 0 || isFullscreen) return;
    if ((e.target as HTMLElement).closest('button, input, .frame-favicon-draggable')) return;

    e.stopPropagation();
    onSelect(node.id);
    onDragStart?.(node.id);

    const startX = e.clientX;
    const startY = e.clientY;
    const origX = node.x;
    const origY = node.y;

    const onMoveEv = (ev: PointerEvent) => {
      const dx = (ev.clientX - startX) / zoom;
      const dy = (ev.clientY - startY) / zoom;
      onMove(node.id, Math.round(origX + dx), Math.round(origY + dy));
      onDragPointerMove?.(node.id, ev.clientX, ev.clientY);
    };

    const onUpEv = (ev: PointerEvent) => {
      window.removeEventListener('pointermove', onMoveEv);
      window.removeEventListener('pointerup', onUpEv);
      onDragEnd?.(node.id, ev.clientX, ev.clientY);
    };

    window.addEventListener('pointermove', onMoveEv);
    window.addEventListener('pointerup', onUpEv);
  };

  const handleResizePointerDown = (dir: ResizeDir) => (e: React.PointerEvent) => {
    if (e.button !== 0 || isFullscreen) return;
    e.preventDefault();
    e.stopPropagation();
    onSelect(node.id);

    const startX = e.clientX;
    const startY = e.clientY;
    const origX = node.x;
    const origY = node.y;
    const origW = node.width;
    const origH = node.height;
    const aspect = origW / Math.max(1, origH);
    const minW = isImageFrame ? 120 : MIN_CARD_WIDTH;
    const minH = isImageFrame ? 100 : MIN_CARD_HEIGHT;

    const onMoveEv = (ev: PointerEvent) => {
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

    const onUpEv = () => {
      window.removeEventListener('pointermove', onMoveEv);
      window.removeEventListener('pointerup', onUpEv);
    };

    window.addEventListener('pointermove', onMoveEv);
    window.addEventListener('pointerup', onUpEv);
  };

  const handleContextMenu = (e: React.MouseEvent) => {
    // Never preventDefault on <browser> inside .frame-surface, or Gecko won't forward contextmenu to the page!
    if ((e.target as HTMLElement)?.closest?.('.frame-surface')) {
      e.stopPropagation();
      return;
    }
    e.preventDefault();
    e.stopPropagation();
    if (!e.ctrlKey) {
      onSelect(node.id);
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
    const widthExpr = `calc((100vw - ${24 + gap * (count - 1)}px) / ${count})`;
    const leftExpr = `calc(12px + ${splitSlot.index} * ((100vw - ${24 + gap * (count - 1)}px) / ${count} + ${gap}px))`;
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
        isFullscreen ? 'fullscreen' : ''
      } ${isHidden ? 'frame-hidden' : ''} ${isAudible && !node.muted ? 'audible' : ''}`}
      style={frameStyle}
      onPointerDown={(e) => {
        e.stopPropagation();
        onSelect(node.id);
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
      <div className="frame-header" onPointerDown={handleHeaderPointerDown}>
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
          {isPrivate && (
            <span
              className="private-frame-badge"
              title="Private Frame — isolated cookies, no history, no saved logins"
            >
              <EyeOff size={13} />
              <span>Private</span>
            </span>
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

        <div className="frame-drag-spacer" title="Drag to move frame" />

        <div className="frame-ext-group">
          {extensions.map((ext) => (
            <button
              key={ext.id}
              className={`frame-btn frame-ext-btn ${
                activeExtPopupId === ext.id ? 'ext-active' : ''
              }`}
              onClick={(e) => {
                e.stopPropagation();
                onToggleExtensionPopup(node, ext, e.currentTarget.getBoundingClientRect());
              }}
              title={`${ext.name} (this frame)`}
            >
              {ext.iconDataUrl ? (
                <img src={ext.iconDataUrl} alt={ext.name} className="frame-ext-icon" />
              ) : (
                <Puzzle size={14} />
              )}
            </button>
          ))}
          <button
            className={`frame-btn frame-ext-btn frame-ext-menu-btn ${
              isExtMenuOpen ? 'ext-active' : ''
            }`}
            onClick={(e) => {
              e.stopPropagation();
              onToggleExtensionsMenu(node, e.currentTarget.getBoundingClientRect());
            }}
            title={
              enabledExtensionCount > 0
                ? `Extensions for ${host} (${enabledExtensionCount})`
                : `Extensions for ${host}`
            }
          >
            <Puzzle size={14} />
          </button>
        </div>

        <div className="frame-right-btns">
          <button
            className={`frame-btn ${isBookmarked ? 'star-active' : ''}`}
            onClick={() => onBookmarkClick(node)}
            title={isBookmarked ? 'Edit Bookmark' : 'Bookmark Frame'}
          >
            <Star size={16} fill={isBookmarked ? 'currentColor' : 'none'} />
          </button>
          <button
            className={`frame-btn ${
              node.muted ? 'muted-active' : isAudible ? 'audible-active' : ''
            }`}
            onClick={() => onToggleMute(node)}
            title={node.muted ? 'Unmute Frame' : 'Mute Frame'}
          >
            {node.muted ? <VolumeX size={16} /> : <Volume2 size={16} />}
          </button>
          <button
            className={`frame-btn ${isDarkForced ? 'dark-active' : ''}`}
            onClick={() => onToggleDark(node)}
            title="Toggle vector-sharp Dark Mode on this site"
          >
            <Moon size={15} />
          </button>
          <button
            className="frame-btn"
            onClick={() => onSendToPhone(node)}
            title="Send frame to Android phone"
          >
            <Smartphone size={15} />
          </button>
          <button
            className="frame-btn"
            onClick={() => onBranch(node)}
            title="Branch new linked frame"
          >
            <GitBranchPlus size={16} />
          </button>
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
        {preview && (
          <img src={preview} alt="" className="frame-preview-img" draggable={false} />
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
};
