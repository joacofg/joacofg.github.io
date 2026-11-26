import type { Fact } from '../engine/workflow/outbox';
import { signEvent } from '../engine/workflow/sign';
import type { Phase } from '../engine/workflow/types';
import { formatEngineTime, plainError, type RunRecord, type StepView } from '../engine/workflow/view';
import { escapeHtml } from './html';

/**
 * The run history: one line per run (its id, the lead, a mark per frame, the
 * result and the engine time), a button that discloses the run's six frames
 * (the five steps and the outbox) and its key frames at reading size. Pure
 * HTML strings, so Astro renders the seeded rows at build time and the page
 * files new ones.
 */

/** Invented for the demo, and named as such on the page, so anyone can check a signature. */
export const DEMO_SECRET = 'demo-secret';
/** Invented for the demo: where the outbox posts a workflow's failure events. */
export const FAILURE_ENDPOINT = '/hooks/workflow-failures';

/** A failure event as the outbox delivered it: its exact body and that body's signature. */
export type SignedEvent = { attempt: number; delivered: boolean; body: string; signature: string };

type Result = { kind: 'succeeded' } | { kind: 'recovered' | 'failed'; step: StepView };

const STATUS: Record<StepView['status'], string> = {
  waiting: 'Not run',
  running: 'Running',
  failed: 'Failed',
  retrying: 'Retrying',
  succeeded: 'Succeeded',
  not_run: 'Not run',
};

const PHASE: Record<Phase, string> = { first: 'first try', micro: 'micro-retry', replay: 'replay' };

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

function resultOf({ view }: RunRecord): Result {
  if (view.status === 'failed') return { kind: 'failed', step: view.steps.find((s) => s.status === 'failed')! };
  const recovered = view.steps.filter((s) => s.attempts.some((a) => !a.ok)).at(-1);
  return recovered ? { kind: 'recovered', step: recovered } : { kind: 'succeeded' };
}

/** What happened, as the row line says it, and the run's engine time: "Recovered after 5 attempts on Send template", "1 min 26 s". */
export function resultParts(r: RunRecord): { what: string; time: string } {
  const result = resultOf(r);
  const time = formatEngineTime(r.view.engineMs);
  if (result.kind === 'succeeded') return { what: 'Succeeded', time };
  const { step } = result;
  const n = step.attempts.length;
  if (result.kind === 'recovered') return { what: `Recovered after ${plural(n, 'attempt')} on ${step.name}`, time };
  const code = step.attempts.at(-1)!.code;
  const why = code ? plainError(code) : 'failed';
  return { what: `Failed at ${step.name}: ${why}, ${n === 1 ? 'not retried' : `gave up after ${n} attempts`}`, time };
}

/** The run's result in words, the run's engine time last: "recovered after 5 attempts on Send template, 1 min 26 s". */
export function resultInWords(r: RunRecord): string {
  const { what, time } = resultParts(r);
  const lower = what[0].toLowerCase() + what.slice(1);
  return resultOf(r).kind === 'succeeded' ? `${lower} in ${time}` : `${lower}, ${time}`;
}

export type Mark = 'succeeded' | 'recovered' | 'failed' | 'not_run';

/** One mark per frame: each step by how it ended (recovered when it failed first), then the outbox by the workflow's health. */
export function runMarks({ view }: RunRecord): Mark[] {
  const steps = view.steps.map((step): Mark => {
    if (step.attempts.length === 0) return 'not_run';
    if (step.status === 'failed') return 'failed';
    return step.attempts.some((a) => !a.ok) ? 'recovered' : 'succeeded';
  });
  return [...steps, view.health === 'failing' ? 'failed' : 'succeeded'];
}

/**
 * The failure event the outbox delivered for the run's failed step (the last
 * one, when a replay healed it), as the JSON body a receiver gets; `null` for
 * a run with nothing to report. A fact still queued is used only if none was
 * delivered.
 */
export function failureEvent(r: RunRecord): { attempt: number; delivered: boolean; body: string } | null {
  const result = resultOf(r);
  if (result.kind === 'succeeded') return null;
  const { step } = result;
  const facts = r.view.outbox.filter(({ fact }) => fact.stepId === step.id && fact.kind !== 'run.succeeded');
  const chosen = facts.filter((o) => o.delivered).at(-1) ?? facts.at(-1);
  if (!chosen) return null;
  const fact: Fact = chosen.fact;
  // A terminal failure ends the run on the step's last attempt.
  const attempt = fact.attempt ?? step.attempts.length;
  const body = JSON.stringify(
    {
      schema_version: 1,
      event: fact.kind,
      run_id: r.runId,
      step: step.id,
      attempt,
      error: fact.code ? plainError(fact.code) : 'failed',
    },
    null,
    2,
  );
  return { attempt, delivered: chosen.delivered, body };
}

