export type StepKind = 'trigger' | 'read' | 'write';

export type ErrorCode = 'rate_limit' | 'unreachable' | 'timeout' | 'server_error' | 'permanent';

export type Lead = { name: string; form: string };

export type AttemptResult =
  | { ok: true; output: string; durationMs: number }
  | { ok: false; code: ErrorCode; message: string; durationMs: number };

export type StepDef = {
  id: string;
  name: string;
  app: string;
  kind: StepKind;
  handler: (ctx: { attempt: number; lead: Lead }) => AttemptResult;
};

/** `steps[0]` is the trigger. */
export type WorkflowDef = { id: string; name: string; steps: StepDef[] };

/**
 * Delays before each retry of one step: first the seconds-scale micro-retries,
 * then the minutes-scale replays of that step inside the same execution.
 */
export type RetryPolicy = { microDelaysMs: number[]; replayDelaysMs: number[] };

export const DEFAULT_POLICY: RetryPolicy = {
  microDelaysMs: [1_000, 4_000, 16_000],
  replayDelaysMs: [60_000, 300_000, 900_000],
};

/** `first` for attempt 1, then the phase of the retry that scheduled the attempt. */
export type Phase = 'first' | 'micro' | 'replay';

export type RunEvent =
  | { type: 'run.started'; at: number; runId: string; workflowId: string; lead: Lead }
  | { type: 'step.started'; at: number; runId: string; stepId: string; attempt: number; phase: Phase }
  | {
      type: 'attempt.failed';
      at: number;
      runId: string;
      stepId: string;
      attempt: number;
      code: ErrorCode;
      message: string;
      retryable: boolean;
    }
  | {
      type: 'retry.scheduled';
      at: number;
      runId: string;
      stepId: string;
      phase: 'micro' | 'replay';
      delayMs: number;
      dueAt: number;
    }
  | {
      type: 'step.succeeded';
      at: number;
      runId: string;
      stepId: string;
      attempt: number;
      output: string;
      durationMs: number;
    }
  | { type: 'run.succeeded'; at: number; runId: string; durationMs: number }
  | { type: 'run.failed'; at: number; runId: string; stepId: string; code: ErrorCode; durationMs: number };
