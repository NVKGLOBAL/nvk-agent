/**
 * NVK Agent — escalation tracker tests (AETHER Phase 1, Step 3).
 *
 * Covers the Agent-side counterpart of the REALWORK telemetry schema
 * v1.1.0 (same triggers, layers, `escalated` shape, per-tier MSWHI):
 * the pure classifier, the tracker (switch / redundant / streak
 * math), and the pilot's Tier 1 → Tier 2 retry mode with fake
 * engines. No model, no network, no sidecar.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ESCALATION_TRIGGERS,
  EscalationTracker,
  VERIFICATION_LAYERS,
  classifyEscalationSignal,
  computeMswhiByTier,
} from '../src/intelligence/escalation';
import {
  runPilotTasksWithEscalation,
  type PilotEngineLike,
} from '../src/intelligence/webllm-pilot';

/* --- 1. Classifier ------------------------------------------------------- */

test('escalation: classifier — one trigger per turn, most specific wins', () => {
  const base = {
    parseFailed: false,
    identicalRepeat: false,
    verifierFailed: false,
    needsFrontier: false,
  };
  assert.equal(classifyEscalationSignal(base), null, 'a plain failure is not a signal');
  assert.equal(
    classifyEscalationSignal({ ...base, parseFailed: true }),
    'parse_failure',
  );
  assert.equal(
    classifyEscalationSignal({ ...base, verifierFailed: true }),
    'verifier_failure',
  );
  assert.equal(
    classifyEscalationSignal({ ...base, parseFailed: true, identicalRepeat: true }),
    'identical_retry',
    'identical repeat wins over the parse failure on the same turn',
  );
  assert.equal(
    classifyEscalationSignal({ ...base, parseFailed: true, verifierFailed: true }),
    'verifier_failure',
  );
  assert.equal(
    classifyEscalationSignal({ ...base, needsFrontier: true, atStart: true }),
    'needs_frontier',
  );
  assert.equal(
    classifyEscalationSignal({ ...base, needsFrontier: true, atStart: false }),
    null,
    'needs_frontier only counts at run start',
  );
  assert.deepEqual(
    [...ESCALATION_TRIGGERS],
    ['parse_failure', 'identical_retry', 'verifier_failure', 'needs_frontier'],
  );
  assert.deepEqual(
    [...VERIFICATION_LAYERS],
    ['deterministic', 'second_model_judge', 'retrieval_citation'],
  );
});

/* --- 2. Tracker ---------------------------------------------------------- */

test('escalation: tracker switches tiers and splits MSWHI at the escalation', () => {
  const t = new EscalationTracker();
  t.actionExecuted({ step: 1, tool: 'list_files' });
  assert.equal(t.currentTier, 'tier1');
  const ev = t.escalate({ trigger: 'parse_failure', layer: 'deterministic', failureId: 'F1', step: 2 });
  assert.equal(ev.type, 'escalated');
  assert.equal(ev.trigger, 'parse_failure');
  assert.equal(ev.layer, 'deterministic');
  assert.equal(ev.fromTier, 'tier1');
  assert.equal(ev.toTier, 'tier2');
  assert.equal(ev.redundant, false);
  assert.equal(t.currentTier, 'tier2');
  t.actionExecuted({ step: 3, tool: 'write_file' });
  const s = t.summary();
  assert.deepEqual(s.mswhiByTier, { tier1: 1, tier2: 1 });
  assert.equal(s.mswhi, 2, 'global MSWHI is the same streak, split');
  assert.equal(s.escalationCount, 1);
  assert.equal(s.schemaVersion, '1.1.0');
  assert.equal(s.events.filter((e) => e.type === 'escalated').length, 1);
});

test('escalation: unknown trigger / layer throws; wrong fromTier throws', () => {
  const t = new EscalationTracker();
  assert.throws(
    () => t.escalate({ trigger: 'vibes' as never, layer: 'deterministic' }),
    /unknown escalation trigger/,
  );
  assert.throws(
    () => t.escalate({ trigger: 'parse_failure', layer: 'magic' as never }),
    /unknown verification layer/,
  );
  assert.throws(
    () => t.escalate({ trigger: 'parse_failure', layer: 'deterministic', fromTier: 'tier2' }),
    /does not match current tier/,
  );
});

