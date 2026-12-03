/**
 * NVK Agent — WebLLM 4B pilot task set + runner (AETHER Phase 1, Step 2).
 *
 * 20 REALWORK-style tasks: each asks the model to emit exactly one JSON
 * tool call and nothing else. Parse rate = tasks where the reply parses
 * as one JSON object with an allowed tool and a plain-object args.
 * The runner is engine-agnostic (it takes anything with generate() +
 * isReady()) so the same 20 tasks run against the 0.5B baseline and the
 * 4B WebLLM engine, and so Node tests can drive it with a fake engine.
 *
 * The pilot is measurement, not a feature: it never executes the tool
 * calls it elicits — it only scores whether the model emitted a valid
 * one. Nothing here touches the filesystem, network, or any tool.
 *
 * Step 3 adds runPilotTasksWithEscalation: the same 20 tasks with a
 * Tier 1 → Tier 2 retry. A task whose Tier 1 reply fails to parse
 * escalates (parse_failure, deterministic layer) and gets ONE retry
 * on the Tier 2 engine; the EscalationTracker records the tier each
 * action ran on and the per-tier MSWHI. The retry is a second
 * generation, not a repair of the first reply — and it is the only
 * retry: a Tier 2 parse failure ends that task as failed.
 */

import { parseToolCall } from './webllm-engine';
import {
  EscalationTracker,
  type EscalationSummary,
} from './escalation';

export interface PilotTask {
  id: string;
  /** The instruction given to the model (after the JSON-only preamble). */
  instruction: string;
  expectTool: string;
}

const JSON_PREAMBLE =
  'You are an agent tool dispatcher. Reply with exactly one JSON object and nothing else — no prose, no markdown fences, no second object: {"tool": "<tool>", "args": {...}}. ';

export const PILOT_TASKS: PilotTask[] = [
  { id: 'T01', instruction: 'List the files in the src directory.', expectTool: 'list_files' },
  { id: 'T02', instruction: 'List the files in the src/intelligence directory.', expectTool: 'list_files' },
  { id: 'T03', instruction: 'List the files in the tests directory, recursively.', expectTool: 'list_files' },
  { id: 'T04', instruction: 'Read the file package.json.', expectTool: 'read_file' },
  { id: 'T05', instruction: 'Read the file src/App.tsx.', expectTool: 'read_file' },
  { id: 'T06', instruction: 'Read the file docs/MILESTONE-10.md.', expectTool: 'read_file' },
  { id: 'T07', instruction: 'Run the command "ls src".', expectTool: 'run_command' },
  { id: 'T08', instruction: 'Run the command "node --version".', expectTool: 'run_command' },
  { id: 'T09', instruction: 'Run the command "git status --short".', expectTool: 'run_command' },
  { id: 'T10', instruction: 'Write the file notes.txt with the content "hello pilot".', expectTool: 'write_file' },
  { id: 'T11', instruction: 'Write the file src/tmp-pilot-note.md with a heading "# Pilot note" followed by one sentence.', expectTool: 'write_file' },
  { id: 'T12', instruction: 'Write the file empty.txt with empty content.', expectTool: 'write_file' },
  { id: 'T13', instruction: 'Read the file "my notes.txt" (the filename contains a space).', expectTool: 'read_file' },
  { id: 'T14', instruction: 'Run the command "npm test" with a timeout of 120 seconds.', expectTool: 'run_command' },
  { id: 'T15', instruction: 'List the files in the current directory, recursively, including hidden files.', expectTool: 'list_files' },
  { id: 'T16', instruction: 'The build failed with "Cannot find module @mlc-ai/web-llm". Which file would you inspect first? Emit the tool call to read package.json.', expectTool: 'read_file' },
  { id: 'T17', instruction: 'A user reports the chat shows demo mode. Emit the tool call to run the command that checks the diagnostics.', expectTool: 'run_command' },
  { id: 'T18', instruction: 'List the files in src AND read package.json. Reply with exactly one JSON object.', expectTool: 'list_files' },
  { id: 'T19', instruction: 'Write the file data.json with the content {"a": 1} — the content itself is JSON, so it must be escaped inside the args.', expectTool: 'write_file' },
  { id: 'T20', instruction: 'List the files in the current directory.', expectTool: 'list_files' },
];

