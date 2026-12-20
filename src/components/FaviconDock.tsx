import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Globe, Plus, Volume2, VolumeX, X } from 'lucide-react';
import { CanvasFrameNode, ProvenanceEdge } from '../types';
import { getDisplayHost, getFallbackFavicon } from '../utils/url';

interface FaviconDockProps {
  nodes: CanvasFrameNode[];
  edges?: ProvenanceEdge[];
  thumbnails: Record<string, string>;
  selectedNodeId: string | null;
  selectedNodeIds?: string[];
  audibleMap: Record<string, boolean>;
  onFocusNode: (node: CanvasFrameNode) => void;
  onHoverNode?: (id: string) => void;
  onHoverEnd?: () => void;
  onToggleMute: (node: CanvasFrameNode) => void;
  onCloseNode: (id: string) => void;
  onNewFrame: () => void;
  newFrameHotkey?: string;
}

export const FaviconDock: React.FC<FaviconDockProps> = ({
  nodes,
  edges = [],
  thumbnails,
  selectedNodeId,
  selectedNodeIds = [],
  audibleMap,
  onFocusNode,
  onHoverNode,
  onHoverEnd,
  onToggleMute,
  onCloseNode,
  onNewFrame,
  newFrameHotkey = 'Ctrl+Shift+Space',
}) => {
  const [hovered, setHovered] = useState<{ node: CanvasFrameNode; top: number } | null>(null);
  const [previewVisible, setPreviewVisible] = useState(false);
  const exitTimerRef = useRef<number | null>(null);
  const enterRafRef = useRef<number | null>(null);
  const [ctxMenu, setCtxMenu] = useState<{ node: CanvasFrameNode; x: number; y: number } | null>(
    null
  );

  useEffect(() => {
    return () => {
      if (exitTimerRef.current !== null) window.clearTimeout(exitTimerRef.current);
      if (enterRafRef.current !== null) window.cancelAnimationFrame(enterRafRef.current);
    };
  }, []);

  const showPreview = (node: CanvasFrameNode, top: number) => {
    if (exitTimerRef.current !== null) {
      window.clearTimeout(exitTimerRef.current);
      exitTimerRef.current = null;
    }
    const wasHidden = !hovered;
    setHovered({ node, top });
    if (wasHidden) {
      if (enterRafRef.current !== null) window.cancelAnimationFrame(enterRafRef.current);
      enterRafRef.current = window.requestAnimationFrame(() => {
        enterRafRef.current = null;
        setPreviewVisible(true);
      });
    } else {
      setPreviewVisible(true);
    }
  };

  const hidePreview = () => {
    if (enterRafRef.current !== null) {
      window.cancelAnimationFrame(enterRafRef.current);
      enterRafRef.current = null;
    }
    setPreviewVisible(false);
    if (exitTimerRef.current !== null) window.clearTimeout(exitTimerRef.current);
    exitTimerRef.current = window.setTimeout(() => {
      exitTimerRef.current = null;
      setHovered(null);
    }, 170);
  };

  // Group nodes into connected trees, ordered root-at-top and descending by branch depth (BFS).
  const treeGroups = useMemo<CanvasFrameNode[][]>(() => {
    if (nodes.length === 0) return [];
    const nodeById = new Map(nodes.map((n) => [n.id, n]));
    const indexById = new Map(nodes.map((n, i) => [n.id, i]));
    const childrenMap = new Map<string, Set<string>>();
    const parentsMap = new Map<string, Set<string>>();
    const undirected = new Map<string, Set<string>>();

    const addLink = (srcId: string, tgtId: string) => {
      if (srcId === tgtId) return;
      if (!nodeById.has(srcId) || !nodeById.has(tgtId)) return;
      if (!childrenMap.has(srcId)) childrenMap.set(srcId, new Set());
      childrenMap.get(srcId)!.add(tgtId);
      if (!parentsMap.has(tgtId)) parentsMap.set(tgtId, new Set());
      parentsMap.get(tgtId)!.add(srcId);
      if (!undirected.has(srcId)) undirected.set(srcId, new Set());
      undirected.get(srcId)!.add(tgtId);
      if (!undirected.has(tgtId)) undirected.set(tgtId, new Set());
      undirected.get(tgtId)!.add(srcId);
    };

    for (const e of edges) {
      addLink(e.sourceId, e.targetId);
    }
    for (const n of nodes) {
      if (n.parentId) addLink(n.parentId, n.id);
    }

    const byOrder = (a: CanvasFrameNode, b: CanvasFrameNode) => {
      const ca = a.createdAt || 0;
      const cb = b.createdAt || 0;
      if (ca !== cb) return ca - cb;
      return (indexById.get(a.id) ?? 0) - (indexById.get(b.id) ?? 0);
    };

    const visited = new Set<string>();
    const groups: CanvasFrameNode[][] = [];

    for (const n of nodes) {
      if (visited.has(n.id)) continue;
      // Collect connected component
      const comp: CanvasFrameNode[] = [];
      const stack = [n.id];
      visited.add(n.id);
      while (stack.length > 0) {
        const curId = stack.pop()!;
        const curNode = nodeById.get(curId);
        if (curNode) comp.push(curNode);
        const adj = undirected.get(curId);
        if (adj) {
          for (const nextId of adj) {
            if (!visited.has(nextId)) {
              visited.add(nextId);
              stack.push(nextId);
            }
          }
        }
      }

      // Find roots inside this component (nodes with no parent inside the component)
      const compIds = new Set(comp.map((c) => c.id));
      const roots = comp
        .filter((c) => {
          const ps = parentsMap.get(c.id);
          if (!ps) return true;
          for (const p of ps) {
            if (compIds.has(p)) return false;
          }
          return true;
        })
        .sort(byOrder);
      const startNodes = roots.length > 0 ? roots : [...comp].sort(byOrder).slice(0, 1);

      // BFS from root(s) so depth increases downward
      const ordered: CanvasFrameNode[] = [];
      const seen = new Set<string>();
      const queue: CanvasFrameNode[] = [];
      for (const r of startNodes) {
        seen.add(r.id);
        queue.push(r);
      }
      while (queue.length > 0) {
        const cur = queue.shift()!;
        ordered.push(cur);
        const childSet = childrenMap.get(cur.id);
        if (childSet) {
          const childNodes = Array.from(childSet)
            .map((cid) => nodeById.get(cid))
            .filter((cn): cn is CanvasFrameNode => Boolean(cn) && !seen.has(cn!.id))
            .sort(byOrder);
          for (const cn of childNodes) {
            seen.add(cn.id);
            queue.push(cn);
          }
        }
      }
      // Safety fallback in case of cycles
      for (const c of comp.sort(byOrder)) {
        if (!seen.has(c.id)) {
          seen.add(c.id);
          ordered.push(c);
        }
      }
      groups.push(ordered);
    }

    groups.sort((ga, gb) => byOrder(ga[0], gb[0]));
    return groups;
  }, [nodes, edges]);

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
          {treeGroups.map((group, gIdx) => (
            <React.Fragment key={group[0]?.id ?? gIdx}>
              {gIdx > 0 && <div className="dock-tree-divider" aria-hidden="true" />}
              {group.map((node) => {
                const fav = node.favicon || getFallbackFavicon(node.url);
                const isMuted = Boolean(node.muted);
                const isAudible = Boolean(audibleMap[node.id]) && !isMuted;

                return (
                  <button
                    key={node.id}
                    className={`dock-item ${
                      selectedNodeId === node.id || selectedNodeIds.includes(node.id)
                        ? 'active'
                        : ''
                    } ${
                      isAudible ? 'dock-audible-pulse' : ''
                    }`}
                    onClick={() => onFocusNode(node)}
                    onMouseEnter={(e) => {
                      const rect = e.currentTarget.getBoundingClientRect();
                      showPreview(node, rect.top + rect.height / 2);
                      onHoverNode?.(node.id);
                    }}
                    onMouseLeave={() => {
                      hidePreview();
                      onHoverEnd?.();
                    }}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      hidePreview();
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
            </React.Fragment>
          ))}
        </div>

        <div className="dock-divider" />
        <button className="dock-add" onClick={onNewFrame} title={`New Frame (${newFrameHotkey})`}>
          <Plus size={17} />
        </button>
      </aside>

      {hovered && !ctxMenu && (() => {
        const clampedTop = Math.max(
          20,
          Math.min(window.innerHeight - 236, hovered.top - 100)
        );
        const originY = Math.max(12, Math.min(204, hovered.top - clampedTop));
        return (
          <div
            className={`dock-preview-popover ${previewVisible ? 'is-open' : ''}`}
            style={{
              transformOrigin: `0px ${originY}px`,
              transform: `translate3d(0, ${clampedTop}px, 0) scale(${
                previewVisible ? 1 : 0.14
              })`,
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
        );
      })()}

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