/** `failureEvent(r)` signed with the demo secret: the real HMAC-SHA256 of that exact body. */
export async function signedFailure(r: RunRecord): Promise<SignedEvent | null> {
  const event = failureEvent(r);
  return event && { ...event, signature: await signEvent(DEMO_SECRET, event.body) };
}

// --- Frames -------------------------------------------------------------------

function marks(step: StepView): string {
  const n = step.attempts.length;
  if (n < 2) return '';
  const failed = step.attempts.filter((a) => !a.ok).length;
  const each = step.attempts.map((a) => `<span data-mark="${a.ok ? 'ok' : 'fail'}"></span>`).join('');
  return `<span class="frame-attempts"><span class="frame-marks" aria-hidden="true">${each}</span><span>${plural(n, 'attempt')}${failed > 0 ? `, ${failed} failed` : ''}</span></span>`;
}

function stepFrame(step: StepView): string {
  const ran = step.attempts.length > 0;
  const time = step.durationMs === undefined ? '' : `<span class="frame-time">${formatEngineTime(step.durationMs)}</span>`;
  const note = step.attempts.at(-1)?.note;
  return [
    `<li class="frame" data-frame="${escapeHtml(step.id)}" data-status="${ran ? step.status : 'not_run'}" data-exposure="${ran ? 'exposed' : 'unexposed'}">`,
    `<span class="frame-bar" aria-hidden="true"></span>`,
    `<span class="frame-name">${escapeHtml(step.name)}</span>`,
    `<span class="frame-app">${escapeHtml(step.app)}</span>`,
    `<span class="frame-status"><span class="frame-word">${ran ? STATUS[step.status] : 'Not run'}</span>${time}</span>`,
    marks(step),
    note === undefined ? '' : `<span class="frame-note">${escapeHtml(note)}</span>`,
    `</li>`,
  ].join('');
}

function outboxFrame({ view }: RunRecord): string {
  const delivered = view.outbox.filter((o) => o.delivered).length;
  const queued = view.outbox.length - delivered;
  const failing = view.health === 'failing';
  const what = `${plural(delivered, 'fact')} delivered${queued > 0 ? `, ${queued} queued` : ''}`;
  return [
    `<li class="frame" data-frame="outbox" data-status="${failing ? 'failed' : 'succeeded'}" data-exposure="exposed">`,
    `<span class="frame-bar" aria-hidden="true"></span>`,
    `<span class="frame-name">Outbox</span>`,
    `<span class="frame-app">Signed run facts</span>`,
    `<span class="frame-status"><span class="frame-word">${queued > 0 ? 'Queued' : 'Delivered'}</span></span>`,
    `<span class="frame-note">${what} · ${failing ? 'workflow marked failing' : 'healthy'}</span>`,
    `</li>`,
  ].join('');
}

// --- Key frames, at reading size ----------------------------------------------

/** `runId` names the table: its title's id is unique to the run, since several rows sit on the page. */
function attemptsFrame(step: StepView, runId: string): string {
  const titleId = `attempts-${escapeHtml(runId)}`;
  const lines = step.attempts
    .map(
      (a, i) =>
        `<tr data-attempt="${i + 1}"><td>${i + 1}</td><td>${PHASE[a.phase]}</td><td data-result="${a.ok ? 'ok' : 'fail'}">${a.ok ? 'Succeeded' : 'Failed'}: ${escapeHtml(a.note)}</td><td>${formatEngineTime(a.at)}</td></tr>`,
    )
    .join('');
  return [
    `<div class="key-frame" data-key="attempts">`,
    `<h4 class="key-title" id="${titleId}">${escapeHtml(step.name)} on ${escapeHtml(step.app)}: ${plural(step.attempts.length, 'attempt')}</h4>`,
    `<table class="key-attempts" aria-labelledby="${titleId}"><thead><tr><th scope="col">Attempt</th><th scope="col">Phase</th><th scope="col">Result</th><th scope="col">Engine time</th></tr></thead>`,
    `<tbody>${lines}</tbody></table>`,
    `</div>`,
  ].join('');
}

