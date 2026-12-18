import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Columns2,
  GalleryHorizontalEnd,
  Globe,
  LayoutGrid,
  VolumeX,
} from 'lucide-react';
import { CanvasFrameNode } from '../types';
import { getDisplayHost, getFallbackFavicon } from '../utils/url';

interface FocusCarouselProps {
  isOpen: boolean;
  defaultViewMode?: 'carousel' | 'grid';
  nodes: CanvasFrameNode[];
  focusedNodeIds: string[];
  thumbnails: Record<string, string>;
  onSelectNode: (nodeId: string) => void;
  onSplitInsertNode: (nodeId: string, insertIndex: number) => void;
  onClose: () => void;
}

interface DragSplitState {
  nodeId: string;
  x: number;
  y: number;
  hoverSlot: number | null;
}

const CARD_GAP = 22;
const DEAD_ZONE_HALF = 0.16;

function computeDropSlot(clientX: number, splitCount: number): number | null {
  const ratio = clientX / Math.max(1, window.innerWidth);
  const k = Math.max(1, splitCount);

  if (k === 1) {
    if (ratio <= 0.28) return 0;
    if (ratio >= 0.72) return 1;
    return null;
  }

  if (ratio <= 0.18) return 0;
  if (ratio >= 0.82) return k;

  const seamHalfWidth = Math.min(0.14, 0.36 / k);
  let bestSlot: number | null = null;
  let bestDist = Infinity;

  for (let s = 1; s < k; s++) {
    const seamRatio = s / k;
    const dist = Math.abs(ratio - seamRatio);
    if (dist <= seamHalfWidth && dist < bestDist) {
      bestDist = dist;
      bestSlot = s;
    }
  }
  return bestSlot;
}

function getSlotLabel(slot: number, k: number): string {
  if (slot === 0) return 'Split Left';
  if (slot === k) return 'Split Right';
  if (k === 2 && slot === 1) return 'Split Middle';
  return `Insert Split ${slot + 1}`;
}

