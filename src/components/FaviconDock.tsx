import React, { useEffect, useState } from 'react';
import { Globe, Plus, Volume2, VolumeX, X } from 'lucide-react';
import { CanvasFrameNode } from '../types';
import { getDisplayHost, getFallbackFavicon } from '../utils/url';

interface FaviconDockProps {
  nodes: CanvasFrameNode[];
  thumbnails: Record<string, string>;
  selectedNodeId: string | null;
  audibleMap: Record<string, boolean>;
  onFocusNode: (node: CanvasFrameNode) => void;
  onHoverNode?: (id: string) => void;
  onToggleMute: (node: CanvasFrameNode) => void;
  onCloseNode: (id: string) => void;
  onNewFrame: () => void;
  newFrameHotkey?: string;
}

export const FaviconDock: React.FC<FaviconDockProps> = ({
  nodes,
  thumbnails,
  selectedNodeId,
  audibleMap,
  onFocusNode,
  onHoverNode,
  onToggleMute,
  onCloseNode,
  onNewFrame,
  newFrameHotkey = 'Ctrl+Shift+Space',
}) => {
  const [hovered, setHovered] = useState<{ node: CanvasFrameNode; top: number } | null>(null);
  const [ctxMenu, setCtxMenu] = useState<{ node: CanvasFrameNode; x: number; y: number } | null>(
    null
  );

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

  return (
    <>
      <aside className="favicon-dock" onPointerDown={(e) => e.stopPropagation()}>
        <div className="dock-list">
          {nodes.map((node) => {
            const fav = node.favicon || getFallbackFavicon(node.url);
            const isMuted = Boolean(node.muted);
            const isAudible = Boolean(audibleMap[node.id]) && !isMuted;

            return (
              <button
                key={node.id}
                className={`dock-item ${selectedNodeId === node.id ? 'active' : ''} ${
                  isAudible ? 'dock-audible-pulse' : ''
                }`}
                onClick={() => onFocusNode(node)}
                onMouseEnter={(e) => {
                  const rect = e.currentTarget.getBoundingClientRect();
                  setHovered({ node, top: rect.top + rect.height / 2 });
                  onHoverNode?.(node.id);
                }}
                onMouseLeave={() => setHovered(null)}
                onContextMenu={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  setHovered(null);
                  setCtxMenu({ node, x: e.clientX + 8, y: e.clientY });
                }}
                title={node.title || node.url}
              >
                {fav ? <img src={fav} alt="" /> : <Globe size={17} />}
                {isMuted && (
                  <span className="dock-muted-badge" title="Frame muted">
                    <VolumeX size={10} />
                  </span>
                )}
              </button>
            );
          })}
        </div>

        <div className="dock-divider" />
        <button className="dock-add" onClick={onNewFrame} title={`New Frame (${newFrameHotkey})`}>
          <Plus size={17} />
        </button>
      </aside>

      {hovered && !ctxMenu && (
        <div
          className="dock-preview-popover"
          style={{
            top: Math.max(20, Math.min(window.innerHeight - 236, hovered.top - 100)),
          }}
        >
          <div className="dock-preview-thumb">
            {thumbnails[hovered.node.id] ? (
              <img src={thumbnails[hovered.node.id]} alt="" />
            ) : (
              <div className="dock-preview-empty">
                <Globe size={24} />
                <span>Loading preview...</span>
              </div>
            )}
          </div>
          <div className="dock-preview-meta">
            <div className="dock-preview-title">{hovered.node.title || hovered.node.url}</div>
            <div className="dock-preview-host">{getDisplayHost(hovered.node.url)}</div>
          </div>
        </div>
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
              onToggleMute(ctxMenu.node);
              setCtxMenu(null);
            }}
          >
            {ctxMenu.node.muted ? <Volume2 size={14} /> : <VolumeX size={14} />}
            <span>{ctxMenu.node.muted ? 'Unmute Frame' : 'Mute Frame'}</span>
          </button>
          <div className="dock-ctx-divider" />
          <button
            className="dock-ctx-item danger"
            onClick={() => {
              onCloseNode(ctxMenu.node.id);
              setCtxMenu(null);
            }}
          >
            <X size={14} />
            <span>Close Frame</span>
          </button>
        </div>
      )}
    </>
  );
};
