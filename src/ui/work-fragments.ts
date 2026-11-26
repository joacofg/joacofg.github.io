import { isRetryable } from '../engine/workflow/retry';
import { buildWorkflow } from '../engine/workflow/scenario';
import { DEFAULT_POLICY, type ErrorCode, type RetryPolicy, type StepKind } from '../engine/workflow/types';
import { formatEngineTime, type RunRecord } from '../engine/workflow/view';
import { DEMO_SECRET, signedRequest, type SignedEvent } from './contact-sheet';
import { escapeHtml } from './html';
import { factInWords } from './outbox-lane';

/**
 * The pictures of the Work section: one interface fragment per decision, built
 * at build time as HTML strings, and the render path for real captures. Each
 * fragment is one `data-ui` root; its data comes from the site's own engine
 * wherever the engine models it.
 */

/** One fragment root, named for what it shows. */
const fragment = (id: string, label: string, inner: string) =>
  `<figure class="fragment" data-ui data-fragment="${id}" aria-label="${escapeHtml(label)}">${inner}</figure>`;

const mark = '<span class="ui-mark" aria-hidden="true"></span>';

// --- Decision 1: which failures are safe to retry ------------------------------

/** The failure kinds in the order the table lists them. */
const FAILURES: Record<ErrorCode, string> = {
  rate_limit: 'Rate limit (429)',
  unreachable: 'Unreachable',
  timeout: 'Timeout',
  server_error: 'Server error (5xx)',
  permanent: 'Permanent',
};

const KINDS: StepKind[] = ['read', 'write'];

/**
 * What the engine does after each kind of failure, for a read and for a write
 * (from `isRetryable`), and the waits before each retry (from `policy`).
 */
export function retryPolicyFragment(policy: RetryPolicy = DEFAULT_POLICY): string {
  const rows = (Object.keys(FAILURES) as ErrorCode[])
    .map((code) => {
      const cells = KINDS.map((kind) => {
        const verdict = isRetryable(kind, code) ? 'retries' : 'stops';
        return `<td data-kind="${kind}" data-verdict="${verdict}">${mark}${verdict === 'retries' ? 'Retries' : 'Stops'}</td>`;
      }).join('');
      return `<tr data-code="${code}"><th scope="row">${FAILURES[code]}</th>${cells}</tr>`;
    })
    .join('');
  const waits = (phase: 'micro' | 'replay', delays: number[]) =>
    delays.map((ms) => `<li data-phase="${phase}">${formatEngineTime(ms)}</li>`).join('');
  const attempts = 1 + policy.microDelaysMs.length + policy.replayDelaysMs.length;
  return fragment(
    'retry-policy',
    'The retry policy: for each kind of failure, whether a read and a write are retried, then the wait before each retry.',
    [
      `<p class="ui-title">Retry policy <span class="ui-soft">· every step, no per-step setting</span></p>`,
      `<table class="ui-table"><thead><tr><th scope="col">Failure</th><th scope="col">Read</th><th scope="col">Write</th></tr></thead>`,
      `<tbody>${rows}</tbody></table>`,
      `<div class="ui-schedule">`,
      `<p class="ui-label">Waits before each retry</p>`,
      `<div class="ui-phases">`,
      `<div class="ui-phase"><p class="ui-phase-name">Micro-retry</p><ol class="ui-waits">${waits('micro', policy.microDelaysMs)}</ol></div>`,
      `<div class="ui-phase"><p class="ui-phase-name">Replay, same execution</p><ol class="ui-waits">${waits('replay', policy.replayDelaysMs)}</ol></div>`,
      `</div>`,
      `<p class="ui-soft">At most ${attempts} attempts per step, then the run fails.</p>`,
      `</div>`,
    ].join(''),
  );
}

// --- Decision 2: telling people a workflow is failing ---------------------------

/**
 * The outbox of one finished run: every fact in the order it was delivered,
 * queued and then delivered on a dispatcher tick, the workflow's health, and
 * the signed request a receiver got for the run's last failure.
 */
export function signedEventFragment(run: RunRecord, signed: SignedEvent): string {
  const { view } = run;
  const nameOf = (stepId: string) => view.steps.find((s) => s.id === stepId)?.name ?? stepId;
  const facts = view.outbox
    .map(({ fact, deliveredAt }) => {
      const when = `queued ${formatEngineTime(fact.at)}${deliveredAt === undefined ? '' : ` · delivered ${formatEngineTime(deliveredAt)}`}`;
      return `<li data-seq="${fact.seq}" data-kind="${fact.kind}"><span class="ui-fact">${escapeHtml(factInWords(fact, nameOf))}</span><span class="ui-when">${when}</span></li>`;
    })
    .join('');
  const failing = view.health === 'failing';
  return fragment(
    'signed-event',
    `The outbox of one run: its facts in delivery order, the workflow's health, and the signed failure event a receiver got for attempt ${signed.attempt}.`,
    [
      `<div class="ui-head"><p class="ui-title">Outbox · ${escapeHtml(buildWorkflow(run.scenario).name)}</p>`,
      `<p class="ui-health" data-health="${view.health}">${mark}${failing ? 'Workflow failing' : 'Workflow healthy'}</p></div>`,
      `<ol class="ui-facts">${facts}</ol>`,
      `<p class="ui-label">The event ${signed.delivered ? 'delivered' : 'queued'} for attempt ${signed.attempt}</p>`,
      `<pre class="ui-code" data-request="event"><code>${escapeHtml(signedRequest(signed))}</code></pre>`,
      `<p class="ui-soft">The HMAC-SHA256 of this exact body, under a demo secret: <code>${DEMO_SECRET}</code>.</p>`,
    ].join(''),
  );
}

