import React from 'react';
import { CanvasFrameNode, ProvenanceEdge } from '../types';
import { computeEdgePath } from '../utils/geometry';

interface ProvenanceArrowsProps {
  nodes: CanvasFrameNode[];
  edges: ProvenanceEdge[];
  ancestorEdgeIds: Set<string>;
  descendantEdgeIds: Set<string>;
  hasFocusedNode: boolean;
  accentColor: string;
}

export const ProvenanceArrows: React.FC<ProvenanceArrowsProps> = React.memo(({
  nodes,
  edges,
  ancestorEdgeIds,
  descendantEdgeIds,
  hasFocusedNode,
  accentColor,
}) => {
  const nodeMap = new Map(nodes.map((n) => [n.id, n]));

  return (
    <svg className="provenance-svg" aria-hidden="true">
      <defs>
        <marker
          id="flownet-arrow-default"
          viewBox="0 0 10 10"
          refX="8.5"
          refY="5"
          markerWidth="7"
          markerHeight="7"
          orient="auto-start-reverse"
        >
          <path d="M 1 1.5 L 9 5 L 1 8.5 z" fill="rgba(161, 161, 185, 0.55)" />
        </marker>
        <marker
          id="flownet-arrow-accent"
          viewBox="0 0 10 10"
          refX="8.5"
          refY="5"
          markerWidth="8"
          markerHeight="8"
          orient="auto-start-reverse"
        >
          <path d="M 1 1.5 L 9 5 L 1 8.5 z" fill={accentColor} />
        </marker>
        <marker
          id="flownet-arrow-descendant"
          viewBox="0 0 10 10"
          refX="8.5"
          refY="5"
          markerWidth="7.5"
          markerHeight="7.5"
          orient="auto-start-reverse"
        >
          <path d="M 1 1.5 L 9 5 L 1 8.5 z" fill="#38bdf8" />
        </marker>
      </defs>

      {edges.map((edge) => {
        const from = nodeMap.get(edge.sourceId);
        const to = nodeMap.get(edge.targetId);
        if (!from || !to) return null;

        const { path, startX, startY } = computeEdgePath(from, to);
        const isAncestor = ancestorEdgeIds.has(edge.id);
        const isDescendant = descendantEdgeIds.has(edge.id);
        const dimmed = hasFocusedNode && !isAncestor && !isDescendant;

        const stroke = isAncestor
          ? accentColor
          : isDescendant
          ? '#38bdf8'
          : 'rgba(161, 161, 185, 0.44)';

        const markerEnd = isAncestor
          ? 'url(#flownet-arrow-accent)'
          : isDescendant
          ? 'url(#flownet-arrow-descendant)'
          : 'url(#flownet-arrow-default)';

        return (
          <g
            key={edge.id}
            data-edge-source={edge.sourceId}
            data-edge-target={edge.targetId}
            style={{ opacity: dimmed ? 0.2 : 1, transition: 'opacity 180ms ease' }}
          >
            {(isAncestor || isDescendant) && (
              <path
                d={path}
                fill="none"
                stroke={stroke}
                strokeWidth={7}
                strokeOpacity={0.18}
                strokeLinecap="round"
              />
            )}
            <path
              d={path}
              fill="none"
              stroke={stroke}
              strokeWidth={isAncestor || isDescendant ? 2.6 : 1.9}
              strokeLinecap="round"
              markerEnd={markerEnd}
            />
            <circle cx={startX} cy={startY} r={isAncestor || isDescendant ? 4 : 3} fill={stroke} />
          </g>
        );
      })}
    </svg>
  );
});