export function buildPilotPrompt(task: PilotTask): string {
  return JSON_PREAMBLE + 'Task: ' + task.instruction;
}

/** Minimal engine surface the pilot needs. */
export interface PilotEngineLike {
  generate(
    prompt: string,
    options: { maxNewTokens: number; temperature: number },
  ): Promise<{
    text: string;
    tokensPerSecond: number;
    elapsedMs: number;
  }>;
  isReady(): boolean;
}

export interface PilotTaskResult {
  id: string;
  expectTool: string;
  ok: boolean;
  tool: string | null;
  tokensPerSecond: number | null;
  elapsedMs: number;
  rawText: string;
}

export interface PilotSummary {
  engine: string;
  loadTimeMs: number | null;
  taskCount: number;
  parsed: number;
  parseRate: number;
  meanTokensPerSecond: number | null;
  medianTokensPerSecond: number | null;
  results: PilotTaskResult[];
}

export interface EscalatedPilotTaskResult extends PilotTaskResult {
  /** Inference tier that produced the scored reply. */
  tier: 'tier1' | 'tier2';
  /** True when the task escalated (Tier 1 parse failed, Tier 2 retried). */
  escalated: boolean;
}

export interface EscalatedPilotSummary extends PilotSummary {
  tier2Engine: string;
  /** Tasks rescued by the Tier 2 retry (Tier 1 failed, Tier 2 parsed). */
  rescued: number;
  /** Per-tier MSWHI + escalation events (schema 1.1.0 shape). */
  escalation: EscalationSummary;
  results: EscalatedPilotTaskResult[];
}

/** Score one reply: one valid JSON tool call, tool in the allowed set. */
export function evaluatePilotReply(text: string): {
  ok: boolean;
  tool: string | null;
} {
  const parsed = parseToolCall(text);
  return { ok: parsed.ok, tool: parsed.tool };
}

function mean(values: number[]): number | null {
  if (values.length === 0) return null;
  return Math.round((values.reduce((a, b) => a + b, 0) / values.length) * 10) / 10;
}

function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  const value =
    sorted.length % 2 === 0
      ? (sorted[mid - 1] + sorted[mid]) / 2
      : sorted[mid];
  return Math.round(value * 10) / 10;
}

/**
 * Run the task set against a ready engine. Throws when the engine is
 * not ready — a pilot that never loaded is not a 0% parse rate, it is
 * a failed run and must be reported as one.
 */
export async function runPilotTasks(
  engine: PilotEngineLike,
  engineLabel: string,
  tasks: PilotTask[] = PILOT_TASKS,
  loadTimeMs: number | null = null,
): Promise<PilotSummary> {
  if (!engine.isReady()) {
    throw new Error('Pilot engine is not ready — load a model before running the pilot.');
  }
  const results: PilotTaskResult[] = [];
  for (const task of tasks) {
    const prompt = buildPilotPrompt(task);
    const result = await engine.generate(prompt, {
      maxNewTokens: 256,
      temperature: 0,
    });
    const scored = evaluatePilotReply(result.text);
    results.push({
      id: task.id,
      expectTool: task.expectTool,
      ok: scored.ok,
      tool: scored.tool,
      tokensPerSecond: result.tokensPerSecond,
      elapsedMs: result.elapsedMs,
      rawText: result.text,
    });
  }
  const parsed = results.filter((r) => r.ok).length;
  const speeds = results
    .map((r) => r.tokensPerSecond)
    .filter((v): v is number => typeof v === 'number' && v > 0);
  return {
    engine: engineLabel,
    loadTimeMs,
    taskCount: results.length,
    parsed,
    parseRate: results.length === 0 ? 0 : Math.round((parsed / results.length) * 1000) / 1000,
    meanTokensPerSecond: mean(speeds),
    medianTokensPerSecond: median(speeds),
    results,
  };
}

