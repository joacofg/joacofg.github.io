import { expect, test, type Locator, type Page } from '@playwright/test';
import { open, pick, seen } from './helpers';

test.setTimeout(90_000);

const DEMO_SECRET = 'demo-secret';
const STEPS = ['new-lead', 'look-up-dealer', 'create-contact', 'send-template', 'update-lead-status', 'outbox'];

const history = (page: Page) => page.locator('#run-history');
const rows = (page: Page) => history(page).getByTestId('run-row');
const row = (page: Page, runId: string) => history(page).locator(`[data-testid="run-row"][data-run-id="${runId}"]`);
const title = (r: Locator) => r.locator('.run-line');
const body = (r: Locator) => r.locator('.run-body');
const earlier = (page: Page) => history(page).getByTestId('earlier-runs');
const frame = (r: Locator, id: string) => r.locator(`[data-frame="${id}"]`);

/** Opens the page and waits for both the first screen and the run history to upgrade. */
async function openPage(page: Page) {
  await open(page);
  await expect(page.locator('run-history[data-ready]')).toHaveCount(1);
}

/** Opens a row the way a visitor does: its line. */
async function openRow(r: Locator) {
  await title(r).click();
  await expect(title(r)).toHaveAttribute('aria-expanded', 'true');
}

/** Walks one whole workflow run with Step, the fast way through it, until the run is over and filed. */
async function walkRun(page: Page, label: string) {
  await pick(page, 'scenario-switch', label);
  const filed = (await seen(page)).filed.length;
  for (let i = 0; i < 80; i++) {
    await page.getByTestId('step').click();
    if ((await page.getByTestId('pause').innerText()) === 'Pause') break;
  }
  await expect.poll(async () => (await seen(page)).filed.length).toBe(filed + 1);
}

/** The signed event a row's enlargement shows: its signature and its exact body. */
async function signedEvent(r: Locator) {
  const text = await r.locator('[data-key="event"] pre').innerText();
  const [head, body] = text.split(/\n\n/);
  const signature = /^X-Signature: sha256=([0-9a-f]{64})$/m.exec(head)?.[1];
  return { head, body, signature };
}

