/**
 * NVK Agent — shared server memory client (v0.1.10, 2026-12-02).
 *
 * Consumes the CODEXA Worker's real /memory/* endpoint
 * (https://codexa.nvkglobal.workers.dev/memory/*) — the same endpoint
 * CODEXA's own lib/memory/serverMemory.ts uses, mirrored here so the
 * Agent speaks the identical contract:
 *
 *   POST /memory/save { key, value, updatedAt? } — store one item.
 *   GET  /memory/get?key= — read one item ({ value, updatedAt }).
 *   GET  /memory/list — the item keys ({ keys, count }).
 *   POST /memory/delete { key } — delete one item.
 *
 * Identity is a per-user key generated locally once, stored in this
 * browser, and sent as the `X-Codexa-Memory-Key` header. The Worker
 * hashes it (SHA-256) and scopes every item to the hash — the raw key
 * is never stored server-side or logged. Verified live 2026-12-02:
 * GET /memory/list without a key answers 401 memory_key_required
 * (NOT 503 memory_not_configured — the KV binding IS live), and with
 * a key answers 200 {"ok":true,"keys":[],"count":0} with
 * Access-Control-Allow-Origin: * — so the Agent origin can use it.
 *
 * THE SHARING LIMIT (stated plainly, not papered over): the key lives
 * in localStorage, which is per-origin. The Agent runs on
 * nvkglobal.github.io and CODEXA on codexa.nvkglobal.workers.dev, so
 * each app generates its OWN key and sees only its OWN scope. The
 * memories are shared only when the owner pastes the SAME key into
 * both apps (Settings → Server memory → paste key). Until then the
 * Agent's server memory is real server memory, but not yet shared
 * memory with CODEXA. The registry entry says PARTIAL for exactly
 * this reason. See docs/SHARED-MEMORY-CONTRACT-2026-12-02.md.
 *
 * Honest limits (same as CODEXA's): no password recovery — lose the
 * key and the server memories are unreachable; one item max 100 KB,
 * 200 items per scope (Worker-enforced); when the Worker has no KV
 * binding every call returns { configured: false } and the app keeps
 * memories local-only, saying so plainly. No call here ever throws —
 * failures return a result, so a dead Worker can never break a run.
 */
import { NVK_GATEWAY_BASE } from './router';

export const AGENT_MEMORY_KEY_STORAGE = 'nvk-agent_memory_key';
const MEMORY_ENDPOINT = `${NVK_GATEWAY_BASE}/memory`;
const MAX_VALUE_BYTES = 100 * 1024;

function randomKey(): string {
  try {
    if (typeof crypto !== 'undefined' && typeof (crypto as any).randomUUID === 'function') {
      return (crypto as any).randomUUID();
    }
  } catch {
    /* fall through to the hex fallback */
  }
  const bytes = new Uint8Array(16);
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
  }
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

// Module-level cache: the key is loaded/created once per session and
// held here, so getOrCreateMemoryKey() is stable even where
// localStorage does not exist (Node tests) or is denied (the key then
// lives in memory only for this session).
let memoryKeyCache: string | null = null;

/**
 * The Agent's memory key, generated locally once and kept in this
 * browser. The caller must never log the returned value; the settings
 * UI shows only its prefix (getMemoryKeyPrefix) and offers a copy
 * button for the cross-app flow.
 */
export function getOrCreateMemoryKey(): string {
  if (memoryKeyCache) return memoryKeyCache;
  try {
    if (typeof localStorage !== 'undefined') {
      const existing = localStorage.getItem(AGENT_MEMORY_KEY_STORAGE);
      if (existing && existing.trim().length > 0) {
        memoryKeyCache = existing.trim();
        return memoryKeyCache;
      }
      const created = randomKey();
      try {
        localStorage.setItem(AGENT_MEMORY_KEY_STORAGE, created);
      } catch {
        /* storage denied — the key lives in memory only this session */
      }
      memoryKeyCache = created;
      return created;
    }
  } catch {
    /* fall through */
  }
  memoryKeyCache = randomKey();
  return memoryKeyCache;
}

/** First 8 chars of the key — the only part ever displayed. */
export function getMemoryKeyPrefix(): string {
  return getOrCreateMemoryKey().slice(0, 8);
}

