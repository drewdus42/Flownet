import { Workspace } from '../types';

type SplitWorkspaceLike = Pick<
  Workspace,
  'savedSplitNodeIds' | 'savedSplitGroups' | 'nodes'
>;

/**
 * Normalize a workspace's saved split-view groups.
 * Automatically reads legacy `savedSplitNodeIds` if `savedSplitGroups` is absent,
 * removes deleted node IDs, prevents a frame from belonging to multiple groups,
 * and drops groups with fewer than 2 frames.
 */
export function getWorkspaceSplitGroups(ws: SplitWorkspaceLike): string[][] {
  const validNodeIds = new Set(ws.nodes.map((n) => n.id));
  const rawGroups: string[][] = Array.isArray(ws.savedSplitGroups)
    ? ws.savedSplitGroups
    : ws.savedSplitNodeIds && ws.savedSplitNodeIds.length >= 2
    ? [ws.savedSplitNodeIds]
    : [];

  const claimed = new Set<string>();
  const normalized: string[][] = [];

  for (const group of rawGroups) {
    if (!Array.isArray(group)) continue;
    const cleaned: string[] = [];
    for (const id of group) {
      if (validNodeIds.has(id) && !claimed.has(id)) {
        claimed.add(id);
        cleaned.push(id);
      }
    }
    if (cleaned.length >= 2) {
      normalized.push(cleaned);
    }
  }

  return normalized;
}

/** Map each node ID in a saved split group to its 1-based group number (1, 2, 3...). */
export function getSplitGroupNumberMap(groups: string[][]): Map<string, number> {
  const map = new Map<string, number>();
  for (let i = 0; i < groups.length; i++) {
    const groupNum = i + 1;
    for (const id of groups[i]) {
      map.set(id, groupNum);
    }
  }
  return map;
}

/** Return the saved split group containing `nodeId`, or null if not in any group. */
export function findSplitGroupForNode(
  ws: SplitWorkspaceLike,
  nodeId: string
): string[] | null {
  const groups = getWorkspaceSplitGroups(ws);
  return groups.find((g) => g.includes(nodeId)) || null;
}

/** Apply a normalized group list back to workspace fields (clears legacy field). */
export function applySplitGroupsToWorkspace(
  ws: Workspace,
  groups: string[][]
): Workspace {
  const cleaned = groups.filter((g) => g.length >= 2);
  return {
    ...ws,
    savedSplitNodeIds: undefined,
    savedSplitGroups: cleaned.length > 0 ? cleaned : undefined,
  };
}

/**
 * Remove the given node IDs from all split groups in the workspace.
 * Groups that drop below 2 frames are removed.
 */
export function removeNodesFromSplitGroups(
  ws: Workspace,
  removeIds: Set<string>
): Workspace {
  const groups = getWorkspaceSplitGroups(ws);
  if (groups.length === 0 && !ws.savedSplitNodeIds) return ws;
  const next = groups
    .map((g) => g.filter((id) => !removeIds.has(id)))
    .filter((g) => g.length >= 2);
  return applySplitGroupsToWorkspace(ws, next);
}

/**
 * Insert or update a saved split group in the workspace.
 * If `anchorId` (or any frame in `groupIds`) already belongs to an existing group,
 * that group is updated in-place to preserve its group number. Otherwise a new
 * group is appended with the next available number.
 */
export function upsertSplitGroup(
  ws: Workspace,
  groupIds: string[],
  anchorId?: string
): Workspace {
  const validNodeIds = new Set(ws.nodes.map((n) => n.id));
  const uniqueGroup: string[] = [];
  for (const id of groupIds) {
    if (validNodeIds.has(id) && !uniqueGroup.includes(id)) {
      uniqueGroup.push(id);
    }
  }
  if (uniqueGroup.length < 2) return ws;

  const uniqueSet = new Set(uniqueGroup);
  const existing = getWorkspaceSplitGroups(ws);
  let targetIdx = anchorId ? existing.findIndex((g) => g.includes(anchorId)) : -1;
  if (targetIdx === -1) {
    targetIdx = existing.findIndex((g) => g.some((id) => uniqueSet.has(id)));
  }

  const next: string[][] = [];
  if (targetIdx === -1) {
    for (const g of existing) {
      const filtered = g.filter((id) => !uniqueSet.has(id));
      if (filtered.length >= 2) next.push(filtered);
    }
    next.push(uniqueGroup);
  } else {
    for (let i = 0; i < existing.length; i++) {
      if (i === targetIdx) {
        next.push(uniqueGroup);
      } else {
        const filtered = existing[i].filter((id) => !uniqueSet.has(id));
        if (filtered.length >= 2) next.push(filtered);
      }
    }
  }

  return applySplitGroupsToWorkspace(ws, next);
}
