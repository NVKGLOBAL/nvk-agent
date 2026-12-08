// NVK Agent — tests for lead capture (Contact panel, 2026-12-07).
// Run: npx tsx --test tests/contact-lead.test.ts
// submitLead posts to the shared NVK brain Worker (POST /api/lead — the
// same endpoint the CODEXA demo form uses). All fetch calls here are
// stubbed; no live network call is made. The endpoint is NOT live yet,
// so the failure paths matter as much as the success path: the form must
// never claim a success it did not get.

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  submitLead,
  validateLead,
  type LeadInput,
} from '../src/intelligence/lead';
import { NVK_GATEWAY_BASE } from '../src/intelligence/router';

const GOOD: LeadInput = {
  name: 'Test Person',
  email: 'test@example.com',
  company: 'Test Co',
  type: 'demo',
  message: 'Show me what it does.',
};

function stubFetch(status: number, body: unknown) {
  return async (url: string, init: any) => {
    assert.equal(url, `${NVK_GATEWAY_BASE}/api/lead`);
    assert.equal(init.method, 'POST');
    const parsed = JSON.parse(init.body);
    assert.equal(parsed.name, GOOD.name);
    assert.equal(parsed.email, GOOD.email);
    assert.equal(parsed.type, 'demo');
    assert.equal(parsed.website, '');
    return new Response(JSON.stringify(body), { status });
  };
}

test('submitLead posts to /api/lead and returns ok + id on a 200', async () => {
  const result = await submitLead(GOOD, stubFetch(200, { ok: true, id: 'abc-123' }) as any);
  assert.deepEqual(result, { ok: true, id: 'abc-123' });
});

test('submitLead returns a server failure on a 400 with the server message', async () => {
  const result = await submitLead(
    GOOD,
    stubFetch(400, { error: 'invalid_request', message: 'A valid email address is required.' }) as any,
  );
  assert.equal(result.ok, false);
  if (!result.ok) {
    assert.equal(result.reason, 'server');
    assert.match(result.message, /valid email/i);
  }
});

test('submitLead returns a server failure on a 503 (lead storage unavailable)', async () => {
  const result = await submitLead(
    GOOD,
    stubFetch(503, { error: 'lead_storage_unavailable', message: 'Lead storage is not configured on this Worker yet.' }) as any,
  );
  assert.equal(result.ok, false);
  if (!result.ok) {
    assert.equal(result.reason, 'server');
    assert.match(result.message, /not configured/i);
  }
});

test('submitLead returns a network failure when fetch throws — never a fake success', async () => {
  const throwing = async (): Promise<Response> => {
    throw new Error('network down');
  };
  const result = await submitLead(GOOD, throwing as any);
  assert.equal(result.ok, false);
  if (!result.ok) {
    assert.equal(result.reason, 'network');
    assert.match(result.message, /nvkglobal@gmail.com/);
  }
});

test('submitLead refuses a missing name client-side and never calls fetch', async () => {
  let called = false;
  const spy = async (): Promise<Response> => {
    called = true;
    return new Response('{}', { status: 200 });
  };
  const result = await submitLead({ ...GOOD, name: '  ' }, spy as any);
  assert.equal(result.ok, false);
  if (!result.ok) assert.equal(result.reason, 'validation');
  assert.equal(called, false);
});

test('submitLead refuses a bad email client-side and never calls fetch', async () => {
  let called = false;
  const spy = async (): Promise<Response> => {
    called = true;
    return new Response('{}', { status: 200 });
  };
  const result = await submitLead({ ...GOOD, email: 'not-an-email' }, spy as any);
  assert.equal(result.ok, false);
  if (!result.ok) assert.equal(result.reason, 'validation');
  assert.equal(called, false);
});

test('submitLead refuses a bad type client-side and never calls fetch', async () => {
  let called = false;
  const spy = async (): Promise<Response> => {
    called = true;
    return new Response('{}', { status: 200 });
  };
  const result = await submitLead({ ...GOOD, type: 'spam' as any }, spy as any);
  assert.equal(result.ok, false);
  if (!result.ok) assert.equal(result.reason, 'validation');
  assert.equal(called, false);
});

test('submitLead refuses a filled honeypot client-side and never calls fetch', async () => {
  let called = false;
  const spy = async (): Promise<Response> => {
    called = true;
    return new Response('{}', { status: 200 });
  };
  const result = await submitLead({ ...GOOD, website: 'http://spam.example' }, spy as any);
  assert.equal(result.ok, false);
  if (!result.ok) assert.equal(result.reason, 'validation');
  assert.equal(called, false);
});

test('validateLead accepts demo, inquiry, and pilot', () => {
  for (const type of ['demo', 'inquiry', 'pilot'] as const) {
    assert.equal(validateLead({ ...GOOD, type }), null);
  }
});
