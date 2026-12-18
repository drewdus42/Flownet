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

/**
 * Computes a clean child spawn position right under `parent` (beside existing siblings).
 * If another branch or neighboring tree occupies that space, shifts that entire branch/tree
 * (and cascades to any trees further right) to cleanly make room without breaking tree structure.
 */
export function computeChildSpawnWithTreeShift(
  parent: CanvasFrameNode,
  existingNodes: CanvasFrameNode[],
  existingEdges: ProvenanceEdge[],
  width = DEFAULT_CARD_WIDTH,
  height = DEFAULT_CARD_HEIGHT
): { x: number; y: number; shiftedNodes: CanvasFrameNode[] } {
  const gapX = 90;
  const gapY = 120;
  const pad = 40;

  // Build parent -> children and child -> parent maps from edges + parentId
  const childrenOf = new Map<string, Set<string>>();
  const parentOf = new Map<string, string>();
  const nodeIds = new Set(existingNodes.map((n) => n.id));

  for (const n of existingNodes) {
    if (n.parentId && nodeIds.has(n.parentId) && n.parentId !== n.id) {
      parentOf.set(n.id, n.parentId);
      if (!childrenOf.has(n.parentId)) childrenOf.set(n.parentId, new Set());
      childrenOf.get(n.parentId)!.add(n.id);
    }
  }
  for (const e of existingEdges) {
    if (nodeIds.has(e.sourceId) && nodeIds.has(e.targetId) && e.sourceId !== e.targetId) {
      if (!parentOf.has(e.targetId)) parentOf.set(e.targetId, e.sourceId);
      if (!childrenOf.has(e.sourceId)) childrenOf.set(e.sourceId, new Set());
      childrenOf.get(e.sourceId)!.add(e.targetId);
    }
  }

  // Ancestor chain of `parent` (including `parent` itself) — never shifted out of place
  const protectedIds = new Set<string>([parent.id]);
  {
    let cur: string | undefined = parent.id;
    while (cur) {
      const p = parentOf.get(cur);
      if (!p || protectedIds.has(p)) break;
      protectedIds.add(p);
      cur = p;
    }
  }

  // Find direct children of `parent`
  const directChildIds = childrenOf.get(parent.id) || new Set<string>();
  const siblings = existingNodes.filter((n) => directChildIds.has(n.id));

  let idealX: number;
  let idealY: number;
  if (siblings.length === 0) {
    idealX = Math.round(parent.x + (parent.width - width) / 2);
    idealY = Math.round(parent.y + parent.height + gapY);
  } else {
    const rightmost = siblings.reduce((best, s) =>
      s.x + s.width > best.x + best.width ? s : best
    );
    idealX = Math.round(rightmost.x + rightmost.width + gapX);
    idealY = Math.round(rightmost.y);
  }

  // Helper: collect all descendants of a root node (inclusive)
  const collectSubtree = (rootId: string): Set<string> => {
    const out = new Set<string>([rootId]);
    const queue = [rootId];
    while (queue.length > 0) {
      const curr = queue.shift()!;
      const kids = childrenOf.get(curr);
      if (!kids) continue;
      for (const k of kids) {
        if (!out.has(k)) {
          out.add(k);
          queue.push(k);
        }
      }
    }
    return out;
  };

  // Helper: find the highest ancestor of `nodeId` that is NOT in `protectedIds`.
  // - If `nodeId` belongs to a different root tree, this walks all the way to that tree's root!
  // - If `nodeId` belongs to a cousin branch in the same tree, this stops at the cousin branch root!
  const getMovableBranchGroup = (nodeId: string): Set<string> => {
    let top = nodeId;
    const seen = new Set<string>([top]);
    while (true) {
      const p = parentOf.get(top);
      if (!p || protectedIds.has(p) || seen.has(p)) break;
      seen.add(p);
      top = p;
    }
    return collectSubtree(top);
  };

  const rectsOverlap = (
    ax: number,
    ay: number,
    aw: number,
    ah: number,
    bx: number,
    by: number,
    bw: number,
    bh: number
  ) =>
    ax < bx + bw + pad &&
    ax + aw + pad > bx &&
    ay - CARD_HEADER_HEIGHT < by + bh + pad &&
    ay + ah + pad > by - CARD_HEADER_HEIGHT;

  // Work on mutable copy of node positions
  const working = existingNodes.map((n) => ({ ...n }));
  const byId = new Map(working.map((n) => [n.id, n]));

  // Keep track of which rects are "obstacles" pushing other trees right
  const pushedGroups = new Set<string>();

  const shiftGroupRight = (groupIds: Set<string>, dx: number) => {
    if (dx <= 0) return;
    for (const id of groupIds) {
      const n = byId.get(id);
      if (n) n.x = Math.round(n.x + dx);
    }
  };

  // Step 1: Push any non-protected branch/tree blocking the new child's ideal rect
  for (let pass = 0; pass < 10; pass++) {
    const blocker = working.find(
      (n) =>
        !protectedIds.has(n.id) &&
        !directChildIds.has(n.id) &&
        rectsOverlap(idealX, idealY, width, height, n.x, n.y, n.width, n.height)
    );
    if (!blocker) break;

    const group = getMovableBranchGroup(blocker.id);
    if (group.has(parent.id)) break;
    const groupKey = Array.from(group).sort().join(',');
    const dx = Math.ceil(idealX + width + gapX - blocker.x);
    if (dx <= 0) break;
    shiftGroupRight(group, dx);
    pushedGroups.add(groupKey);

    // Step 2: Cascade-push any further-right branches/trees that our shifted group now collides with
    const activeShiftQueue: Array<Set<string>> = [group];
    for (let cascade = 0; cascade < 16 && activeShiftQueue.length > 0; cascade++) {
      const movedGroup = activeShiftQueue.shift()!;
      const movedNodes = Array.from(movedGroup)
        .map((id) => byId.get(id))
        .filter(Boolean) as CanvasFrameNode[];

      for (const moved of movedNodes) {
        const hit = working.find(
          (other) =>
            !movedGroup.has(other.id) &&
            !protectedIds.has(other.id) &&
            !directChildIds.has(other.id) &&
            rectsOverlap(
              moved.x,
              moved.y,
              moved.width,
              moved.height,
              other.x,
              other.y,
              other.width,
              other.height
            )
        );
        if (hit) {
          const hitGroup = getMovableBranchGroup(hit.id);
          if (hitGroup.has(parent.id) || hitGroup.has(moved.id)) continue;
          const cascadeDx = Math.ceil(moved.x + moved.width + gapX - hit.x);
          if (cascadeDx > 0) {
            shiftGroupRight(hitGroup, cascadeDx);
            activeShiftQueue.push(hitGroup);
          }
        }
      }
    }
  }

  // Final safety fallback if a protected ancestor itself somehow overlapped
  let finalX = idealX;
  for (let attempts = 0; attempts < 12; attempts++) {
    const overlaps = working.some((n) =>
      rectsOverlap(finalX, idealY, width, height, n.x, n.y, n.width, n.height)
    );
    if (!overlaps) break;
    finalX += width + gapX;
  }

  // Only allocate new node objects if anything actually moved
  const anyShifted = working.some((n, idx) => n.x !== existingNodes[idx].x || n.y !== existingNodes[idx].y);
  return {
    x: Math.round(finalX),
    y: Math.round(idealY),
    shiftedNodes: anyShifted ? working : existingNodes,
  };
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

  const fromAnchors = [
    { x: fromCx, y: from.y - CARD_HEADER_HEIGHT, nx: 0, ny: -1 },
    { x: fromCx, y: from.y + from.height, nx: 0, ny: 1 },
    { x: from.x, y: fromCy, nx: -1, ny: 0 },
    { x: from.x + from.width, y: fromCy, nx: 1, ny: 0 },
  ];

  const toAnchors = [
    { x: toCx, y: to.y - CARD_HEADER_HEIGHT - 6, nx: 0, ny: -1 },
    { x: toCx, y: to.y + to.height + 6, nx: 0, ny: 1 },
    { x: to.x - 6, y: toCy, nx: -1, ny: 0 },
    { x: to.x + to.width + 6, y: toCy, nx: 1, ny: 0 },
  ];

  let bestFrom = fromAnchors[1];
  let bestTo = toAnchors[0];
  let bestDistSq = Infinity;

  for (const s of fromAnchors) {
    for (const t of toAnchors) {
      const ddx = t.x - s.x;
      const ddy = t.y - s.y;
      const dSq = ddx * ddx + ddy * ddy;
      if (dSq < bestDistSq) {
        bestDistSq = dSq;
        bestFrom = s;
        bestTo = t;
      }
    }
  }

  const dist = Math.sqrt(bestDistSq);
  const offset = Math.max(55, Math.min(220, dist * 0.4));

  const startX = bestFrom.x;
  const startY = bestFrom.y;
  const endX = bestTo.x;
  const endY = bestTo.y;
  const c1x = startX + bestFrom.nx * offset;
  const c1y = startY + bestFrom.ny * offset;
  const c2x = endX + bestTo.nx * offset;
  const c2y = endY + bestTo.ny * offset;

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
