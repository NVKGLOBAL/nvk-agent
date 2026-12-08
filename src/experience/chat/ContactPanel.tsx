/**
 * NVK Agent — Contact panel.
 *
 * The first conversion path this app has ever had: a demo / inquiry /
 * pilot request. It posts to the shared NVK brain Worker (POST /api/lead).
 *
 * The endpoint is NOT live yet (CODEXA working copy only; live it 404s
 * until the CODEXA Phase 0 redeploy). The form therefore never claims a
 * success it did not get: any failure shows the email fallback instead.
 */
import { useState } from 'react';
import { submitLead, type LeadType } from '../../intelligence/lead';

type SendState =
  | { kind: 'idle' }
  | { kind: 'sending' }
  | { kind: 'sent'; id: string }
  | { kind: 'failed'; message: string };

export function ContactPanel() {
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [company, setCompany] = useState('');
  const [type, setType] = useState<LeadType>('demo');
  const [message, setMessage] = useState('');
  const [website, setWebsite] = useState('');
  const [state, setState] = useState<SendState>({ kind: 'idle' });

  async function send() {
    if (state.kind === 'sending') return;
    setState({ kind: 'sending' });
    const result = await submitLead({ name, email, company, type, message, website });
    if (result.ok) {
      setState({ kind: 'sent', id: result.id });
    } else {
      setState({ kind: 'failed', message: result.message });
    }
  }

  if (state.kind === 'sent') {
    return (
      <div>
        <h2 style={styles.title}>Request received.</h2>
        <p>
          Thanks — your request is in. NVK reads every request himself and
          replies from nvkglobal@gmail.com.
        </p>
      </div>
    );
  }

  return (
    <div>
      <h2 style={styles.title}>Talk to NVK</h2>
      <p style={styles.small}>
        Want a demo, a pilot, or to talk about using NVK Agent in your work?
        Send a request — no account, no payment, nothing is charged. Your
        name and email are only used to reply to you.
      </p>
      <div style={styles.field}>
        <label>
          Your name
          <input
            style={styles.input}
            value={name}
            onChange={(e) => setName(e.target.value)}
            autoComplete="name"
          />
        </label>
      </div>
      <div style={styles.field}>
        <label>
          Email
          <input
            style={styles.input}
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            autoComplete="email"
          />
        </label>
      </div>
      <div style={styles.field}>
        <label>
          Company (optional)
          <input
            style={styles.input}
            value={company}
            onChange={(e) => setCompany(e.target.value)}
            autoComplete="organization"
          />
        </label>
      </div>
      <div style={styles.field}>
        <label>
          What is this about?
          <select
            style={styles.input}
            value={type}
            onChange={(e) => setType(e.target.value as LeadType)}
          >
            <option value="demo">A demo — show me what it does</option>
            <option value="pilot">A pilot — try it with my team</option>
            <option value="inquiry">A question — anything else</option>
          </select>
        </label>
      </div>
      <div style={styles.field}>
        <label>
          What do you want it to do? (optional)
          <textarea
            style={{ ...styles.input, minHeight: 80 }}
            value={message}
            onChange={(e) => setMessage(e.target.value)}
          />
        </label>
      </div>
      {/* Honeypot: hidden from humans, bots fill it. */}
      <div style={{ display: 'none' }} aria-hidden="true">
        <label>
          Website
          <input
            value={website}
            onChange={(e) => setWebsite(e.target.value)}
            tabIndex={-1}
            autoComplete="off"
          />
        </label>
      </div>
      {state.kind === 'failed' && (
        <p style={styles.error}>
          {state.message}{' '}
          <a href="mailto:nvkglobal@gmail.com">Email nvkglobal@gmail.com</a>{' '}
          instead — that always works.
        </p>
      )}
      <button
        style={styles.button}
        onClick={send}
        disabled={state.kind === 'sending'}
      >
        {state.kind === 'sending' ? 'Sending…' : 'Send request'}
      </button>
      <p style={styles.small}>
        No account is created. If the form cannot reach the server it will
        say so — it never pretends your request was sent.
      </p>
    </div>
  );
}

const styles: Record<string, React.CSSProperties> = {
  title: { margin: '0 0 8px', fontSize: 18 },
  small: { fontSize: 13, color: '#8fa3b8' },
  field: { margin: '12px 0' },
  input: {
    display: 'block',
    width: '100%',
    boxSizing: 'border-box',
    marginTop: 4,
    padding: '8px 10px',
    background: '#050608',
    color: '#e8eef4',
    border: '1px solid #2a3b4d',
    borderRadius: 8,
    fontSize: 14,
  },
  error: { color: '#ffb454', fontSize: 14 },
  button: {
    background: '#00e5ff',
    color: '#04121a',
    border: '1px solid #00e5ff',
    borderRadius: 999,
    padding: '10px 20px',
    cursor: 'pointer',
    fontSize: 14,
  },
};
