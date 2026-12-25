import React, { useEffect, useRef, useState } from 'react';
import { EyeOff, Layers } from 'lucide-react';
import { resolveWorkspaceTheme } from '../data/defaultState';
import { Workspace } from '../types';

interface CanvasSwitcherProps {
  isOpen: boolean;
  workspaces: Workspace[];
  activeWorkspaceId: string;
  externalNav?: { seq: number; index: number } | null;
  onSelectWorkspace: (workspaceId: string) => void;
  onClose: () => void;
}

export const CanvasSwitcher: React.FC<CanvasSwitcherProps> = ({
  isOpen,
  workspaces,
  activeWorkspaceId,
  externalNav = null,
  onSelectWorkspace,
  onClose,
}) => {
  const currentIdx = Math.max(
    0,
    workspaces.findIndex((w) => w.id === activeWorkspaceId)
  );
  const [selectedIndex, setSelectedIndex] = useState<number>(currentIdx);
  const overlayRef = useRef<HTMLDivElement | null>(null);
  const gridRef = useRef<HTMLDivElement | null>(null);
  const cardRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const wasOpenRef = useRef(false);

  useEffect(() => {
    if (isOpen && !wasOpenRef.current) {
      setSelectedIndex(currentIdx);
      window.focus();
      window.requestAnimationFrame(() => {
        overlayRef.current?.focus({ preventScroll: true });
      });
    }
    wasOpenRef.current = isOpen;
  }, [isOpen, currentIdx]);

  // External dial navigation (e.g. Stream Deck+ Canvas Switcher dial)
  useEffect(() => {
    if (!isOpen || !externalNav || workspaces.length === 0) return;
    const clamped = ((externalNav.index % workspaces.length) + workspaces.length) % workspaces.length;
    setSelectedIndex(clamped);
  }, [isOpen, externalNav, workspaces.length]);

  useEffect(() => {
    if (!isOpen || workspaces.length === 0) return;

    const getColumnCount = () => {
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

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'ArrowRight') {
        e.preventDefault();
        e.stopPropagation();
        setSelectedIndex((prev) => (prev + 1) % workspaces.length);
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        e.stopPropagation();
        setSelectedIndex((prev) => (prev - 1 + workspaces.length) % workspaces.length);
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        e.stopPropagation();
        const cols = getColumnCount();
        setSelectedIndex((prev) => (prev + cols < workspaces.length ? prev + cols : prev % cols));
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        e.stopPropagation();
        const cols = getColumnCount();
        setSelectedIndex((prev) => {
          if (prev - cols >= 0) return prev - cols;
          const col = prev % cols;
          let lastInCol = col;
          while (lastInCol + cols < workspaces.length) lastInCol += cols;
          return lastInCol;
        });
      } else if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        e.stopPropagation();
        const target = workspaces[selectedIndex];
        if (target) onSelectWorkspace(target.id);
      } else if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };

    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [isOpen, workspaces, selectedIndex, onSelectWorkspace, onClose]);

  useEffect(() => {
    if (!isOpen) return;
    cardRefs.current[selectedIndex]?.scrollIntoView({
      block: 'nearest',
      inline: 'nearest',
      behavior: 'smooth',
    });
  }, [isOpen, selectedIndex]);

  if (!isOpen || workspaces.length === 0) return null;

  return (
    <div
      ref={overlayRef}
      tabIndex={-1}
      className="canvas-switcher-overlay"
      onPointerDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="canvas-switcher-panel" onPointerDown={(e) => e.stopPropagation()}>
        <div className="canvas-switcher-header">
          <div className="canvas-switcher-title">
            <Layers size={16} />
            <span>Switch Canvas</span>
          </div>
          <div className="canvas-switcher-hints">
            <kbd>←</kbd>
            <kbd>→</kbd>
            <kbd>↑</kbd>
            <kbd>↓</kbd>
            <span>Navigate</span>
            <kbd>Enter</kbd>
            <span>Open</span>
            <kbd>Esc</kbd>
            <span>Close</span>
          </div>
        </div>

        <div ref={gridRef} className="canvas-switcher-grid">
          {workspaces.map((ws, idx) => {
            const wsTheme = resolveWorkspaceTheme(ws);
            const isSelected = idx === selectedIndex;
            const isCurrent = ws.id === activeWorkspaceId;

            // Uniform-scale spatial layout inside a 160x90 SVG so every frame keeps its true
            // relative size and real aspect ratio (never stretched or squashed!)
            const VB_W = 160;
            const VB_H = 90;
            const PAD = 10;
            let minX = Infinity;
            let minY = Infinity;
            let maxX = -Infinity;
            let maxY = -Infinity;
            for (const n of ws.nodes) {
              minX = Math.min(minX, n.x);
              minY = Math.min(minY, n.y);
              maxX = Math.max(maxX, n.x + n.width);
              maxY = Math.max(maxY, n.y + n.height);
            }
            const contentW = Math.max(1, maxX - minX);
            const contentH = Math.max(1, maxY - minY);
            const availW = VB_W - PAD * 2;
            const availH = VB_H - PAD * 2;
            const scale = Math.min(availW / contentW, availH / contentH);
            const offsetX = PAD + (availW - contentW * scale) / 2;
            const offsetY = PAD + (availH - contentH * scale) / 2;
            const nodeMap = new Map(ws.nodes.map((n) => [n.id, n]));

            return (
              <button
                key={ws.id}
                ref={(el) => {
                  cardRefs.current[idx] = el;
                }}
                type="button"
                className={`canvas-switcher-card ${isSelected ? 'selected' : ''} ${
                  isCurrent ? 'current' : ''
                }`}
                style={
                  {
                    '--card-accent': wsTheme.accent,
                    '--card-accent-soft': wsTheme.accentSoft,
                    '--card-bg': wsTheme.bg,
                  } as React.CSSProperties
                }
                onMouseEnter={() => setSelectedIndex(idx)}
                onClick={() => onSelectWorkspace(ws.id)}
              >
                <div className="canvas-switcher-preview">
                  {ws.nodes.length === 0 ? (
                    <span className="canvas-switcher-empty-hint">Empty Canvas</span>
                  ) : (
                    <svg
                      className="canvas-switcher-svg"
                      viewBox={`0 0 ${VB_W} ${VB_H}`}
                      preserveAspectRatio="xMidYMid meet"
                      aria-hidden="true"
                    >
                      {ws.edges.map((edge) => {
                        const a = nodeMap.get(edge.sourceId);
                        const b = nodeMap.get(edge.targetId);
                        if (!a || !b) return null;
                        const x1 = offsetX + (a.x + a.width / 2 - minX) * scale;
                        const y1 = offsetY + (a.y + a.height / 2 - minY) * scale;
                        const x2 = offsetX + (b.x + b.width / 2 - minX) * scale;
                        const y2 = offsetY + (b.y + b.height / 2 - minY) * scale;
                        return (
                          <line
                            key={edge.id}
                            x1={x1}
                            y1={y1}
                            x2={x2}
                            y2={y2}
                            stroke={wsTheme.accent}
                            strokeOpacity={0.32}
                            strokeWidth={0.9}
                          />
                        );
                      })}
                      {ws.nodes.map((n) => {
                        const rx = offsetX + (n.x - minX) * scale;
                        const ry = offsetY + (n.y - minY) * scale;
                        const rw = Math.max(2, n.width * scale);
                        const rh = Math.max(2, n.height * scale);
                        return (
                          <rect
                            key={n.id}
                            x={rx}
                            y={ry}
                            width={rw}
                            height={rh}
                            rx={Math.min(2.2, Math.min(rw, rh) * 0.2)}
                            fill={
                              n.kind === 'image'
                                ? wsTheme.accentSoft
                                : 'rgba(255, 255, 255, 0.11)'
                            }
                            stroke={wsTheme.accent}
                            strokeOpacity={0.85}
                            strokeWidth={0.9}
                          />
                        );
                      })}
                    </svg>
                  )}
                  {isCurrent && <span className="canvas-switcher-active-badge">Active</span>}
                  {ws.isPrivate && (
                    <span className="canvas-switcher-private-badge" title="Private Canvas">
                      <EyeOff size={11} />
                      <span>Private</span>
                    </span>
                  )}
                </div>

                <div className="canvas-switcher-meta">
                  <span className="canvas-switcher-emoji">{ws.icon}</span>
                  <div className="canvas-switcher-text">
                    <div className="canvas-switcher-name">{ws.name}</div>
                    <div className="canvas-switcher-count">
                      {ws.nodes.length === 0
                        ? 'No frames'
                        : `${ws.nodes.length} ${ws.nodes.length === 1 ? 'frame' : 'frames'}`}
                    </div>
                  </div>
                </div>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
};
