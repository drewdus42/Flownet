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

  const [viewMode, setViewMode] = useState<'carousel' | 'grid'>('carousel');
  const [activeIndex, setActiveIndex] = useState<number>(currentIdx);
  const [isSmoothSnap, setIsSmoothSnap] = useState<boolean>(false);
  const [dragState, setDragState] = useState<DragSplitState | null>(null);

  const trackRef = useRef<HTMLDivElement | null>(null);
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
      setActiveIndex(currentIdx);
      setIsSmoothSnap(false);
      mouseXRatioRef.current = 0.5;
      velocityRef.current = 0;
      targetCenterRef.current = null;
      setDragState(null);
      applyTrackTransform(initCenter);
    }
    wasOpenRef.current = isOpen;
  }, [isOpen, currentIdx, layout]);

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
  const backdropThumb =
    (primaryFocusedId && thumbnails[primaryFocusedId]) ||
    (nodes[activeIndex] && thumbnails[nodes[activeIndex].id]) ||
    null;

  return (
    <div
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
            className={`carousel-track ${isSmoothSnap ? 'smooth' : ''}`}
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
              return (
                <div
                  key={node.id}
                  className={`carousel-card ${isActive ? 'active' : ''} ${
                    isFocused ? 'focused' : ''
                  }`}
                  style={{ width: item.width, height: item.height }}
                  onPointerDown={startCardPointerDown(node.id)}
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
        <div className="carousel-grid-stage">
          {nodes.map((node, i) => {
            const fav = node.favicon || getFallbackFavicon(node.url);
            const thumb = thumbnails[node.id];
            const isFocused = focusedSet.has(node.id);
            return (
              <div
                key={node.id}
                className={`grid-switcher-card ${isFocused ? 'focused' : ''}`}
                onPointerDown={startCardPointerDown(node.id)}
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

      {dragState && draggedNode && (
        <div
          className="carousel-drag-ghost"
          style={{ left: dragState.x, top: dragState.y }}
        >
          <span>{draggedNode.title || getDisplayHost(draggedNode.url)}</span>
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

        <div className="carousel-mode-toggle">
          <button
            className={viewMode === 'carousel' ? 'active' : ''}
            onClick={() => setViewMode('carousel')}
          >
            <GalleryHorizontalEnd size={14} />
            <span>Carousel</span>
          </button>
          <button
            className={viewMode === 'grid' ? 'active' : ''}
            onClick={() => setViewMode('grid')}
          >
            <LayoutGrid size={14} />
            <span>Grid</span>
          </button>
        </div>
      </div>
    </div>
  );
};
