/**
 * NVK Agent — Risk-Tiered Approval Engine (Observability & Autonomy
 * Workstream, approved 2026-12-02).
 *
 * Fixes the approval fatigue NvK hit Dec 1–2 (GitHub pushes timing out
 * on approval cards, "try again" twice): most agent actions no longer
 * interrupt the owner at all, and the ones that do show WHAT changes.
 *
 *   Tier 0 — Auto-Execute + Visual Trace: read-only operations and
 *     reversible sandboxed state. Zero friction; every action is logged
 *     to the observer trace (intent + action + state) and appears in the
 *     existing plan graph / stage timeline as the tool node that ran it.
 *   Tier 1 — Soft-Flag / Async Notify: non-destructive external network
 *     calls and sandbox state resets. Executes immediately while a
 *     dismissible toast surfaces in the observer HUD.
 *   Tier 2 — Hard Gate / Human Sign-Off: destructive writes outside the
 *     sandbox, external communications / deploys, financial / credential
 *     actions, and anything unclassified. Pauses execution and shows the
 *     exact pending diff for approval — WHAT changes, not just "approve?".
 *
 * Rules (fail closed, no silent downgrades):
 *   - An action that cannot be classified confidently is Tier 2.
 *   - No tier may ever auto-execute a Tier 2 action.
 *   - Approving a Tier 2 action never executes it: approval grants a
 *     one-shot approval id; the blocked caller re-issues with that id.
 *   - The classifier is pure (no DOM, no network, no side effects) so
 *     it is unit-testable in isolation.
 */

export type RiskTier = 0 | 1 | 2;

export interface RiskTierClassification {
  /** The action being classified, e.g. 'tool:panel_control:set'. */
  action: string;
  tier: RiskTier;
  /** Why this tier — shown in the HUD and the classification table. */
  rationale: string;
  /** True when the tier was assigned by the fail-closed default. */
  defaultedToTier2: boolean;
}

export interface PendingDiffLine {
  label: string;
  before: string;
  after: string;
}

/** Keys that must never appear in a diff, log, or toast. */
const SECRET_KEY_PATTERN = /key|token|secret|password|passwd|pwd|credential|auth|private|session|cookie|pin|mpin/i;
/** Values shaped like a bearer/API key (sk-… or Bearer …), whatever the key. */
const SECRET_VALUE_PATTERN = /^(sk-[A-Za-z0-9_-]{8,}|Bearer\s+\S+)$/;

export function redactSecrets(value: unknown): unknown {
  if (value === null || typeof value !== 'object') {
    if (typeof value === 'string' && SECRET_VALUE_PATTERN.test(value)) return '[redacted]';
    return typeof value === 'string' && SECRET_KEY_PATTERN.test(value) ? '[redacted]' : value;
  }
  if (Array.isArray(value)) return value.map(redactSecrets);
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    out[k] = SECRET_KEY_PATTERN.test(k) ? '[redacted]' : redactSecrets(v);
  }
  return out;
}

function short(value: unknown, max = 200): string {
  const s = typeof value === 'string' ? value : JSON.stringify(value) ?? String(value);
  return s.length > max ? `${s.slice(0, max)}…` : s;
}

/**
 * Human-readable before/after diff for a Tier 2 action. This is what the
 * approval card shows. It never includes secret values (see redactSecrets)
 * and never claims a change it cannot describe — an undescribable input
 * is shown as its redacted JSON, labelled as such.
 */
export function buildToolDiff(toolName: string, input: unknown): PendingDiffLine[] {
  const args = (input !== null && typeof input === 'object' && !Array.isArray(input)
    ? (input as Record<string, unknown>)
    : {}) as Record<string, unknown>;
  const safe = redactSecrets(args) as Record<string, unknown>;

  if (toolName === 'panel_control') {
    const action = typeof safe.action === 'string' ? safe.action : 'unknown action';
    const panelId = typeof safe.panelId === 'string' ? safe.panelId : '(no panel)';
    if (action === 'set') {
      const property = String(safe.property ?? '(none)');
      // A secret-named property must never show its value, even though
      // the value sits under the innocent key 'value' in the input.
      const after = SECRET_KEY_PATTERN.test(property) ? '[redacted]' : short(safe.value);
      return [
        {
          label: `Panel ${panelId} — property ${property}`,
          before: '(current value — read at execution time)',
          after,
        },
      ];
    }
    return [
      {
        label: `Panel ${panelId}`,
        before: action === 'open' ? 'closed (or as-is)' : action === 'close' ? 'open (or as-is)' : 'as-is',
        after: `${action} (panel ${action === 'open' ? 'opens' : action === 'close' ? 'closes' : 'is focused'})`,
      },
    ];
  }

  return [
    {
      label: `Tool ${toolName} — input`,
      before: '(not yet executed)',
      after: short(safe),
    },
  ];
}

