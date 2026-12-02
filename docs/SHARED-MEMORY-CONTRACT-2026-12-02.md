# CODEXA Shared-Memory Integration Contract — NVK Agent (v0.1.10)

**Date:** 2026-12-02
**Status:** Implemented (PARTIAL — see §5, the key-sharing gap)
**Endpoint:** `https://codexa.nvkglobal.workers.dev/memory/*` (CODEXA Worker, `worker.js`)
**Agent client:** `src/intelligence/sharedMemory.ts` (mirrors CODEXA `lib/memory/serverMemory.ts`)

## 1. What exists (verified, not invented)

The CODEXA Worker exposes a real server-memory API, elite round 2026-11-27,
backed by a KV namespace (`CODEXA_MEMORY`, id `d9f7404fe6d9477ebabdbe64b863fd1a`
in CODEXA `wrangler.jsonc`):

| Method | Path | Body / query | Returns |
|---|---|---|---|
| POST | `/memory/save` | `{ key, value, updatedAt? }` | `{ ok: true, key }` |
| GET | `/memory/get?key=` | — | `{ ok: true, key, value, updatedAt }` |
| GET | `/memory/list` | — | `{ ok: true, keys, count }` |
| POST | `/memory/delete` | `{ key }` | `{ ok: true, key }` |

Verified live 2026-12-02 from this VM:
- `GET /memory/list` with no key → `401 {"error":"memory_key_required"}`.
  A 401, not a 503 — the KV binding **is live** (503 `memory_not_configured`
  is what an unbound Worker answers). The Nov 27 "KV unbound" note is stale.
- `GET /memory/list` with header `X-Codexa-Memory-Key: 00000000-0000-4000-8000-000000000000`
  → `200 {"ok":true,"keys":[],"count":0}` with `Access-Control-Allow-Origin: *`,
  so the Agent origin (`nvkglobal.github.io`) can call it.

## 2. Auth model (copied from the Worker, not designed here)

- No accounts. Identity is a per-user key generated locally once (UUID),
  stored in the browser, sent as the `X-Codexa-Memory-Key` header.
- The Worker SHA-256-hashes the key and scopes every item to
  `mem:<sha256(key)>:<key>`. The raw key is never stored server-side or
  logged. Two keys can never see each other's items.
- Caps (Worker-enforced): one value max 100 KB, keys max 128 chars,
  200 items per scope.

## 3. What the Agent does with it (v0.1.10)

- **Client** (`sharedMemory.ts`): `save/get/list/delete` with the same
  result shape as CODEXA (`{ configured, ok, value?, keys?, count?, error? }`).
  `configured: false` only on 503 `memory_not_configured`. No call ever
  throws — a dead Worker returns `{ ok: false, error: 'unreachable' }`.
- **Pipeline** (`pipeline.ts`): after evidence is stored, the run's summary
  is saved best-effort under key `nvk-agent/last-run`:
  `{ evidenceId, route, modelId, intent, at }` — never the answer text.
  Fire-and-forget; a failed save never breaks a run.
- **Diagnostics** (`diagnostics.ts`): a live `list` check. Pass carries the
  stored item count; not-configured is `not-wired`; unreachable is `fail`.
  The check never writes.
- **Settings** (`SettingsPanel.tsx`, Data → Server memory): shows only the
  key prefix (first 8 chars), a copy button, and a paste field. The full
  key moves only by the owner's hand.

## 4. The key is per-origin — this is the whole contract

`localStorage` is per-origin. CODEXA runs on `codexa.nvkglobal.workers.dev`
(key stored as `codexa_memory_key`); the Agent runs on
`nvkglobal.github.io` (key stored as `nvk-agent_memory_key`). Each app
therefore generates its **own** key and sees only its **own** scope.

The memories become *shared* only when the owner pastes the **same** key
into both apps (CODEXA → Settings → Server memory → Copy key; Agent →
Settings → Server memory → paste → Use this key). Until that one paste
happens, the Agent's server memory is real server memory, but not shared
memory with CODEXA — and the registry says PARTIAL for exactly this reason.
Nothing in the Agent claims to read CODEXA's memories today.

## 5. What is still missing (owner steps)

1. **Paste the CODEXA key into the Agent** (or vice versa) — one paste,
   Settings → Server memory, on one device. That is the entire sharing step.
2. **Cross-device:** copy the same key to the other device. Same key =
   same memories everywhere.
3. **Lose the key, lose the server memories.** No password recovery exists
   (Worker design, not an Agent choice). The local IndexedDB copy on each
   device still works.

## 6. What is deliberately NOT built

- No sync of the full local memory store to the server (only the
  last-run summary is written). A full sync is a separate decision:
  it would push conversation turns to shared KV.
- No reading of CODEXA's keys or items — the Agent cannot see them
  without the shared key, by Worker design.
- No key ever logged, displayed in full, or sent anywhere except the
  Worker's `X-Codexa-Memory-Key` header.