/** Paste a key from another app (CODEXA) to share its memories, or null to generate a fresh one. */
export function setMemoryKey(value: string | null): void {
  memoryKeyCache = value && value.trim().length > 0 ? value.trim() : null;
  try {
    if (typeof localStorage === 'undefined') return;
    if (memoryKeyCache) {
      localStorage.setItem(AGENT_MEMORY_KEY_STORAGE, memoryKeyCache);
    } else {
      localStorage.removeItem(AGENT_MEMORY_KEY_STORAGE);
    }
  } catch {
    /* ignore */
  }
}

export interface ServerMemoryResult<T = unknown> {
  /** False when the Worker has no KV binding — server memory is off. */
  configured: boolean;
  ok: boolean;
  value?: T;
  keys?: string[];
  count?: number;
  updatedAt?: number;
  error?: string;
}

type FetchImpl = typeof fetch;

async function memoryFetch(
  path: string,
  init: RequestInit,
  fetchImpl: FetchImpl,
): Promise<ServerMemoryResult> {
  let resp: Response;
  try {
    resp = await fetchImpl(MEMORY_ENDPOINT + path, init);
  } catch {
    return { configured: true, ok: false, error: 'unreachable' };
  }
  let data: any = null;
  try {
    data = await resp.json();
  } catch {
    return { configured: true, ok: false, error: 'bad_response' };
  }
  if (resp.status === 503 && data && data.error === 'memory_not_configured') {
    return { configured: false, ok: false, error: 'memory_not_configured' };
  }
  if (!resp.ok) {
    return { configured: true, ok: false, error: typeof data?.error === 'string' ? data.error : 'request_failed' };
  }
  return { configured: true, ok: true, ...data };
}

function memoryHeaders(): Record<string, string> {
  return {
    'Content-Type': 'application/json',
    'X-Codexa-Memory-Key': getOrCreateMemoryKey(),
  };
}

function valueTooLarge(value: unknown): boolean {
  try {
    return JSON.stringify(value).length > MAX_VALUE_BYTES;
  } catch {
    return true;
  }
}

export async function saveServerMemory(
  key: string,
  value: unknown,
  fetchImpl: FetchImpl = globalThis.fetch,
): Promise<ServerMemoryResult> {
  if (!key || typeof key !== 'string') return { configured: true, ok: false, error: 'invalid_key' };
  if (valueTooLarge(value)) return { configured: true, ok: false, error: 'value_too_large' };
  return memoryFetch('/save', {
    method: 'POST',
    headers: memoryHeaders(),
    body: JSON.stringify({ key, value, updatedAt: Date.now() }),
  }, fetchImpl);
}

export async function getServerMemory<T = unknown>(
  key: string,
  fetchImpl: FetchImpl = globalThis.fetch,
): Promise<ServerMemoryResult<T>> {
  if (!key || typeof key !== 'string') return { configured: true, ok: false, error: 'invalid_key' };
  const res = await memoryFetch(`/get?key=${encodeURIComponent(key)}`, {
    method: 'GET',
    headers: memoryHeaders(),
  }, fetchImpl);
  return res as ServerMemoryResult<T>;
}

export async function listServerMemories(
  fetchImpl: FetchImpl = globalThis.fetch,
): Promise<ServerMemoryResult> {
  return memoryFetch('/list', { method: 'GET', headers: memoryHeaders() }, fetchImpl);
}

export async function deleteServerMemory(
  key: string,
  fetchImpl: FetchImpl = globalThis.fetch,
): Promise<ServerMemoryResult> {
  if (!key || typeof key !== 'string') return { configured: true, ok: false, error: 'invalid_key' };
  return memoryFetch('/delete', {
    method: 'POST',
    headers: memoryHeaders(),
    body: JSON.stringify({ key }),
  }, fetchImpl);
}

/** The key under which the pipeline saves its last evidenced run. */
export const LAST_RUN_MEMORY_KEY = 'nvk-agent/last-run';

export interface LastRunMemory {
  evidenceId: string | null;
  route: string;
  modelId: string | null;
  intent: string;
  at: number;
}
