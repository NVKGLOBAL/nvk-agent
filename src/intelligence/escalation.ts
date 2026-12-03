/**
 * NVK Agent — escalation tracker (AETHER Phase 1, Step 3, 2026-12-02).
 *
 * The Agent-side counterpart of the REALWORK telemetry schema v1.1.0
 * (docs/TELEMETRY-SCHEMA-2026-12-02.md §8, branch
 * observability/escalation-telemetry): the same four triggers, the
 * same verification layers, the same `escalated` event shape, and the
 * same per-tier MSWHI rule — a Tier 1 streak that escalates ends at
 * the escalation point; the Tier 2 streak starts there. The two
 * implementations are parallel (the Agent cannot import Node harness
 * code); the tests pin the shared shape so they cannot drift silently.
 *
 * Triggers (scope §3 — binary, first occurrence):
 *   parse_failure    — a model reply did not parse as one JSON action.
 *   identical_retry  — the same broken reply repeated (most specific
 *                      trigger wins over parse_failure for that turn).
 *   verifier_failure — a deterministic assertion failed mid-run (an
 *                      invalid-JSON file read, a failing test suite).
 *   needs_frontier   — task-type routing decided before the first
 *                      action (the run starts at Tier 2).
 * Verification layers:
 *   deterministic      — the trigger above, decided by code.
 *   second_model_judge — the Tier 2 model second-checked the run
 *                      (model-judge.ts); the judge never overrides the
 *                      deterministic verdict.
 *   retrieval_citation — not implemented: no RAG exists in the Agent.
 *
 * Observation only: this tracker never changes what the run does —
 * it records the tier the run is on and why it moved. The caller
 * decides the routing; the tracker is the record.
 */

export const ESCALATION_TRIGGERS = [
  'parse_failure',
  'identical_retry',
  'verifier_failure',
  'needs_frontier',
] as const;

export type EscalationTrigger = (typeof ESCALATION_TRIGGERS)[number];

export const VERIFICATION_LAYERS = [
  'deterministic',
  'second_model_judge',
  'retrieval_citation',
] as const;

export type VerificationLayer = (typeof VERIFICATION_LAYERS)[number];

/** Model tiers. NOT the risk tiers (riskTiers.ts 0/1/2, approval) — these are inference tiers. */
export type InferenceTier = 'tier1' | 'tier2';

export interface EscalationEvent {
  seq: number;
  at: string;
  elapsedMs: number;
  type: 'escalated';
  trigger: EscalationTrigger;
  layer: VerificationLayer;
  fromTier: InferenceTier;
  toTier: 'tier2';
  failureId: string | null;
  step: number | null;
  atStart: boolean;
  redundant: boolean;
  detail?: string;
}

export interface EscalationActionEvent {
  seq: number;
  at: string;
  elapsedMs: number;
  type: 'action_executed';
  tier: InferenceTier;
  autonomous: boolean;
  tool: string | null;
  step: number | null;
}

export type EscalationTrackerEvent = EscalationEvent | EscalationActionEvent;

export interface EscalationSummary {
  schemaVersion: '1.1.0';
  /** Global MSWHI — the same streak, split at the escalation. */
  mswhi: number;
  mswhiByTier: { tier1: number; tier2: number };
  escalationCount: number;
  currentTier: InferenceTier;
  escalations: EscalationEvent[];
  events: EscalationTrackerEvent[];
}

/**
 * Classify one turn's signals into a single trigger. One escalation
 * per turn at most — the most specific trigger wins. Priority:
 * needs_frontier (at start only) > identical_retry > verifier_failure
 * > parse_failure. A plain tool failure is NOT a signal (it is not a
 * verifier failure) and returns null.
 */
export function classifyEscalationSignal(input: {
  parseFailed: boolean;
  identicalRepeat: boolean;
  verifierFailed: boolean;
  needsFrontier: boolean;
  atStart?: boolean;
}): EscalationTrigger | null {
  if (input.needsFrontier === true && input.atStart === true) return 'needs_frontier';
  if (input.identicalRepeat === true) return 'identical_retry';
  if (input.verifierFailed === true) return 'verifier_failure';
  if (input.parseFailed === true) return 'parse_failure';
  return null;
}

