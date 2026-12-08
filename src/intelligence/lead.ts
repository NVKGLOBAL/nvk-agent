/**
 * NVK Agent — lead capture.
 *
 * Posts a demo / inquiry / pilot request to the shared NVK brain Worker
 * (POST /api/lead — the same endpoint the CODEXA demo form uses).
 *
 * Honesty rule: the endpoint is NOT live yet (it exists only in the
 * CODEXA working copy; live it 404s until the CODEXA Phase 0 redeploy).
 * submitLead therefore NEVER reports success it did not get: a non-2xx
 * answer, a storage error, or a network failure all come back as a
 * failure, and the UI shows the email fallback instead.
 */
import { NVK_GATEWAY_BASE } from './router';

export type LeadType = 'demo' | 'inquiry' | 'pilot';

export interface LeadInput {
  name: string;
  email: string;
  company?: string;
  type: LeadType;
  message?: string;
  /** Honeypot — must stay empty. Bots fill it; humans never see it. */
  website?: string;
}

export type LeadResult =
  | { ok: true; id: string }
  | {
      ok: false;
      reason: 'validation' | 'server' | 'network';
      message: string;
    };

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function validateLead(input: LeadInput): string | null {
  if (!input.name || !input.name.trim()) return 'Name is required.';
  if (!EMAIL_RE.test((input.email || '').trim()))
    return 'A valid email address is required.';
  if (input.type !== 'demo' && input.type !== 'inquiry' && input.type !== 'pilot')
    return 'Request type must be demo, inquiry, or pilot.';
  if ((input.website || '').trim())
    return 'This request looks automated and was not sent.';
  return null;
}

export async function submitLead(
  input: LeadInput,
  fetchImpl: typeof fetch = fetch,
): Promise<LeadResult> {
  const validationError = validateLead(input);
  if (validationError) {
    return { ok: false, reason: 'validation', message: validationError };
  }
  let res: Response;
  try {
    res = await fetchImpl(`${NVK_GATEWAY_BASE}/api/lead`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: input.name.trim(),
        email: input.email.trim(),
        company: (input.company || '').trim(),
        type: input.type,
        message: (input.message || '').trim(),
        website: '',
      }),
    });
  } catch {
    return {
      ok: false,
      reason: 'network',
      message: 'Could not reach the server. Email nvkglobal@gmail.com instead.',
    };
  }
  let body: unknown = null;
  try {
    body = await res.json();
  } catch {
    /* Non-JSON body: fall through to status handling below. */
  }
  if (
    res.ok &&
    body &&
    typeof body === 'object' &&
    (body as { ok?: unknown }).ok === true
  ) {
    return { ok: true, id: String((body as { id?: unknown }).id ?? '') };
  }
  const serverMessage =
    body && typeof body === 'object' && typeof (body as { message?: unknown }).message === 'string'
      ? (body as { message: string }).message
      : null;
  return {
    ok: false,
    reason: 'server',
    message:
      serverMessage ??
      `The server answered ${res.status}. Email nvkglobal@gmail.com instead.`,
  };
}
