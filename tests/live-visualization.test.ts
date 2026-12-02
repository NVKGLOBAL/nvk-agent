/**
 * NVK Agent — live visualization tests (v0.1.10).
 *
 * Run: npm test
 *
 * The live plan graph + stage timeline render ONLY from real events:
 * PlanDAG node events (running/done/failed/dropped), the pipeline's
 * plan snapshot stream, and the pipeline's stage events. These tests
 * assert the events exist, arrive in the right order, and never invent
 * work — plus that .memory tells the truth about the cloud path.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

import { PlanDAG, topologicalOrder } from '../src/intelligence/planDAG';
import type { PlanNode, PlanNodeEvent } from '../src/intelligence/planDAG';
import { RunBudget } from '../src/intelligence/runBudget';
import { layoutPlan } from '../src/experience/visualizers/planLayout';
import {
  deriveStageStates,
  PIPELINE_STAGES,
} from '../src/experience/visualizers/StageTimeline';
import type { StageEvent } from '../src/intelligence/pipeline';
import {
  runPipeline,
  getGenerationEvents,
  getPlanRecords,
  subscribeToPlanEvents,
} from '../src/intelligence/pipeline';
import { resonanceEffectFromGeneration } from '../src/experience/visualizers/types';
import { settingsStore } from '../src/intelligence/settings';

const here = dirname(fileURLToPath(import.meta.url));

function node(id: string, tool: string, dependsOn: string[] = []): PlanNode {
  return { id, tool, args: {}, predicted: { ok: true, tool }, dependsOn };
}

function dagWithEvents(
  executeTool: (n: PlanNode) => Promise<{ actual: unknown; verified: boolean }>,
  replan: (f: PlanNode, o: unknown, r: PlanNode[]) => PlanNode[] | null,
): { dag: PlanDAG; events: PlanNodeEvent[] } {
  const events: PlanNodeEvent[] = [];
  const dag = new PlanDAG({
    budget: new RunBudget({ maxIterations: 10 }),
    executeTool,
    replan: replan as never,
    onNodeEvent: (ev) => events.push(ev),
  });
  return { dag, events };
}

test('plan events: a succeeding node emits running then done', async () => {
  const { dag, events } = dagWithEvents(
    async () => ({ actual: { ok: true, tool: 'diagnostics' }, verified: true }),
    () => null,
  );
  await dag.run([node('a', 'diagnostics'), node('b', 'report', ['a'])]);
  assert.deepEqual(
    events.map((e) => `${e.nodeId}:${e.status}`),
    ['a:running', 'a:done', 'b:running', 'b:done'],
  );
});

test('plan events: a failing node emits failed and the replan drops it', async () => {
  const { dag, events } = dagWithEvents(
    async (n) => {
      if (n.id === 'bad') throw new Error('tool exploded');
      return { actual: { ok: true, tool: n.tool }, verified: true };
    },
    (_failed, _outcome, remaining) => remaining,
  );
  const results = await dag.run([node('bad', 'web_search'), node('ok', 'diagnostics')]);
  assert.deepEqual(
    events.map((e) => `${e.nodeId}:${e.status}`),
    ['bad:running', 'bad:failed', 'ok:running', 'ok:done'],
  );
  assert.equal(results.find((r) => r.node.id === 'bad')?.replanned, true);
});

test('plan events: a node removed by the replan emits dropped, never pending forever', async () => {
  const { dag, events } = dagWithEvents(
    async (n) => {
      if (n.id === 'bad') throw new Error('tool exploded');
      return { actual: { ok: true, tool: n.tool }, verified: true };
    },
    (_failed, _outcome, remaining) => remaining.filter((n) => n.id !== 'cut'),
  );
  await dag.run([
    node('bad', 'web_search'),
    node('cut', 'diagnostics'),
    node('keep', 'diagnostics'),
  ]);
  assert.deepEqual(
    events.map((e) => `${e.nodeId}:${e.status}`),
    ['bad:running', 'bad:failed', 'cut:dropped', 'keep:running', 'keep:done'],
  );
});

test('plan layout: chain depths 0,1,2 and a diamond groups by depth', () => {
  const chain = layoutPlan([
    { id: 'a', tool: 't', dependsOn: [] },
    { id: 'b', tool: 't', dependsOn: ['a'] },
    { id: 'c', tool: 't', dependsOn: ['b'] },
  ]);
  assert.deepEqual(
    chain.nodes.map((n) => `${n.id}:${n.depth}`),
    ['a:0', 'b:1', 'c:2'],
  );
  assert.equal(chain.edges.length, 2);
  const diamond = layoutPlan([
    { id: 'a', tool: 't', dependsOn: [] },
    { id: 'b', tool: 't', dependsOn: ['a'] },
    { id: 'c', tool: 't', dependsOn: ['a'] },
    { id: 'd', tool: 't', dependsOn: ['b', 'c'] },
  ]);
  assert.deepEqual(
    diamond.nodes.map((n) => `${n.id}:${n.depth}`),
    ['a:0', 'b:1', 'c:1', 'd:2'],
  );
});

test('plan layout: a cycle is rejected, never drawn guessed', () => {
  assert.throws(
    () =>
      layoutPlan([
        { id: 'a', tool: 't', dependsOn: ['b'] },
        { id: 'b', tool: 't', dependsOn: ['a'] },
      ]),
    /cycle/i,
  );
  assert.throws(
    () => topologicalOrder([node('a', 'x', ['ghost'])]),
    /missing/i,
  );
});

test('stage timeline: unfired stages stay pending, durations come from real events', () => {
  const events: StageEvent[] = [
    { stage: 'input', at: 1000, elapsedMs: 0 },
    { stage: 'intent', at: 1005, elapsedMs: 5 },
    { stage: 'context', at: 1020, elapsedMs: 20, note: '3 prior turns' },
  ];
  const rows = deriveStageStates(events);
  assert.equal(rows.length, PIPELINE_STAGES.length);
  assert.equal(rows[0].status, 'fired');
  assert.equal(rows[0].atMs, 0);
  assert.equal(rows[0].deltaMs, null);
  assert.equal(rows[1].deltaMs, 5);
  assert.equal(rows[2].deltaMs, 15);
  assert.equal(rows[2].note, '3 prior turns');
  assert.equal(rows[3].status, 'pending');
  assert.equal(rows[3].atMs, null);
  assert.equal(rows[10].status, 'pending');
});

test('plan stream: a real status-check run snapshots the DAG and reports its node', async () => {
  // Demo-mode precondition (same as generation-events.test.ts): all
  // cloud off, so the run is local/demo and the gateway is never hit.
  settingsStore.update({ cloudEnabled: false, providerKey: null, cloudProvider: null, freeCloudEnabled: false });
  const seen: string[] = [];
  const unsub = subscribeToPlanEvents((ev) => {
    if (ev.kind === 'snapshot') seen.push(`snapshot:${ev.snapshot.nodes.map((n) => n.id).join(',')}`);
    else seen.push(`node:${ev.event.nodeId}:${ev.event.status}`);
  });
  const result = await runPipeline('status check');
  unsub();
  // A tool intent needs no model: the answer comes from the DAG, so
  // modelId stays null even though no model is loaded in this process
  // (demoMode is only set when an answer NEEDED a model and none was
  // there — see pipeline.ts).
  assert.equal(result.modelId, null, 'a tool intent runs without any model');
  assert.ok(seen.includes('snapshot:diagnostics'), `no DAG snapshot seen: ${seen}`);
  assert.ok(seen.includes('node:diagnostics:running'), `no running event: ${seen}`);
  assert.ok(seen.includes('node:diagnostics:done'), `no done event: ${seen}`);
  const records = getPlanRecords();
  assert.equal(records.length, 1);
  assert.deepEqual(records[0].snapshot.nodes, [
    { id: 'diagnostics', tool: 'diagnostics', dependsOn: [] },
  ]);
  assert.deepEqual(
    records[0].nodeEvents.map((e) => e.status),
    ['running', 'done'],
  );
  assert.equal(records[0].nodeEvents[0].runId, records[0].snapshot.runId);
});

test('plan stream: an open question honestly snapshots an EMPTY plan', async () => {
  settingsStore.update({ cloudEnabled: false, providerKey: null, cloudProvider: null, freeCloudEnabled: false });
  await runPipeline('What is 2+2?');
  const records = getPlanRecords();
  const latest = records[records.length - 1];
  assert.deepEqual(latest.snapshot.nodes, []);
  assert.deepEqual(latest.nodeEvents, []);
});

test('.memory: the cloud line tells the truth — Gemini removed, gateway free', () => {
  const memory = readFileSync(join(here, '..', '.memory'), 'utf8');
  assert.doesNotMatch(memory, /Gemini and OpenAI providers are BLOCKED/);
  assert.doesNotMatch(memory, /Cloud is off/);
  assert.match(memory, /Gemini provider path was\s*\n\s*REMOVED in the 2026-11-27 Matrix build/);
  assert.match(memory, /free cloud gateway \(Kilo/);
  assert.match(memory, /BYOK/);
});

test('gateway run (v0.1.10): the generation event carries route + measured rate + evidence', async () => {
  // The Nov 27 gap: gateway runs recorded tokensPerSecond null, so the
  // resonance visualizer read intensity 0 for every live answer. The
  // pipeline now times the gateway round-trip and records the measured
  // chars/sec, the route and the evidence id on the event.
  settingsStore.update({ cloudEnabled: false, providerKey: null, cloudProvider: null, freeCloudEnabled: true });
  const realFetch = globalThis.fetch;
  let savedKey = '';
  let savedValue: any = null;
  (globalThis as any).fetch = async (url: string, init: any) => {
    if (typeof url === 'string' && url.includes('/ai/generate')) {
      return new Response(JSON.stringify({ tier: 'kilo', model: 'kilo-auto/free', text: 'Four', notice: null }), { status: 200 });
    }
    if (typeof url === 'string' && url.includes('/memory/save')) {
      const body = JSON.parse(init.body);
      savedKey = body.key;
      savedValue = body.value;
      return new Response(JSON.stringify({ ok: true, key: body.key }), { status: 200 });
    }
    throw new Error(`unexpected fetch in gateway test: ${url}`);
  };
  try {
    const before = getGenerationEvents().length;
    const result = await runPipeline('What is 2+2?');
    assert.equal(result.demoMode, false, 'the stubbed gateway answers, so this is not demo mode');
    assert.equal(result.answer, 'Four');
    assert.equal(result.route, 'cloud-gateway');
    assert.ok(result.evidenceId, 'a gateway run stores evidence');
    const events = getGenerationEvents();
    assert.equal(events.length, before + 1);
    const ev = events[events.length - 1];
    assert.equal(ev.route, 'cloud-gateway');
    assert.equal(ev.modelId, 'cloud:gateway:kilo');
    assert.equal(ev.evidenceId, result.evidenceId);
    assert.equal(typeof ev.gatewayCharsPerSecond, 'number');
    assert.ok((ev.gatewayCharsPerSecond ?? 0) > 0, 'a real gateway answer has a measured rate');
    assert.equal(ev.tokensPerSecond, null, 'chars are counted, never estimated as tokens');
    // Resonance: a gateway run now has real intensity, labelled honestly.
    const effect = resonanceEffectFromGeneration(ev);
    assert.ok(effect.intensity > 0, 'gateway intensity is no longer stuck at 0');
    assert.equal(effect.source, 'cloud gateway (Kilo)');
    // Cross-system: the run summary reached the memory endpoint.
    assert.equal(savedKey, 'nvk-agent/last-run');
    assert.equal(savedValue?.evidenceId, result.evidenceId);
    assert.equal(savedValue?.route, 'cloud-gateway');
  } finally {
    globalThis.fetch = realFetch;
    settingsStore.update({ freeCloudEnabled: true });
  }
});
