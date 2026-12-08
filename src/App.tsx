import { useCallback, useEffect, useState, lazy, Suspense } from 'react';
import { OrbHost, OrbPanel } from './experience/orb/OrbHost';
import { Chat } from './experience/chat/Chat';
import { SettingsPanel } from './experience/chat/SettingsPanel';
import { DiagnosticsPanel } from './experience/chat/DiagnosticsPanel';
import { AgentsPanel } from './experience/chat/AgentsPanel';
import { ContactPanel } from './experience/chat/ContactPanel';
import { EvidencePanel } from './experience/chat/EvidencePanel';
import { VisualizersPanel } from './experience/visualizers/VisualizersPanel';
import { HERO_CAPABILITIES, EXAMPLE_PROMPTS } from './experience/hero-content';
import { settingsStore } from './intelligence/settings';
import {
  AgentRelayClient,
  AGENT_DESKTOP_ID,
  getCurrentOrbState,
} from './intelligence/relayAdapter';
import { localInferenceEngine } from './intelligence/inference';
import { RiskTierHUD } from './experience/chat/RiskTierHUD';
import { AgentAvatar, useAgentActivityState } from './experience/avatar/AgentAvatar';
import { useSelectedAvatar } from './experience/avatar/avatarLibrary';

// AETHER Phase 1 Step 2 pilot page: lazy so it stays out of the main
// bundle, mounted only on ?pilot=webllm-4b (measurement only — it
// replaces the whole app while it runs so the 3D orb does not compete
// with the model for the GPU).
const WebLLMPilot = lazy(() => import('./experience/chat/WebLLMPilot'));

const TABS: { id: OrbPanel; label: string }[] = [
  { id: 'chat', label: 'Chat' },
  { id: 'visualizers', label: 'Visualizations' },
  { id: 'agents', label: 'Agents' },
  { id: 'evidence', label: 'Evidence' },
  { id: 'diagnostics', label: 'Diagnostics' },
  { id: 'settings', label: 'Settings' },
  { id: 'contact', label: 'Contact' },
];

export default function App() {
  const [panel, setPanel] = useState<OrbPanel>('chat');
  const [chatPrefill, setChatPrefill] = useState<{ text: string; nonce: number } | null>(null);
  const [relaySettings, setRelaySettings] = useState(settingsStore.get());
  const [relayClient, setRelayClient] = useState<AgentRelayClient | null>(null);
  // The NVK avatar is the agent's face in the header — its working/idle
  // clip follows the same real pipeline state the orb reads.
  const activityState = useAgentActivityState();
  // The user's chosen face (Settings → Agent face), shared by every
  // AgentAvatar on the page; default #1 Armor NVK.
  const { avatarId } = useSelectedAvatar();

  // The relay client reads live orb state + loaded model through this
  // getter (the same stores the App reads) — the adapter stays
  // testable, the App owns the live state.
  const getLiveStatus = useCallback(
    () => ({
      orbState: getCurrentOrbState(),
      model: localInferenceEngine.getState().activeModelId ?? 'none loaded',
    }),
    [],
  );

  useEffect(
    () => settingsStore.subscribe(() => setRelaySettings(settingsStore.get())),
    [],
  );

  // ONE relay client, only while the relay is enabled AND the URL +
  // desktop token are both present. Created + started here, stopped on
  // disable / unmount / URL or token change (the effect cleanup stops
  // the previous client before a new one is built). Never started when
  // unconfigured — a silent dead toggle is not a working relay.
  useEffect(() => {
    const { relayEnabled, relayUrl, relayDesktopToken } = relaySettings;
    if (!relayEnabled || !relayUrl.trim() || !relayDesktopToken) {
      setRelayClient(null);
      return;
    }
    const client = new AgentRelayClient({
      relayUrl: relayUrl.trim(),
      desktopId: AGENT_DESKTOP_ID,
      desktopToken: relayDesktopToken,
      getLiveStatus,
    });
    client.start();
    setRelayClient(client);
    return () => {
      client.stop();
    };
  }, [
    relaySettings.relayEnabled,
    relaySettings.relayUrl,
    relaySettings.relayDesktopToken,
    getLiveStatus,
  ]);

  // Tapping an example prompt drops it into the chat composer and opens chat.
  const askExample = (text: string) => {
    setChatPrefill({ text, nonce: Date.now() });
    setPanel('chat');
  };

  // Pilot page: ?pilot=webllm-4b replaces the whole app (measurement
  // only, never the default view).
  if (
    typeof window !== 'undefined' &&
    new URLSearchParams(window.location.search).get('pilot') === 'webllm-4b'
  ) {
    return (
      <Suspense fallback={<div>Loading pilot…</div>}>
        <WebLLMPilot />
      </Suspense>
    );
  }

  return (
    <div style={styles.page}>
      <header style={styles.header}>
        <div style={styles.titleRow}>
          <AgentAvatar state={activityState} size={64} avatarId={avatarId} />
          <div>
            <h1 style={styles.title}>NVK Agent</h1>
            <p style={styles.subtitle}>
              Your own AI agent that runs on your phone — local-first.
              Answers via the free cloud gateway by default; turn it off in
              Settings for local-only. The orb shows what it is really doing.
            </p>
          </div>
        </div>
        <nav style={styles.nav} className="app-nav" aria-label="Sections">
          {TABS.map((t) => (
            <button
              key={t.id}
              onClick={() => setPanel(t.id)}
              aria-current={panel === t.id ? 'page' : undefined}
              style={{
                ...styles.tab,
                ...(panel === t.id ? styles.tabActive : {}),
              }}
            >
              {t.label}
            </button>
          ))}
        </nav>
      </header>

      <main style={styles.main}>
        <OrbHost onNavigate={setPanel} />
        <RiskTierHUD />

        {/* First-screen hero: what this is and what it can do, no scrolling. */}
        <section aria-label="What NVK Agent can do" style={styles.hero}>
          <h2 style={styles.heroTitle}>What it can do</h2>
          <ul style={styles.capList}>
            {HERO_CAPABILITIES.map((c) => (
              <li key={c.capabilityId}>
                <button
                  onClick={() => setPanel(c.panel)}
                  style={styles.capButton}
                  aria-label={`${c.title} — open ${c.panel}`}
                >
                  <strong>{c.title}</strong>
                  <span style={styles.capDetail}>{c.detail}</span>
                </button>
              </li>
            ))}
          </ul>
          <p style={styles.tryLabel}>Try it — tap a question:</p>
          <div style={styles.promptRow}>
            {EXAMPLE_PROMPTS.map((p) => (
              <button key={p} onClick={() => askExample(p)} style={styles.promptChip}>
                {p}
              </button>
            ))}
          </div>
        </section>

        <div style={styles.panel}>
          {panel === 'chat' && <Chat prefill={chatPrefill} />}
          {panel === 'visualizers' && <VisualizersPanel />}
          {panel === 'agents' && <AgentsPanel />}
          {panel === 'evidence' && <EvidencePanel />}
          {panel === 'diagnostics' && <DiagnosticsPanel />}
          {panel === 'settings' && <SettingsPanel relayClient={relayClient} />}
          {panel === 'contact' && <ContactPanel />}
        </div>
      </main>

      <footer style={styles.footer}>
        NVK Agent v0.1.12 — local-first preview. Local inference first;
        answers via the free cloud gateway by default (turn it off in
        Settings for local-only). No capability is claimed without evidence —
        see Diagnostics → Capability matrix.
      </footer>
    </div>
  );
}

