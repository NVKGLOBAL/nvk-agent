/**
 * NVK Agent — Risk-Tiered Approval Engine: observer HUD.
 *
 * Mounted once in App.tsx (above the tab panel, so it is visible from
 * every tab). Two surfaces, no new tabs:
 *   - Dismissible Tier 1 toasts (non-destructive external calls that
 *     already executed — informational, never blocking).
 *   - Tier 2 pending-diff cards: the exact before/after diff for each
 *     held action, with Approve / Deny. Approve grants the one-shot
 *     permission — it never executes the action itself.
 *   - The observer trace list (Tier 0/1/2, newest first): intent +
 *     action + state, the same legibility the plan graph + stage
 *     timeline carry for tool nodes.
 *
 * Plain inline styles, matching App.tsx. No new dependencies.
 */
import { useEffect, useState } from 'react';
import {
  subscribeRiskTier,
  listRiskTierTraces,
  listRiskTierToasts,
  listTier2Pending,
  dismissRiskTierToast,
  resolveTier2Pending,
  type RiskTierTrace,
  type RiskTierToast,
  type Tier2Pending,
} from '../../intelligence/riskTierGate';

export function RiskTierHUD() {
  const [, setTick] = useState(0);
  useEffect(() => subscribeRiskTier(() => setTick((t) => t + 1)), []);

  const toasts: RiskTierToast[] = listRiskTierToasts();
  const pending: Tier2Pending[] = listTier2Pending();
  const traces: RiskTierTrace[] = listRiskTierTraces().slice(0, 8);

  if (toasts.length === 0 && pending.length === 0 && traces.length === 0) return null;

  return (
    <section aria-label="Risk-tiered approvals" style={styles.wrap}>
      {pending.map((p) => (
        <div key={p.id} role="alert" style={{ ...styles.card, ...styles.tier2 }}>
          <strong style={styles.cardTitle}>Needs your sign-off — Tier 2</strong>
          <div style={styles.action}>{p.action}</div>
          <div style={styles.rationale}>{p.rationale}</div>
          <table style={styles.diffTable}>
            <thead>
              <tr>
                <th style={styles.th}>What changes</th>
                <th style={styles.th}>Before</th>
                <th style={styles.th}>After</th>
              </tr>
            </thead>
            <tbody>
              {p.diff.map((d, i) => (
                <tr key={i}>
                  <td style={styles.td}>{d.label}</td>
                  <td style={styles.td}>{d.before}</td>
                  <td style={styles.td}>{d.after}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p style={styles.fine}>
            Approving grants a one-time approval — it does not run the action itself. The held
            action re-runs with that approval.
          </p>
          <div style={styles.row}>
            <button
              style={{ ...styles.button, ...styles.approve }}
              onClick={() => resolveTier2Pending(p.id, 'approved')}
            >
              Approve once
            </button>
            <button
              style={{ ...styles.button, ...styles.deny }}
              onClick={() => resolveTier2Pending(p.id, 'denied')}
            >
              Deny
            </button>
          </div>
        </div>
      ))}

      {toasts.map((t) => (
        <div key={t.id} style={{ ...styles.card, ...styles.tier1 }}>
          <span style={styles.toastText}>
            <strong>Tier 1 — ran now:</strong> {t.actionDetail} ({t.action})
          </span>
          <button
            style={styles.dismiss}
            aria-label="Dismiss notification"
            onClick={() => dismissRiskTierToast(t.id)}
          >
            Dismiss
          </button>
        </div>
      ))}

      {traces.length > 0 && (
        <details style={styles.trace}>
          <summary style={styles.traceSummary}>
            Observer trace — {traces.length} recent action{traces.length === 1 ? '' : 's'}
          </summary>
          <ul style={styles.traceList}>
            {traces.map((t) => (
              <li key={t.id} style={styles.traceItem}>
                <span style={styles.tierBadge}>T{t.tier}</span>
                <span>
                  <strong>{t.intent}</strong> — {t.actionDetail} — {t.state}
                </span>
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}

const styles: Record<string, React.CSSProperties> = {
  wrap: { display: 'flex', flexDirection: 'column', gap: 10 },
  card: {
    border: '1px solid #2a3b4d',
    borderRadius: 12,
    padding: '12px 14px',
    background: '#0a121c',
    color: '#e8eef4',
  },
  tier2: { borderColor: '#ff5a5a', background: '#1a0d0d' },
  tier1: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 12,
    borderColor: '#e5c100',
    background: '#171503',
  },
  cardTitle: { fontSize: 15 },
  action: { marginTop: 4, fontSize: 14, color: '#00e5ff' },
  rationale: { marginTop: 4, fontSize: 13, color: '#8fa3b8' },
  diffTable: { width: '100%', marginTop: 10, borderCollapse: 'collapse', fontSize: 13 },
  th: { textAlign: 'left', borderBottom: '1px solid #2a3b4d', padding: '4px 8px 4px 0', color: '#8fa3b8' },
  td: { verticalAlign: 'top', borderBottom: '1px solid #1d2b3a', padding: '6px 8px 6px 0' },
  fine: { margin: '8px 0 0', fontSize: 12, color: '#8fa3b8' },
  row: { display: 'flex', gap: 8, marginTop: 10 },
  button: { borderRadius: 999, padding: '8px 16px', cursor: 'pointer', fontSize: 14, border: '1px solid #2a3b4d', background: '#0a121c', color: '#e8eef4' },
  approve: { background: '#00e5ff', color: '#04121a', borderColor: '#00e5ff' },
  deny: { background: 'transparent', color: '#ff8a8a', borderColor: '#ff5a5a' },
  toastText: { fontSize: 14 },
  dismiss: { background: 'transparent', color: '#8fa3b8', border: '1px solid #2a3b4d', borderRadius: 999, padding: '6px 12px', cursor: 'pointer', whiteSpace: 'nowrap' },
  trace: { border: '1px solid #1d2b3a', borderRadius: 12, padding: '10px 14px', background: '#050608' },
  traceSummary: { cursor: 'pointer', fontSize: 13, color: '#8fa3b8' },
  traceList: { listStyle: 'none', margin: '8px 0 0', padding: 0, display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13 },
  traceItem: { display: 'flex', gap: 8, alignItems: 'flex-start' },
  tierBadge: { flexShrink: 0, background: '#0a121c', border: '1px solid #2a3b4d', borderRadius: 6, padding: '0 6px', fontSize: 12, color: '#00e5ff' },
};
