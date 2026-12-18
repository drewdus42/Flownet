import { Camera, CanvasFrameNode, ProvenanceEdge } from '../types';

export const DEFAULT_CARD_WIDTH = 1920;
export const DEFAULT_CARD_HEIGHT = 1080;
export const MIN_CARD_WIDTH = 360;
export const MIN_CARD_HEIGHT = 280;
export const CARD_HEADER_HEIGHT = 60;
export const MIN_ZOOM = 0.1;
export const MAX_ZOOM = 2.5;

export function computeNewFrameDimensions(
  baseWidth: number,
  baseHeight: number,
  matchWindowAspectRatio: boolean,
  windowWidth: number,
  windowHeight: number
): { width: number; height: number } {
  const safeBaseW = Math.min(3840, Math.max(MIN_CARD_WIDTH, Math.round(baseWidth || DEFAULT_CARD_WIDTH)));
  const safeBaseH = Math.min(2160, Math.max(MIN_CARD_HEIGHT, Math.round(baseHeight || DEFAULT_CARD_HEIGHT)));

  if (!matchWindowAspectRatio || windowWidth <= 0 || windowHeight <= 0) {
    return { width: safeBaseW, height: safeBaseH };
  }

  const aspect = windowWidth / windowHeight;
  const targetArea = safeBaseW * safeBaseH;
  let w = Math.sqrt(targetArea * aspect);
  let h = Math.sqrt(targetArea / aspect);

  // Scale down proportionally if exceeding max bounds
  if (w > 3840) {
    const scale = 3840 / w;
    w *= scale;
    h *= scale;
  }
  if (h > 2160) {
    const scale = 2160 / h;
    w *= scale;
    h *= scale;
  }
  // Scale up proportionally if below min bounds
  if (w < MIN_CARD_WIDTH) {
    const scale = MIN_CARD_WIDTH / w;
    w *= scale;
    h *= scale;
  }
  if (h < MIN_CARD_HEIGHT) {
    const scale = MIN_CARD_HEIGHT / h;
    w *= scale;
    h *= scale;
  }

  return {
    width: Math.min(3840, Math.max(MIN_CARD_WIDTH, Math.round(w))),
    height: Math.min(2160, Math.max(MIN_CARD_HEIGHT, Math.round(h))),
  };
}

export function computeLineage(
  focusNodeId: string | null,
  edges: ProvenanceEdge[]
): { ancestorEdgeIds: Set<string>; descendantEdgeIds: Set<string>; lineageNodeIds: Set<string> } {
  const ancestorEdgeIds = new Set<string>();
  const descendantEdgeIds = new Set<string>();
  const lineageNodeIds = new Set<string>();

  if (!focusNodeId) return { ancestorEdgeIds, descendantEdgeIds, lineageNodeIds };
  lineageNodeIds.add(focusNodeId);

  const upQueue = [focusNodeId];
  const visitedUp = new Set<string>([focusNodeId]);
  while (upQueue.length > 0) {
    const curr = upQueue.shift()!;
    for (const edge of edges) {
      if (edge.targetId === curr) {
        ancestorEdgeIds.add(edge.id);
        lineageNodeIds.add(edge.sourceId);
        if (!visitedUp.has(edge.sourceId)) {
          visitedUp.add(edge.sourceId);
          upQueue.push(edge.sourceId);
        }
      }
    }
  }

  const downQueue = [focusNodeId];
  const visitedDown = new Set<string>([focusNodeId]);
  while (downQueue.length > 0) {
    const curr = downQueue.shift()!;
    for (const edge of edges) {
      if (edge.sourceId === curr) {
        descendantEdgeIds.add(edge.id);
        lineageNodeIds.add(edge.targetId);
        if (!visitedDown.has(edge.targetId)) {
          visitedDown.add(edge.targetId);
          downQueue.push(edge.targetId);
        }
      }
    }
  }

  return { ancestorEdgeIds, descendantEdgeIds, lineageNodeIds };
}

export function clampZoom(zoom: number): number {
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom));
}

export function computeChildSpawnPosition(
  parent: CanvasFrameNode,
  existingNodes: CanvasFrameNode[],
  width = DEFAULT_CARD_WIDTH,
  height = DEFAULT_CARD_HEIGHT
): { x: number; y: number } {
  const gapX = 90;
  const gapY = 120;

  const siblings = existingNodes.filter((n) => n.parentId === parent.id);
  let candidateX = parent.x + siblings.length * (width + gapX);
  const candidateY = parent.y + parent.height + gapY;

  for (let attempts = 0; attempts < 14; attempts++) {
    const overlaps = existingNodes.some(
      (n) =>
        candidateX < n.x + n.width + 32 &&
        candidateX + width + 32 > n.x &&
        candidateY < n.y + n.height + 32 &&
        candidateY + height + 32 > n.y
    );
    if (!overlaps) break;
    candidateX += width + gapX;
  }

  return { x: Math.round(candidateX), y: Math.round(candidateY) };
}

