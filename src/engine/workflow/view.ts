import type { Fact, Health, OutboxEvent } from './outbox';
import { buildWorkflow, type ScenarioId } from './scenario';
import { DEFAULT_POLICY, type ErrorCode, type Lead, type Phase, type RunEvent, type WorkflowDef } from './types';

export type Field = 'idle' | 'fail' | 'retry' | 'ok';

export type Status = 'idle' | 'running' | 'failed_attempt' | 'waiting_retry' | 'replaying' | 'succeeded' | 'failed';

export type StepView = {
  id: string;
  name: string;
  app: string;
  status: 'waiting' | 'running' | 'failed' | 'retrying' | 'succeeded' | 'not_run';
  /** One per ended attempt, with the engine time it ended at; a failed one keeps its error code. */
  attempts: { ok: boolean; phase: Phase; note: string; code?: ErrorCode; at: number }[];
  durationMs?: number;
  output?: string;
};

export type RunView = {
  runId: string | null;
  lead: Lead | null;
  status: Status;
  steps: StepView[];
  log: { at: number; text: string; tone: 'plain' | 'fail' | 'ok' }[];
  /** Each fact the outbox recorded, in order; `deliveredAt` is the engine time of the tick that delivered it. */
  outbox: { fact: Fact; delivered: boolean; deliveredAt?: number }[];
  health: Health;
  /** The engine time of the latest run event. */
  engineMs: number;
  /**
   * The latest retry scheduled for a step: waited on while `status` is
   * `waiting_retry`, then in flight until the attempt it scheduled ends.
   */
  retry?: { stepId: string; phase: 'micro' | 'replay'; delayMs: number; dueAt: number };
};

export type RunRecord = { runId: string; lead: Lead; scenario: ScenarioId; view: RunView };

export type Statement = { lines: [string, string]; field: Field; sub: string };

export function initialView(workflow: WorkflowDef): RunView {
  return {
    runId: null,
    lead: null,
    status: 'idle',
    steps: workflow.steps.map(({ id, name, app }) => ({ id, name, app, status: 'waiting', attempts: [] })),
    log: [],
    outbox: [],
    health: 'healthy',
    engineMs: 0,
  };
}

/**
 * Engine time for people, rounded at the precision shown: '182 ms' under a
 * second (as the step notes say it), '2.4 s' under ten seconds, '21 s' under a
 * minute, then '1 min 22 s'. Zero, the clock before a run, is '0 s'.
 */
export function formatEngineTime(ms: number): string {
  if (ms <= 0) return '0 s';
  if (Math.round(ms) < 1000) return `${Math.round(ms)} ms`;
  const tenths = Math.round(ms / 100);
  if (tenths < 100) return `${tenths % 10 === 0 ? tenths / 10 : (tenths / 10).toFixed(1)} s`;
  const seconds = Math.round(ms / 1000);
  if (seconds < 60) return `${seconds} s`;
  const rest = seconds % 60;
  return `${Math.floor(seconds / 60)} min${rest === 0 ? '' : ` ${rest} s`}`;
}

const PLAIN_ERRORS: Record<ErrorCode, string> = {
  rate_limit: 'rate limited',
  timeout: 'timed out',
  unreachable: 'unreachable',
  server_error: 'server error',
  permanent: 'permanent error',
};

/** An error code in the words a person would use. */
export function plainError(code: ErrorCode): string {
  return PLAIN_ERRORS[code];
}

const isOutboxEvent = (e: RunEvent | OutboxEvent): e is OutboxEvent =>
  e.type === 'fact.queued' || e.type === 'fact.delivered' || e.type === 'health.changed';

/** Returns the view after `e`, leaving `view` untouched. */
export function reduce(view: RunView, e: RunEvent | OutboxEvent): RunView {
  return isOutboxEvent(e) ? reduceOutbox(view, e) : reduceRun({ ...view, engineMs: e.at }, e);
}

function reduceOutbox(view: RunView, e: OutboxEvent): RunView {
  switch (e.type) {
    case 'fact.queued':
      return { ...view, outbox: [...view.outbox, { fact: e.fact, delivered: false }] };
    case 'fact.delivered':
      return {
        ...view,
        outbox: view.outbox.map((o) => (o.fact.seq === e.fact.seq ? { ...o, delivered: true, deliveredAt: e.at } : o)),
      };
    case 'health.changed':
      return { ...view, health: e.health };
  }
}

