/**
 * NVK Agent — live plan graph (v0.1.10).
 *
 * Renders the plan DAG from the pipeline's real plan events. Every node
 * state here comes from an event the DAG actually emitted:
 *   pending — in the snapshot, no node event yet (waiting, not started);
 *   running — the DAG started the node (pulsing border = a live state,
 *             not fake progress: nothing advances without an event);
 *   done    — the node completed and its outcome matched its prediction;
 *   failed  — the node failed (its outcome diff is shown);
 *   dropped — a replan removed the node without running it.
 * No timers, no simulated runs, no canned animation. If the pipeline
 * never planned a DAG, the graph says so — an empty plan is an honest
 * empty graph, never a fabricated one.
 */
import { useEffect, useState } from 'react';
import { usePrefersReducedMotion } from '../useReducedMotion';
import {
  getLatestPlanRecord,
  subscribeToPlanEvents,
} from '../../intelligence/pipeline';
import type { PlanSnapshot, PlanStreamNodeEvent } from '../../intelligence/pipeline';
import { layoutPlan, PLAN_NODE_W, PLAN_NODE_H } from './planLayout';

export type NodeViewState = 'pending' | 'running' | 'done' | 'failed' | 'dropped';

export interface LivePlan {
  snapshot: PlanSnapshot | null;
  states: Record<string, { status: NodeViewState; note?: string }>;
}

export function useLivePlan(): LivePlan {
  const [plan, setPlan] = useState<LivePlan>(() => seedFromRecord());
  useEffect(() => {
    setPlan(seedFromRecord());
    return subscribeToPlanEvents((ev) => {
      if (ev.kind === 'snapshot') {
        setPlan({ snapshot: ev.snapshot, states: {} });
        return;
      }
      setPlan((prev) => {
        if (!prev.snapshot || prev.snapshot.runId !== ev.event.runId) return prev;
        return {
          snapshot: prev.snapshot,
          states: {
            ...prev.states,
            [ev.event.nodeId]: { status: ev.event.status, note: ev.event.note },
          },
        };
      });
    });
  }, []);
  return plan;
}

function seedFromRecord(): LivePlan {
  const record = getLatestPlanRecord();
  if (!record) return { snapshot: null, states: {} };
  const states: LivePlan['states'] = {};
  for (const ev of record.nodeEvents) {
    states[ev.nodeId] = { status: ev.status, note: ev.note };
  }
  return { snapshot: record.snapshot, states };
}

const STATUS_STYLE: Record<NodeViewState, React.CSSProperties> = {
  pending: { borderColor: '#334155', color: '#8fa3b8', background: '#0a0f16' },
  running: {
    borderColor: '#34d399',
    color: '#a7f3d0',
    background: '#0a1f16',
    boxShadow: '0 0 12px rgba(52, 211, 153, 0.45)',
  },
  done: { borderColor: '#34d399', color: '#6ee7b7', background: '#0a1a13' },
  failed: { borderColor: '#f87171', color: '#fca5a5', background: '#1f0a0a' },
  dropped: { borderColor: '#fbbf24', color: '#fcd34d', background: '#1f180a' },
};

const STATUS_MARK: Record<NodeViewState, string> = {
  pending: '○',
  running: '●',
  done: '✓',
  failed: '✕',
  dropped: '↷',
};

const STATUS_LABEL: Record<NodeViewState, string> = {
  pending: 'pending — not started',
  running: 'running now',
  done: 'done',
  failed: 'failed',
  dropped: 'dropped — replanned',
};

