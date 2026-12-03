# AETHER Phase 1, Step 3 — Native Sidecar + Calibrated Escalation (Agent)

**Date:** 2026-12-02 · **Status:** Code shipped to a review branch; live verification PENDING (needs NvK's Mac + a desktop browser run — see §5). The sidecar handshake, the second-model judge agreement rate, and the pilot escalation numbers are NOT yet measured or passed/failed. Nothing here claims them.

## 1. What shipped

- **Sidecar engine:** `src/intelligence/sidecar-engine.ts` — `SidecarInferenceEngine` for `qwen3:8b` (fallback `qwen3:4b`) via Ollama at `http://127.0.0.1:11434`. Implements the contract in `~/workspace/nvk-unified/aether-phase1/aether-phase1-sidecar-contract-2026-12-02.md` exactly: `GET /` health (2 s), `GET /api/tags`, `POST /api/show`, `POST /api/chat` with `stream:false` (mandatory — stream defaults to true), `think:false`, `format:"json"` only when the caller asks, `logprobs:true` + `top_logprobs:5`, `keep_alive:"5m"`, `num_ctx` 4096, `num_predict` = caller cap bounded by 1024, temperature 0.2, seed 42. Logprob stats (`logprobMean`, `logprobMinGap`, `logprobAvailable`) computed client-side from `logprobs[]`; absent logprobs → nulls, never invented. `done_reason:"length"` throws `SidecarTruncated`. No auto-pull: `load()` fails with a plain message when the model is absent; `pullModel()` exists for an explicit UI tap only and nothing calls it. A missing sidecar fails loudly in engine state — never a silent 0.5B swap.
- **Dispatcher:** `LocalInferenceEngine` gains a third backend `'sidecar'` (`src/intelligence/inference.ts`): `load` / `generate` / `isReady` / `getState` / `unload` route to it; switching backends frees the others. `GenerateResult` gains optional `logprobMean` / `logprobMinGap` / `logprobAvailable` (sidecar only). `EngineState.lastAdapter` gains `'sidecar'`. `getActiveBackend()` added for the pipeline gate.
- **Second-model judge:** `src/intelligence/model-judge.ts` — `judgeWithModel()` asks a Tier 2 engine for a second opinion on the deterministic verdict (`judge.ts`). It READS the verdict and never overrides it: a disagreement is flagged, the deterministic verdict stands. Strict-JSON reply (`{agrees, confidence, reasons}`); unparsed reply → `parseFailed:true`, no opinion invented; engine failure → `available:false`. Wired into the pipeline (`src/intelligence/pipeline.ts`): runs ONLY when the sidecar is the active backend (no new setting, no behaviour change for 0.5B / 4B / gateway runs), result attached as `metacognition.secondModelJudge`, never breaks the run.
- **Escalation tracker:** `src/intelligence/escalation.ts` — the Agent-side counterpart of the REALWORK telemetry schema v1.1.0: same four triggers (`parse_failure`, `identical_retry`, `verifier_failure`, `needs_frontier`), same layers, same `escalated` event shape, same per-tier MSWHI rule. Pure, no DOM/network. `classifyEscalationSignal()` returns one trigger per turn (most specific wins). First consumer: the pilot escalation mode below.
- **Pilot escalation mode:** `runPilotTasksWithEscalation()` in `src/intelligence/webllm-pilot.ts` — the same 20 tasks with Tier 1 → Tier 2 retry. A Tier 1 parse failure escalates (`parse_failure`, deterministic) and gets ONE retry on Tier 2; a Tier 2 parse failure ends that task. Tasks are independent: each re-attempts Tier 1. The tracker stamps actions by producing tier; the summary carries `rescued` + the 1.1.0 escalation payload.
- **Registry:** `qwen3:8b` (16 GB Mac, reference) + `qwen3:4b` (8 GB Mac, fallback) in `MODEL_CATALOG` (runtime `sidecar`, not recommended, opt-in only); capability row `local-inference-sidecar-8b`, PARTIAL, `lastVerified: null`, mirrored in `CAPABILITY-REGISTRY.md`.
- **Version:** 0.1.12 (package.json, App.tsx footer, both version-pin tests).

## 2. Verified facts (measured in this repo, not claimed)

- **Tests:** full suite 313/313 pass (`npm test`), including 40 new tests (`tests/sidecar-engine.test.ts` 17, `tests/model-judge.test.ts` 9, `tests/escalation.test.ts` 14). `tsc --noEmit` clean.
- **No Gemini:** 0 `generativelanguage` hits in `src/`; 0 `gemini` mentions in the three new modules.
- **Real bugs the tests caught:** (1) the wire shape is snake_case `top_logprobs` — the first implementation read camelCase and computed `logprobMinGap: null`; fixed by normalizing at the response boundary. (2) The pilot's tier semantics: tasks are independent, so the tracker stamps by producing tier (explicit `tier` param, default = tier in force for the harness behaviour).
- **Harness side (separate repo, same step):** REALWORK escalation telemetry pushed to `observability/escalation-telemetry` (commit `be9aab7a`), PR #3 open, NOT merged — https://github.com/NVKGLOBAL/nvk-realwork/pull/3. Full suite 86/86 green there.

## 3. Pushes

| Target | Branch / commit | Contents |
|---|---|---|
| nvk-agent | `aether/step3-sidecar-judge` → PR (NOT merged) | 18 files: 3 new modules, 5 edited src files, 3 new test files, 3 edited test files, package.json, App.tsx, CAPABILITY-REGISTRY.md, this log. Diffs verified vs remote main per file before pushing. |
| gh-pages | NOT pushed (deliberately) | No build was run; `dist/` is untouched (Step 2's build). The 6.1 MB WebLLM vendor chunk (`assets/lib-5hE7fhWD.js`) is being uploaded to gh-pages via web UI in a separate browser task — do not re-push it. |

## 4. Calibration (measured, not guessed)

From the harness history mined for this step (120 runs, Nov 24 – Dec 2, 2026; 54 LLM runs): parse failures 62 across 23/54 runs (43% hit ≥1); first-failure kind parse 22 / tool 6 / exhausted 6; 8 identical-parse refusals, 0 identical tool retries; in-run verifier failures 4/54; tool failures read_file 6 / run_command 20. Thresholds are binary on first occurrence. **No logprob threshold is set** — no measured logprob data exists; calibration needs REALWORK runs against the sidecar first (record `logprobMean`/`logprobMinGap` per action alongside pass/fail, set thresholds from that distribution).

## 5. Live verification — PENDING (needs NvK's machine + desktop browser)

1. **Sidecar handshake (his Mac):** `ollama serve`, `curl http://127.0.0.1:11434/` → `Ollama is running`; `ollama pull qwen3:8b` (~5 GB, his tap); the §7 chat call from the contract — expect `done_reason:"stop"`, valid JSON content, non-empty `logprobs[]`, decode ≥30 tok/s (`eval_count / (eval_duration / 1e9)`), `logprobMean` recorded. Full procedure in the contract doc §7.
2. **Agent on the Mac:** load `qwen3:8b` in Settings (sidecar entries), milestone-10 validation must answer "4"; run a chat turn and confirm `metacognition.secondModelJudge` appears (available:true, agrees true/false) while the deterministic verdict stands.
3. **Pilot escalation mode:** run the 20 tasks with Tier 1 = 4B WebLLM, Tier 2 = sidecar 8B (after the lib chunk lands on gh-pages) — record `parseRate`, `rescued`, and `mswhiByTier`. No gates are set for the rescue count yet — the first run is measurement.
4. **Then:** build + gh-pages push of v0.1.12 (with the chunk-hash rule on every dist push) — only after the lib chunk is live and the handshake passes.

## 6. Blocked / open

- **Sidecar handshake** (§5.1) — needs NvK's Mac; no Ollama here (1.5 GB RAM free, no binary).
- **WebLLM lib chunk upload** — separate browser task, in flight; gh-pages is mid-flight, do not push `dist/` until it lands.
- **Desktop measurement** (§5.2–5.3) — needs a real desktop browser run; this VM has none.
- **PR review:** the nvk-agent PR (like REALWORK PR #3) stays open for NvK's review — do NOT merge without his sign-off.
- **Out of scope (unchanged):** no spend; no Gemini; no token mint/deploy; no publishing; no store/listings; phone runtime unchanged (0.5B + gateway).
