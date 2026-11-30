/**
 * NVK Agent — live plan graph layout (v0.1.10).
 *
 * Pure function: a plan DAG's nodes laid out in columns by dependency
 * depth (depth = longest path from a root, 0 = no dependencies), rows
 * within a column in topological order. Ordering is fail-closed — a
 * cycle or a missing dependency throws via topologicalOrder, and the
 * graph renders nothing rather than a guessed layout.
 *
 * No timers, no animation state, no simulated progress live here: the
 * layout only positions nodes; their state comes from real plan events
 * (see PlanGraph.tsx).
 */
import { topologicalOrder } from '../../intelligence/planDAG';
import type { PlanNode } from '../../intelligence/planDAG';

export interface LayoutNode {
  id: string;
  tool: string;
  depth: number;
  x: number;
  y: number;
}

export interface LayoutEdge {
  from: string;
  to: string;
}

export interface PlanLayout {
  nodes: LayoutNode[];
  edges: LayoutEdge[];
  width: number;
  height: number;
}

export const PLAN_NODE_W = 176;
export const PLAN_NODE_H = 46;
export const PLAN_COL_GAP = 56;
export const PLAN_ROW_GAP = 12;

export function layoutPlan(
  nodes: { id: string; tool: string; dependsOn: string[] }[],
): PlanLayout {
  if (nodes.length === 0) return { nodes: [], edges: [], width: 0, height: 0 };
  // Fail-closed ordering: throws on a cycle or a missing dependency.
  const ordered = topologicalOrder(
    nodes.map((n) => ({ ...n, args: {}, predicted: null }) as PlanNode),
  );
  const depth = new Map<string, number>();
  for (const n of ordered) {
    depth.set(
      n.id,
      n.dependsOn.length === 0
        ? 0
        : Math.max(...n.dependsOn.map((d) => (depth.get(d) ?? 0) + 1)),
    );
  }
  const columns = new Map<number, string[]>();
  for (const n of ordered) {
    const d = depth.get(n.id) ?? 0;
    const col = columns.get(d) ?? [];
    col.push(n.id);
    columns.set(d, col);
  }
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const laid: LayoutNode[] = [];
  for (const [d, ids] of [...columns.entries()].sort((a, b) => a[0] - b[0])) {
    ids.forEach((id, row) => {
      const n = byId.get(id)!;
      laid.push({
        id,
        tool: n.tool,
        depth: d,
        x: d * (PLAN_NODE_W + PLAN_COL_GAP),
        y: row * (PLAN_NODE_H + PLAN_ROW_GAP),
      });
    });
  }
  const edges: LayoutEdge[] = [];
  for (const n of nodes) {
    for (const dep of n.dependsOn) edges.push({ from: dep, to: n.id });
  }
  const maxDepth = Math.max(...laid.map((n) => n.depth));
  const maxRows = Math.max(...[...columns.values()].map((c) => c.length));
  return {
    nodes: laid,
    edges,
    width: (maxDepth + 1) * PLAN_NODE_W + maxDepth * PLAN_COL_GAP,
    height: maxRows * PLAN_NODE_H + (maxRows - 1) * PLAN_ROW_GAP,
  };
}