/** HMAC-SHA256 of `body` under the demo secret, lowercase hex, computed in the test with Web Crypto. */
async function hmac(body: string): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey('raw', enc.encode(DEMO_SECRET), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const bytes = new Uint8Array(await crypto.subtle.sign('HMAC', key, enc.encode(body)));
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

test('until the visitor runs something the section is not on the screen', async ({ page }) => {
  await openPage(page);
  const ids = await page.locator('main > section').evaluateAll((s) => s.map((el) => el.id));
  expect(ids.slice(0, 3)).toEqual(['top', 'run-history', 'work']);
  await expect(history(page)).toBeHidden();
  await expect(history(page)).toHaveAttribute('data-empty', '');
});

test('the first run brings the section in as "Your runs": that run open on top, the five earlier runs folded under one button', async ({
  page,
}) => {
  await openPage(page);
  await walkRun(page, 'rate limit');
  await expect(history(page)).toBeVisible();
  await expect(history(page).getByRole('heading', { level: 2, name: 'Your runs' })).toBeVisible();
  await expect(history(page).getByRole('status')).toHaveText('Run 0001 filed: recovered after 5 attempts on Send template, 1 min 26 s.');

  const top = row(page, '0001');
  await expect(top).toBeVisible();
  await expect(title(top)).toHaveAccessibleName(/^Run 0001 Lucía M\. Recovered after 5 attempts on Send template( 1 min 26 s)?$/);
  await expect(title(top)).toHaveAttribute('aria-expanded', 'true');
  await expect(body(top)).toBeVisible();
  expect(await top.locator('[data-frame]').evaluateAll((fs) => fs.map((f) => (f as HTMLElement).dataset.frame))).toEqual(STEPS);
  const send = frame(top, 'send-template');
  await expect(send.locator('[data-mark]')).toHaveCount(5);
  await expect(send.locator('[data-mark]').last()).toHaveAttribute('data-mark', 'ok');
  await expect(frame(top, 'outbox')).toContainText('5 facts delivered · healthy');
  // The visitor's own run carries a real signed event too, computed when it was filed.
  const { body: sent, signature } = await signedEvent(top);
  expect(JSON.parse(sent)).toMatchObject({ event: 'run.failed_retrying', run_id: '0001', attempt: 4 });
  expect(signature).toBe(await hmac(sent));

  // The earlier runs: one button, folded.
  await expect(earlier(page)).toHaveText('5 earlier runs');
  await expect(earlier(page)).toHaveAttribute('aria-expanded', 'false');
  await expect(row(page, 'a91f')).toBeHidden();
  await earlier(page).click();
  await expect(earlier(page)).toHaveAttribute('aria-expanded', 'true');
  expect(await history(page).locator('#earlier-runs [data-testid="run-row"]').evaluateAll((rs) => rs.map((r) => (r as HTMLElement).dataset.result))).toEqual([
    'succeeded',
    'recovered',
    'succeeded',
    'failed',
    'succeeded',
  ]);
  // Each earlier run is one line until it is opened.
  for (const r of await history(page).locator('#earlier-runs [data-testid="run-row"]').all()) {
    await expect(title(r)).toBeVisible();
    await expect(body(r)).toBeHidden();
  }
});

test('a row opens and closes by keyboard, with a focus ring, and enlarges its key frames', async ({ page }) => {
  await openPage(page);
  await walkRun(page, 'none');
  await earlier(page).focus();
  await page.keyboard.press('Enter');
  // The first earlier run is next in the keyboard order, then the recovered one.
  await page.keyboard.press('Tab');
  await page.keyboard.press('Tab');
  const recovered = row(page, '7c1e');
  await expect(title(recovered)).toBeFocused();
  expect(await title(recovered).evaluate((el) => getComputedStyle(el).outlineStyle)).toBe('solid');
  await expect(title(recovered)).toHaveAccessibleName(/^Run 7c1e .+ Recovered after 5 attempts on Send template( 1 min 26 s)?$/);
  await page.keyboard.press('Enter');
  await expect(body(recovered)).toBeVisible();
  const attempts = recovered.locator('[data-key="attempts"] tbody tr');
  await expect(attempts).toHaveCount(5);
  expect(await attempts.locator('td:nth-child(2)').allInnerTexts()).toEqual(['first try', 'micro-retry', 'micro-retry', 'micro-retry', 'replay']);
  await expect(attempts.last()).toContainText('Succeeded: Template sent');
  const event = await signedEvent(recovered);
  expect(event.head).toContain('POST /hooks/workflow-failures');
  expect(JSON.parse(event.body)).toEqual({
    schema_version: 1,
    event: 'run.failed_retrying',
    run_id: '7c1e',
    step: 'send-template',
    attempt: 4,
    error: 'rate limited',
  });
  expect(event.signature).toBe(await hmac(event.body));
  await expect(recovered.locator('[data-key="event"]')).toContainText('signed with a demo secret');
  await expect(frame(recovered, 'send-template')).toContainText('5 attempts, 4 failed');
  await page.keyboard.press('Space');
  await expect(body(recovered)).toBeHidden();

  // The clean run above it: the trigger's payload and the last step's result.
  await page.keyboard.press('Shift+Tab');
  const clean = row(page, 'a91f');
  await expect(title(clean)).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(clean.locator('[data-key="payload"]')).toContainText('"form"');
  await expect(clean.locator('[data-key="result"]')).toContainText('1 row updated');
});

test('the failed run opens to its single attempt, the terminal failure event and its unexposed step', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'one viewport is enough for the content');
  await openPage(page);
  await walkRun(page, 'none');
  await earlier(page).click();
  const failed = row(page, '1f60');
  await expect(title(failed)).toContainText('Failed at Send template: timed out, not retried');
  await openRow(failed);
  await expect(frame(failed, 'send-template')).toHaveAttribute('data-status', 'failed');
  await expect(frame(failed, 'update-lead-status')).toHaveAttribute('data-exposure', 'unexposed');
  await expect(frame(failed, 'update-lead-status')).toContainText('Not run');
  await expect(frame(failed, 'outbox')).toContainText('1 fact delivered · workflow marked failing');
  await expect(failed.locator('[data-key="attempts"] tbody tr')).toHaveCount(1);
  await expect(failed.locator('[data-key="attempts"] tbody tr')).toContainText('Failed: timed out after 30 s');
  const event = await signedEvent(failed);
  expect(JSON.parse(event.body)).toMatchObject({ event: 'run.failed', run_id: '1f60', attempt: 1, error: 'timed out' });
  expect(event.signature).toBe(await hmac(event.body));
});