/** Per-tier MSWHI from a tracker event log (pure, shared rule). */
export function computeMswhiByTier(
  events: EscalationTrackerEvent[],
): { tier1: number; tier2: number } {
  let tier1 = 0;
  let tier2 = 0;
  let segment: InferenceTier = 'tier1';
  for (const e of events) {
    if (e.type === 'escalated') {
      if (!e.redundant) segment = e.toTier;
      continue;
    }
    if (e.type === 'action_executed') {
      if (e.autonomous === false) break;
      const tier = e.tier ?? segment;
      if (tier === 'tier1') tier1 += 1;
      else tier2 += 1;
    }
  }
  return { tier1, tier2 };
}

export class EscalationTracker {
  readonly schemaVersion = '1.1.0' as const;
  currentTier: InferenceTier = 'tier1';
  escalations: EscalationEvent[] = [];
  events: EscalationTrackerEvent[] = [];
  private startedAtMs = Date.now();
  private actionSeq = 0;

  private recordAction(
    event: Omit<EscalationActionEvent, 'seq' | 'at' | 'elapsedMs'>,
  ): EscalationActionEvent {
    const full: EscalationActionEvent = {
      seq: this.events.length + 1,
      at: new Date().toISOString(),
      elapsedMs: Date.now() - this.startedAtMs,
      ...event,
    };
    this.events.push(full);
    return full;
  }

  /** One autonomous (or, rarely, non-autonomous) action executed. Stamped with the tier in force — unless the caller passes `tier` explicitly. The harness behaviour is the default (after an escalation, actions ARE Tier 2 actions). The pilot passes the producing tier explicitly: its tasks are independent, so a later task re-attempts Tier 1 even after an earlier task escalated. */
  actionExecuted(input: {
    step?: number | null;
    autonomous?: boolean;
    tool?: string | null;
    tier?: InferenceTier;
  } = {}): EscalationActionEvent {
    this.actionSeq += 1;
    return this.recordAction({
      type: 'action_executed',
      tier: input.tier ?? this.currentTier,
      autonomous: input.autonomous ?? true,
      tool: input.tool ?? null,
      step: input.step ?? this.actionSeq,
    });
  }

  /**
   * Record an escalation. The first trigger switches tiers; later
   * triggers are recorded with redundant:true and do not reset the
   * Tier 2 streak. Throws on an unknown trigger/layer (a typo must
   * never be silently filed). fromTier defaults to the current tier;
   * an explicit fromTier that does not match the current tier throws.
   */
  escalate(input: {
    trigger: EscalationTrigger;
    layer: VerificationLayer;
    fromTier?: InferenceTier;
    failureId?: string | null;
    step?: number | null;
    atStart?: boolean;
    detail?: string | null;
  }): EscalationEvent {
    const { trigger, layer } = input;
    if (!(ESCALATION_TRIGGERS as readonly string[]).includes(trigger)) {
      throw new Error(
        `unknown escalation trigger: ${trigger} (expected one of ${ESCALATION_TRIGGERS.join(', ')})`,
      );
    }
    if (!(VERIFICATION_LAYERS as readonly string[]).includes(layer)) {
      throw new Error(
        `unknown verification layer: ${layer} (expected one of ${VERIFICATION_LAYERS.join(', ')})`,
      );
    }
    const fromTier = input.fromTier ?? this.currentTier;
    if (fromTier !== this.currentTier) {
      throw new Error(
        `escalate fromTier ${fromTier} does not match current tier ${this.currentTier}`,
      );
    }
    const redundant = this.currentTier === 'tier2';
    const event: EscalationEvent = {
      seq: this.events.length + 1,
      at: new Date().toISOString(),
      elapsedMs: Date.now() - this.startedAtMs,
      type: 'escalated',
      trigger,
      layer,
      fromTier,
      toTier: 'tier2',
      failureId: input.failureId ?? null,
      step: input.step ?? null,
      atStart: input.atStart ?? false,
      redundant,
      ...(input.detail !== null && input.detail !== undefined
        ? { detail: String(input.detail).slice(0, 300) }
        : {}),
    };
    this.events.push(event);
    this.escalations.push(event);
    if (!redundant) this.currentTier = 'tier2';
    return event;
  }

  /** Per-tier MSWHI + the global streak (same number, split). */
  mswhiByTier(): { tier1: number; tier2: number } {
    return computeMswhiByTier(this.events);
  }

  mswhi(): number {
    const split = this.mswhiByTier();
    return split.tier1 + split.tier2;
  }

  summary(): EscalationSummary {
    const split = this.mswhiByTier();
    return {
      schemaVersion: this.schemaVersion,
      mswhi: split.tier1 + split.tier2,
      mswhiByTier: split,
      escalationCount: this.escalations.length,
      currentTier: this.currentTier,
      escalations: [...this.escalations],
      events: [...this.events],
    };
  }
}