/** Tier for one of the pipeline's restricted-action categories. Always 2. */
export function classifyRequestedAction(category: string): RiskTierClassification {
  return {
    action: `requested:${category}`,
    tier: 2,
    rationale:
      'Restricted-category actions (financial, payment, publishing, destructive, external-account) always require explicit owner sign-off.',
    defaultedToTier2: false,
  };
}

/**
 * Classify one tool call. `category` / `permission` come from the tool's
 * own registration in tools.ts — the classifier trusts the registry's
 * declared side effects, never the caller's claim.
 *
 * Classification table (Agent):
 *   Tier 0 — diagnostics, memory_read, evidence_lookup (read-only, local),
 *     panel_control list/get (read-only panel state).
 *   Tier 1 — web_search, web_fetch (non-destructive external network
 *     calls via the gateway; read-only, nothing leaves the device except
 *     the query/URL itself), panel_control open/close/focus/set
 *     (sandboxed panel state, reversible, checkpoint-restored on failure
 *     — see tools.ts runStateChange; DOWNGRADED from confirm-level with
 *     this rationale, flagged for NvK's review in the deliverable doc).
 *   Tier 2 — any restricted category, any 'approve'-level permission,
 *     any unknown tool, and any tool whose permission is 'confirm' that
 *     is not panel_control (none registered today — the rule, not the
 *     list, is what keeps future tools fail-closed).
 */
export function classifyToolCall(
  toolName: string,
  input: unknown,
  category: string,
  permission: string,
  permissionForInput?: (input: unknown) => string,
): RiskTierClassification {
  const action = `tool:${toolName}`;

  // Fail closed first: restricted categories and approve-level tools are
  // Tier 2 regardless of anything else.
  if (
    category === 'financial' ||
    category === 'payment' ||
    category === 'publishing' ||
    category === 'destructive' ||
    category === 'external-account'
  ) {
    return {
      action,
      tier: 2,
      rationale: `Restricted category '${category}' — destructive / financial / external-account actions always need sign-off.`,
      defaultedToTier2: false,
    };
  }
  const effectivePermission = permissionForInput?.(input) ?? permission;
  if (effectivePermission === 'approve') {
    return {
      action,
      tier: 2,
      rationale: `'approve'-level permission — the tool itself declares this needs explicit approval.`,
      defaultedToTier2: false,
    };
  }

  switch (toolName) {
    case 'diagnostics':
    case 'memory_read':
    case 'evidence_lookup':
      return {
        action,
        tier: 0,
        rationale: 'Read-only local measurement/lookup — no state changes, nothing leaves the device.',
        defaultedToTier2: false,
      };
    case 'web_fetch':
    case 'web_search':
      return {
        action,
        tier: 1,
        rationale:
          'Non-destructive external network call via the gateway (read-only; only the query/URL leaves the device). Executes immediately; surfaced as a dismissible toast.',
        defaultedToTier2: false,
      };
    case 'panel_control': {
      const panelAction =
        input !== null && typeof input === 'object' && !Array.isArray(input)
          ? (input as Record<string, unknown>).action
          : undefined;
      if (panelAction === 'list' || panelAction === 'get') {
        return {
          action,
          tier: 0,
          rationale: 'Read-only panel state lookup — no state changes.',
          defaultedToTier2: false,
        };
      }
      return {
        action,
        tier: 1,
        rationale:
          'Sandboxed panel state change (open/close/focus/set) — reversible, checkpoint-restored on failure (runStateChange), no external effect. Downgraded from confirm-level by this workstream; flagged for NvK review.',
        defaultedToTier2: false,
      };
    }
    default:
      return {
        action,
        tier: 2,
        rationale: `Unknown or unclassified tool '${toolName}' — fail closed to Tier 2 until it is classified.`,
        defaultedToTier2: true,
      };
  }
}

/** Every tool the registry can run must have a classification. */
export function assertAllToolsClassified(
  tools: Array<{ name: string; category: string; permission: string }>,
): { ok: boolean; unclassified: string[] } {
  const unclassified = tools
    .filter((t) => classifyToolCall(t.name, {}, t.category, t.permission).defaultedToTier2)
    .map((t) => t.name);
  return { ok: unclassified.length === 0, unclassified };
}
