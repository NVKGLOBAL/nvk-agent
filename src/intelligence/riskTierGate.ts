/**
 * NVK Agent — Risk-Tiered Approval Engine: the gate (runtime side).
 *
 * The classifier (riskTiers.ts) decides the tier; this module owns the
 * runtime behaviour:
 *   Tier 0 — emitRiskTierTrace: appends an intent + action + state record
 *     to the observer trace ring buffer and notifies HUD/timeline
 *     subscribers. The plan graph already renders the tool node that ran;
 *     the trace is what makes the tier visible on it (HUD trace list).
 *   Tier 1 — notifyRiskTierToast: same trace record, plus a dismissible
 *     toast in the observer HUD. Execution is NOT paused.
 *   Tier 2 — recordTier2Pending: creates a real permission-gate request
 *     (category 'tool') AND a pending-diff record carrying the exact
 *     before/after diff. The HUD shows the diff; Approve approves the
 *     underlying permission request — it never executes anything. The
 *     blocked caller re-issues with the approval id (one-shot, one
 *     session, per permissions.ts).
 *
 * No import from tools.ts / pipeline.ts here (they import this module) —
 * no import cycle. Listeners never break the gate.
 */
import { permissionGate } from './permissions';
import type { RiskTier, PendingDiffLine } from './riskTiers';

export interface RiskTierTrace {
  id: string;
  at: number;
  action: string;
  tier: RiskTier;
  /** What goal is active (the intent, e.g. 'web-search'). */
  intent: string;
  /** What the agent did / is about to do. */
  actionDetail: string;
  /** What artifacts/state resulted (or 'pending approval' for Tier 2). */
  state: string;
}

export interface RiskTierToast extends RiskTierTrace {
  dismissed: boolean;
}

export interface Tier2Pending {
  id: string;
  at: number;
  action: string;
  tier: 2;
  /** The permission-gate request the HUD approves/denies. */
  permissionRequestId: string;
  diff: PendingDiffLine[];
  rationale: string;
  status: 'pending' | 'approved' | 'denied';
}

const MAX_TRACE = 50;

const traces: RiskTierTrace[] = [];
const toasts: RiskTierToast[] = [];
const pending = new Map<string, Tier2Pending>();

type Listener = () => void;
const listeners = new Set<Listener>();

function notify() {
  listeners.forEach((fn) => {
    try {
      fn();
    } catch {
      /* listeners never break the gate */
    }
  });
}

export function subscribeRiskTier(fn: Listener): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

let counter = 0;
function nextId(prefix: string): string {
  return `${prefix}-${Date.now()}-${++counter}`;
}

export function emitRiskTierTrace(trace: Omit<RiskTierTrace, 'id' | 'at'>): RiskTierTrace {
  const record: RiskTierTrace = { ...trace, id: nextId('rt'), at: Date.now() };
  traces.unshift(record);
  if (traces.length > MAX_TRACE) traces.length = MAX_TRACE;
  notify();
  return record;
}

export function notifyRiskTierToast(toast: Omit<RiskTierTrace, 'id' | 'at'>): RiskTierToast {
  const record: RiskTierToast = { ...toast, id: nextId('rt-toast'), at: Date.now(), dismissed: false };
  toasts.unshift(record);
  if (toasts.length > 10) toasts.length = 10;
  // A Tier 1 action is also a trace event — the toast is the surfacing.
  traces.unshift(record);
  if (traces.length > MAX_TRACE) traces.length = MAX_TRACE;
  notify();
  return record;
}

export function dismissRiskTierToast(id: string): boolean {
  const toast = toasts.find((t) => t.id === id);
  if (!toast) return false;
  toast.dismissed = true;
  notify();
  return true;
}

export function recordTier2Pending(input: {
  action: string;
  diff: PendingDiffLine[];
  rationale: string;
}): Tier2Pending {
  // A real permission-gate request, so Approve/Deny in the HUD acts on
  // the same object the tool executor checks (permissions.ts).
  const req = permissionGate.requestTool(
    input.action.replace(/^tool:/, ''),
    'tier-2 action',
    `${input.action} — Tier 2: ${input.rationale}`,
  );
  const record: Tier2Pending = {
    id: nextId('rt-pending'),
    at: Date.now(),
    action: input.action,
    tier: 2,
    permissionRequestId: req.id,
    diff: input.diff,
    rationale: input.rationale,
    status: 'pending',
  };
  pending.set(record.id, record);
  emitRiskTierTrace({
    action: input.action,
    tier: 2,
    intent: 'approval',
    actionDetail: `Tier 2 action held for sign-off (${input.action})`,
    state: 'pending approval — nothing executed',
  });
  notify();
  return record;
}

/**
 * Resolve a pending Tier 2 request. Approving grants the one-shot
 * permission-gate approval; it NEVER executes the action — the blocked
 * caller re-issues with the approval id. Denying denies the gate
 * request. Either way the pending record closes.
 */
export function resolveTier2Pending(id: string, decision: 'approved' | 'denied'): boolean {
  const record = pending.get(id);
  if (!record || record.status !== 'pending') return false;
  if (decision === 'approved') permissionGate.approve(record.permissionRequestId);
  else permissionGate.deny(record.permissionRequestId);
  record.status = decision;
  notify();
  return true;
}

export function listRiskTierTraces(): RiskTierTrace[] {
  return [...traces];
}

export function listRiskTierToasts(): RiskTierToast[] {
  return toasts.filter((t) => !t.dismissed);
}

export function listTier2Pending(): Tier2Pending[] {
  return Array.from(pending.values())
    .filter((p) => p.status === 'pending')
    .sort((a, b) => b.at - a.at);
}

export function listTier2History(): Tier2Pending[] {
  return Array.from(pending.values()).sort((a, b) => b.at - a.at);
}

/** Test helper: clear all gate state. */
export function __resetRiskTierGateForTests(): void {
  traces.length = 0;
  toasts.length = 0;
  pending.clear();
}