test('each new run is filed open on top; the visitor keeps at most seven, newest first', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'one viewport is enough');
  await openPage(page);
  for (let n = 0; n < 8; n++) await walkRun(page, 'none');
  const mine = history(page).locator('[data-mine] [data-testid="run-row"]');
  expect(await mine.evaluateAll((rs) => rs.map((r) => (r as HTMLElement).dataset.runId))).toEqual([
    '0008', '0007', '0006', '0005', '0004', '0003', '0002',
  ]);
  await expect(title(mine.first())).toHaveAttribute('aria-expanded', 'true');
});

test('on a phone: the line wraps under its id, the frames sit in two columns, 44 px targets, no sideways scroll', async ({ page }, info) => {
  test.skip(info.project.name !== 'phone', 'phone composition');
  await openPage(page);
  await walkRun(page, 'none');
  const top = row(page, '0001');
  const boxes = await top.locator('[data-frame]').evaluateAll((fs) => fs.map((f) => f.getBoundingClientRect().toJSON()));
  expect([...new Set(boxes.map((b) => Math.round(b.x)))]).toHaveLength(2);
  expect([...new Set(boxes.map((b) => Math.round(b.y)))]).toHaveLength(3);
  for (const b of boxes) expect(b.right).toBeLessThanOrEqual(375);
  await earlier(page).click();
  await openRow(row(page, '7c1e'));
  await expect(row(page, '7c1e').locator('[data-key="event"]')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  for (const target of [...(await history(page).locator('button:visible').all())]) {
    const box = (await target.boundingBox())!;
    expect(box.height, await target.innerText()).toBeGreaterThanOrEqual(44);
    expect(box.width, await target.innerText()).toBeGreaterThanOrEqual(44);
  }
});

test('the first filing is announced once the section is on the page, not in the same moment it appears', async ({ page }) => {
  await openPage(page);
  await page.evaluate(() => {
    const w = window as unknown as { __times: { shown?: number; said?: number } };
    w.__times = {};
    const section = document.querySelector('#run-history')!;
    new MutationObserver(() => {
      if (!section.hasAttribute('data-empty')) w.__times.shown ??= performance.now();
    }).observe(section, { attributes: true, attributeFilter: ['data-empty'] });
    new MutationObserver(() => (w.__times.said ??= performance.now())).observe(section.querySelector('[role="status"]')!, { childList: true, characterData: true, subtree: true });
  });
  await walkRun(page, 'none');
  await expect(history(page).getByRole('status')).toHaveText(/^Run 0001 filed:/);
  const { shown, said } = await page.evaluate(() => (window as unknown as { __times: { shown: number; said: number } }).__times);
  expect(said - shown).toBeGreaterThanOrEqual(50);
});

test('in print the section is whole: every run open, no button cue, even before any run', async ({ page }) => {
  await openPage(page);
  await page.emulateMedia({ media: 'print' });
  await expect(history(page)).toBeVisible();
  // Before any run of the visitor's, the runs are the earlier ones: the title says so.
  await expect(history(page).getByRole('heading', { level: 2 })).toHaveText('Run history');
  await expect(rows(page)).toHaveCount(5);
  for (const r of await rows(page).all()) await expect(body(r)).toBeVisible();
  await expect(earlier(page)).toBeHidden();
});

test.describe('with script disabled', () => {
  test.use({ javaScriptEnabled: false });

  test('the five earlier runs are on the page as "Run history", every one whole', async ({ page }) => {
    await page.goto('/');
    await expect(history(page).getByRole('heading', { level: 2, name: 'Run history' })).toBeVisible();
    await expect(rows(page)).toHaveCount(5);
    for (const r of await rows(page).all()) {
      await expect(title(r)).toBeVisible();
      await expect(r.locator('[data-frame]')).toHaveCount(6);
      await expect(body(r)).toBeVisible();
    }
    await expect(earlier(page)).toBeHidden();
    await expect(history(page).locator('.run-cue').first()).toBeHidden();
    // Nothing to open or close: the lines do not say collapsed while their runs show.
    for (const line of await history(page).locator('.run-line').all()) await expect(line).not.toHaveAttribute('aria-expanded');
    const recovered = rows(page).nth(1);
    await expect(recovered.locator('[data-key="attempts"] tbody tr')).toHaveCount(5);
    const event = await signedEvent(recovered);
    expect(event.signature).toBe(await hmac(event.body));
  });
});