/** The request a receiver gets for `signed`, as plain text: the request line, the headers with the signature, then the exact body. */
export function signedRequest(signed: SignedEvent): string {
  return [
    `POST ${FAILURE_ENDPOINT}`,
    'Content-Type: application/json',
    `X-Signature: sha256=${signed.signature}`,
    '',
    signed.body,
  ].join('\n');
}

function eventFrame(signed: SignedEvent): string {
  return [
    `<div class="key-frame" data-key="event">`,
    `<h4 class="key-title">The event the outbox ${signed.delivered ? 'delivered' : 'queued'} for attempt ${signed.attempt}</h4>`,
    `<pre class="key-code"><code>${escapeHtml(signedRequest(signed))}</code></pre>`,
    `<p class="key-note">The signature is the HMAC-SHA256 of this exact body, signed with a demo secret: <code>${DEMO_SECRET}</code>.</p>`,
    `</div>`,
  ].join('');
}

function cleanFrames(r: RunRecord): string {
  const [trigger] = r.view.steps;
  const last = r.view.steps.at(-1)!;
  const time = last.durationMs === undefined ? '' : ` in ${formatEngineTime(last.durationMs)}`;
  return [
    `<div class="key-frame" data-key="payload">`,
    `<h4 class="key-title">${escapeHtml(trigger.name)} on ${escapeHtml(trigger.app)}: the payload</h4>`,
    `<pre class="key-code"><code>${escapeHtml(JSON.stringify(r.lead, null, 2))}</code></pre>`,
    `</div>`,
    `<div class="key-frame" data-key="result">`,
    `<h4 class="key-title">${escapeHtml(last.name)} on ${escapeHtml(last.app)}</h4>`,
    `<p class="key-result">${STATUS[last.status]}${time}: ${escapeHtml(last.output ?? '')}</p>`,
    `</div>`,
  ].join('');
}

function enlarged(r: RunRecord, signed: SignedEvent | null): string {
  const result = resultOf(r);
  if (result.kind === 'succeeded') return cleanFrames(r);
  return attemptsFrame(result.step, r.runId) + (signed ? eventFrame(signed) : '');
}

/**
 * One run's row: its line, a button (`data-disclosure`, src/ui/disclosure.ts)
 * that opens and closes the body under it, then the body: the six frames and
 * the key frames. `open` is the state with script; left out (the rows built
 * for the page without script), the button says nothing about a state, every
 * body shows and the cue is not drawn; run-history.ts closes them on upgrade.
 * The button is named by what it shows: the id, the lead, the result and the time
 * (the marks and the cue are hidden from assistive technology).
 */
export function renderRow(r: RunRecord, signed: SignedEvent | null, { open }: { open?: boolean } = {}): string {
  const id = escapeHtml(r.runId);
  const { what, time } = resultParts(r);
  const marks = runMarks(r)
    .map((m) => `<span data-s="${m}"></span>`)
    .join('');
  return [
    `<li class="run-row" data-testid="run-row" data-run-id="${id}" data-result="${resultOf(r).kind}">`,
    `<h3 class="run-head"><button type="button" class="run-line"${open === undefined ? '' : ` aria-expanded="${open}"`} aria-controls="run-${id}" data-disclosure>`,
    `<span class="run-id">Run ${id}</span>`,
    `<span class="run-name">${escapeHtml(r.lead.name)}</span>`,
    `<span class="run-marks" aria-hidden="true">${marks}</span>`,
    `<span class="run-result">${escapeHtml(what)}</span>`,
    `<span class="run-time">${escapeHtml(time)}</span>`,
    `<span class="run-cue" aria-hidden="true"><span class="run-cue-open">Open</span><span class="run-cue-close">Close</span></span>`,
    `</button></h3>`,
    `<div class="run-body" id="run-${id}"${open ? ' data-open' : ''}>`,
    `<ol class="sheet-frames" data-ui aria-label="Run ${id}, step by step">`,
    r.view.steps.map(stepFrame).join(''),
    outboxFrame(r),
    `</ol>`,
    `<div class="sheet-enlarged" data-ui>${enlarged(r, signed)}</div>`,
    `</div>`,
    `</li>`,
  ].join('');
}
