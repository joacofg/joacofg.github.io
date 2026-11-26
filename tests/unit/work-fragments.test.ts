import { describe, expect, test } from 'vitest';
import { seededRuns } from '../../src/content/seeded-runs';
import { isRetryable } from '../../src/engine/workflow/retry';
import { DEFAULT_POLICY, type ErrorCode, type StepKind } from '../../src/engine/workflow/types';
import { formatEngineTime } from '../../src/engine/workflow/view';
import { DEMO_SECRET, signedFailure } from '../../src/ui/contact-sheet';
import {
  FOLDER_CAP,
  connectionFragment,
  raceFragment,
  retryPolicyFragment,
  shotPicture,
  signedEventFragment,
} from '../../src/ui/work-fragments';

const CODES: ErrorCode[] = ['rate_limit', 'unreachable', 'timeout', 'server_error', 'permanent'];

const decode = (html: string) =>
  html.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
/** The text of an HTML string, tags dropped and spaces collapsed. */
const text = (html: string) => decode(html.replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
/** The inner HTML of every element carrying `attr`, in order. */
function all(html: string, attr: string): { value: string; inner: string }[] {
  const re = new RegExp(`<(\\w+)[^>]*\\b${attr}="([^"]*)"[^>]*>(.*?)</\\1>`, 'gs');
  return [...html.matchAll(re)].map((m) => ({ value: m[2], inner: m[3] }));
}

async function hmac(secret: string, body: string): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return Array.from(new Uint8Array(await crypto.subtle.sign('HMAC', key, enc.encode(body))), (b) => b.toString(16).padStart(2, '0')).join('');
}

/** Each fragment is one interface root: `data-ui`, and a name for what it shows. */
function expectRoot(html: string, id: string) {
  expect(html).toMatch(new RegExp(`^<figure class="fragment" data-ui data-fragment="${id}" aria-label="[^"]{20,}">`));
  expect(html.endsWith('</figure>')).toBe(true);
}

describe('the retry policy fragment', () => {
  const html = retryPolicyFragment();

  test('is an interface root with a name', () => expectRoot(html, 'retry-policy'));

  test('says, for every failure kind against read and write, what the engine does', () => {
    for (const code of CODES) {
      const row = all(html, 'data-code').find((r) => r.value === code)!;
      expect(row, code).toBeDefined();
      const cells = all(row.inner, 'data-kind');
      expect(cells.map((c) => c.value)).toEqual(['read', 'write']);
      for (const { value, inner } of cells) {
        const retries = isRetryable(value as StepKind, code);
        expect(row.inner, `${code} ${value}`).toContain(`data-kind="${value}" data-verdict="${retries ? 'retries' : 'stops'}"`);
        expect(text(inner), `${code} ${value}`).toBe(retries ? 'Retries' : 'Stops');
      }
    }
  });

  test('a write stops on a timeout and a server error, a read retries them', () => {
    const verdict = (code: string, kind: string) =>
      all(all(html, 'data-code').find((r) => r.value === code)!.inner, 'data-verdict')[kind === 'read' ? 0 : 1].value;
    expect([verdict('timeout', 'read'), verdict('timeout', 'write')]).toEqual(['retries', 'stops']);
    expect([verdict('server_error', 'read'), verdict('server_error', 'write')]).toEqual(['retries', 'stops']);
    expect([verdict('rate_limit', 'write'), verdict('permanent', 'read')]).toEqual(['retries', 'stops']);
  });

  test('shows the schedule as the engine waits: micro-retries, then replays', () => {
    const waits = all(html, 'data-phase').map((w) => [w.value, text(w.inner)]);
    expect(waits).toEqual([
      ...DEFAULT_POLICY.microDelaysMs.map((ms) => ['micro', formatEngineTime(ms)]),
      ...DEFAULT_POLICY.replayDelaysMs.map((ms) => ['replay', formatEngineTime(ms)]),
    ]);
    expect(waits.map(([, t]) => t)).toEqual(['1 s', '4 s', '16 s', '1 min', '5 min', '15 min']);
    expect(text(html)).toContain('Micro-retry');
    expect(text(html)).toContain('Replay');
    expect(text(html)).toContain('At most 7 attempts per step');
  });

  test('rules out a setting per step, not the policy each workflow has', () => {
    expect(text(html)).toContain('every step, no per-step setting');
    expect(text(html)).not.toMatch(/every step, no setting/);
  });

  test('follows the policy it is given', () => {
    const other = retryPolicyFragment({ microDelaysMs: [2_000], replayDelaysMs: [120_000, 600_000] });
    expect(all(other, 'data-phase').map((w) => text(w.inner))).toEqual(['2 s', '2 min', '10 min']);
    expect(text(other)).toContain('At most 4 attempts per step');
  });
});