export function computeRootSpawnPosition(
  existingNodes: CanvasFrameNode[],
  width = DEFAULT_CARD_WIDTH,
  height = DEFAULT_CARD_HEIGHT
): { x: number; y: number } {
  const gapX = 90;
  const startY = 120;
  let candidateX = 140;

  for (let attempts = 0; attempts < 30; attempts++) {
    const overlaps = existingNodes.some(
      (n) =>
        candidateX < n.x + n.width + 32 &&
        candidateX + width + 32 > n.x &&
        startY < n.y + n.height + 32 &&
        startY + height + 32 > n.y
    );
    if (!overlaps) break;
    candidateX += width + gapX;
  }

  return { x: Math.round(candidateX), y: startY };
}

export function computeEdgePath(
  from: { x: number; y: number; width: number; height: number },
  to: { x: number; y: number; width: number; height: number }
): { path: string; startX: number; startY: number } {
  const fromCx = from.x + from.width / 2;
  const fromCy = from.y + from.height / 2;
  const toCx = to.x + to.width / 2;
  const toCy = to.y + to.height / 2;

  const dx = toCx - fromCx;
  const dy = toCy - fromCy;

  let startX: number;
  let startY: number;
  let endX: number;
  let endY: number;
  let c1x: number;
  let c1y: number;
  let c2x: number;
  let c2y: number;

  if (Math.abs(dx) >= Math.abs(dy) * 0.65) {
    if (dx >= 0) {
      startX = from.x + from.width;
      startY = fromCy;
      endX = to.x - 6;
      endY = toCy;
    } else {
      startX = from.x;
      startY = fromCy;
      endX = to.x + to.width + 6;
      endY = toCy;
    }
    const offset = Math.max(60, Math.min(240, Math.abs(endX - startX) * 0.45));
    const dir = dx >= 0 ? 1 : -1;
    c1x = startX + dir * offset;
    c1y = startY;
    c2x = endX - dir * offset;
    c2y = endY;
  } else {
    if (dy >= 0) {
      startX = fromCx;
      startY = from.y + from.height;
      endX = toCx;
      endY = to.y - CARD_HEADER_HEIGHT - 6;
    } else {
      startX = fromCx;
      startY = from.y - CARD_HEADER_HEIGHT;
      endX = toCx;
      endY = to.y + to.height + 6;
    }
    const offset = Math.max(60, Math.min(240, Math.abs(endY - startY) * 0.45));
    const dir = dy >= 0 ? 1 : -1;
    c1x = startX;
    c1y = startY + dir * offset;
    c2x = endX;
    c2y = endY - dir * offset;
  }

  return {
    path: `M ${startX.toFixed(1)} ${startY.toFixed(1)} C ${c1x.toFixed(1)} ${c1y.toFixed(1)}, ${c2x.toFixed(1)} ${c2y.toFixed(1)}, ${endX.toFixed(1)} ${endY.toFixed(1)}`,
    startX,
    startY,
  };
}

export function computeFitCamera(
  nodes: CanvasFrameNode[],
  viewportWidth: number,
  viewportHeight: number
): Camera {
  if (nodes.length === 0) {
    return { x: viewportWidth / 2, y: viewportHeight / 2, zoom: 1 };
  }

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  for (const n of nodes) {
    minX = Math.min(minX, n.x);
    minY = Math.min(minY, n.y - CARD_HEADER_HEIGHT);
    maxX = Math.max(maxX, n.x + n.width);
    maxY = Math.max(maxY, n.y + n.height);
  }

  const padX = Math.max(88, Math.round(viewportWidth * 0.055));
  const padY = Math.max(76, Math.round(viewportHeight * 0.065));
  const contentW = Math.max(1, maxX - minX);
  const contentH = Math.max(1, maxY - minY);
  const availW = Math.max(200, viewportWidth - padX * 2);
  const availH = Math.max(200, viewportHeight - padY * 2);

  const zoom = clampZoom(Math.min(availW / contentW, availH / contentH));
  const centerX = (minX + maxX) / 2;
  const centerY = (minY + maxY) / 2;

  return {
    zoom,
    x: viewportWidth / 2 - centerX * zoom,
    y: viewportHeight / 2 - centerY * zoom,
  };
}

