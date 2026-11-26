import { describe, expect, test } from 'vitest';
import { seededRuns } from '../../src/content/seeded-runs';
import type { RunRecord } from '../../src/engine/workflow/view';
import {
  DEMO_SECRET,
  failureEvent,
  renderRow,
  resultInWords,
  rowTitle,
  signedFailure,
} from '../../src/ui/contact-sheet';

const runs = seededRuns();

/** HMAC-SHA256 of `body` under `secret`, lowercase hex, computed here with Web Crypto rather than through the page's code. */
async function hmac(secret: string, body: string): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return Array.from(new Uint8Array(await crypto.subtle.sign('HMAC', key, enc.encode(body))), (b) => b.toString(16).padStart(2, '0')).join('');
}
const byScenario = (scenario: RunRecord['scenario']) => runs.find((r) => r.scenario === scenario)!;
const clean = byScenario('none');
const recovered = byScenario('rate_limit');
const failed = byScenario('write_timeout');

/** The frames of a rendered row as [frame id, status, exposure, text], in order. */
function frames(html: string): [string, string, string, string][] {
  const out: [string, string, string, string][] = [];
  const re = /<li class="frame" data-frame="([^"]+)" data-status="([^"]+)" data-exposure="([^"]+)">(.*?)<\/li>/g;
  for (let m = re.exec(html); m; m = re.exec(html)) out.push([m[1], m[2], m[3], m[4].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()]);
  return out;
}

describe('the title line', () => {
  test('says the run id, the lead and the result in words with the engine time', () => {
    expect(rowTitle(clean)).toBe(`Run ${clean.runId} · ${clean.lead.name} · succeeded in 2.4 s`);
    expect(rowTitle(recovered)).toBe(
      `Run ${recovered.runId} · ${recovered.lead.name} · recovered after 5 attempts on Send template, 1 min 26 s`,
    );
    expect(rowTitle(failed)).toBe(`Run ${failed.runId} · ${failed.lead.name} · failed at Send template: timed out, not retried, 31 s`);
    expect(resultInWords(failed)).toBe('failed at Send template: timed out, not retried, 31 s');
  });

  test('never carries a wall-clock date or time', () => {
    for (const r of runs) expect(rowTitle(r)).not.toMatch(/\d{1,2}:\d{2}|today|yesterday|\b20\d\d\b/i);
  });
});

describe('the frames', () => {
  test('six in strict order: the five steps, then the outbox', () => {
    for (const r of runs) {
      expect(frames(renderRow(r, null)).map(([id]) => id)).toEqual([
        'new-lead',
        'look-up-dealer',
        'create-contact',
        'send-template',
        'update-lead-status',
        'outbox',
      ]);
    }
  });

  test('a clean run: every frame exposed, each with its name, app, status word, output and duration', () => {
    const [lead, , , send, update, outbox] = frames(renderRow(clean, null));
    expect(lead).toEqual(['new-lead', 'succeeded', 'exposed', `New lead Facebook Lead Ads Succeeded 400 ms ${clean.lead.name}, ${clean.lead.form}`]);
    expect(send).toEqual(['send-template', 'succeeded', 'exposed', 'Send template WhatsApp Succeeded 700 ms Template sent']);
    expect(update[3]).toBe('Update lead status Postgres Succeeded 500 ms 1 row updated');
    expect(outbox).toEqual(['outbox', 'succeeded', 'exposed', 'Outbox Signed run facts Delivered 1 fact delivered · healthy']);
  });

  test('a recovered run: Send template shows its five attempts, four failed', () => {
    const html = renderRow(recovered, null);
    const send = frames(html)[3];
    expect(send).toEqual(['send-template', 'succeeded', 'exposed', 'Send template WhatsApp Succeeded 700 ms 5 attempts, 4 failed Template sent']);
    const marks = /data-frame="send-template".*?<\/li>/.exec(html)![0].match(/data-mark="(ok|fail)"/g);
    expect(marks).toEqual([...Array(4).fill('data-mark="fail"'), 'data-mark="ok"']);
    expect(frames(html)[5][3]).toBe('Outbox Signed run facts Delivered 5 facts delivered · healthy');
  });

  test('a failed run: Send template carries the failure, the step after it is unexposed and not run', () => {
    const [, , , send, update, outbox] = frames(renderRow(failed, null));
    expect(send).toEqual(['send-template', 'failed', 'exposed', 'Send template WhatsApp Failed timed out after 30 s']);
    expect(update).toEqual(['update-lead-status', 'not_run', 'unexposed', 'Update lead status Postgres Not run']);
    expect(outbox).toEqual(['outbox', 'failed', 'exposed', 'Outbox Signed run facts Delivered 1 fact delivered · workflow marked failing']);
  });

  test('the frames and the enlargement are interface fragments; the title is a native disclosure', () => {
    const html = renderRow(recovered, null);
    expect(html).toMatch(/<details name="run-history"[^>]*><summary[^>]*>/);
    expect(html).toMatch(/<ol class="sheet-frames" data-ui/);
    expect(html).toMatch(/<div class="sheet-enlarged" data-ui/);
  });

  test('escapes what it renders', () => {
    const odd: RunRecord = { ...clean, lead: { name: '<b>Ana</b>', form: 'A & B' } };
    expect(renderRow(odd, null)).not.toContain('<b>Ana</b>');
    expect(renderRow(odd, null)).toContain('&lt;b&gt;Ana&lt;/b&gt;');
  });
});

