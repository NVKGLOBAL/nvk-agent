/**
 * NVK Agent — chat UI.
 *
 * CODEXA fix-list items 15 + 17, built: an honest engine-status card and a
 * demo-mode banner. When no model is loaded the input explains demo mode —
 * it never returns a fake reply.
 */
import { useEffect, useRef, useState } from 'react';
import { runPipeline, PipelineResult } from '../../intelligence/pipeline';
import { describeRoute } from '../../intelligence/router';
import { localInferenceEngine, EngineState, isLowMemoryDevice, isModelWeightsCached } from '../../intelligence/inference';
import { modelRegistry } from '../../intelligence/model-registry';
import { settingsStore } from '../../intelligence/settings';
import { memoryStore, ConversationTurn } from '../../intelligence/memory';
import { reverifyEvidence } from '../../sovereign/evidence';
import { AgentAvatar, useAgentActivityState } from '../avatar/AgentAvatar';
import { useSelectedAvatar } from '../avatar/avatarLibrary';

export function Chat({ prefill }: { prefill?: { text: string; nonce: number } | null }) {
  const [input, setInput] = useState('');
  const [turns, setTurns] = useState<ConversationTurn[]>([]);
  const [engine, setEngine] = useState<EngineState>(localInferenceEngine.getState());
  const [busy, setBusy] = useState(false);
  const [lastResult, setLastResult] = useState<PipelineResult | null>(null);
  const [verifyNote, setVerifyNote] = useState<string | null>(null);
  const [consent, setConsent] = useState(false);
  const [downloadNote, setDownloadNote] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  // The NVK avatar is the agent's face on its own turns — the clip
  // follows the real pipeline state, same as the header and the orb.
  const activityState = useAgentActivityState();
  const { avatarId } = useSelectedAvatar();

  useEffect(() => {
    const un1 = localInferenceEngine.subscribe(() =>
      setEngine(localInferenceEngine.getState()),
    );
    memoryStore.getConversation().then(setTurns);
    // Auto-load from cache (CODEXA activation-handoff lesson, 2026-11-23):
    // when the model weights are already on this device, load them on
    // mount — no download, no consent needed, the weights are already
    // here. When nothing is cached, the download stays user-initiated
    // (the 460 MB pull needs the owner's consent). This is what makes a
    // returning device open straight into a working agent instead of
    // demo mode.
    (async () => {
      if (localInferenceEngine.isReady()) return;
      try {
        const cached = await isModelWeightsCached(settingsStore.get().activeModelId);
        if (cached) await localInferenceEngine.load(settingsStore.get().activeModelId);
      } catch {
        /* auto-load is best-effort — the download button remains */
      }
    })();
    return un1;
  }, []);

  // Hero example prompts drop their text here and bring the composer into
  // view, so the first screen is a working entry to chat (2026-11-21 UI fix).
  useEffect(() => {
    if (!prefill) return;
    setInput(prefill.text);
    inputRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    inputRef.current?.focus({ preventScroll: true });
  }, [prefill]);

  const settings = settingsStore.get();
  // Demo mode only when NOTHING can answer: no local model, no provider
  // key, and the free cloud gateway off. When the gateway is on, the
  // chat answers through it — it is not demo mode.
  const demoMode = engine.status !== 'ready' && !settings.cloudEnabled && !settings.freeCloudEnabled;

  async function send() {
    const text = input.trim();
    if (!text || busy) return;
    setInput('');
    setBusy(true);
    setVerifyNote(null);
    try {
      const result = await runPipeline(text);
      setLastResult(result);
      setTurns(await memoryStore.getConversation());
    } finally {
      setBusy(false);
    }
  }

  async function downloadModel() {
    setDownloadNote(null);
    const ok = await modelRegistry.installWithConsent(
      settings.activeModelId,
      consent,
    );
    setDownloadNote(
      ok
        ? 'Model installed and validated (answered "2+2" with "4").'
        : modelRegistry.getStatusMessage(),
    );
  }

  async function reverify() {
    if (!lastResult?.evidenceId) return;
    const res = await reverifyEvidence(lastResult.evidenceId);
    setVerifyNote(res.detail);
  }

  // Empty turns are never rendered: the pre-fix engine stored empty agent
  // replies, which persisted as broken-looking blank bubbles (2026-11-21).
  // Storage is guarded too (memory.ts appendTurn), this covers the history
  // already on the device.
  const visibleTurns = turns.filter((t) => t.text.trim() !== '');

  return (
    <div style={styles.wrap}>
      {/* Engine status card — fix-list item 15. Three real states only. */}
      <div style={styles.statusCard} role="status">
        {engine.status === 'ready' ? (
          <p>
            <strong>Local model loaded:</strong> {engine.activeModelId} · adapter{' '}
            {engine.lastAdapter ?? 'unknown'} · last generation{' '}
            {engine.lastTokensPerSecond ?? '—'} tok/s
            {engine.cachedBeforeLoad === true && engine.downloadedThisLoad === false && (
              <> · weights from cache (no re-download)</>
            )}
            <br />
            <span style={styles.small}>
              Weights integrity:{' '}
              {engine.lastIntegrity ? engine.lastIntegrity.detail : 'check still running — see Diagnostics.'}
            </span>
          </p>
        ) : settings.cloudEnabled && settings.providerKey ? (
          <p>
            <strong>Cloud connected:</strong> {settings.cloudProvider}. Requests leave
            this device.
          </p>
        ) : settings.freeCloudEnabled ? (
          <p>
            <strong>Free cloud gateway:</strong> Kilo (keyless) via the shared NVK
            brain endpoint. Requests leave this device; the local model is
            not loaded. Turn it off in Settings for local-only.
          </p>
        ) : (
          <p>
            <strong>No model loaded.</strong> Chat is in demo mode. Download a model
            or connect a provider in Settings to chat for real.
          </p>
        )}
      </div>

      {demoMode && (
        <div style={styles.demoBanner}>
          Demo mode — no model loaded. Nothing here is a real answer until a
          model is downloaded or a provider is connected.
        </div>
      )}

      {engine.status !== 'ready' && (
        <div style={styles.download}>
          {isLowMemoryDevice() && (
            <p style={styles.warning}>
              This device has limited memory (phone / small device): the{' '}
              {modelRegistry.getActiveModel()?.downloadSizeMb ?? '?'} MB model
              may crash mobile Safari while it loads. If it does, the weights
              stay cached on this device, so the next attempt loads from cache
              instead of downloading again. No smaller model that actually
              answers questions was found — this is the only one that passes
              the 2+2 test.
            </p>
          )}
          {engine.cachedBeforeLoad === true &&
            engine.downloadedThisLoad === false &&
            engine.status !== 'downloading' &&
            engine.status !== 'loading' && (
              <p style={styles.small}>
                Weights already on this device — loading from cache, no
                re-download.
              </p>
            )}
          {(engine.status === 'downloading' || engine.status === 'loading') && (
            <p style={styles.small} role="status">
              {engine.statusMessage}
              {engine.progress > 0 ? ` — ${engine.progress}%` : ''}
              {engine.cachedBeforeLoad === true
                ? ' (some files were already cached on this device)'
                : ' (first load — the full weights download can take a few minutes)'}
            </p>
          )}
          <label>
            <input
              type="checkbox"
              checked={consent}
              onChange={(e) => setConsent(e.target.checked)}
            />{' '}
            I approve downloading {settings.activeModelId} (
            {modelRegistry.getActiveModel()?.downloadSizeMb ?? '?'} MB) from the
            Hugging Face hub.
          </label>
          <button onClick={downloadModel} disabled={!consent} style={styles.button}>
            Download + validate model
          </button>
          {downloadNote && <p>{downloadNote}</p>}
          <p style={styles.small}>Registry: {modelRegistry.getStatusMessage()}</p>
        </div>
      )}

      <div style={styles.thread} aria-live="polite">
        {visibleTurns.map((t, i) => (
          <div key={i} style={t.role === 'user' ? styles.userTurn : styles.agentTurn}>
            <span style={styles.turnHead}>
              {t.role === 'agent' && <AgentAvatar state={activityState} size={28} avatarId={avatarId} />}
              <strong>{t.role === 'user' ? 'You' : 'NVK Agent'}</strong>
            </span>
            <p style={styles.turnText}>{t.text}</p>
            {t.role === 'agent' && t.tokensPerSecond != null && (
              <span style={styles.small}>{t.tokensPerSecond} tok/s</span>
            )}
          </div>
        ))}
        {visibleTurns.length === 0 && (
          <p style={styles.small}>
            No conversation yet. Ask something — or try the validation prompt:{' '}
            <em>What is 2+2? Answer in one word.</em>
          </p>
        )}
      </div>

      <div style={styles.composer}>
        <input
          ref={inputRef}
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && send()}
          placeholder={
            demoMode
              ? 'Download a model to chat…'
              : 'Ask the agent…'
          }
          aria-label="Message the agent"
          style={styles.input}
        />
        <button onClick={send} disabled={busy || !input.trim()} style={styles.button}>
          {busy ? 'Working…' : 'Send'}
        </button>
      </div>

      {lastResult && (
        <div style={styles.resultMeta}>
          <span>
            Answered by: {describeRoute(lastResult.route, lastResult.modelId, lastResult.demoMode)} · stages:{' '}
            {lastResult.stages.map((s) => s.stage).join(' → ')}
          </span>
          {lastResult.evidenceId && (
            <span>
              {' '}
              · evidence {lastResult.evidenceId}{' '}
              <button onClick={reverify} style={styles.linkButton}>
                Re-verify proof
              </button>
            </span>
          )}
          {verifyNote && <p>{verifyNote}</p>}
          {lastResult.blocked && <p role="alert">{lastResult.blockedReason}</p>}
        </div>
      )}
    </div>
  );
}