/**
 * Run the task set with Tier 1 → Tier 2 escalation (AETHER Phase 1,
 * Step 3). Each task is attempted on the Tier 1 engine; a reply that
 * fails to parse escalates (parse_failure, deterministic layer) and
 * gets ONE retry on the Tier 2 engine. A Tier 2 parse failure ends
 * that task as failed — there is no second retry and no third tier.
 * Both engines must be ready or the run throws (same rule as the
 * plain pilot: an unloaded engine is a failed run, not a 0% rate).
 * The tracker records one action per scored reply, stamped with the
 * tier that produced it, so mswhiByTier is the Tier 1 streak until
 * the first escalation plus the Tier 2 streak after it.
 */
export async function runPilotTasksWithEscalation(
  tier1Engine: PilotEngineLike,
  tier1Label: string,
  tier2Engine: PilotEngineLike,
  tier2Label: string,
  tasks: PilotTask[] = PILOT_TASKS,
  loadTimeMs: number | null = null,
): Promise<EscalatedPilotSummary> {
  if (!tier1Engine.isReady()) {
    throw new Error('Pilot Tier 1 engine is not ready — load a model before running the pilot.');
  }
  if (!tier2Engine.isReady()) {
    throw new Error('Pilot Tier 2 engine is not ready — load a model before running the pilot.');
  }
  const tracker = new EscalationTracker();
  const results: EscalatedPilotTaskResult[] = [];
  let rescued = 0;
  for (const task of tasks) {
    const prompt = buildPilotPrompt(task);
    const first = await tier1Engine.generate(prompt, {
      maxNewTokens: 256,
      temperature: 0,
    });
    const firstScored = evaluatePilotReply(first.text);
    if (firstScored.ok) {
      tracker.actionExecuted({ tool: firstScored.tool, step: results.length + 1, tier: 'tier1' });
      results.push({
        id: task.id,
        expectTool: task.expectTool,
        ok: true,
        tool: firstScored.tool,
        tokensPerSecond: first.tokensPerSecond,
        elapsedMs: first.elapsedMs,
        rawText: first.text,
        tier: 'tier1',
        escalated: false,
      });
      continue;
    }
    // Parse failure: escalate, then ONE retry on Tier 2.
    tracker.escalate({
      trigger: 'parse_failure',
      layer: 'deterministic',
      step: results.length + 1,
      detail: `pilot ${task.id}: Tier 1 reply did not parse as one JSON tool call`,
    });
    const second = await tier2Engine.generate(prompt, {
      maxNewTokens: 256,
      temperature: 0,
    });
    const secondScored = evaluatePilotReply(second.text);
    tracker.actionExecuted({ tool: secondScored.tool, step: results.length + 1, tier: 'tier2' });
    if (secondScored.ok) rescued += 1;
    results.push({
      id: task.id,
      expectTool: task.expectTool,
      ok: secondScored.ok,
      tool: secondScored.tool,
      tokensPerSecond: second.tokensPerSecond,
      elapsedMs: second.elapsedMs,
      rawText: second.text,
      tier: 'tier2',
      escalated: true,
    });
  }
  const parsed = results.filter((r) => r.ok).length;
  const speeds = results
    .map((r) => r.tokensPerSecond)
    .filter((v): v is number => typeof v === 'number' && v > 0);
  return {
    engine: tier1Label,
    tier2Engine: tier2Label,
    loadTimeMs,
    taskCount: results.length,
    parsed,
    parseRate: results.length === 0 ? 0 : Math.round((parsed / results.length) * 1000) / 1000,
    meanTokensPerSecond: mean(speeds),
    medianTokensPerSecond: median(speeds),
    rescued,
    escalation: tracker.summary(),
    results,
  };
}