test('escalation: second trigger at Tier 2 is recorded redundant, streak untouched', () => {
  const t = new EscalationTracker();
  t.actionExecuted({ step: 1, tool: 'list_files' });
  t.escalate({ trigger: 'parse_failure', layer: 'deterministic', step: 2 });
  t.actionExecuted({ step: 3, tool: 'write_file' });
  const ev2 = t.escalate({ trigger: 'verifier_failure', layer: 'deterministic', step: 4 });
  assert.equal(ev2.redundant, true);
  t.actionExecuted({ step: 5, tool: 'read_file' });
  const s = t.summary();
  assert.deepEqual(s.mswhiByTier, { tier1: 1, tier2: 2 });
  assert.equal(s.escalationCount, 2);
  assert.equal(s.mswhi, 3);
});

test('escalation: computeMswhiByTier — no escalation, at-start routing, non-autonomous break', () => {
  assert.deepEqual(
    computeMswhiByTier([
      { seq: 1, at: '', elapsedMs: 0, type: 'action_executed', tier: 'tier1', autonomous: true, tool: 'a', step: 1 },
      { seq: 2, at: '', elapsedMs: 0, type: 'action_executed', tier: 'tier1', autonomous: true, tool: 'b', step: 2 },
    ]),
    { tier1: 2, tier2: 0 },
  );
  assert.deepEqual(
    computeMswhiByTier([
      { seq: 1, at: '', elapsedMs: 0, type: 'escalated', trigger: 'needs_frontier', layer: 'deterministic', fromTier: 'tier1', toTier: 'tier2', failureId: null, step: null, atStart: true, redundant: false },
      { seq: 2, at: '', elapsedMs: 0, type: 'action_executed', tier: 'tier2', autonomous: true, tool: 'a', step: 1 },
      { seq: 3, at: '', elapsedMs: 0, type: 'action_executed', tier: 'tier2', autonomous: true, tool: 'b', step: 2 },
    ]),
    { tier1: 0, tier2: 2 },
  );
  assert.deepEqual(
    computeMswhiByTier([
      { seq: 1, at: '', elapsedMs: 0, type: 'action_executed', tier: 'tier1', autonomous: true, tool: 'a', step: 1 },
      { seq: 2, at: '', elapsedMs: 0, type: 'escalated', trigger: 'parse_failure', layer: 'deterministic', fromTier: 'tier1', toTier: 'tier2', failureId: 'F1', step: 2, atStart: false, redundant: false },
      { seq: 3, at: '', elapsedMs: 0, type: 'action_executed', tier: 'tier2', autonomous: true, tool: 'b', step: 3 },
      { seq: 4, at: '', elapsedMs: 0, type: 'action_executed', tier: 'tier2', autonomous: false, tool: 'c', step: 4 },
      { seq: 5, at: '', elapsedMs: 0, type: 'action_executed', tier: 'tier2', autonomous: true, tool: 'd', step: 5 },
    ]),
    { tier1: 1, tier2: 1 },
  );
});

test('escalation: needs_frontier at start routes the whole run to Tier 2', () => {
  const t = new EscalationTracker();
  t.escalate({ trigger: 'needs_frontier', layer: 'deterministic', atStart: true });
  t.actionExecuted({ step: 1, tool: 'list_files' });
  t.actionExecuted({ step: 2, tool: 'write_file' });
  const s = t.summary();
  assert.deepEqual(s.mswhiByTier, { tier1: 0, tier2: 2 });
  assert.equal(s.currentTier, 'tier2');
});

/* --- 3. Pilot escalation mode -------------------------------------------- */

function fakePilotEngine(
  replies: string[],
): PilotEngineLike & { calls: number } {
  const queue = [...replies];
  const engine: PilotEngineLike & { calls: number } = {
    calls: 0,
    isReady: () => true,
    async generate() {
      engine.calls += 1;
      const text = queue.shift();
      if (text === undefined) throw new Error('fake engine ran out of replies');
      return { text, tokensPerSecond: 30, elapsedMs: 100 };
    },
  };
  return engine;
}