function reduceRun(view: RunView, e: RunEvent): RunView {
  const log = (text: string, tone: 'plain' | 'fail' | 'ok' = 'plain') => [...view.log, { at: e.at, text, tone }];
  const updateStep = (stepId: string, change: (s: StepView) => Partial<StepView>) =>
    view.steps.map((s) => (s.id === stepId ? { ...s, ...change(s) } : s));
  const nameOf = (stepId: string) => view.steps.find((s) => s.id === stepId)?.name ?? stepId;
  /** The phase of the attempt that just ended: the first, or the one the latest retry scheduled. */
  const endedPhase = (attempt: number): Phase => (attempt === 1 ? 'first' : (view.retry?.phase ?? 'micro'));

  switch (e.type) {
    case 'run.started':
      return {
        ...view,
        runId: e.runId,
        lead: e.lead,
        status: 'running',
        log: log(`Run started for ${e.lead.name}, ${e.lead.form}.`),
      };

    case 'step.started': {
      const retried = e.attempt > 1;
      return {
        ...view,
        status: e.phase === 'replay' ? 'replaying' : 'running',
        steps: updateStep(e.stepId, () => ({ status: 'running' })),
        log: retried
          ? log(`${nameOf(e.stepId)}, attempt ${e.attempt} (${e.phase === 'replay' ? 'replay' : 'micro-retry'}).`)
          : view.log,
      };
    }

    case 'attempt.failed': {
      const { retry: _ended, ...rest } = view;
      return {
        ...rest,
        status: 'failed_attempt',
        steps: updateStep(e.stepId, (s) => ({
          status: 'failed',
          attempts: [...s.attempts, { ok: false, phase: endedPhase(e.attempt), note: e.message, code: e.code, at: e.at }],
        })),
        log: log(`${nameOf(e.stepId)} failed (${plainError(e.code)}): ${e.message}.`, 'fail'),
      };
    }

    case 'retry.scheduled':
      return {
        ...view,
        status: 'waiting_retry',
        retry: { stepId: e.stepId, phase: e.phase, delayMs: e.delayMs, dueAt: e.dueAt },
        steps: updateStep(e.stepId, () => ({ status: 'retrying' })),
        log: log(
          `${e.phase === 'replay' ? 'Replay' : 'Micro-retry'} of ${nameOf(e.stepId)} in ${formatEngineTime(e.delayMs)}.`,
        ),
      };

    case 'step.succeeded': {
      const { retry: _ended, ...rest } = view;
      const name = nameOf(e.stepId);
      return {
        ...rest,
        status: 'running',
        steps: updateStep(e.stepId, (s) => ({
          status: 'succeeded',
          attempts: [...s.attempts, { ok: true, phase: endedPhase(e.attempt), note: e.output, at: e.at }],
          durationMs: e.durationMs,
          output: e.output,
        })),
        log:
          e.attempt > 1
            ? log(`${name} succeeded on attempt ${e.attempt}: ${e.output}.`, 'ok')
            : log(`${name}: ${e.output}.`),
      };
    }

    case 'run.succeeded':
      return { ...view, status: 'succeeded', log: log(`Run succeeded in ${formatEngineTime(e.durationMs)}.`, 'ok') };

    case 'run.failed':
      return {
        ...view,
        status: 'failed',
        steps: view.steps.map((s) => (s.status === 'waiting' ? { ...s, status: 'not_run' } : s)),
        log: log(`Run failed at ${nameOf(e.stepId)} after ${formatEngineTime(e.durationMs)}.`, 'fail'),
      };
  }
}

const RESTING: [string, string] = ['JOAQUIN', 'GAMBOA.'];
const RATE_LIMITED: [string, string] = ['429.', 'RATE LIMITED.'];
const TIMED_OUT: [string, string] = ['TIMED OUT.', 'NOT RETRIED.'];
const REPLAYING: [string, string] = ['REPLAYING', 'ONE STEP.'];
const RECOVERED: [string, string] = ['RECOVERED.', 'RUN DONE.'];
const CLEAN: [string, string] = ['FIVE STEPS.', 'RUN DONE.'];
const RUN_FAILED: [string, string] = ['RUN', 'FAILED.'];
/** For the error codes no demo scenario produces. */
const ATTEMPT_FAILED: [string, string] = ['ATTEMPT', 'FAILED.'];

/** The headline for a failed attempt, by its error code. */
const FAILED_BY_CODE: Record<ErrorCode, [string, string]> = {
  rate_limit: RATE_LIMITED,
  timeout: TIMED_OUT,
  unreachable: ATTEMPT_FAILED,
  server_error: ATTEMPT_FAILED,
  permanent: ATTEMPT_FAILED,
};

