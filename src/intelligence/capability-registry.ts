/**
 * NVK Agent — capability registry.
 *
 * Unification Directive §1: every capability is classified with evidence.
 *   OPERATIONAL   — verified working, evidence on file.
 *   PARTIAL       — works in part; the gap is named.
 *   DISCONNECTED  — built but not wired to a live dependency.
 *   SIMULATED     — looks like it works but does not (never shipped as real).
 *   BROKEN        — was working, now fails; the failure is named.
 *   MISSING       — no implementation exists.
 *   BLOCKED       — cannot proceed; the blocker is named.
 *
 * Rule: nothing is OPERATIONAL without evidence. A status change requires a
 * passing test or a verified run, never a claim.
 */
export type CapabilityStatus =
  | 'OPERATIONAL'
  | 'PARTIAL'
  | 'DISCONNECTED'
  | 'SIMULATED'
  | 'BROKEN'
  | 'MISSING'
  | 'BLOCKED';

export interface Capability {
  id: string;
  name: string;
  layer: 'Experience' | 'Intelligence' | 'Sovereign Infrastructure';
  status: CapabilityStatus;
  /** What the status rests on — a test, a run, a file, or the honest gap. */
  evidence: string;
  lastVerified: string | null;
  notes?: string;
}

export const CAPABILITIES: Capability[] = [
  {
    id: 'local-inference',
    name: 'Local inference (Transformers.js, in-browser)',
    layer: 'Intelligence',
    status: 'PARTIAL',
    evidence:
      'Engine loads real models from the Hugging Face hub and generates real text. Node validation passed (milestone-10, 2026-11-21), including through the engine path (test:milestone-10-engine). Browser end-to-end PASSED 2026-11-22 (retest #3, v0.1.3 live): chat answered "The sum of 2 and 2 is equal to four."; Diagnostics 6/6 PASS. PARTIAL until the phone run passes — the iPhone crash at 100% load (2026-11-21) is still unresolved. 2026-12-02: download integrity reporting added (hub-measured weights 482,326,147 bytes + LFS SHA-256, verified after load) — the reporting itself is not yet live-verified, and the browser download is still untested.',
    lastVerified: '2026-11-22',
    notes: 'Default model Xenova/Qwen1.5-0.5B-Chat. No smaller model that answers 2+2 was found (SmolLM 401, Flan-77M fails, distilgpt2 counts). Browser cache ON; WASM threads capped to 2 on low-memory devices; honest low-memory warning before download.',
  },
  {
    id: 'local-inference-webllm-4b',
    name: 'Local inference, 4B (WebLLM, desktop WebGPU)',
    layer: 'Intelligence',
    status: 'PARTIAL',
    evidence:
      'WebLLM engine path shipped 2026-12-02 (AETHER Phase 1 Step 2): Qwen3-4B-q4f16_1-MLC loads in desktop Chrome via WebGPU; the 0.5B Transformers.js path stays the default and the fallback. No desktop measurement yet — decode tok/s and tool-call JSON parse rate are unmeasured until the ?pilot=webllm-4b run on a real desktop; the pilot page and 20-task set are in the build. WebLLM 0.2.89 needs no cross-origin isolation (verified in the installed package: no SharedArrayBuffer requirement), so GitHub Pages hosting is not a blocker.',
    lastVerified: null,
    notes: 'Opt-in only: the default model stays Qwen1.5-0.5B-Chat. The 4B entry is hidden in Settings when the device has no WebGPU or is low-memory (phone). Pilot gates: decode ≥30 tok/s measured, parse rate ≥95% on the 20-task set.',
  },
  {
    id: 'local-inference-sidecar-8b',
    name: 'Local inference, 8B (native sidecar, Ollama on this machine)',
    layer: 'Intelligence',
    status: 'PARTIAL',
    evidence:
      'Sidecar engine path shipped 2026-12-02 (AETHER Phase 1 Step 3): Qwen3-8B via Ollama at 127.0.0.1:11434 (loopback only, native /api/chat, logprob capture, no auto-pull). Unit-tested with a stubbed fetch (health, tags, chat, truncation, logprob math); the dispatcher routes qwen3:8b / qwen3:4b to the sidecar backend and fails loudly when Ollama is absent. NOT proven live: no Ollama server exists in this environment and no Mac has run the handshake (contract §7) — decode tok/s, logprobMean, and the second-model judge agreement rate are all unmeasured until then.',
    lastVerified: null,
    notes: 'Opt-in only: the default model stays Qwen1.5-0.5B-Chat. Sidecar entries are desktop-only (no sidecar on phones). The second-model judge runs only when the sidecar is the active backend; the deterministic verdict always stands.',
  },
  {
    id: 'milestone-10-validation',
    name: 'Milestone-10 validation test (2+2 → 4)',
    layer: 'Intelligence',
    status: 'OPERATIONAL',
    evidence:
      'PASSED 2026-11-21 in Node on this VM: Qwen1.5-0.5B-Chat loaded in 6.0s (cached), answered "Two plus two equals four." in 2,976 ms (~1.7 tok/s). Also passed through the engine path the same day (test:milestone-10-engine, browser chat defaults). Full log in docs/MILESTONE-10.md. Browser end-to-end PASSED 2026-11-22 (retest #3, v0.1.3 live): "The sum of 2 and 2 is equal to four.", Diagnostics 6/6 PASS.',
    lastVerified: '2026-11-22',
    notes: 'Earlier browser run FAILED pre-fix 2026-11-21 14:04 PT (empty replies, template bug — fixed the same day, see docs/MILESTONE-10.md). Flan-T5-248M failed this test in five prompt shapes (see docs/MILESTONE-10.md).',
  },
  {
    id: 'agent-pipeline',
    name: 'Agent pipeline (11 stages, input → verified result)',
    layer: 'Intelligence',
    status: 'OPERATIONAL',
    evidence:
      'src/intelligence/pipeline.ts implements all 11 stages with real stage events, timing, and evidence records. Blocked runs emit all 11 stages (C11 fix, tested in tests/live-visualization.test.ts); the live bundle 2026-12-02 carries the blocked-run markers and the live plan graph + stage timeline.',
    lastVerified: '2026-12-02',
  },
  {
    id: 'capability-registry',
    name: 'Capability registry (this file)',
    layer: 'Intelligence',
    status: 'OPERATIONAL',
    evidence: 'Registry loads; tests assert no OPERATIONAL entry lacks evidence.',
    lastVerified: '2026-11-27',
  },
  {
    id: 'permission-gate',
    name: 'Permission gate (explicit authorization)',
    layer: 'Intelligence',
    status: 'OPERATIONAL',
    evidence:
      'src/intelligence/permissions.ts denies financial / payment / publishing / destructive / external-account actions unless the owner approves them in the session.',
    lastVerified: '2026-11-27',
  },
  {
    id: 'memory',
    name: 'Local-first memory (conversations, facts, evidence refs)',
    layer: 'Intelligence',
    status: 'OPERATIONAL',
    evidence:
      'src/intelligence/memory.ts persists to IndexedDB with a localStorage fallback; the memory store itself never leaves the device — but chat requests DO leave the device via the free cloud gateway when it is enabled (see cloud-gateway).',
    lastVerified: '2026-11-27',
  },
  {
    id: 'diagnostics',
    name: 'Diagnostics (real checks, pass/fail)',
    layer: 'Intelligence',
    status: 'OPERATIONAL',
    evidence:
      'src/intelligence/diagnostics.ts measures model state, adapter, counted outbound requests, and storage. It can report FAIL. Live 2026-11-27 (v0.1.9): Diagnostics overall FAIL — no local model loaded, chat answering via the free cloud gateway, not demo mode. 2026-12-02 (v0.1.10): +3 checks — local model integrity (cached weights size + SHA-256 vs hub), last-answer inference path with evidence id, and a live shared-memory list — 9 checks total.',
    lastVerified: '2026-12-02',
  },
  {
    id: 'settings',
    name: 'System Settings (models, providers, cloud toggle)',
    layer: 'Experience',
    status: 'OPERATIONAL',
    evidence:
      'src/intelligence/settings.ts: provider cloud OFF by default (cloudEnabled: false); free cloud gateway ON by default (freeCloudEnabled: true); provider keys session-only by default; model management present.',
    lastVerified: '2026-11-27',
  },
  {
    id: 'agent-spawn',
    name: 'Agent spawn (sub-agent registry + run + result)',
    layer: 'Intelligence',
    status: 'OPERATIONAL',
    evidence:
      'src/intelligence/agents.ts: spawn registers the agent, runs it through the pipeline, records the result and evidence. Built, not a form.',
    lastVerified: '2026-11-27',
  },
  {
    id: 'nexus-orb',
    name: 'NVK (3D, real activity states)',
    layer: 'Experience',
    status: 'OPERATIONAL',
    evidence:
      'Renderer swapped in v0.1.6 (Phase B): NVK-AI-OS CodexOrbSystem port (NVKGLOBAL/NVK-AI-OS @ b723bc4d9), 11 orb modes defined, 1 wired as the verified default (HolographicCore/Galaxy); OrbHost wires a selector over all 11 modes (2026-11-27), non-default modes not live-verified. Orb states are driven only by real pipeline state. Live 2026-11-27 (phone, 640×1308): orb renders — sphere + 4 node orbs + particles; the "Select a system node" title overlapped the orb top on the 340px phone canvas, so it is hidden below 700px width (DOM node buttons still name the nodes on phones).',
    lastVerified: '2026-11-27',
  },
  {
    id: 'resonance-visualizer',
    name: 'Resonance visualizer (live 3D resonance display)',
    layer: 'Experience',
    status: 'OPERATIONAL',
    evidence:
      'Vendored from NVKGLOBAL/-CODEXA components/ResonanceVisualizerPanel.tsx. Renders real particle bursts per generation event. 2026-12-02 (v0.1.10): intensity is wired to real activity on both paths — measured local tok/s for local runs, measured gateway chars/sec for gateway runs (a gateway run used to read 0); demo runs honestly read 0.',
    lastVerified: '2026-12-02',
  },
  {
    id: 'knowledge-graph',
    name: 'Knowledge graph (EmergentLogicWeb)',
    layer: 'Experience',
    status: 'PARTIAL',
    evidence:
      'Vendored from NVKGLOBAL/-CODEXA components/EmergentLogicWeb.tsx. Force-directed 3D graph, data-driven from the real capability registry (axioms) and the pipeline stages (glyphs). PARTIAL: no test mounts EmergentLogicWeb and there is no live-browser evidence of it rendering — the graph is data-driven but unverified as a rendered component. Frequencies read 0.0 Hz everywhere, labelled unmeasured.',
    lastVerified: null,
  },
  {
    id: 'cloud-gateway',
    name: 'Free cloud gateway (Kilo, keyless, shared NVK brain endpoint)',
    layer: 'Intelligence',
    status: 'OPERATIONAL',
    evidence:
      'Live 2026-11-27 (v0.1.9, phone + desktop): chat answered "Four" to 2+2 via the Kilo gateway (codexa.nvkglobal.workers.dev/ai/generate) with an evidence ID; composer works after the answer. Unit-tested in tests/router-gateway.test.ts (stubbed fetch: 200 returns text+tier, 429 and network failure return null and fall through to demo mode, never a fake answer).',
    lastVerified: '2026-11-27',
  },
  {
    id: 'web-search',
    name: 'Web search (via the gateway)',
    layer: 'Intelligence',
    status: 'OPERATIONAL',
    evidence:
      'src/intelligence/tools.ts web_search calls the gateway (codexa.nvkglobal.workers.dev/search); unit-tested in tests/connectors.test.ts (stubbed fetch: a gateway success returns real results, a gateway failure returns an honest unavailable, never fabricated results). Pipeline plans a web_search node for search intents (tests/pipeline-connectors.test.ts). Unit-tested 2026-11-27; no live gateway proof.',
    lastVerified: '2026-11-27',
  },
  {
    id: 'web-fetch',
    name: 'Web fetch (via the gateway)',
    layer: 'Intelligence',
    status: 'OPERATIONAL',
    evidence:
      'src/intelligence/tools.ts web_fetch calls the gateway (codexa.nvkglobal.workers.dev/fetch); unit-tested in tests/connectors.test.ts (stubbed fetch: a gateway success returns the fetched text, a gateway failure or a missing URL returns an honest unavailable, never a fabricated page). Unit-tested 2026-11-27; no live gateway proof.',
    lastVerified: '2026-11-27',
  },
  {
    id: 'voice',
    name: 'Voice commands (spoken command → same pipeline)',
    layer: 'Intelligence',
    status: 'PARTIAL',
    evidence:
      'src/intelligence/voice.ts routes a spoken transcript through the same pipeline as typed chat (same tool contract, permission gate, evidence store); unit-tested in tests/voice.test.ts (2026-11-23). PARTIAL: the command path is tested, but browser SpeechRecognition (listening) and SpeechSynthesis (speaking back) are not live-verified in this app.',
    lastVerified: '2026-11-23',
  },
  {
    id: 'relay',
    name: 'Phone control (relay)',
    layer: 'Intelligence',
    status: 'PARTIAL',
    evidence:
      'src/intelligence/relayAdapter.ts: pairing codes, chat/status commands, and approve/reject through the real permission gate; unit-tested in tests/relay-adapter.test.ts (stubbed fetch). PARTIAL: no deployed relay Worker is configured (relayUrl empty by default) — live phone proof needs the Worker deployed and the URL pasted in Settings.',
    lastVerified: null,
  },
  {
    id: 'cloud-gemini',
    name: 'Cloud provider — Gemini (opt-in only)',
    layer: 'Intelligence',
    status: 'MISSING',
    evidence:
      'Removed per owner direction (2026-11-23, no Gemini API in NVK builds): the Gemini branch was deleted from src/intelligence/router.ts, the provider option removed from Settings, and cloudProvider narrowed to OpenAI only. No Gemini code ships.',
    lastVerified: null,
    notes: 'The provider cannot be enabled — no Gemini code ships.',
  },
  {
    id: 'cloud-openai',
    name: 'Cloud provider — OpenAI (opt-in only)',
    layer: 'Intelligence',
    status: 'BLOCKED',
    evidence: 'No API key configured and cloud is OFF by default. Blocked on owner opt-in + key.',
    lastVerified: null,
  },
  {
    id: 'payments',
    name: 'Payments / checkout (CODEXA $20/mo billing)',
    layer: 'Sovereign Infrastructure',
    status: 'MISSING',
    evidence:
      'No payment provider is wired. CODEXA pricing is $20/mo single tier (record); no checkout is built and no trial is offered. The Agent itself has no price on record — free by default.',
    lastVerified: null,
  },
  {
    id: 'wallet-chain',
    name: 'Wallet / chain / explorer',
    layer: 'Sovereign Infrastructure',
    status: 'MISSING',
    evidence:
      'No wallet or explorer code exists in any NVK repo (verified in the unification inventory). Not claimed anywhere.',
    lastVerified: null,
  },
  {
    id: 'publishing',
    name: 'Publishing to external accounts (social, stores)',
    layer: 'Sovereign Infrastructure',
    status: 'BLOCKED',
    evidence:
      'No destination is wired and publishing requires explicit owner authorization per action. Blocked on both.',
    lastVerified: null,
  },
  {
    id: 'shared-memory',
    name: 'Shared server memory (CODEXA Worker /memory/*)',
    layer: 'Intelligence',
    status: 'PARTIAL',
    evidence:
      'Worker /memory/* live 2026-12-02: GET /memory/list without a key answers 401 memory_key_required (not 503 — the KV binding IS live); with a key it answers 200 with CORS * for the Agent origin. Agent client src/intelligence/sharedMemory.ts mirrors CODEXA lib/memory/serverMemory.ts; the pipeline saves nvk-agent/last-run (evidence id, route, model, intent, time — never answer text) after each evidenced run; Diagnostics lists live. PARTIAL: the Agent key is per-origin — it cannot read CODEXA memories until the owner pastes the same key into both apps (Settings → Server memory). Unit-tested in tests/shared-memory.test.ts (stubbed fetch).',
    lastVerified: '2026-12-02',
  },
  {
    id: 'evidence-store',
    name: 'Evidence store (verified outputs, hashes)',
    layer: 'Sovereign Infrastructure',
    status: 'OPERATIONAL',
    evidence:
      'src/sovereign/evidence.ts records pipeline evidence with content hashes; re-verify recomputes and reports pass/fail.',
    lastVerified: '2026-11-27',
  },
];

export function getCapability(id: string): Capability | undefined {
  return CAPABILITIES.find((c) => c.id === id);
}

export function capabilitiesByStatus(status: CapabilityStatus): Capability[] {
  return CAPABILITIES.filter((c) => c.status === status);
}

/** The registry's own honesty check: no OPERATIONAL entry without evidence. */
export function registrySelfCheck(): { ok: boolean; violations: string[] } {
  const violations = CAPABILITIES.filter(
    (c) => c.status === 'OPERATIONAL' && !c.evidence.trim(),
  ).map((c) => `${c.id}: OPERATIONAL without evidence`);
  return { ok: violations.length === 0, violations };
}