const styles: Record<string, React.CSSProperties> = {
  wrap: { display: 'flex', flexDirection: 'column', gap: 12 },
  statusCard: {
    border: '1px solid #1d2b3a',
    borderRadius: 12,
    padding: '10px 14px',
    background: '#0a121c',
  },
  demoBanner: {
    border: '1px solid #7a5b00',
    background: '#241c05',
    color: '#ffd166',
    borderRadius: 12,
    padding: '10px 14px',
  },
  warning: {
    border: '1px solid #7a5b00',
    background: '#241c05',
    color: '#ffd166',
    borderRadius: 12,
    padding: '10px 14px',
    margin: 0,
  },
  download: {
    border: '1px dashed #2a3b4d',
    borderRadius: 12,
    padding: 12,
    display: 'flex',
    flexDirection: 'column',
    gap: 8,
    alignItems: 'flex-start',
  },
  thread: { display: 'flex', flexDirection: 'column', gap: 10, minHeight: 120 },
  userTurn: { background: '#0e1a26', borderRadius: 12, padding: '8px 12px' },
  agentTurn: { background: '#101a10', borderRadius: 12, padding: '8px 12px' },
  turnHead: { display: 'flex', alignItems: 'center', gap: 8 },
  turnText: { margin: '4px 0', whiteSpace: 'pre-wrap' },
  composer: { display: 'flex', gap: 8 },
  input: {
    flex: 1,
    minWidth: 0,
    background: '#0a121c',
    color: '#e8eef4',
    border: '1px solid #2a3b4d',
    borderRadius: 10,
    padding: '10px 12px',
    fontSize: 15,
  },
  button: {
    background: '#00e5ff',
    color: '#04121a',
    border: 'none',
    borderRadius: 10,
    padding: '10px 16px',
    fontWeight: 700,
    cursor: 'pointer',
  },
  linkButton: {
    background: 'none',
    border: 'none',
    color: '#00e5ff',
    cursor: 'pointer',
    textDecoration: 'underline',
    padding: 0,
  },
  // tabular-nums (P8): tok/s, download %, and stage counts update live
  // — fixed-width digits so they do not jitter as values change.
  resultMeta: { fontSize: 13, color: '#8fa3b8', fontVariantNumeric: 'tabular-nums' },
  small: { fontSize: 13, color: '#8fa3b8', fontVariantNumeric: 'tabular-nums' },
};