const running = (n: number, of: number): [string, string] => ['RUNNING', `STEP ${n} OF ${of}.`];

const waiting = (phase: 'micro' | 'replay', delayMs: number): [string, string] =>
  phase === 'replay' ? ['REPLAY', `IN ${delayMs / 60_000} MIN.`] : ['RETRYING', `IN ${delayMs / 1000} S.`];

const STEP_COUNT = buildWorkflow('none').steps.length;

/** Every statement pair `statementFor` can return, the resting name first. */
export const ALL_STATEMENTS: [string, string][] = [
  RESTING,
  ...Array.from({ length: STEP_COUNT }, (_, i) => running(i + 1, STEP_COUNT)),
  RATE_LIMITED,
  ...DEFAULT_POLICY.microDelaysMs.map((ms) => waiting('micro', ms)),
  ...DEFAULT_POLICY.replayDelaysMs.map((ms) => waiting('replay', ms)),
  REPLAYING,
  RECOVERED,
  CLEAN,
  TIMED_OUT,
  RUN_FAILED,
  ATTEMPT_FAILED,
  // The router's pairs (src/engine/router/view.ts): routing, and the widest saving line it can show.
  ['ROUTING', '1,250 PROMPTS.'],
  ['100%', 'CHEAPER.'],
];

/** The giant headline for `view`, with the field colour behind it and one line on what the engine is doing. */
export function statementFor(view: RunView): Statement {
  const { steps } = view;
  const t = formatEngineTime(view.engineMs);
  const attemptsOf = (s: StepView) => s.attempts.length;

  switch (view.status) {
    case 'idle':
      return { lines: RESTING, field: 'idle', sub: '' };

    case 'running': {
      // Between one step's success and the next step's start, show the step about to run.
      const runningAt = steps.findIndex((s) => s.status === 'running');
      const succeeded = steps.filter((s) => s.status === 'succeeded').length;
      const n = runningAt >= 0 ? runningAt + 1 : Math.min(succeeded + 1, steps.length);
      const s = steps[n - 1];
      const attempt = s.status === 'running' ? `, attempt ${attemptsOf(s) + 1}` : '';
      return { lines: running(n, steps.length), field: 'idle', sub: `${s.name} on ${s.app}${attempt}, at ${t} engine time.` };
    }

    case 'failed_attempt': {
      const s = steps.find((x) => x.status === 'failed')!;
      const last = s.attempts.at(-1)!;
      return {
        lines: last.code ? FAILED_BY_CODE[last.code] : ATTEMPT_FAILED,
        field: 'fail',
        sub: `${s.name} attempt ${attemptsOf(s)} failed: ${last.note}, at ${t} engine time.`,
      };
    }

    case 'waiting_retry': {
      const retry = view.retry!;
      const s = steps.find((x) => x.id === retry.stepId)!;
      return {
        lines: waiting(retry.phase, retry.delayMs),
        field: 'retry',
        sub: `At ${t} engine time, ${s.name} attempt ${attemptsOf(s) + 1} is due in ${formatEngineTime(retry.delayMs)}.`,
      };
    }

    case 'replaying': {
      const s = steps.find((x) => x.status === 'running')!;
      return {
        lines: REPLAYING,
        field: 'retry',
        sub: `Replaying only ${s.name}, attempt ${attemptsOf(s) + 1}, at ${t} engine time.`,
      };
    }

    case 'succeeded': {
      const recovered = steps.filter((s) => s.attempts.some((a) => !a.ok)).at(-1);
      return recovered
        ? {
            lines: RECOVERED,
            field: 'ok',
            sub: `${recovered.name} passed on attempt ${attemptsOf(recovered)}, run done at ${t} engine time.`,
          }
        : { lines: CLEAN, field: 'ok', sub: `Every step passed first time, run done at ${t} engine time.` };
    }

    case 'failed': {
      const s = steps.find((x) => x.status === 'failed')!;
      return { lines: RUN_FAILED, field: 'fail', sub: `The run stopped at ${s.name} at ${t} engine time.` };
    }
  }
}

const AFTER_LINES: Record<ScenarioId, string> = {
  rate_limit: 'That retry and replay is my design. I wrote the decision record and shipped it.',
  write_timeout:
    'A timeout can arrive after the message was sent, so the engine does not retry a write. I chose a failed run over a duplicate message.',
  none: 'Nothing failed. Try it with a rate limit.',
};

/** The line shown once a run of `scenario` is over. */
export function afterLine(scenario: ScenarioId): string {
  return AFTER_LINES[scenario];
}