const styles: Record<string, React.CSSProperties> = {
  page: {
    maxWidth: 1080,
    margin: '0 auto',
    padding: '24px 16px 48px',
    display: 'flex',
    flexDirection: 'column',
    gap: 20,
    minHeight: '100vh',
  },
  header: {
    display: 'flex',
    flexDirection: 'column',
    gap: 12,
  },
  titleRow: { display: 'flex', alignItems: 'center', gap: 14 },
  title: { margin: 0, fontSize: 32, letterSpacing: 2 },
  subtitle: { margin: 0, color: '#8fa3b8' },
  // Nav layout lives in index.css (.app-nav): one scrollable row on
  // desktop, wrapping buttons on phones. Retest #3: the nowrap row cut
  // Settings off on a ~500px screen and the page itself gained a
  // horizontal scrollbar — on phones the pills wrap instead of scrolling.
  nav: {
    display: 'flex',
    gap: 8,
    paddingBottom: 4,
  },
  tab: {
    background: '#0a121c',
    color: '#e8eef4',
    border: '1px solid #2a3b4d',
    borderRadius: 999,
    padding: '8px 16px',
    cursor: 'pointer',
    whiteSpace: 'nowrap',
    flexShrink: 0,
  },
  tabActive: { background: '#00e5ff', color: '#04121a', borderColor: '#00e5ff' },
  main: { display: 'flex', flexDirection: 'column', gap: 20 },
  hero: {
    border: '1px solid #1d2b3a',
    borderRadius: 16,
    padding: '16px 20px',
    background: '#0a121c',
  },
  heroTitle: { margin: '0 0 12px', fontSize: 18 },
  capList: {
    listStyle: 'none',
    margin: 0,
    padding: 0,
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
    gap: 8,
  },
  capButton: {
    width: '100%',
    textAlign: 'left',
    background: '#050608',
    color: '#e8eef4',
    border: '1px solid #2a3b4d',
    borderRadius: 12,
    padding: '10px 12px',
    cursor: 'pointer',
    display: 'flex',
    flexDirection: 'column',
    gap: 2,
  },
  capDetail: { fontSize: 13, color: '#8fa3b8' },
  tryLabel: { margin: '14px 0 8px', fontSize: 14, color: '#8fa3b8' },
  promptRow: { display: 'flex', flexWrap: 'wrap', gap: 8 },
  promptChip: {
    background: '#04121a',
    color: '#00e5ff',
    border: '1px solid #00e5ff',
    borderRadius: 999,
    padding: '8px 14px',
    cursor: 'pointer',
    fontSize: 14,
  },
  // overflowX auto (v0.1.4): the diagnostics/settings tables are wider
  // than a phone — they scroll inside the panel instead of pushing the
  // whole page into a horizontal scrollbar (retest #3).
  panel: { border: '1px solid #1d2b3a', borderRadius: 16, padding: 20, overflowX: 'auto' },
  footer: { fontSize: 13, color: '#8fa3b8', textAlign: 'center' },
};
