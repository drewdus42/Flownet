import React, { useMemo, useRef } from 'react';
import { Camera, CanvasFrameNode, ProvenanceEdge } from '../types';

interface CanvasMinimapProps {
  nodes: CanvasFrameNode[];
  edges: ProvenanceEdge[];
  camera: Camera;
  viewportWidth: number;
  viewportHeight: number;
  selectedNodeId: string | null;
  accentColor: string;
  onPanToWorld: (worldX: number, worldY: number) => void;
  onFitView: () => void;
}

const MAP_W = 216;
const MAP_H = 136;
const PAD = 12;

export const CanvasMinimap: React.FC<CanvasMinimapProps> = React.memo(({
  nodes,
  edges,
  camera,
  viewportWidth,
  viewportHeight,
  selectedNodeId,
  accentColor,
  onPanToWorld,
  onFitView,
}) => {
  const svgRef = useRef<SVGSVGElement | null>(null);

  const vw = Math.max(1, viewportWidth);
  const vh = Math.max(1, viewportHeight);
  const zoom = Math.max(0.05, camera.zoom);

  // Current viewport in world coordinates
  const viewWorldX = -camera.x / zoom;
  const viewWorldY = -camera.y / zoom;
  const viewWorldW = vw / zoom;
  const viewWorldH = vh / zoom;

  const bounds = useMemo(() => {
    let minX = viewWorldX;
    let minY = viewWorldY;
    let maxX = viewWorldX + viewWorldW;
    let maxY = viewWorldY + viewWorldH;

    for (const n of nodes) {
      if (n.x < minX) minX = n.x;
      if (n.y < minY) minY = n.y;
      if (n.x + n.width > maxX) maxX = n.x + n.width;
      if (n.y + n.height > maxY) maxY = n.y + n.height;
    }

    const spanX = Math.max(800, maxX - minX);
    const spanY = Math.max(500, maxY - minY);
    const marginX = spanX * 0.12;
    const marginY = spanY * 0.12;

    minX -= marginX;
    minY -= marginY;
    maxX += marginX;
    maxY += marginY;

    const worldW = maxX - minX;
    const worldH = maxY - minY;
    const innerW = MAP_W - PAD * 2;
    const innerH = MAP_H - PAD * 2;
    const scale = Math.min(innerW / worldW, innerH / worldH);

    const offsetX = PAD + (innerW - worldW * scale) / 2;
    const offsetY = PAD + (innerH - worldH * scale) / 2;

    return { minX, minY, scale, offsetX, offsetY };
  }, [nodes, viewWorldX, viewWorldY, viewWorldW, viewWorldH]);

  const toMapX = (wx: number) => bounds.offsetX + (wx - bounds.minX) * bounds.scale;
  const toMapY = (wy: number) => bounds.offsetY + (wy - bounds.minY) * bounds.scale;

  const panFromClient = (clientX: number, clientY: number) => {
    const svg = svgRef.current;
    if (!svg) return;
    const r = svg.getBoundingClientRect();
    const mx = clientX - r.left;
    const my = clientY - r.top;
    const worldX = bounds.minX + (mx - bounds.offsetX) / bounds.scale;
    const worldY = bounds.minY + (my - bounds.offsetY) / bounds.scale;
    onPanToWorld(worldX, worldY);
  };

  const handlePointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    panFromClient(e.clientX, e.clientY);

    const onMove = (ev: PointerEvent) => {
      panFromClient(ev.clientX, ev.clientY);
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const nodeMap = useMemo(() => {
    const m = new Map<string, CanvasFrameNode>();
    for (const n of nodes) m.set(n.id, n);
    return m;
  }, [nodes]);

  return (
    <div
      className="canvas-minimap"
      onPointerDown={(e) => e.stopPropagation()}
      onDoubleClick={(e) => {
        e.stopPropagation();
        onFitView();
      }}
      title="Click or drag to pan · Double-click to fit all frames"
    >
      <svg
        ref={svgRef}
        width={MAP_W}
        height={MAP_H}
        viewBox={`0 0 ${MAP_W} ${MAP_H}`}
        onPointerDown={handlePointerDown}
      >
        {/* Provenance edges */}
        {edges.map((edge) => {
          const src = nodeMap.get(edge.sourceId);
          const dst = nodeMap.get(edge.targetId);
          if (!src || !dst) return null;
          return (
            <line
              key={edge.id}
              x1={toMapX(src.x + src.width / 2)}
              y1={toMapY(src.y + src.height / 2)}
              x2={toMapX(dst.x + dst.width / 2)}
              y2={toMapY(dst.y + dst.height / 2)}
              stroke={accentColor}
              strokeOpacity={0.45}
              strokeWidth={1.2}
            />
          );
        })}

        {/* Canvas frames */}
        {nodes.map((n) => {
          const x = toMapX(n.x);
          const y = toMapY(n.y);
          const w = Math.max(6, n.width * bounds.scale);
          const h = Math.max(4, n.height * bounds.scale);
          const isSelected = n.id === selectedNodeId;
          return (
            <rect
              key={n.id}
              x={x}
              y={y}
              width={w}
              height={h}
              rx={2}
              fill={isSelected ? accentColor : 'rgba(203, 213, 225, 0.28)'}
              fillOpacity={isSelected ? 0.55 : 1}
              stroke={isSelected ? accentColor : 'rgba(255, 255, 255, 0.35)'}
              strokeWidth={isSelected ? 1.3 : 0.8}
            />
          );
        })}

        {/* Current viewport indicator */}
        <rect
          x={toMapX(viewWorldX)}
          y={toMapY(viewWorldY)}
          width={Math.max(8, viewWorldW * bounds.scale)}
          height={Math.max(6, viewWorldH * bounds.scale)}
          rx={2.5}
          fill={accentColor}
          fillOpacity={0.09}
          stroke={accentColor}
          strokeOpacity={0.85}
          strokeWidth={1.3}
        />
      </svg>
    </div>
  );
});