const GOOD_LIST = '{"tool": "list_files", "args": {}}';
const GOOD_READ = '{"tool": "read_file", "args": {"path": "package.json"}}';

test('pilot-escalation: all parse on Tier 1 — no escalation, all tier1', async () => {
  const tier1 = fakePilotEngine([GOOD_LIST, GOOD_READ]);
  const tier2 = fakePilotEngine([]);
  const summary = await runPilotTasksWithEscalation(
    tier1,
    'tier1-test',
    tier2,
    'tier2-test',
    [
      { id: 'T01', instruction: 'List the files.', expectTool: 'list_files' },
      { id: 'T02', instruction: 'Read package.json.', expectTool: 'read_file' },
    ],
  );
  assert.equal(summary.parsed, 2);
  assert.equal(summary.parseRate, 1);
  assert.equal(summary.rescued, 0);
  assert.equal(summary.escalation.escalationCount, 0);
  assert.deepEqual(summary.escalation.mswhiByTier, { tier1: 2, tier2: 0 });
  assert.equal(tier2.calls, 0, 'Tier 2 is never called when Tier 1 parses');
  assert.deepEqual(
    summary.results.map((r) => r.tier),
    ['tier1', 'tier1'],
  );
});

test('pilot-escalation: Tier 1 parse failure escalates, Tier 2 retry rescues', async () => {
  const tier1 = fakePilotEngine(['not json at all', GOOD_READ]);
  const tier2 = fakePilotEngine([GOOD_LIST]);
  const summary = await runPilotTasksWithEscalation(
    tier1,
    'tier1-test',
    tier2,
    'tier2-test',
    [
      { id: 'T01', instruction: 'List the files.', expectTool: 'list_files' },
      { id: 'T02', instruction: 'Read package.json.', expectTool: 'read_file' },
    ],
  );
  assert.equal(summary.parsed, 2);
  assert.equal(summary.rescued, 1);
  assert.equal(summary.escalation.escalationCount, 1);
  assert.equal(summary.escalation.escalations[0].trigger, 'parse_failure');
  assert.equal(summary.escalation.escalations[0].layer, 'deterministic');
  assert.deepEqual(
    summary.escalation.mswhiByTier,
    { tier1: 1, tier2: 1 },
    'Tier 2 rescue + the later Tier 1 parse, stamped by producing tier',
  );
  assert.equal(summary.results[0].tier, 'tier2');
  assert.equal(summary.results[0].escalated, true);
  assert.equal(
    summary.results[1].tier,
    'tier1',
    'tasks are independent: a later task re-attempts Tier 1 even after an earlier task escalated',
  );
  assert.equal(summary.results[1].escalated, false);
});

test('pilot-escalation: Tier 2 also fails to parse — task fails, no second retry', async () => {
  const tier1 = fakePilotEngine(['garbage one']);
  const tier2 = fakePilotEngine(['garbage two']);
  const summary = await runPilotTasksWithEscalation(
    tier1,
    'tier1-test',
    tier2,
    'tier2-test',
    [{ id: 'T01', instruction: 'List the files.', expectTool: 'list_files' }],
  );
  assert.equal(summary.parsed, 0);
  assert.equal(summary.rescued, 0);
  assert.equal(summary.escalation.escalationCount, 1);
  assert.equal(tier1.calls, 1);
  assert.equal(tier2.calls, 1, 'exactly one Tier 2 retry, no more');
  assert.equal(summary.results[0].ok, false);
});

test('pilot-escalation: unready engine throws (not a 0% parse rate)', async () => {
  const ready = fakePilotEngine([GOOD_LIST]);
  const notReady: PilotEngineLike = { isReady: () => false, generate: ready.generate };
  await assert.rejects(
    () =>
      runPilotTasksWithEscalation(ready, 't1', notReady, 't2', [
        { id: 'T01', instruction: 'List.', expectTool: 'list_files' },
      ]),
    /Tier 2 engine is not ready/,
  );
  await assert.rejects(
    () =>
      runPilotTasksWithEscalation(notReady, 't1', ready, 't2', [
        { id: 'T01', instruction: 'List.', expectTool: 'list_files' },
      ]),
    /Tier 1 engine is not ready/,
  );
});
