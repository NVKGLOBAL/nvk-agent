/**
 * NVK Agent — Risk-Tiered Approval Engine tests.
 *
 * Run: npm test
 *
 * The classifier is pure; the gate is exercised through the real
 * ToolRegistry.execute path. The key invariants:
 *   - every registered tool classifies to a tier (none defaults silently);
 *   - Tier 0 auto-executes with a trace, Tier 1 executes with a toast,
 *     Tier 2 refuses without approval AND files a pending diff;
 *   - approving a Tier 2 request never executes it — the caller re-issues;
 *   - diffs never carry secret values.
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import { toolRegistry, attachPanelBus } from '../src/intelligence/tools';
import { permissionGate } from '../src/intelligence/permissions';
import {
  classifyToolCall,
  buildToolDiff,
  redactSecrets,
  assertAllToolsClassified,
} from '../src/intelligence/riskTiers';
import {
  __resetRiskTierGateForTests,
  listRiskTierTraces,
  listRiskTierToasts,
  listTier2Pending,
  resolveTier2Pending,
  dismissRiskTierToast,
} from '../src/intelligence/riskTierGate';

/* ------------------------------------------------------------------ */
/* Classification table                                                */
/* ------------------------------------------------------------------ */

test('risk tiers: read-only tools are Tier 0', () => {
  for (const name of ['diagnostics', 'memory_read', 'evidence_lookup']) {
    const tool = toolRegistry.get(name)!;
    const c = classifyToolCall(name, {}, tool.category, tool.permission, tool.permissionForInput);
    assert.equal(c.tier, 0, `${name} must be Tier 0`);
    assert.equal(c.defaultedToTier2, false);
    assert.ok(c.rationale.length > 0);
  }
});

test('risk tiers: panel_control reads are Tier 0, writes are Tier 1', () => {
  const tool = toolRegistry.get('panel_control')!;
  const reads = classifyToolCall('panel_control', { action: 'list' }, tool.category, tool.permission, tool.permissionForInput);
  assert.equal(reads.tier, 0);
  const writes = classifyToolCall('panel_control', { action: 'set', panelId: 'x', property: 'color', value: 'green' }, tool.category, tool.permission, tool.permissionForInput);
  assert.equal(writes.tier, 1);
  assert.match(writes.rationale, /reversible|checkpoint/i);
});

test('risk tiers: gateway web tools are Tier 1', () => {
  for (const name of ['web_search', 'web_fetch']) {
    const tool = toolRegistry.get(name)!;
    const c = classifyToolCall(name, {}, tool.category, tool.permission, tool.permissionForInput);
    assert.equal(c.tier, 1, `${name} must be Tier 1`);
  }
});

test('risk tiers: restricted categories and approve-level tools are Tier 2', () => {
  const c1 = classifyToolCall('payments', {}, 'financial', 'approve');
  assert.equal(c1.tier, 2);
  const c2 = classifyToolCall('publish', {}, 'publishing', 'none');
  assert.equal(c2.tier, 2);
  const c3 = classifyToolCall('some-tool', {}, 'read', 'approve');
  assert.equal(c3.tier, 2);
});

test('risk tiers: unknown tools fail closed to Tier 2', () => {
  const c = classifyToolCall('does-not-exist', {}, 'read', 'none');
  assert.equal(c.tier, 2);
  assert.equal(c.defaultedToTier2, true);
});

test('risk tiers: every registered tool has a classification (no silent default)', () => {
  const check = assertAllToolsClassified(
    toolRegistry.list().map((t) => ({ name: t.name, category: t.category, permission: t.permission })),
  );
  assert.deepEqual(check.unclassified, []);
  assert.equal(check.ok, true);
});

/* ------------------------------------------------------------------ */
/* Diff builder — what the approval card shows                         */
/* ------------------------------------------------------------------ */

test('risk tiers: diff shows what a panel set changes', () => {
  const diff = buildToolDiff('panel_control', { action: 'set', panelId: 'flower-of-life', property: 'color', value: 'green' });
  assert.equal(diff.length, 1);
  assert.match(diff[0].label, /flower-of-life/);
  assert.match(diff[0].after, /green/);
});