// --- Decision 3: where a trigger's credentials live -----------------------------

/** One native connection as the engine holds it. The page is invented; no token, real or fake, is shown. */
export function connectionFragment(): string {
  const field = (name: string, value: string) => `<div><dt>${name}</dt><dd>${value}</dd></div>`;
  return fragment(
    'connection',
    'A native Facebook Lead Ads connection as the engine holds it: the page, its scopes, its status, and a token that is encrypted and never leaves the engine.',
    [
      `<p class="ui-title">Connections</p>`,
      `<div class="ui-connection">`,
      `<div class="ui-head"><p class="ui-provider">Facebook Lead Ads</p><p class="ui-status" data-status="connected">${mark}Connected</p></div>`,
      `<dl class="ui-fields">`,
      field('Page', 'Demo Motors, subscribed to new leads'),
      field('Scopes', '<code>leads_retrieval</code> <code>pages_show_list</code>'),
      field('Token', 'encrypted at rest · never leaves the engine'),
      `</dl>`,
      `</div>`,
    ].join(''),
  );
}

// --- Decision 4: a race on a per-account cap ------------------------------------

/** The most folders one account can keep. */
export const FOLDER_CAP = 50;

type Timeline = { id: 'unlocked' | 'locked'; label: string; a: string[]; b: string[]; outcome: string; held: boolean };

function timeline({ id, label, a, b, outcome, held }: Timeline): string {
  const lane = (name: 'A' | 'B', steps: string[]) =>
    `<ol data-request="${name}" aria-label="Request ${name}">${steps
      .map((s) => (s === 'Waiting' ? `<li data-step="wait">${s}</li>` : `<li>${s}</li>`))
      .join('')}</ol>`;
  return [
    `<div class="ui-timeline" data-timeline="${id}" style="--ticks: ${Math.max(a.length, b.length)}">`,
    `<p class="ui-label">${label}</p>`,
    `<p class="ui-lane" aria-hidden="true">Request A</p><p class="ui-lane" aria-hidden="true">Request B</p>`,
    lane('A', a),
    lane('B', b),
    `<p class="ui-outcome" data-outcome="${held ? 'holds' : 'over'}">${mark}${outcome}</p>`,
    `</div>`,
  ].join('');
}

/**
 * Two requests adding a folder to the same account at the same moment, as two
 * short timelines: without the lock both count one under the cap and both add;
 * with the advisory lock the second waits, counts the cap and is refused.
 */
export function raceFragment(cap: number = FOLDER_CAP): string {
  const under = `Counts ${cap - 1} of ${cap} used`;
  return fragment(
    'race',
    `Two requests add a folder to one account at once. Without the lock both count ${cap - 1} of ${cap} and the account ends with ${cap + 1}; with the advisory lock the second waits, counts ${cap} of ${cap} and is refused.`,
    [
      `<p class="ui-title">Two requests, one account, the same moment</p>`,
      `<div class="ui-race">`,
      timeline({
        id: 'unlocked',
        label: 'Without the lock',
        a: [under, 'Adds a folder', 'Commits'],
        b: [under, 'Adds a folder', 'Commits'],
        outcome: `${cap + 1} of ${cap}: over the cap`,
        held: false,
      }),
      timeline({
        id: 'locked',
        label: 'With the advisory lock',
        a: ['Takes the lock', under, 'Adds a folder and commits; the lock is released'],
        b: ['Waits for the lock', 'Waiting', 'Waiting', `Takes the lock. Counts ${cap} of ${cap} used`, 'Refused: the account is at its cap'],
        outcome: `${cap} of ${cap}: the cap holds`,
        held: true,
      }),
      `</div>`,
    ].join(''),
  );
}

// --- Real captures --------------------------------------------------------------

/** A real capture of the product, with the alt text that says what it shows. */
export function shotPicture({ src, alt, width, height }: { src: string; alt: string; width?: number; height?: number }): string {
  const size = width && height ? ` width="${width}" height="${height}"` : '';
  return `<figure class="shot"><img src="${escapeHtml(src)}" alt="${escapeHtml(alt)}"${size} loading="lazy" decoding="async" /></figure>`;
}
