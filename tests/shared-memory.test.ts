/**
 * NVK Agent — shared server memory tests (v0.1.10, 2026-12-02).
 *
 * Run: npm test
 *
 * The Agent consumes the CODEXA Worker's real /memory/* endpoint (the
 * same contract as CODEXA lib/memory/serverMemory.ts). These tests stub
 * fetch, so no live Worker call is made: save/get/list/delete shapes,
 * the 503 not-configured path, the unreachable path, the 100 KB cap,
 * and the key handling (only the 8-char prefix is ever displayed).
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  deleteServerMemory,
  getMemoryKeyPrefix,
  getOrCreateMemoryKey,
  getServerMemory,
  listServerMemories,
  saveServerMemory,
  setMemoryKey,
  LAST_RUN_MEMORY_KEY,
} from '../src/intelligence/sharedMemory';
import { NVK_GATEWAY_BASE } from '../src/intelligence/router';

test('shared memory: the last-run key is namespaced to the Agent', () => {
  assert.equal(LAST_RUN_MEMORY_KEY, 'nvk-agent/last-run');
});

test('shared memory: save posts key + value with the memory-key header', async () => {
  let seenUrl = '';
  let seenHeaders: Record<string, string> = {};
  let seenBody: any = null;
  const stubFetch = (async (url: string, init: any) => {
    seenUrl = url;
    seenHeaders = init.headers;
    seenBody = JSON.parse(init.body);
    return new Response(JSON.stringify({ ok: true, key: 'nvk-agent/last-run' }), { status: 200 });
  }) as unknown as typeof fetch;
  const res = await saveServerMemory(
    'nvk-agent/last-run',
    { evidenceId: 'ev-1', route: 'cloud-gateway', modelId: 'cloud:gateway:kilo', intent: 'open-question', at: 1 },
    stubFetch,
  );
  assert.equal(res.configured, true);
  assert.equal(res.ok, true);
  assert.equal(seenUrl, `${NVK_GATEWAY_BASE}/memory/save`);
  assert.equal(typeof seenHeaders['X-Codexa-Memory-Key'], 'string');
  assert.ok(seenHeaders['X-Codexa-Memory-Key'].length > 0);
  assert.equal(seenBody.key, 'nvk-agent/last-run');
  assert.equal(seenBody.value.evidenceId, 'ev-1');
});

test('shared memory: get + list return the Worker payload', async () => {
  const stubFetch = (async (url: string) => {
    if (url.includes('/memory/get')) {
      return new Response(JSON.stringify({ ok: true, key: 'k', value: { a: 1 }, updatedAt: 42 }), { status: 200 });
    }
    return new Response(JSON.stringify({ ok: true, keys: ['a', 'b'], count: 2 }), { status: 200 });
  }) as unknown as typeof fetch;
  const got = await getServerMemory<{ a: number }>('k', stubFetch);
  assert.equal(got.ok, true);
  assert.deepEqual(got.value, { a: 1 });
  assert.equal(got.updatedAt, 42);
  const listed = await listServerMemories(stubFetch);
  assert.equal(listed.ok, true);
  assert.deepEqual(listed.keys, ['a', 'b']);
  assert.equal(listed.count, 2);
});

test('shared memory: delete posts the key', async () => {
  let seenBody: any = null;
  const stubFetch = (async (_url: string, init: any) => {
    seenBody = JSON.parse(init.body);
    return new Response(JSON.stringify({ ok: true, key: 'k' }), { status: 200 });
  }) as unknown as typeof fetch;
  const res = await deleteServerMemory('k', stubFetch);
  assert.equal(res.ok, true);
  assert.equal(seenBody.key, 'k');
});

test('shared memory: a 503 memory_not_configured means server memory is off', async () => {
  const stubFetch = (async () =>
    new Response(JSON.stringify({ error: 'memory_not_configured' }), { status: 503 })) as unknown as typeof fetch;
  const res = await listServerMemories(stubFetch);
  assert.equal(res.configured, false);
  assert.equal(res.ok, false);
  assert.equal(res.error, 'memory_not_configured');
});

test('shared memory: a dead Worker never throws', async () => {
  const stubFetch = (async () => {
    throw new Error('network down');
  }) as unknown as typeof fetch;
  const res = await listServerMemories(stubFetch);
  assert.equal(res.configured, true);
  assert.equal(res.ok, false);
  assert.equal(res.error, 'unreachable');
});

test('shared memory: a value over 100 KB is refused before any fetch', async () => {
  let calls = 0;
  const stubFetch = (async () => {
    calls += 1;
    return new Response(JSON.stringify({ ok: true }), { status: 200 });
  }) as unknown as typeof fetch;
  const res = await saveServerMemory('k', { pad: 'x'.repeat(200 * 1024) }, stubFetch);
  assert.equal(res.ok, false);
  assert.equal(res.error, 'value_too_large');
  assert.equal(calls, 0, 'an oversized value must never reach the Worker');
});

test('shared memory: only the 8-char prefix is ever displayed', () => {
  // The key itself is generated once and held in the module cache, so
  // the prefix is stable within the process and never the full key.
  const first = getMemoryKeyPrefix();
  assert.equal(first.length, 8);
  assert.equal(getMemoryKeyPrefix(), first);
  assert.ok(getOrCreateMemoryKey().startsWith(first));
});

test('shared memory: pasting a key changes the scope (the CODEXA share step)', () => {
  setMemoryKey('abcdef0123456789abcdef0123456789');
  assert.equal(getMemoryKeyPrefix(), 'abcdef01');
  assert.equal(getOrCreateMemoryKey(), 'abcdef0123456789abcdef0123456789');
  // Restore a fresh key so later tests (and the app default) are not
  // pinned to this test value.
  setMemoryKey(null);
  assert.equal(getMemoryKeyPrefix().length, 8);
});
