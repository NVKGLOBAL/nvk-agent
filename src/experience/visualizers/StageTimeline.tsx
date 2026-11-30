/**
 * NVK Agent — live stage timeline (v0.1.10).
 *
 * The 11 pipeline stages as a vertical trace, in fixed pipeline order.
 * A stage shows as fired only when its real stage event arrived; until
 * then it is pending — never shown as done, in progress, or timed.
 * Durations are honest measurements: "at" is the stage event's
 * elapsedMs (ms since the run started) and "took" is the gap since the
 * previous fired stage — both from real events, never estimates.
 * Blocked runs keep their real notes ("skipped — blocked…"), so the
 * timeline shows what the pipeline actually did, including what it
 * refused to do.
 */
import { useEffect, useState } from 'react';
import { getGenerationEvents, subscribeToStages } from '../../intelligence/pipeline';
import type { PipelineStage, StageEvent } from '../../intelligence/pipeline';

export const PIPELINE_STAGES: PipelineStage[] = [
  'input',
  'intent',
  'context',
  'reasoning',
  'planning',
  'capability',
  'permission',
  'execution',
  'verification',
  'evidence',
  'result',
];

export interface StageRow {
  stage: PipelineStage;
  status: 'pending' | 'fired';
  /** ms since the run started, from the real stage event. */
  atMs: number | null;
  /** ms since the previous fired stage, from real events. */
  deltaMs: number | null;
  note?: string;
}

/** Pure: derive the 11-row trace from a run's real stage events. */
export function deriveStageStates(events: StageEvent[]): StageRow[] {
  const byStage = new Map<PipelineStage, StageEvent>();
  for (const e of events) byStage.set(e.stage, e);
  const rows: StageRow[] = [];
  let prevElapsed: number | null = null;
  for (const stage of PIPELINE_STAGES) {
    const ev = byStage.get(stage);
    if (!ev) {
      rows.push({ stage, status: 'pending', atMs: null, deltaMs: null });
      continue;
    }
    rows.push({
      stage,
      status: 'fired',
      atMs: ev.elapsedMs,
      deltaMs: prevElapsed === null ? null : ev.elapsedMs - prevElapsed,
      note: ev.note,
    });
    prevElapsed = ev.elapsedMs;
  }
  return rows;
}

export function useLiveStages(): StageRow[] {
  const [events, setEvents] = useState<StageEvent[]>(() => {
    const past = getGenerationEvents();
    return past.length > 0 ? past[past.length - 1].stages : [];
  });
  useEffect(() => {
    const past = getGenerationEvents();
    setEvents(past.length > 0 ? past[past.length - 1].stages : []);
    return subscribeToStages((event) => {
      setEvents((prev) => {
        // A new run starts at 'input' — the trace resets to it.
        if (event.stage === 'input') return [event];
        const rest = prev.filter((e) => e.stage !== event.stage);
        return [...rest, event];
      });
    });
  }, []);
  return deriveStageStates(events);
}

/** The live stage timeline: subscribes to the pipeline and renders its real stages. */
export function LiveStageTimeline() {
  const rows = useLiveStages();
  const fired = rows.filter((r) => r.status === 'fired').length;
  return (
    <div>
      <p style={styles.small}>
        {fired === 0
          ? 'No run yet — the 11 stages appear here as the pipeline fires them.'
          : fired === PIPELINE_STAGES.length
            ? `Run complete — all ${PIPELINE_STAGES.length} stages fired.`
            : `Latest run: ${fired} of ${PIPELINE_STAGES.length} stages fired so far.`}
      </p>
      <ol style={styles.list}>
        {rows.map((row) => (
          <li key={row.stage} style={styles.row}>
            <span
              style={{
                ...styles.dot,
                background: row.status === 'fired' ? '#34d399' : 'transparent',
                borderColor: row.status === 'fired' ? '#34d399' : '#334155',
              }}
            />
            <span style={styles.name}>{row.stage}</span>
            {row.status === 'fired' ? (
              <span style={styles.meta}>
                at {row.atMs} ms
                {row.deltaMs !== null ? ` · took ${row.deltaMs} ms` : ''}
                {row.note ? ` — ${row.note}` : ''}
              </span>
            ) : (
              <span style={styles.metaPending}>pending — not reached yet</span>
            )}
          </li>
        ))}
      </ol>
    </div>
  );
}

const styles: Record<string, React.CSSProperties> = {
  // tabular-nums (P8): "at X ms · took Y ms" updates live as stages
  // fire — fixed-width digits so the timings do not jitter.
  small: { fontSize: 13, color: '#8fa3b8', fontVariantNumeric: 'tabular-nums' },
  list: { listStyle: 'none', margin: '8px 0 0', padding: 0, display: 'flex', flexDirection: 'column', gap: 6 },
  row: { display: 'flex', alignItems: 'baseline', gap: 10, fontSize: 13 },
  dot: {
    width: 10,
    height: 10,
    borderRadius: '50%',
    border: '1px solid',
    flexShrink: 0,
    transform: 'translateY(1px)',
  },
  name: { width: 96, flexShrink: 0, color: '#e8eef4', fontWeight: 600 },
  meta: { color: '#8fa3b8', overflow: 'hidden', textOverflow: 'ellipsis', fontVariantNumeric: 'tabular-nums' },
  metaPending: { color: '#5b6b7d', fontStyle: 'italic' },
};
