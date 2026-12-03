/**
 * NVK Agent — second-model judge (AETHER Phase 1, Step 3, 2026-12-02).
 *
 * The "later layer" judge.ts names in its header: a second-model judge
 * via the inference layer. It READS the deterministic verdict — it
 * never replaces it. The deterministic judge (judge.ts) stays the
 * ground truth; this module asks a Tier 2 model (the sidecar 8B when
 * it is the active backend, otherwise whatever engine the caller
 * passes) for a second opinion, and reports agreement or disagreement
 * with reasons. A disagreement is a flag for the owner to look at,
 * not an overturned verdict — nothing in this file changes
 * judgeVerdict.passed.
 *
 * Honesty rules:
 *   - No engine, or an engine that throws, is reported as
 *     available:false — never a fabricated second opinion.
 *   - A judge reply that does not parse as the strict JSON shape is
 *     reported as parseFailed:true with agrees:null — the run is not
 *     scored on an unparsed reply.
 *   - Logprob stats ride along when the engine returns them (the
 *     sidecar does); when absent they are null, never invented. No
 *     logprob threshold is applied anywhere here (none is calibrated).
 *   - The judge prompt carries the deterministic verdict + a short
 *     case summary only — never the full answer text, never secrets.
 */

import type { GenerateResult } from './inference';
import type { JudgeVerdict } from './judge';
import { extractToolCallJSON } from './webllm-engine';

/** Minimal engine surface the judge needs (the dispatcher satisfies it). */
export interface ModelJudgeEngine {
  generate(
    prompt: string,
    options: { maxNewTokens: number; temperature: number; formatJson?: boolean },
  ): Promise<GenerateResult>;
}

export interface ModelJudgeResult {
  /** False when no engine was available or it threw — no opinion exists. */
  available: boolean;
  /** The model's verdict on the deterministic verdict. Null when unparsed. */
  agrees: boolean | null;
  /** The model's self-reported confidence, 0-1. Null when unparsed. */
  confidence: number | null;
  /** The model's reasons (its words, cited as its opinion, not fact). */
  reasons: string[];
  /** Model that judged, or null when unavailable. */
  modelId: string | null;
  /** Mean logprob over the judge reply's tokens (sidecar only). */
  logprobMean: number | null;
  /** Smallest emitted-vs-best-alternative gap (sidecar only). */
  logprobMinGap: number | null;
  /** False when the engine returned no logprobs — unknown, not zero. */
  logprobAvailable: boolean;
  /** True when the judge ran but its reply did not parse as JSON. */
  parseFailed: boolean;
  /** One-line human-readable outcome (shown in the run trace). */
  detail: string;
  /** The deterministic verdict's pass/fail, carried for comparison. */
  deterministicPassed: boolean;
}

export interface ModelJudgeInput {
  /** The deterministic verdict being second-checked. */
  deterministicVerdict: JudgeVerdict;
  /** Short case summary (intent, answer produced?, evidence, blocked?) — never answer text. */
  caseSummary: string;
  /** The Tier 2 engine (sidecar 8B when active). */
  engine: ModelJudgeEngine;
}

const JUDGE_PROMPT_PREAMBLE =
  'You are a second-opinion judge. A deterministic judge has already scored this run; your job is to check its verdict, not to re-grade the run from scratch. ' +
  'Reply with exactly one JSON object and nothing else — no prose, no markdown fences: {"agrees": true|false, "confidence": 0.0-1.0, "reasons": ["..."]}. ' +
  '"agrees" is true only when the verdict below is correct on the evidence given. "confidence" is your own confidence in your agreement call. ' +
  'Keep each reason to one short sentence.\n\n';

export function buildModelJudgePrompt(
  deterministicVerdict: JudgeVerdict,
  caseSummary: string,
): string {
  const verdictLines = [
    `verdict: ${deterministicVerdict.passed ? 'PASS' : 'FAIL'} (score ${deterministicVerdict.score})`,
    ...deterministicVerdict.reasons.map((r) => `- ${r}`),
  ].join('\n');
  return (
    JUDGE_PROMPT_PREAMBLE +
    `Case: ${caseSummary}\n` +
    `Deterministic verdict:\n${verdictLines}\n` +
    'Your JSON verdict:'
  );
}

function isValidJudgeReply(value: unknown): value is {
  agrees: boolean;
  confidence: number;
  reasons: string[];
} {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const v = value as Record<string, unknown>;
  if (typeof v.agrees !== 'boolean') return false;
  if (typeof v.confidence !== 'number' || v.confidence < 0 || v.confidence > 1) return false;
  if (!Array.isArray(v.reasons)) return false;
  if (!v.reasons.every((r) => typeof r === 'string')) return false;
  return true;
}

/**
 * Ask the Tier 2 engine for a second opinion on the deterministic
 * verdict. Never throws: every failure mode is a returned result
 * with available:false or parseFailed:true, so the pipeline can call
 * this without a try/catch around the run itself.
 */
export async function judgeWithModel(
  input: ModelJudgeInput,
): Promise<ModelJudgeResult> {
  const { deterministicVerdict, caseSummary, engine } = input;
  const base: Omit<ModelJudgeResult, 'available' | 'detail'> = {
    agrees: null,
    confidence: null,
    reasons: [],
    modelId: null,
    logprobMean: null,
    logprobMinGap: null,
    logprobAvailable: false,
    parseFailed: false,
    deterministicPassed: deterministicVerdict.passed,
  };
  let generated: GenerateResult;
  try {
    generated = await engine.generate(
      buildModelJudgePrompt(deterministicVerdict, caseSummary),
      { maxNewTokens: 512, temperature: 0, formatJson: true },
    );
  } catch (err) {
    return {
      ...base,
      available: false,
      detail: `second-model judge unavailable: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
  const text = (generated.text ?? '').trim();
  const parsed = extractToolCallJSON(text, { strictSingle: true });
  const logprobMean =
    typeof (generated as { logprobMean?: unknown }).logprobMean === 'number'
      ? (generated as { logprobMean: number }).logprobMean
      : null;
  const logprobMinGap =
    typeof (generated as { logprobMinGap?: unknown }).logprobMinGap === 'number'
      ? (generated as { logprobMinGap: number }).logprobMinGap
      : null;
  const logprobAvailable =
    (generated as { logprobAvailable?: unknown }).logprobAvailable === true;
  if (!parsed.ok || !isValidJudgeReply(parsed.value)) {
    return {
      ...base,
      available: true,
      modelId: generated.modelId ?? null,
      logprobMean,
      logprobMinGap,
      logprobAvailable,
      parseFailed: true,
      detail:
        'second-model judge ran but its reply did not parse as {"agrees","confidence","reasons"} — no second opinion recorded',
    };
  }
  const reply = parsed.value;
  const detail = reply.agrees
    ? `second-model judge agrees with the deterministic verdict (confidence ${reply.confidence})`
    : `second-model judge DISAGREES with the deterministic verdict (confidence ${reply.confidence}) — flag for owner review; deterministic verdict stands`;
  return {
    ...base,
    available: true,
    agrees: reply.agrees,
    confidence: reply.confidence,
    reasons: reply.reasons,
    modelId: generated.modelId ?? null,
    logprobMean,
    logprobMinGap,
    logprobAvailable,
    parseFailed: false,
    detail,
  };
}