describe('the signed event fragment', async () => {
  const run = seededRuns().find((r) => r.scenario === 'rate_limit')!;
  const signed = (await signedFailure(run))!;
  const html = signedEventFragment(run, signed);

  test('is an interface root with a name', () => expectRoot(html, 'signed-event'));

  test('shows the request the outbox delivered, signed with the real HMAC-SHA256 of its exact body', async () => {
    const [pre] = all(html, 'data-request');
    const request = decode(pre.inner.replace(/<\/?code>/g, ''));
    const [head, body] = request.split(/\n\n/);
    expect(head).toMatch(/^POST \S+\nContent-Type: application\/json\nX-Signature: sha256=[0-9a-f]{64}$/);
    expect(body).toBe(signed.body);
    expect(head).toContain(`sha256=${await hmac(DEMO_SECRET, body)}`);
    expect(JSON.parse(body)).toMatchObject({ event: 'run.failed_retrying', run_id: run.runId, step: 'send-template' });
    expect(text(html)).toContain(DEMO_SECRET);
  });

  test('lists every fact in the order it was delivered, each queued and then delivered on an engine minute', () => {
    const facts = all(html, 'data-seq');
    expect(facts.map((f) => Number(f.value))).toEqual(run.view.outbox.map((o) => o.fact.seq));
    expect(facts.map((f) => Number(f.value))).toEqual([1, 2, 3, 4, 5]);
    run.view.outbox.forEach(({ fact, deliveredAt }, i) => {
      expect(deliveredAt, `fact ${fact.seq}`).toBeDefined();
      expect(deliveredAt! % 60_000).toBe(0);
      expect(deliveredAt!).toBeGreaterThan(fact.at);
      const line = text(facts[i].inner);
      expect(line).toContain(`queued ${formatEngineTime(fact.at)}`);
      expect(line).toContain(`delivered ${formatEngineTime(deliveredAt!)}`);
    });
    expect(text(facts[0].inner)).toContain('Send template failed, retrying (attempt 1)');
    expect(text(facts[4].inner)).toContain('Run succeeded');
  });

  test('says the workflow stayed healthy: a failure being retried is a fact, not an alert', () => {
    expect(text(html)).toContain('Workflow healthy');
  });
});

describe('the connection fragment', () => {
  const html = connectionFragment();

  test('is an interface root with a name', () => expectRoot(html, 'connection'));

  test('shows one connection as the engine holds it, and no token value', () => {
    const t = text(html);
    for (const part of ['Facebook Lead Ads', 'Connected', 'leads_retrieval', 'pages_show_list', 'encrypted at rest · never leaves the engine']) {
      expect(t).toContain(part);
    }
    expect(t).not.toMatch(/EAA|[A-Za-z0-9+/=]{24,}/);
  });
});

describe('the race fragment', () => {
  const html = raceFragment();
  const timeline = (id: string) => all(html, 'data-timeline').find((t) => t.value === id)!.inner;
  const request = (tl: string, r: string) => text(all(tl, 'data-request').find((x) => x.value === r)!.inner);

  test('is an interface root with a name', () => expectRoot(html, 'race'));

  test('without the lock both requests count one under the cap and both add a folder: one over', () => {
    const tl = timeline('unlocked');
    for (const r of ['A', 'B']) {
      expect(request(tl, r)).toContain(`${FOLDER_CAP - 1} of ${FOLDER_CAP} used`);
      expect(request(tl, r)).toContain('Adds a folder');
    }
    expect(text(all(tl, 'data-outcome')[0].inner)).toBe(`${FOLDER_CAP + 1} of ${FOLDER_CAP}: over the cap`);
  });

  test('with the advisory lock the second waits, counts the cap and is refused', () => {
    const tl = timeline('locked');
    expect(request(tl, 'A')).toContain(`${FOLDER_CAP - 1} of ${FOLDER_CAP} used`);
    expect(request(tl, 'B')).toContain('Waits for the lock');
    expect(request(tl, 'B')).toContain(`${FOLDER_CAP} of ${FOLDER_CAP} used`);
    expect(request(tl, 'B')).toContain('Refused');
    expect(request(tl, 'B')).not.toContain('Adds a folder');
    expect(text(all(tl, 'data-outcome')[0].inner)).toBe(`${FOLDER_CAP} of ${FOLDER_CAP}: the cap holds`);
  });

  test('draws a cap of fifty folders', () => expect(FOLDER_CAP).toBe(50));
});

describe('a real capture', () => {
  test('renders as an image with its alt text, ready for the captures to come', () => {
    const html = shotPicture({ src: '/fixtures/darwin-canvas.png', alt: 'The workflow canvas with a finished run', width: 1440, height: 900 });
    expect(html).toBe(
      '<figure class="shot"><img src="/fixtures/darwin-canvas.png" alt="The workflow canvas with a finished run" width="1440" height="900" loading="lazy" decoding="async" /></figure>',
    );
  });

  test('escapes what it is given', () => {
    expect(shotPicture({ src: '/a.png', alt: 'Runs "today" & <now>' })).toContain('alt="Runs &quot;today&quot; &amp; &lt;now&gt;"');
  });
});
