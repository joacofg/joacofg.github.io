import type { Cancel, Clock } from '../clock';
import { isRetryable, nextRetry } from './retry';
import {
  DEFAULT_POLICY,
  type AttemptResult,
  type Lead,
  type Phase,
  type RetryPolicy,
  type RunEvent,
  type WorkflowDef,
} from './types';

/**
 * Runs a workflow's steps in order on `clock`, emitting a `RunEvent` for every
 * state change. A failed attempt is classified; a retryable one is tried again
 * after the policy's delay (micro-retry, then replay of only that step inside
 * this same run), and anything else fails the run. After `cancel()` nothing is
 * emitted and no handler is called.
 */
export function startRun(opts: {
  workflow: WorkflowDef;
  lead: Lead;
  runId: string;
  clock: Clock;
  policy?: RetryPolicy;
  emit: (e: RunEvent) => void;
}): { cancel(): void } {
  const { workflow, lead, runId, clock, policy = DEFAULT_POLICY } = opts;
  const startedAt = clock.now();
  let cancelled = false;
  // At most one callback is ever pending: the end of an attempt or the start of a retry.
  let pending: Cancel | null = null;

  /** Emits `e` and returns whether the run is still live afterwards. */
  const emit = (e: RunEvent): boolean => {
    if (cancelled) return false;
    opts.emit(e);
    return !cancelled;
  };

  const later = (delayMs: number, fn: () => void) => {
    pending = clock.schedule(delayMs, () => {
      pending = null;
      if (!cancelled) fn();
    });
  };

  const startStep = (index: number) => {
    if (index < workflow.steps.length) {
      attempt(index, 1, 'first');
      return;
    }
    const at = clock.now();
    emit({ type: 'run.succeeded', at, runId, durationMs: at - startedAt });
  };

  const attempt = (index: number, attemptNo: number, phase: Phase) => {
    const step = workflow.steps[index];
    if (!emit({ type: 'step.started', at: clock.now(), runId, stepId: step.id, attempt: attemptNo, phase })) return;
    const result = step.handler({ attempt: attemptNo, lead });
    if (cancelled) return;
    later(result.durationMs, () => finish(index, attemptNo, result));
  };

  const finish = (index: number, attemptNo: number, result: AttemptResult) => {
    const step = workflow.steps[index];
    const at = clock.now();
    if (result.ok) {
      const succeeded = emit({
        type: 'step.succeeded',
        at,
        runId,
        stepId: step.id,
        attempt: attemptNo,
        output: result.output,
        durationMs: result.durationMs,
      });
      if (succeeded) startStep(index + 1);
      return;
    }

    const retryable = isRetryable(step.kind, result.code);
    const failed = emit({
      type: 'attempt.failed',
      at,
      runId,
      stepId: step.id,
      attempt: attemptNo,
      code: result.code,
      message: result.message,
      retryable,
    });
    if (!failed) return;

    const retry = retryable ? nextRetry(policy, attemptNo) : null;
    if (!retry) {
      emit({ type: 'run.failed', at, runId, stepId: step.id, code: result.code, durationMs: at - startedAt });
      return;
    }
    const { phase, delayMs } = retry;
    if (!emit({ type: 'retry.scheduled', at, runId, stepId: step.id, phase, delayMs, dueAt: at + delayMs })) return;
    later(delayMs, () => attempt(index, attemptNo + 1, phase));
  };

  if (emit({ type: 'run.started', at: startedAt, runId, workflowId: workflow.id, lead })) startStep(0);

  return {
    cancel() {
      cancelled = true;
      pending?.();
      pending = null;
    },
  };
}
