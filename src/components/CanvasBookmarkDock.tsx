import React, { useEffect, useRef, useState } from 'react';
import { Bookmark, Copy, ExternalLink, Globe, Plus, Trash2 } from 'lucide-react';
import { CanvasBookmarkItem, CanvasFrameNode } from '../types';
import { getDisplayHost, getFallbackFavicon } from '../utils/url';

interface CanvasBookmarkDockProps {
  workspaceName: string;
  bookmarks: CanvasBookmarkItem[];
  selectedWebNode: CanvasFrameNode | null;
  draggingFavicon: boolean;
  isDropOver: boolean;
  onOpenBookmark: (bm: CanvasBookmarkItem) => void;
  onBookmarkDragStart?: (bm: CanvasBookmarkItem) => void;
  onBookmarkDragEnd?: () => void;
  onAddBookmarkFromInput: (rawUrl: string, title?: string) => void;
  onPinNode: (node: CanvasFrameNode) => void;
  onRemoveBookmark: (id: string) => void;
}

export const CanvasBookmarkDock: React.FC<CanvasBookmarkDockProps> = ({
  workspaceName,
  bookmarks,
  selectedWebNode,
  draggingFavicon,
  isDropOver,
  onOpenBookmark,
  onBookmarkDragStart,
  onBookmarkDragEnd,
  onAddBookmarkFromInput,
  onPinNode,
  onRemoveBookmark,
}) => {
  const [hovered, setHovered] = useState<{ bm: CanvasBookmarkItem; top: number } | null>(null);
  const [ctxMenu, setCtxMenu] = useState<{ bm: CanvasBookmarkItem; x: number; y: number } | null>(
    null
  );
  const [addOpen, setAddOpen] = useState(false);
  const [addUrl, setAddUrl] = useState('');
  const [addTitle, setAddTitle] = useState('');
  const addInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!ctxMenu) return;
    const dismiss = () => setCtxMenu(null);
    window.addEventListener('pointerdown', dismiss);
    window.addEventListener('keydown', dismiss);
    return () => {
      window.removeEventListener('pointerdown', dismiss);
      window.removeEventListener('keydown', dismiss);
    };
  }, [ctxMenu]);

  useEffect(() => {
    if (!addOpen) return;
    const t = window.setTimeout(() => addInputRef.current?.focus(), 20);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setAddOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.clearTimeout(t);
      window.removeEventListener('keydown', onKey);
    };
  }, [addOpen]);

  const handleAddSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = addUrl.trim();
    if (!trimmed) return;
    onAddBookmarkFromInput(trimmed, addTitle.trim() || undefined);
    setAddUrl('');
    setAddTitle('');
    setAddOpen(false);
  };

  return (
    <>
      <aside
        className={`canvas-bookmarks-dock ${
          draggingFavicon ? 'drop-ready' : ''
        } ${isDropOver ? 'drop-active' : ''}`}
        style={{ position: 'fixed', left: 'auto', right: 16, top: '50%', transform: 'translateY(-50%)' }}
        onPointerDown={(e) => e.stopPropagation()}
        aria-label={`${workspaceName} Bookmark Bar`}
      >
        <div
          className="canvas-bm-header"
          title={`${workspaceName} Bookmarks — drag a frame favicon here to save`}
        >
          <Bookmark size={14} />
        </div>

        <div className="dock-list">
          {bookmarks.map((bm) => {
            const fav = bm.favicon || getFallbackFavicon(bm.url);
            return (
              <button
                key={bm.id}
                className="dock-item"
                draggable
                onDragStart={(e) => {
                  setHovered(null);
                  if (e.dataTransfer) {
                    e.dataTransfer.setData('text/uri-list', bm.url);
                    e.dataTransfer.setData('text/plain', bm.url);
                    e.dataTransfer.effectAllowed = 'copy';
                    const empty = document.createElement('canvas');
                    empty.width = 1;
                    empty.height = 1;
                    e.dataTransfer.setDragImage(empty, 0, 0);
                  }
                  onBookmarkDragStart?.(bm);
                }}
                onDragEnd={() => {
                  onBookmarkDragEnd?.();
                }}
                onClick={() => onOpenBookmark(bm)}
                onMouseEnter={(e) => {
                  const rect = e.currentTarget.getBoundingClientRect();
                  setHovered({ bm, top: rect.top + rect.height / 2 });
                }}
                onMouseLeave={() => setHovered(null)}
                onContextMenu={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  setHovered(null);
                  setAddOpen(false);
                  const menuW = 186;
                  const menuH = 124;
                  const x = Math.max(12, e.clientX - menuW - 8);
                  const y = Math.max(48, Math.min(window.innerHeight - menuH - 12, e.clientY));
                  setCtxMenu({ bm, x, y });
                }}
                title={bm.title || bm.url}
              >
                {fav ? <img src={fav} alt="" /> : <Globe size={17} />}
              </button>
            );
          })}

          {isDropOver && (
            <div className="canvas-bm-drop-slot" aria-hidden="true">
              <Plus size={16} />
            </div>
          )}
        </div>

        <div className="dock-divider" />
        <button
          className={`dock-add ${addOpen ? 'active' : ''}`}
          onClick={() => {
            setHovered(null);
            setCtxMenu(null);
            setAddOpen((v) => !v);
          }}
          title="Add bookmark to this canvas (or drag a frame favicon here)"
        >
          <Plus size={17} />
        </button>
      </aside>

      {hovered && !ctxMenu && !draggingFavicon && !addOpen && (
        <div
          className="canvas-bm-popover"
          style={{
            top: Math.max(52, Math.min(window.innerHeight - 96, hovered.top - 30)),
          }}
        >
          <div className="canvas-bm-popover-icon">
            {hovered.bm.favicon || getFallbackFavicon(hovered.bm.url) ? (
              <img src={hovered.bm.favicon || getFallbackFavicon(hovered.bm.url)} alt="" />
            ) : (
              <Globe size={16} />
            )}
          </div>
          <div className="canvas-bm-popover-meta">
            <div className="dock-preview-title">
              {hovered.bm.title || getDisplayHost(hovered.bm.url)}
            </div>
            <div className="dock-preview-host">{getDisplayHost(hovered.bm.url)}</div>
          </div>
        </div>
      )}

      {addOpen && (
        <>
          <div
            className="ctx-backdrop"
            onPointerDown={(e) => {
              e.stopPropagation();
              setAddOpen(false);
            }}
          />
          <div
            className="canvas-bm-add-popover"
            onPointerDown={(e) => e.stopPropagation()}
          >
            <div className="canvas-bm-add-header">
              <Bookmark size={14} />
              <span>Pin to {workspaceName}</span>
            </div>
            {selectedWebNode && (
              <button
                type="button"
                className="canvas-bm-pin-current"
                onClick={() => {
                  onPinNode(selectedWebNode);
                  setAddOpen(false);
                }}
              >
                <span className="canvas-bm-pin-favicon">
                  {selectedWebNode.favicon || getFallbackFavicon(selectedWebNode.url) ? (
                    <img
                      src={selectedWebNode.favicon || getFallbackFavicon(selectedWebNode.url)}
                      alt=""
                    />
                  ) : (
                    <Globe size={14} />
                  )}
                </span>
                <span className="canvas-bm-pin-label">
                  Pin “{selectedWebNode.title || getDisplayHost(selectedWebNode.url)}”
                </span>
              </button>
            )}
            <form className="canvas-bm-add-form" onSubmit={handleAddSubmit}>
              <input
                ref={addInputRef}
                type="text"
                placeholder="https://example.com"
                value={addUrl}
                onChange={(e) => setAddUrl(e.target.value)}
              />
              <input
                type="text"
                placeholder="Title (optional)"
                value={addTitle}
                onChange={(e) => setAddTitle(e.target.value)}
              />
              <button type="submit" className="canvas-bm-add-submit" disabled={!addUrl.trim()}>
                Save Link
              </button>
            </form>
            <div className="canvas-bm-add-hint">
              Tip: Drag any frame&apos;s address bar favicon directly onto this bar.
            </div>
          </div>
        </>
      )}

      {ctxMenu && (
        <div
          className="dock-context-menu"
          style={{ left: ctxMenu.x, top: ctxMenu.y }}
          onPointerDown={(e) => e.stopPropagation()}
        >
          <button
            className="dock-ctx-item"
            onClick={() => {
              onOpenBookmark(ctxMenu.bm);
              setCtxMenu(null);
            }}
          >
            <ExternalLink size={14} />
            <span>Open in New Frame</span>
          </button>
          <button
            className="dock-ctx-item"
            onClick={() => {
              navigator.clipboard?.writeText(ctxMenu.bm.url).catch(() => {});
              setCtxMenu(null);
            }}
          >
            <Copy size={14} />
            <span>Copy Link</span>
          </button>
          <div className="dock-ctx-divider" />
          <button
            className="dock-ctx-item danger"
            onClick={() => {
              onRemoveBookmark(ctxMenu.bm.id);
              setCtxMenu(null);
            }}
          >
            <Trash2 size={14} />
            <span>Remove Bookmark</span>
          </button>
        </div>
      )}
    </>
  );
};