test('risk tiers: diffs never carry secret values', () => {
  const redacted = redactSecrets({ apiKey: 'sk-live-123', nested: { token: 'abc' }, safe: 'hello' }) as Record<string, unknown>;
  assert.equal(redacted.apiKey, '[redacted]');
  assert.equal((redacted.nested as Record<string, unknown>).token, '[redacted]');
  assert.equal(redacted.safe, 'hello');
  const diff = buildToolDiff('panel_control', { action: 'set', panelId: 'x', property: 'apiKey', value: 'sk-live-123' });
  assert.doesNotMatch(JSON.stringify(diff), /sk-live-123/);
});

/* ------------------------------------------------------------------ */
/* Gate behaviour through the real registry                            */
/* ------------------------------------------------------------------ */

test('risk tiers: Tier 0 diagnostics runs with no approval and leaves a trace', async () => {
  __resetRiskTierGateForTests();
  const before = listRiskTierTraces().length;
  const report = (await toolRegistry.execute('diagnostics', {})) as { overall: string };
  assert.ok(['pass', 'fail', 'not-wired'].includes(report.overall));
  const traces = listRiskTierTraces();
  assert.equal(traces.length, before + 1);
  assert.equal(traces[0].tier, 0);
  assert.match(traces[0].actionDetail, /diagnostics/);
});

test('risk tiers: Tier 1 panel_control write executes WITHOUT approval and raises a toast', async () => {
  __resetRiskTierGateForTests();
  attachPanelBus(null);
  const result = (await toolRegistry.execute('panel_control', {
    action: 'set', panelId: 'flower-of-life', property: 'color', value: 'green',
  })) as { available: boolean; reason?: string };
  // Approval gates nothing here any more; availability is the tool's own
  // honest answer (no bus attached).
  assert.equal(result.available, false);
  assert.equal(result.reason, 'no panel bus attached');
  const toasts = listRiskTierToasts();
  assert.equal(toasts.length, 1);
  assert.equal(toasts[0].tier, 1);
  assert.equal(dismissRiskTierToast(toasts[0].id), true);
  assert.equal(listRiskTierToasts().length, 0);
});

test('risk tiers: Tier 2 tool refuses without approval, files a pending diff, and approval never executes it', async () => {
  __resetRiskTierGateForTests();
  let executions = 0;
  if (!toolRegistry.get('test_destructive')) {
    toolRegistry.register({
      name: 'test_destructive',
      description: 'Test-only destructive tool for the Tier 2 gate test.',
      inputs: {},
      outputs: {},
      permission: 'approve',
      sideEffects: 'write',
      evidence: 'test only',
      unavailableWhen: 'never in this test',
      category: 'destructive',
      handler: async () => {
        executions += 1;
        return { ok: true };
      },
    });
  }

  await assert.rejects(
    toolRegistry.execute('test_destructive', { target: 'everything' }),
    /requires explicit owner authorization \(Tier 2\)/,
  );
  assert.equal(executions, 0, 'refused Tier 2 action must not execute');

  const pending = listTier2Pending();
  assert.equal(pending.length, 1);
  assert.equal(pending[0].action, 'tool:test_destructive');
  assert.equal(pending[0].status, 'pending');
  assert.ok(pending[0].diff.length > 0, 'the approval card must show WHAT changes');
  assert.match(JSON.stringify(pending[0].diff), /test_destructive/);

  // Approve: grants the one-shot permission, executes NOTHING.
  assert.equal(resolveTier2Pending(pending[0].id, 'approved'), true);
  assert.equal(executions, 0, 'approving must not execute the action');
  assert.equal(permissionGate.isApproved(pending[0].permissionRequestId), true);
  assert.equal(listTier2Pending().length, 0);

  // The blocked caller re-issues with the approval id — now it runs.
  const result = (await toolRegistry.execute(
    'test_destructive',
    { target: 'everything' },
    { approvalId: pending[0].permissionRequestId },
  )) as { ok: boolean };
  assert.equal(result.ok, true);
  assert.equal(executions, 1);
});

test('risk tiers: denying a Tier 2 request keeps it refused', async () => {
  __resetRiskTierGateForTests();
  await assert.rejects(toolRegistry.execute('test_destructive', {}), /Tier 2/);
  const pending = listTier2Pending();
  assert.equal(pending.length, 1);
  assert.equal(resolveTier2Pending(pending[0].id, 'denied'), true);
  assert.equal(permissionGate.isApproved(pending[0].permissionRequestId), false);
  await assert.rejects(
    toolRegistry.execute('test_destructive', {}, { approvalId: pending[0].permissionRequestId }),
    /Tier 2/,
  );
});
