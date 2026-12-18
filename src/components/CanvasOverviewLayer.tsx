import React, { useEffect, useImperativeHandle, useMemo, useRef } from 'react';
import { Camera, CanvasFrameNode, ProvenanceEdge } from '../types';
import { computeEdgePath } from '../utils/geometry';
import { getFrameBitmap } from '../utils/nativeBridge';

export interface CanvasOverviewHandle {
  draw: (cam: Camera) => void;
}

interface CanvasOverviewLayerProps {
  nodes: CanvasFrameNode[];
  edges: ProvenanceEdge[];
  camera: Camera;
  compositedIds: Set<string>;
  selectedIds: Set<string>;
  inSplitIds: Set<string>;
  ancestorEdgeIds: Set<string>;
  descendantEdgeIds: Set<string>;
  hasFocusedNode: boolean;
  drawArrows: boolean;
  accentColor: string;
  isWorkspacePrivate: boolean;
  snapshotVersion: number;
}

interface CachedEdgeDraw {
  id: string;
  p2d: Path2D;
  startX: number;
  startY: number;
  endX: number;
  endY: number;
  angle: number;
  hasEnd: boolean;
}

export const CanvasOverviewLayer = React.memo(
  React.forwardRef<CanvasOverviewHandle, CanvasOverviewLayerProps>(
    (
      {
        nodes,
        edges,
        camera,
        compositedIds,
        selectedIds,
        inSplitIds,
        ancestorEdgeIds,
        descendantEdgeIds,
        hasFocusedNode,
        drawArrows,
        accentColor,
        isWorkspacePrivate,
        snapshotVersion,
      },
      ref
    ) => {
      const canvasRef = useRef<HTMLCanvasElement | null>(null);
      const ctxRef = useRef<CanvasRenderingContext2D | null>(null);
      const sizeRef = useRef<{ cssW: number; cssH: number; dpr: number }>({
        cssW: window.innerWidth,
        cssH: window.innerHeight,
        dpr: Math.min(2, window.devicePixelRatio || 1),
      });
      const imageCacheRef = useRef<Map<string, HTMLImageElement>>(new Map());

      // Pre-compute Path2D objects and arrowhead geometry ONLY when nodes/edges actually change
      const cachedEdges = useMemo<CachedEdgeDraw[]>(() => {
        if (edges.length === 0) return [];
        const nodeMap = new Map(nodes.map((n) => [n.id, n]));
        const list: CachedEdgeDraw[] = [];
        for (const edge of edges) {
          const from = nodeMap.get(edge.sourceId);
          const to = nodeMap.get(edge.targetId);
          if (!from || !to) continue;
          const { path, startX, startY } = computeEdgePath(from, to);
          const nums = path.match(/-?\d+(?:\.\d+)?/g);
          let endX = 0;
          let endY = 0;
          let angle = 0;
          let hasEnd = false;
          if (nums && nums.length >= 8) {
            const c2x = Number(nums[4]);
            const c2y = Number(nums[5]);
            endX = Number(nums[6]);
            endY = Number(nums[7]);
            angle = Math.atan2(endY - c2y, endX - c2x);
            hasEnd = true;
          }
          list.push({
            id: edge.id,
            p2d: new Path2D(path),
            startX,
            startY,
            endX,
            endY,
            angle,
            hasEnd,
          });
        }
        return list;
      }, [nodes, edges]);

      // Pre-sort composited nodes ONLY when node list or compositedIds change
      const sortedCompositedNodes = useMemo(() => {
        if (compositedIds.size === 0) return [];
        return nodes
          .filter((n) => compositedIds.has(n.id))
          .sort((a, b) => a.zIndex - b.zIndex);
      }, [nodes, compositedIds]);

      const latestPropsRef = useRef({
        sortedCompositedNodes,
        cachedEdges,
        camera,
        selectedIds,
        inSplitIds,
        ancestorEdgeIds,
        descendantEdgeIds,
        hasFocusedNode,
        drawArrows,
        accentColor,
        isWorkspacePrivate,
      });
      latestPropsRef.current = {
        sortedCompositedNodes,
        cachedEdges,
        camera,
        selectedIds,
        inSplitIds,
        ancestorEdgeIds,
        descendantEdgeIds,
        hasFocusedNode,
        drawArrows,
        accentColor,
        isWorkspacePrivate,
      };

      const syncCanvasSize = () => {
        const canvas = canvasRef.current;
        if (!canvas) return;
        const dpr = Math.min(2, window.devicePixelRatio || 1);
        const cssW = canvas.clientWidth || window.innerWidth;
        const cssH = canvas.clientHeight || window.innerHeight;
        sizeRef.current = { cssW, cssH, dpr };
        const targetW = Math.max(1, Math.round(cssW * dpr));
        const targetH = Math.max(1, Math.round(cssH * dpr));
        if (canvas.width !== targetW || canvas.height !== targetH) {
          canvas.width = targetW;
          canvas.height = targetH;
        }
      };

      const drawWithCamera = (cam: Camera) => {
        const canvas = canvasRef.current;
        if (!canvas) return;
        let ctx = ctxRef.current;
        if (!ctx) {
          ctx = canvas.getContext('2d', { alpha: true });
          ctxRef.current = ctx;
        }
        if (!ctx) return;

        const { cssW, cssH, dpr } = sizeRef.current;
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.clearRect(0, 0, cssW, cssH);

        const props = latestPropsRef.current;
        if (props.sortedCompositedNodes.length === 0 && !props.drawArrows) {
          return;
        }

        const safeZoom = Math.max(0.05, cam.zoom);
        const invZoom = 1 / safeZoom;
        const viewLeft = -cam.x * invZoom - 120 * invZoom;
        const viewTop = -cam.y * invZoom - 120 * invZoom;
        const viewRight = (cssW - cam.x) * invZoom + 120 * invZoom;
        const viewBottom = (cssH - cam.y) * invZoom + 120 * invZoom;

        ctx.save();
        ctx.translate(cam.x, cam.y);
        ctx.scale(cam.zoom, cam.zoom);

        // 1. Pre-cached provenance arrows (zero regex/Path2D allocations per frame!)
        if (props.drawArrows && props.cachedEdges.length > 0) {
          const arrowSize = Math.max(14, 9 * invZoom);
          const dotRadius = Math.max(4, 3 * invZoom);
          const normalStrokeW = Math.max(2.2, 1.8 * invZoom);
          const activeStrokeW = Math.max(3, 2.2 * invZoom);
          ctx.lineCap = 'round';

          for (const edge of props.cachedEdges) {
            const isAncestor = props.ancestorEdgeIds.has(edge.id);
            const isDescendant = props.descendantEdgeIds.has(edge.id);
            const dimmed = props.hasFocusedNode && !isAncestor && !isDescendant;

            const stroke = isAncestor
              ? props.accentColor
              : isDescendant
              ? '#38bdf8'
              : 'rgba(161, 161, 185, 0.5)';

            ctx.globalAlpha = dimmed ? 0.22 : 1;
            ctx.strokeStyle = stroke;
            ctx.lineWidth = isAncestor || isDescendant ? activeStrokeW : normalStrokeW;
            ctx.stroke(edge.p2d);

            ctx.fillStyle = stroke;
            ctx.beginPath();
            ctx.arc(edge.startX, edge.startY, dotRadius, 0, Math.PI * 2);
            ctx.fill();

            if (edge.hasEnd) {
              const cos = Math.cos(edge.angle);
              const sin = Math.sin(edge.angle);
              const back = -arrowSize;
              const side = arrowSize * 0.52;
              ctx.beginPath();
              ctx.moveTo(edge.endX, edge.endY);
              ctx.lineTo(
                edge.endX + back * cos - -side * sin,
                edge.endY + back * sin + -side * cos
              );
              ctx.lineTo(
                edge.endX + back * cos - side * sin,
                edge.endY + back * sin + side * cos
              );
              ctx.closePath();
              ctx.fill();
            }
          }
          ctx.globalAlpha = 1;
        }

        // 2. Fast GPU-textured quads for composited frames (zero stencil clip passes!)
        const borderW = Math.max(1.4, 1.1 * invZoom);
        const selBorderW = Math.max(3, 2.2 * invZoom);
        const hdrBorderW = Math.max(1, invZoom);
        const drawTitles = safeZoom >= 0.16;
        if (drawTitles) {
          ctx.font = '600 18px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
          ctx.textBaseline = 'middle';
        }

        for (const node of props.sortedCompositedNodes) {
          if (
            node.x + node.width < viewLeft ||
            node.x > viewRight ||
            node.y + node.height < viewTop ||
            node.y - 60 > viewBottom
          ) {
            continue;
          }

          const isPriv = Boolean(props.isWorkspacePrivate || node.isPrivate);
          const isSel = props.selectedIds.has(node.id);
          const isInSplit = props.inSplitIds.has(node.id);
          const borderColor =
            isSel || isInSplit
              ? props.accentColor
              : isPriv
              ? 'rgba(192, 132, 252, 0.55)'
              : 'rgba(255, 255, 255, 0.16)';

          if (node.kind === 'image') {
            ctx.fillStyle = 'rgba(12, 13, 20, 0.82)';
            ctx.fillRect(node.x, node.y, node.width, node.height);

            let img = imageCacheRef.current.get(node.url);
            if (!img) {
              img = new Image();
              img.decoding = 'async';
              img.onload = () => {
                drawWithCamera(latestPropsRef.current.camera);
              };
              img.src = node.url;
              imageCacheRef.current.set(node.url, img);
            }
            if (img.complete && img.naturalWidth > 0 && img.naturalHeight > 0) {
              // Match CSS .image-frame-img { object-fit: contain } pixel-for-pixel
              const imgAspect = img.naturalWidth / img.naturalHeight;
              const boxAspect = node.width / node.height;
              let drawW = node.width;
              let drawH = node.height;
              let drawX = node.x;
              let drawY = node.y;
              if (imgAspect > boxAspect) {
                drawH = node.width / imgAspect;
                drawY = node.y + (node.height - drawH) / 2;
              } else {
                drawW = node.height * imgAspect;
                drawX = node.x + (node.width - drawW) / 2;
              }
              ctx.drawImage(img, drawX, drawY, drawW, drawH);
            }

            ctx.strokeStyle = borderColor;
            ctx.lineWidth = isSel ? selBorderW : borderW;
            ctx.strokeRect(node.x, node.y, node.width, node.height);
            continue;
          }

          // Minimal floating drag-handle header matching DOM .frame-header.minimal-drag-header
          const hdrY = node.y - 60;
          const hdrH = 54;
          ctx.fillStyle = isPriv ? 'rgba(24, 16, 38, 0.94)' : 'rgba(16, 17, 25, 0.95)';
          ctx.fillRect(node.x, hdrY, node.width, hdrH);
          ctx.strokeStyle = isInSplit
            ? props.accentColor
            : isPriv
            ? 'rgba(192, 132, 252, 0.35)'
            : 'rgba(255, 255, 255, 0.14)';
          ctx.lineWidth = isInSplit ? selBorderW * 0.75 : hdrBorderW;
          ctx.strokeRect(node.x, hdrY, node.width, hdrH);

          if (drawTitles) {
            const pillW = Math.min(220, Math.max(64, node.width * 0.24));
            const pillH = 6;
            const pillX = node.x + (node.width - pillW) / 2;
            const pillY = hdrY + (hdrH - pillH) / 2;
            ctx.fillStyle = 'rgba(255, 255, 255, 0.22)';
            ctx.fillRect(pillX, pillY, pillW, pillH);
          }

          // Main card body + GPU-resident ImageBitmap (direct blit, zero clip mask!)
          const bmp = getFrameBitmap(node.id);
          if (bmp && bmp.width > 0 && bmp.height > 0) {
            const srcAspect = bmp.width / bmp.height;
            const dstAspect = node.width / node.height;
            let sw = bmp.width;
            let sh = bmp.height;
            if (srcAspect > dstAspect) {
              sw = bmp.height * dstAspect;
            } else {
              sh = bmp.width / dstAspect;
            }
            ctx.drawImage(bmp, 0, 0, sw, sh, node.x, node.y, node.width, node.height);
          } else {
            ctx.fillStyle = '#0d0e15';
            ctx.fillRect(node.x, node.y, node.width, node.height);
          }

          ctx.strokeStyle = borderColor;
          ctx.lineWidth = isSel || isInSplit ? selBorderW : borderW;
          ctx.strokeRect(node.x, node.y, node.width, node.height);
        }

        ctx.restore();
      };

      useImperativeHandle(ref, () => ({
        draw: drawWithCamera,
      }));

      useEffect(() => {
        syncCanvasSize();
        drawWithCamera(camera);
        // eslint-disable-next-line react-hooks/exhaustive-deps
      }, [
        sortedCompositedNodes,
        cachedEdges,
        camera,
        selectedIds,
        inSplitIds,
        ancestorEdgeIds,
        descendantEdgeIds,
        hasFocusedNode,
        drawArrows,
        accentColor,
        isWorkspacePrivate,
        snapshotVersion,
      ]);

      useEffect(() => {
        const el = canvasRef.current;
        if (!el || typeof ResizeObserver === 'undefined') return;
        syncCanvasSize();
        const ro = new ResizeObserver(() => {
          syncCanvasSize();
          drawWithCamera(latestPropsRef.current.camera);
        });
        ro.observe(el);
        return () => ro.disconnect();
        // eslint-disable-next-line react-hooks/exhaustive-deps
      }, []);

      return <canvas ref={canvasRef} className="canvas-overview-layer" aria-hidden="true" />;
    }
  )
);