export function PlanGraphView({ snapshot, states }: LivePlan) {
  // P8 (2026-11-29): reduced motion — a running node still lights the
  // moment its event arrives (STATUS_STYLE border/glow below), it just
  // stops pulsing. HOW it appears changes, never WHETHER or WHEN.
  const reducedMotion = usePrefersReducedMotion();
  if (!snapshot) {
    return (
      <p style={styles.small}>
        No plan yet — run the agent (try a status check) and the live plan
        appears here. A run with no tool work honestly shows an empty plan.
      </p>
    );
  }
  if (snapshot.nodes.length === 0) {
    return (
      <p style={styles.small}>
        Latest run ({new Date(snapshot.at).toLocaleTimeString()}) planned no
        tool work — the answer came directly, with no DAG. Nothing to draw,
        nothing invented.
      </p>
    );
  }
  const layout = layoutPlan(snapshot.nodes);
  const byId = new Map(layout.nodes.map((n) => [n.id, n]));
  return (
    <div>
      <p style={styles.small}>
        Run {snapshot.runId} · {new Date(snapshot.at).toLocaleTimeString()} ·{' '}
        {snapshot.nodes.length} node{snapshot.nodes.length === 1 ? '' : 's'} —{' '}
        states come from the pipeline as it runs.
      </p>
      <div style={{ ...styles.canvas, width: layout.width, height: layout.height }}>
        <svg
          width={layout.width}
          height={layout.height}
          style={{ position: 'absolute', inset: 0, pointerEvents: 'none' }}
        >
          {layout.edges.map((e) => {
            const from = byId.get(e.from);
            const to = byId.get(e.to);
            if (!from || !to) return null;
            const x1 = from.x + PLAN_NODE_W;
            const y1 = from.y + PLAN_NODE_H / 2;
            const x2 = to.x;
            const y2 = to.y + PLAN_NODE_H / 2;
            const mx = (x1 + x2) / 2;
            const fromState = states[e.from]?.status ?? 'pending';
            const stroke = fromState === 'done' ? '#34d399' : fromState === 'failed' ? '#f87171' : '#334155';
            return (
              <path
                key={`${e.from}->${e.to}`}
                d={`M ${x1} ${y1} C ${mx} ${y1}, ${mx} ${y2}, ${x2} ${y2}`}
                fill="none"
                stroke={stroke}
                strokeWidth={1.5}
              />
            );
          })}
        </svg>
        {layout.nodes.map((n) => {
          const st = states[n.id] ?? { status: 'pending' as NodeViewState };
          return (
            <div
              key={n.id}
              title={`${n.tool} — ${STATUS_LABEL[st.status]}${st.note ? `: ${st.note}` : ''}`}
              style={{
                ...styles.node,
                ...STATUS_STYLE[st.status],
                left: n.x,
                top: n.y,
                animation: st.status === 'running' && !reducedMotion ? 'plan-node-pulse 1.2s ease-in-out infinite' : undefined,
              }}
            >
              <span style={styles.mark}>{STATUS_MARK[st.status]}</span>
              <span style={styles.nodeText}>
                <strong>{n.tool}</strong>
                <span style={styles.nodeId}>{n.id}</span>
              </span>
              <span style={styles.nodeState}>{STATUS_LABEL[st.status]}</span>
            </div>
          );
        })}
      </div>
      <style>{`@keyframes plan-node-pulse { 0%, 100% { box-shadow: 0 0 6px rgba(52, 211, 153, 0.25); } 50% { box-shadow: 0 0 16px rgba(52, 211, 153, 0.6); } }`}</style>
    </div>
  );
}

/** The live plan graph: subscribes to the pipeline and renders its real plan. */
export function LivePlanGraph() {
  const plan = useLivePlan();
  return <PlanGraphView snapshot={plan.snapshot} states={plan.states} />;
}

const styles: Record<string, React.CSSProperties> = {
  // tabular-nums (P8): the run id / time / node count update live —
  // fixed-width digits so they do not jitter as values change.
  small: { fontSize: 13, color: '#8fa3b8', fontVariantNumeric: 'tabular-nums' },
  canvas: { position: 'relative', marginTop: 8, overflowX: 'auto', maxWidth: '100%' },
  node: {
    position: 'absolute',
    width: PLAN_NODE_W,
    height: PLAN_NODE_H,
    border: '1px solid',
    borderRadius: 8,
    display: 'flex',
    alignItems: 'center',
    gap: 8,
    padding: '0 10px',
    boxSizing: 'border-box',
    fontSize: 13,
  },
  mark: { fontSize: 15, lineHeight: 1 },
  nodeText: { display: 'flex', flexDirection: 'column', minWidth: 0, flex: 1 },
  nodeId: { fontSize: 11, color: '#8fa3b8', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
  nodeState: { fontSize: 11, opacity: 0.85, whiteSpace: 'nowrap' },
};
