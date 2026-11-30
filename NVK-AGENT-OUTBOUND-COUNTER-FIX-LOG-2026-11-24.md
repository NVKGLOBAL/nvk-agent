# NVK Agent — Outbound Counter Fix Log — 2026-11-24

## Defect

Diagnostics showed "Outbound: 0 requests" even after the chat provably
answered through the cloud gateway (Kilo free tier via
`https://codexa.nvkglobal.workers.dev/ai/generate`). Reported in the
2026-11-24 ~00:37 PT live retest on bundle `index-D_qBcRhQ.js`.

## Root cause (two compounding defects, plus one real gap)

**1. PRIMARY — the tally was in-memory only, so every page load reset it
to 0.** `OutboundCounter` kept its tally in a plain field; nothing
persisted it, and `reset()` was never called anywhere. Diagnostics
labelled the check "Outbound network requests (this session)" and, at
zero, claimed "0 requests. Nothing has left this device." That claim
was false for the session: the gateway POST had happened *before* the
reload — and the retest's clear-data step reloads the page, which is
exactly how the 0 was observed. The parent's own note hypothesized
"resets per load"; code inspection confirms it.

**2. SECONDARY — the Diagnostics panel showed a frozen snapshot.**
`DiagnosticsPanel` only ran diagnostics when the user clicked "Run
diagnostics" and never re-ran. A report run before a chat kept showing
0 after the chat until the user re-ran it.

**3. REAL GAP (relay path, hardening) — `AgentRelayClient` captured
`fetch` at construction** (`this.fetchImpl = opts.fetchImpl ?? fetch`).
Today it is constructed in a `useEffect` in App.tsx, i.e. after
`install()`, so it captures the wrapper — but any construction before
install would silently bypass the count.

**Verified NOT broken (left untouched):** the gateway, cloud-provider,
`web_fetch`/`web_search`, and transformers.js model-download paths all
call bare global `fetch` at call time, which in a browser resolves to
the wrapped `window.fetch`. Proven by a Node repro with a fake window
(wrapper counted a gateway-style POST as
`codexa.nvkglobal.workers.dev (1)`) and by the live dist bundle, which
contains both the wrapper and the `outboundCounter.install()` call.

## Fix

- `src/intelligence/outbound.ts` — the tally is now persisted across
  reloads within one browser session: a session id lives in
  `sessionStorage` (survives reloads, dies when the tab closes — that
  IS "this session"), the tally lives in `localStorage` under that
  session id, written through on every `record()`. `install()` restores
  the tally for the current session. `reset()` clears the persisted
  tally too. Only counts + hosts are stored, never request content.
  Storage failures fall back to memory-only. The class is now exported
  (`OutboundCounter`) for tests; the singleton is unchanged.
- `src/intelligence/diagnostics.ts` — new pure `outboundDetail(tally)`
  (testable like `localModelDetail`): zero now reads "0 requests
  counted this session." — never "Nothing has left this device". The
  non-zero format is unchanged.
- `src/experience/chat/DiagnosticsPanel.tsx` — auto-runs diagnostics on
  mount (fresh report every time the panel is opened); the manual Run
  button still re-runs.
- `src/intelligence/relayAdapter.ts` — the default `fetchImpl` now
  resolves the global `fetch` lazily at call time, so relay traffic is
  counted even if the client is constructed before the wrap. An
  injected `fetchImpl` (tests) still wins.
- `src/intelligence/memory.ts` — `clearAll()` now calls
  `outboundCounter.reset()`: a true clear zeroes the tally, so
  Diagnostics after a clear honestly reads 0. (The Kilo toggle staying
  checked after a clear is the expected factory default — untouched.)
- `docs/ROADMAP.md` — the "Outbound counter shows the real request in
  diagnostics" item is now checked.

## Verification (local only, nothing pushed or deployed)

- New tests `tests/outbound-counter.test.ts` (7 tests): wrapper counts a
  gateway POST by host; tally survives a simulated reload in the same
  session; a new session starts at 0; `reset()` clears the persisted
  tally; zero never claims "nothing left the device"; counted requests
  list their host; relay client resolves fetch lazily. Added to the
  `test` script in `package.json`.
- Full suite: **196/196 pass** (was 189/189, +7 new, 0 failures).
- `npx tsc --noEmit`: clean.
- `npx vite build`: passes; new local bundle `index-DNYFMZDH.js`
  contains the session/tally keys and the new wording (verified by
  string check). `dist/` was rebuilt locally only.

## What still needs NvK

- **Ship approval (push + deploy):** the fix is built and verified
  locally only. Deploying needs the usual snapshot push (main +
  gh-pages) and a live retest: chat 2+2 via the gateway, open
  Diagnostics, confirm "Outbound: 1 request: codexa.nvkglobal.workers.dev
  (1)"; then reload the page, re-open Diagnostics, confirm the count
  survives the reload; then clear data, confirm it reads 0 again.
- No spend, no new keys, no new dependencies.

## Notes

- Per-session tally keys accumulate in localStorage (one tiny key per
  tab-session, ~60 bytes each). Deliberately not cleaned up: deleting
  another open tab's key would zero its tally on its next reload.
  Negligible size; revisit only if it ever matters.
- The counter counts requests made after the app loads (install is the
  first thing `main.tsx` runs). Requests before install do not exist in
  this app — every outbound path is invoked after startup.