export const FocusCarousel: React.FC<FocusCarouselProps> = ({
  isOpen,
  defaultViewMode = 'carousel',
  nodes,
  focusedNodeIds,
  thumbnails,
  onSelectNode,
  onSplitInsertNode,
  onClose,
}) => {
  const primaryFocusedId = focusedNodeIds[0] || null;
  const currentIdx = Math.max(
    0,
    nodes.findIndex((n) => n.id === primaryFocusedId)
  );

  const [viewMode, setViewMode] = useState<'carousel' | 'grid'>(defaultViewMode);
  const [activeIndex, setActiveIndex] = useState<number>(currentIdx);
  const [hoveredCard, setHoveredCard] = useState<{
    nodeId: string;
    previewSide: 'left' | 'right';
  } | null>(null);
  const [isSmoothSnap, setIsSmoothSnap] = useState<boolean>(false);
  const [dragState, setDragState] = useState<DragSplitState | null>(null);

  const overlayRef = useRef<HTMLDivElement | null>(null);
  const trackRef = useRef<HTMLDivElement | null>(null);
  const gridRef = useRef<HTMLDivElement | null>(null);
  const gridCardRefs = useRef<Array<HTMLDivElement | null>>([]);
  const mouseXRatioRef = useRef<number>(0.5);
  const trackCenterRef = useRef<number>(0);
  const targetCenterRef = useRef<number | null>(null);
  const velocityRef = useRef<number>(0);
  const activeIndexRef = useRef<number>(currentIdx);
  activeIndexRef.current = activeIndex;
  const isDraggingRef = useRef<boolean>(false);
  isDraggingRef.current = Boolean(dragState);
  const wasOpenRef = useRef<boolean>(false);

  const baseHeight = Math.min(410, Math.max(250, Math.round(window.innerHeight * 0.45)));

  const layout = useMemo(() => {
    const items: Array<{ width: number; height: number; centerX: number }> = [];
    let cursor = 0;
    for (const node of nodes) {
      const aspect = Math.max(0.55, Math.min(1.9, node.width / Math.max(1, node.height)));
      const height = baseHeight;
      const width = Math.round(height * aspect);
      const centerX = cursor + width / 2;
      items.push({ width, height, centerX });
      cursor += width + CARD_GAP;
    }
    const minCenter = items.length > 0 ? items[0].centerX : 0;
    const maxCenter = items.length > 0 ? items[items.length - 1].centerX : 0;
    return { items, minCenter, maxCenter };
  }, [nodes, baseHeight]);

  const layoutRef = useRef(layout);
  layoutRef.current = layout;

  const applyTrackTransform = (centerX: number) => {
    trackCenterRef.current = centerX;
    if (trackRef.current) {
      trackRef.current.style.transform = `translate3d(${Math.round(window.innerWidth / 2 - centerX)}px, 0, 0)`;
    }
  };

  // Only reset scroll position when the carousel actually opens (not on every prop/thumbnail update!)
  useEffect(() => {
    if (isOpen && !wasOpenRef.current && layout.items.length > 0) {
      const initCenter = layout.items[currentIdx]?.centerX ?? layout.minCenter;
      setViewMode(defaultViewMode);
      setActiveIndex(currentIdx);
      setIsSmoothSnap(false);
      mouseXRatioRef.current = 0.5;
      velocityRef.current = 0;
      targetCenterRef.current = null;
      setDragState(null);
      setHoveredCard(null);
      applyTrackTransform(initCenter);
      window.focus();
      window.requestAnimationFrame(() => {
        overlayRef.current?.focus({ preventScroll: true });
      });
    }
    wasOpenRef.current = isOpen;
  }, [isOpen, currentIdx, layout, defaultViewMode]);

  // Keyboard arrow navigation + Enter to open in both Carousel and Grid switcher modes
  useEffect(() => {
    if (!isOpen || nodes.length === 0) return;

    const getGridCols = () => {
      const grid = gridRef.current;
      if (!grid) return 1;
      const cards = Array.from(grid.children) as HTMLElement[];
      if (cards.length < 2) return 1;
      const firstTop = cards[0].offsetTop;
      let cols = 0;
      for (const c of cards) {
        if (Math.abs(c.offsetTop - firstTop) < 8) cols++;
        else break;
      }
      return Math.max(1, cols);
    };

    const moveSelection = (nextIndex: number) => {
      const clamped = ((nextIndex % nodes.length) + nodes.length) % nodes.length;
      setActiveIndex(clamped);
      if (viewMode === 'carousel') {
        setIsSmoothSnap(false);
        velocityRef.current = 0;
        targetCenterRef.current = layoutRef.current.items[clamped]?.centerX ?? 0;
        setHoveredCard({ nodeId: nodes[clamped].id, previewSide: 'right' });
      } else {
        const el = gridCardRefs.current[clamped];
        el?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
        const rect = el?.getBoundingClientRect();
        const centerX = rect ? rect.left + rect.width / 2 : window.innerWidth * 0.25;
        setHoveredCard({
          nodeId: nodes[clamped].id,
          previewSide: centerX < window.innerWidth * 0.5 ? 'right' : 'left',
        });
      }
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Tab' && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        e.stopPropagation();
        setHoveredCard(null);
        setViewMode((prev) => (prev === 'carousel' ? 'grid' : 'carousel'));
        return;
      }
      if (e.key === 'ArrowRight') {
        e.preventDefault();
        e.stopPropagation();
        moveSelection(activeIndexRef.current + 1);
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        e.stopPropagation();
        moveSelection(activeIndexRef.current - 1);
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        e.stopPropagation();
        if (viewMode === 'grid') {
          const cols = getGridCols();
          const cur = activeIndexRef.current;
          moveSelection(cur + cols < nodes.length ? cur + cols : cur % cols);
        } else {
          moveSelection(activeIndexRef.current + 1);
        }
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        e.stopPropagation();
        if (viewMode === 'grid') {
          const cols = getGridCols();
          const cur = activeIndexRef.current;
          if (cur - cols >= 0) {
            moveSelection(cur - cols);
          } else {
            const col = cur % cols;
            let lastInCol = col;
            while (lastInCol + cols < nodes.length) lastInCol += cols;
            moveSelection(lastInCol);
          }
        } else {
          moveSelection(activeIndexRef.current - 1);
        }
      } else if (e.key === 'Enter') {
        e.preventDefault();
        e.stopPropagation();
        const target = nodes[activeIndexRef.current];
        if (target) onSelectNode(target.id);
      }
    };

    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [isOpen, viewMode, nodes, onSelectNode]);

  // Keep DOM transform synced when switching back from grid to carousel
  useEffect(() => {
    if (isOpen && viewMode === 'carousel') {
      applyTrackTransform(trackCenterRef.current);
    }
  }, [isOpen, viewMode]);

  useEffect(() => {
    if (!isOpen || viewMode !== 'carousel') return;
    let rafId = 0;
    let lastTs = performance.now();
    const maxOffset = 0.5 - DEAD_ZONE_HALF;

    const tick = (now: number) => {
      const dt = Math.min(0.05, Math.max(0.001, (now - lastTs) / 1000));
      lastTs = now;
      const curLayout = layoutRef.current;

      if (!isDraggingRef.current && curLayout.items.length > 1) {
        const delta = mouseXRatioRef.current - 0.5;
        const absDelta = Math.abs(delta);
        let desiredVel = 0;
        if (absDelta > DEAD_ZONE_HALF) {
          const t = Math.min(1, (absDelta - DEAD_ZONE_HALF) / maxOffset);
          const sign = delta < 0 ? -1 : 1;
          desiredVel = sign * (t * 220 + t * t * 1280);
          targetCenterRef.current = null;
        }

        // Smooth velocity damping (zero jitter, gentle ease-in/ease-out)
        const smooth = 1 - Math.exp(-dt * 12);
        velocityRef.current += (desiredVel - velocityRef.current) * smooth;

        let nextX = trackCenterRef.current;
        if (targetCenterRef.current !== null) {
          const diff = targetCenterRef.current - nextX;
          if (Math.abs(diff) < 0.5) {
            nextX = targetCenterRef.current;
            targetCenterRef.current = null;
          } else {
            nextX += diff * (1 - Math.exp(-dt * 14));
          }
        } else if (Math.abs(velocityRef.current) > 1.5) {
          nextX = Math.max(
            curLayout.minCenter,
            Math.min(curLayout.maxCenter, nextX + velocityRef.current * dt)
          );
          if (nextX <= curLayout.minCenter || nextX >= curLayout.maxCenter) {
            velocityRef.current = 0;
          }
        }

        if (Math.abs(nextX - trackCenterRef.current) > 0.05) {
          applyTrackTransform(nextX);
          let nearest = 0;
          let bestDist = Infinity;
          for (let i = 0; i < curLayout.items.length; i++) {
            const d = Math.abs(curLayout.items[i].centerX - nextX);
            if (d < bestDist) {
              bestDist = d;
              nearest = i;
            }
          }
          if (nearest !== activeIndexRef.current) {
            setActiveIndex(nearest);
          }
        }
      }
      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [isOpen, viewMode]);

  if (!isOpen || nodes.length === 0) return null;

  const splitCount = Math.max(1, focusedNodeIds.length);
  const focusedSet = new Set(focusedNodeIds);

  const startCardPointerDown = (nodeId: string) => (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();

    const startX = e.clientX;
    const startY = e.clientY;
    let activated = false;
    let lastHoverSlot: number | null = null;

    const onMove = (ev: PointerEvent) => {
      if (!activated && Math.hypot(ev.clientX - startX, ev.clientY - startY) > 8) {
        activated = true;
        setHoveredCard(null);
      }
      if (activated) {
        const slot = computeDropSlot(ev.clientX, splitCount);
        lastHoverSlot = slot;
        setDragState({ nodeId, x: ev.clientX, y: ev.clientY, hoverSlot: slot });
      }
    };

    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      setDragState(null);
      if (!activated) {
        onSelectNode(nodeId);
      } else if (lastHoverSlot !== null) {
        onSplitInsertNode(nodeId, lastHoverSlot);
      }
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const snapToIndex = (index: number) => {
    const clamped = ((index % nodes.length) + nodes.length) % nodes.length;
    setActiveIndex(clamped);
    setIsSmoothSnap(false);
    velocityRef.current = 0;
    targetCenterRef.current = layout.items[clamped]?.centerX ?? 0;
  };

  const draggedNode = dragState ? nodes.find((n) => n.id === dragState.nodeId) : null;
  const hoveredNode =
    !dragState && hoveredCard ? nodes.find((n) => n.id === hoveredCard.nodeId) || null : null;
  const backdropThumb =
    (hoveredNode && thumbnails[hoveredNode.id]) ||
    (primaryFocusedId && thumbnails[primaryFocusedId]) ||
    (nodes[activeIndex] && thumbnails[nodes[activeIndex].id]) ||
    null;

  return (
    <div
      ref={overlayRef}
      tabIndex={-1}
      className={`focus-carousel-overlay ${dragState ? 'is-dragging' : ''}`}
      onMouseMove={(e) => {
        mouseXRatioRef.current = e.clientX / Math.max(1, window.innerWidth);
      }}
      onMouseLeave={() => {
        mouseXRatioRef.current = 0.5;
      }}
      onWheel={(e) => {
        if (viewMode !== 'carousel' || layout.items.length <= 1) return;
        e.preventDefault();
        const raw = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
        const scaled = e.deltaMode === 1 ? raw * 28 : raw;
        const curTarget = targetCenterRef.current ?? trackCenterRef.current;
        targetCenterRef.current = Math.max(
          layout.minCenter,
          Math.min(layout.maxCenter, curTarget + scaled * 2.2)
        );
        velocityRef.current = 0;
      }}
      onPointerDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      {/* Blurred live preview of the current page behind the floating carousel/grid */}
      {backdropThumb && (
        <img src={backdropThumb} alt="" className="carousel-bg-blur" aria-hidden="true" />
      )}
      <div className="carousel-bg-scrim" aria-hidden="true" />

      {/* Split-screen drop zone indicators while dragging a card */}
      {dragState && (
        <div className="split-drop-zones">
          {Array.from({ length: splitCount + 1 }, (_, slot) => {
            const isHover = dragState.hoverSlot === slot;
            return (
              <div
                key={slot}
                className={`split-drop-zone ${isHover ? 'active' : ''}`}
              >
                <Columns2 size={20} />
                <span>{getSlotLabel(slot, splitCount)}</span>
              </div>
            );
          })}
        </div>
      )}

      {viewMode === 'carousel' ? (
        <div className="carousel-stage">
          <div
            ref={trackRef}
            className={`carousel-track ${isSmoothSnap ? 'smooth' : ''} ${
              hoveredNode ? 'has-hover' : ''
            }`}
            style={{
              transform: `translate3d(${Math.round(window.innerWidth / 2 - trackCenterRef.current)}px, 0, 0)`,
            }}
          >
            {nodes.map((node, i) => {
              const item = layout.items[i];
              const fav = node.favicon || getFallbackFavicon(node.url);
              const thumb = thumbnails[node.id];
              const isFocused = focusedSet.has(node.id);
              const isActive = i === activeIndex;
              const isHovered = hoveredNode?.id === node.id;
              return (
                <div
                  key={node.id}
                  className={`carousel-card ${isActive ? 'active' : ''} ${
                    isFocused ? 'focused' : ''
                  } ${isHovered ? 'hovered' : ''}`}
                  style={{ width: item.width, height: item.height }}
                  onPointerDown={startCardPointerDown(node.id)}
                  onMouseEnter={() =>
                    setHoveredCard({ nodeId: node.id, previewSide: 'right' })
                  }
                  onMouseLeave={() =>
                    setHoveredCard((prev) => (prev?.nodeId === node.id ? null : prev))
                  }
                >
                  {thumb ? (
                    <img
                      src={thumb}
                      alt=""
                      className="carousel-card-thumb"
                      draggable={false}
                    />
                  ) : (
                    <div className="carousel-card-fallback">
                      <div className="carousel-card-icon">
                        {fav ? <img src={fav} alt="" /> : <Globe size={32} />}
                      </div>
                    </div>
                  )}
                  <div className="carousel-card-index">
                    {String(i + 1).padStart(2, '0')}
                    {node.muted && <VolumeX size={13} />}
                  </div>
                  <div className="carousel-card-caption">
                    <div className="carousel-caption-fav">
                      {fav ? <img src={fav} alt="" /> : <Globe size={14} />}
                    </div>
                    <div className="carousel-caption-text">
                      <div className="carousel-card-title">
                        {node.title || getDisplayHost(node.url)}
                      </div>
                      <div className="carousel-card-host">{getDisplayHost(node.url)}</div>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      ) : (
        <div ref={gridRef} className="carousel-grid-stage">
          {nodes.map((node, i) => {
            const fav = node.favicon || getFallbackFavicon(node.url);
            const thumb = thumbnails[node.id];
            const isFocused = focusedSet.has(node.id);
            const isActive = i === activeIndex;
            const isHovered = hoveredNode?.id === node.id;
            return (
              <div
                key={node.id}
                ref={(el) => {
                  gridCardRefs.current[i] = el;
                }}
                className={`grid-switcher-card ${isFocused ? 'focused' : ''} ${
                  isActive ? 'active' : ''
                } ${isHovered ? 'hovered' : ''}`}
                onPointerDown={startCardPointerDown(node.id)}
                onMouseEnter={(e) => {
                  setActiveIndex(i);
                  const rect = e.currentTarget.getBoundingClientRect();
                  const centerX = rect.left + rect.width / 2;
                  const previewSide = centerX < window.innerWidth * 0.5 ? 'right' : 'left';
                  setHoveredCard({ nodeId: node.id, previewSide });
                }}
                onMouseLeave={() =>
                  setHoveredCard((prev) => (prev?.nodeId === node.id ? null : prev))
                }
              >
                {thumb ? (
                  <img
                    src={thumb}
                    alt=""
                    className="carousel-card-thumb"
                    draggable={false}
                  />
                ) : (
                  <div className="carousel-card-fallback">
                    <div className="carousel-card-icon">
                      {fav ? <img src={fav} alt="" /> : <Globe size={26} />}
                    </div>
                  </div>
                )}
                <div className="carousel-card-index">
                  {String(i + 1).padStart(2, '0')}
                  {node.muted && <VolumeX size={12} />}
                </div>
                <div className="carousel-card-caption">
                  <div className="carousel-caption-fav">
                    {fav ? <img src={fav} alt="" /> : <Globe size={13} />}
                  </div>
                  <div className="carousel-caption-text">
                    <div className="carousel-card-title">
                      {node.title || getDisplayHost(node.url)}
                    </div>
                    <div className="carousel-card-host">{getDisplayHost(node.url)}</div>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {viewMode === 'grid' && hoveredNode && hoveredCard && (
        <div
          className={`grid-hover-preview-popover side-${hoveredCard.previewSide}`}
          aria-hidden="true"
        >
          <div className="grid-hover-preview-surface">
            {thumbnails[hoveredNode.id] ? (
              <img
                src={thumbnails[hoveredNode.id]}
                alt=""
                className="grid-hover-preview-img"
                draggable={false}
              />
            ) : (
              <div className="carousel-card-fallback">
                <div className="carousel-card-icon">
                  {hoveredNode.favicon || getFallbackFavicon(hoveredNode.url) ? (
                    <img
                      src={hoveredNode.favicon || getFallbackFavicon(hoveredNode.url) || ''}
                      alt=""
                    />
                  ) : (
                    <Globe size={38} />
                  )}
                </div>
              </div>
            )}
          </div>
          <div className="grid-hover-preview-caption">
            <div className="carousel-caption-fav">
              {hoveredNode.favicon || getFallbackFavicon(hoveredNode.url) ? (
                <img
                  src={hoveredNode.favicon || getFallbackFavicon(hoveredNode.url) || ''}
                  alt=""
                />
              ) : (
                <Globe size={15} />
              )}
            </div>
            <div className="carousel-caption-text">
              <div className="carousel-card-title">
                {hoveredNode.title || getDisplayHost(hoveredNode.url)}
              </div>
              <div className="carousel-card-host">{getDisplayHost(hoveredNode.url)}</div>
            </div>
          </div>
        </div>
      )}

      {dragState && draggedNode && (
        <div
          className="carousel-drag-ghost"
          style={{ left: dragState.x, top: dragState.y }}
        >
          <div className="carousel-drag-ghost-surface">
            {thumbnails[draggedNode.id] ? (
              <img
                src={thumbnails[draggedNode.id]}
                alt=""
                className="carousel-drag-ghost-img"
                draggable={false}
              />
            ) : (
              <div className="carousel-card-fallback">
                <div className="carousel-card-icon">
                  {draggedNode.favicon || getFallbackFavicon(draggedNode.url) ? (
                    <img
                      src={draggedNode.favicon || getFallbackFavicon(draggedNode.url) || ''}
                      alt=""
                    />
                  ) : (
                    <Globe size={24} />
                  )}
                </div>
              </div>
            )}
          </div>
          <div className="carousel-drag-ghost-caption">
            <div className="carousel-caption-fav">
              {draggedNode.favicon || getFallbackFavicon(draggedNode.url) ? (
                <img
                  src={draggedNode.favicon || getFallbackFavicon(draggedNode.url) || ''}
                  alt=""
                />
              ) : (
                <Globe size={13} />
              )}
            </div>
            <span className="carousel-drag-ghost-title">
              {draggedNode.title || getDisplayHost(draggedNode.url)}
            </span>
          </div>
        </div>
      )}

      <div className="carousel-footer" onPointerDown={(e) => e.stopPropagation()}>
        {viewMode === 'carousel' && nodes.length > 1 && (
          <div className="carousel-nav-dots">
            <button onClick={() => snapToIndex(activeIndex - 1)}>
              <ChevronLeft size={16} />
            </button>
            {nodes.map((n, idx) => (
              <button
                key={n.id}
                className={`c-dot ${idx === activeIndex ? 'active' : ''}`}
                onClick={() => snapToIndex(idx)}
              />
            ))}
            <button onClick={() => snapToIndex(activeIndex + 1)}>
              <ChevronRight size={16} />
            </button>
          </div>
        )}

        <div className="carousel-mode-toggle" title="Press Tab to toggle Carousel / Grid">
          <button
            tabIndex={-1}
            className={viewMode === 'carousel' ? 'active' : ''}
            onClick={() => setViewMode('carousel')}
          >
            <GalleryHorizontalEnd size={14} />
            <span>Carousel</span>
          </button>
          <button
            tabIndex={-1}
            className={viewMode === 'grid' ? 'active' : ''}
            onClick={() => setViewMode('grid')}
          >
            <LayoutGrid size={14} />
            <span>Grid</span>
          </button>
          <kbd className="mini-kbd" style={{ marginLeft: 4, marginRight: 4, alignSelf: 'center' }}>
            Tab
          </kbd>
        </div>
      </div>
    </div>
  );
};