export function computeZoomFitNodeCamera(
  node: CanvasFrameNode,
  viewportWidth: number,
  viewportHeight: number
): Camera {
  const totalW = Math.max(1, node.width);
  const totalH = Math.max(1, node.height + CARD_HEADER_HEIGHT);
  const padX = Math.max(82, Math.round(viewportWidth * 0.05));
  const padY = Math.max(72, Math.round(viewportHeight * 0.06));
  const availW = Math.max(200, viewportWidth - padX * 2);
  const availH = Math.max(200, viewportHeight - padY * 2);

  const zoom = clampZoom(Math.min(availW / totalW, availH / totalH));
  const cx = node.x + totalW / 2;
  const cy = node.y - CARD_HEADER_HEIGHT + totalH / 2;

  return {
    zoom,
    x: viewportWidth / 2 - cx * zoom,
    y: viewportHeight / 2 - cy * zoom,
  };
}

/**
 * 90°-rotated Tidy Tree Layout: roots arranged horizontally left-to-right,
 * child branches flowing downward underneath their parents.
 */
export function computeTidyTreeLayout(
  nodes: CanvasFrameNode[],
  edges: ProvenanceEdge[]
): CanvasFrameNode[] {
  if (nodes.length <= 1) return nodes;

  const nodeMap = new Map(nodes.map((n) => [n.id, n]));
  const childrenMap = new Map<string, string[]>();
  const hasParent = new Set<string>();

  for (const edge of edges) {
    if (nodeMap.has(edge.sourceId) && nodeMap.has(edge.targetId) && edge.sourceId !== edge.targetId) {
      hasParent.add(edge.targetId);
      const list = childrenMap.get(edge.sourceId) || [];
      if (!list.includes(edge.targetId)) list.push(edge.targetId);
      childrenMap.set(edge.sourceId, list);
    }
  }

  const roots = nodes.filter((n) => !hasParent.has(n.id));
  if (roots.length === 0) roots.push(nodes[0]);

  const gapX = 90;
  const gapY = 120;
  const placed = new Map<string, { x: number; y: number }>();
  const visited = new Set<string>();
  let cursorX = 140;

  function placeSubtree(nodeId: string, startY: number): { left: number; right: number } {
    visited.add(nodeId);
    const node = nodeMap.get(nodeId)!;
    const kids = (childrenMap.get(nodeId) || []).filter((id) => !visited.has(id));

    if (kids.length === 0) {
      const x = cursorX;
      placed.set(nodeId, { x, y: startY });
      cursorX = x + node.width + gapX;
      return { left: x, right: x + node.width };
    }

    const childStartY = startY + node.height + gapY;
    let minLeft = Infinity;
    let maxRight = -Infinity;

    for (const kidId of kids) {
      const bounds = placeSubtree(kidId, childStartY);
      minLeft = Math.min(minLeft, bounds.left);
      maxRight = Math.max(maxRight, bounds.right);
    }

    const midX = (minLeft + maxRight) / 2 - node.width / 2;
    const finalX = Math.max(140, Math.round(midX));
    placed.set(nodeId, { x: finalX, y: startY });
    cursorX = Math.max(cursorX, finalX + node.width + gapX);

    return {
      left: Math.min(finalX, minLeft),
      right: Math.max(finalX + node.width, maxRight),
    };
  }

  for (const root of roots) {
    if (!visited.has(root.id)) {
      placeSubtree(root.id, 120);
      cursorX += 64;
    }
  }

  for (const node of nodes) {
    if (!visited.has(node.id)) {
      placeSubtree(node.id, 120);
    }
  }

  return nodes.map((n) => {
    const pos = placed.get(n.id);
    return pos ? { ...n, x: pos.x, y: pos.y } : n;
  });
}

export function findNearestNodeInDirection(
  current: CanvasFrameNode,
  nodes: CanvasFrameNode[],
  direction: 'left' | 'right' | 'up' | 'down'
): CanvasFrameNode | null {
  const cx = current.x + current.width / 2;
  const cy = current.y + current.height / 2;
  let best: CanvasFrameNode | null = null;
  let bestScore = Infinity;

  for (const candidate of nodes) {
    if (candidate.id === current.id) continue;
    const tx = candidate.x + candidate.width / 2;
    const ty = candidate.y + candidate.height / 2;
    const dx = tx - cx;
    const dy = ty - cy;

    let primary = 0;
    let cross = 0;
    if (direction === 'right') {
      if (dx <= 20) continue;
      primary = dx;
      cross = Math.abs(dy);
    } else if (direction === 'left') {
      if (dx >= -20) continue;
      primary = -dx;
      cross = Math.abs(dy);
    } else if (direction === 'down') {
      if (dy <= 20) continue;
      primary = dy;
      cross = Math.abs(dx);
    } else {
      if (dy >= -20) continue;
      primary = -dy;
      cross = Math.abs(dx);
    }

    const score = primary + cross * 1.85;
    if (score < bestScore) {
      bestScore = score;
      best = candidate;
    }
  }
  return best;
}
