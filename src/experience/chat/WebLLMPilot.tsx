/**
 * NVK Agent — WebLLM 4B pilot page (AETHER Phase 1, Step 2).
 *
 * Mounted ONLY when the URL carries ?pilot=webllm-4b (App.tsx gates
 * it). Loads one engine, runs the 20 pilot tasks, and renders the
 * summary as JSON in <pre id="pilot-results"> plus a console line
 * (PILOT_RESULTS) so a browser run can scrape it.
 *
 *   ?pilot=webllm-4b            — Qwen3-4B-q4f16_1-MLC via WebLLM/WebGPU
 *   ?pilot=webllm-4b&baseline=05b — Qwen1.5-0.5B-Chat via Transformers.js
 *
 * Measurement only: the tool calls the model emits are scored, never
 * executed. The page replaces the whole app while it runs so the 3D
 * orb does not compete with the model for the GPU.
 */
import { useEffect, useState } from 'react';
import { localInferenceEngine } from '../../intelligence/inference';
import {
  WEBLLM_MODEL_ID,
  WEBLLM_MODEL_NAME,
} from '../../intelligence/webllm-engine';
import {
  PILOT_TASKS,
  runPilotTasks,
  type PilotSummary,
} from '../../intelligence/webllm-pilot';

const BASELINE_MODEL_ID = 'Xenova/Qwen1.5-0.5B-Chat';

export function WebLLMPilot() {
  const [status, setStatus] = useState('starting…');
  const [summary, setSummary] = useState<(PilotSummary & { finishedAt: string }) | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const params = new URLSearchParams(window.location.search);
      const baseline = params.get('baseline') === '05b';
      const modelId = baseline ? BASELINE_MODEL_ID : WEBLLM_MODEL_ID;
      const label = baseline
        ? 'Qwen1.5-0.5B-Chat (Transformers.js baseline)'
        : `${WEBLLM_MODEL_NAME} (WebLLM)`;
      try {
        setStatus(`loading ${modelId}…`);
        const loadStarted = performance.now();
        const loaded = await localInferenceEngine.load(modelId, (p) => {
          if (!cancelled) {
            setStatus(`loading ${modelId}: ${p.progress}% — ${p.status}`);
          }
        });
        const loadTimeMs = Math.round(performance.now() - loadStarted);
        if (!loaded || cancelled) {
          if (!cancelled) {
            setError(
              `load failed: ${localInferenceEngine.getState().statusMessage}`,
            );
          }
          return;
        }
        setStatus('running 20 pilot tasks…');
        const result = await runPilotTasks(
          localInferenceEngine,
          label,
          PILOT_TASKS,
          loadTimeMs,
        );
        if (cancelled) return;
        const full = { ...result, finishedAt: new Date().toISOString() };
        setSummary(full);
        setStatus('done');
        console.log('PILOT_RESULTS', JSON.stringify(full));
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : String(err));
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <div style={{ fontFamily: 'monospace', padding: 16, maxWidth: 900 }}>
      <h1>WebLLM 4B pilot — AETHER Phase 1, Step 2</h1>
      <p>Status: {status}</p>
      {error ? (
        <pre id="pilot-error" style={{ color: '#c00', whiteSpace: 'pre-wrap' }}>
          {error}
        </pre>
      ) : null}
      {summary ? (
        <pre id="pilot-results">{JSON.stringify(summary, null, 2)}</pre>
      ) : null}
      <p>
        Measurement only: the tool calls the model emits are scored, never
        executed. Gates: decode ≥30 tok/s measured, parse rate ≥95% on the
        20-task set. Baseline run: add &amp;baseline=05b to the URL.
      </p>
    </div>
  );
}

export default WebLLMPilot;