describe('the enlargement', () => {
  test('the attempts table is named by its title, with an id of its own per run', () => {
    const html = renderRow(recovered, null);
    const labelled = /<table class="key-attempts" aria-labelledby="([^"]+)"/.exec(html)?.[1];
    expect(labelled).toBe(`attempts-${recovered.runId}`);
    expect(html).toContain(`<h3 class="key-title" id="${labelled}">Send template on WhatsApp: 5 attempts</h3>`);
    expect(renderRow(failed, null)).toContain(`aria-labelledby="attempts-${failed.runId}"`);
  });

  test('a run with a failure: one line per attempt on the failed step, with its phase, result and engine time', () => {
    const html = renderRow(recovered, null);
    const rows = [...html.matchAll(/<tr data-attempt="(\d)">(.*?)<\/tr>/g)].map((m) => m[2].replace(/<[^>]+>/g, '|').replace(/\|+/g, '|'));
    expect(rows).toEqual([
      '|1|first try|Failed: 429 rate limited|1.9 s|',
      '|2|micro-retry|Failed: 429 rate limited|3.6 s|',
      '|3|micro-retry|Failed: 429 rate limited|8.3 s|',
      '|4|micro-retry|Failed: 429 rate limited|25 s|',
      '|5|replay|Succeeded: Template sent|1 min 26 s|',
    ]);
  });

  test('the signed event is the last failure the outbox delivered for that step, in plain words', () => {
    expect(JSON.parse(failureEvent(recovered)!.body)).toEqual({
      schema_version: 1,
      event: 'run.failed_retrying',
      run_id: recovered.runId,
      step: 'send-template',
      attempt: 4,
      error: 'rate limited',
    });
    expect(JSON.parse(failureEvent(failed)!.body)).toEqual({
      schema_version: 1,
      event: 'run.failed',
      run_id: failed.runId,
      step: 'send-template',
      attempt: 1,
      error: 'timed out',
    });
    expect(failureEvent(clean)).toBeNull();
  });

  test('its signature is the real HMAC-SHA256 of that exact body under the demo secret, and the page says so', async () => {
    const signed = (await signedFailure(failed))!;
    expect(signed.signature).toBe(await hmac(DEMO_SECRET, signed.body));
    const html = renderRow(failed, signed);
    expect(html).toContain('POST /hooks/workflow-failures');
    expect(html).toContain(`X-Signature: sha256=${signed.signature}`);
    expect(html).toContain('signed with a demo secret');
    expect(await signedFailure(clean)).toBeNull();
  });

  test('a clean run: the trigger payload and the last step result', () => {
    const html = renderRow(clean, null);
    expect(html).toContain(`&quot;name&quot;: &quot;${clean.lead.name}&quot;`);
    expect(html).toContain('Update lead status');
    expect(html).toMatch(/Succeeded in 500 ms: 1 row updated/);
    expect(html).not.toContain('X-Signature');
  });
});
