import { expect, test, type Locator, type Page } from '@playwright/test';
import { open, pick, seen } from './helpers';

test.setTimeout(90_000);

const DEMO_SECRET = 'demo-secret';
const STEPS = ['new-lead', 'look-up-dealer', 'create-contact', 'send-template', 'update-lead-status', 'outbox'];

const history = (page: Page) => page.locator('#run-history');
const rows = (page: Page) => history(page).getByTestId('run-row');
const row = (page: Page, runId: string) => history(page).locator(`[data-testid="run-row"][data-run-id="${runId}"]`);
const title = (r: Locator) => r.locator('summary');
const frame = (r: Locator, id: string) => r.locator(`[data-frame="${id}"]`);

/** Opens the page and waits for both the first screen and the run history to upgrade. */
async function openPage(page: Page) {
  await open(page);
  await expect(page.locator('run-history[data-ready]')).toHaveCount(1);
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

test('the section sits under the first screen and shows five earlier runs, six frames each, in order', async ({ page }, info) => {
  await openPage(page);
  const ids = await page.locator('main > section').evaluateAll((s) => s.map((el) => el.id));
  expect(ids.slice(0, 3)).toEqual(['top', 'run-history', 'work']);
  await expect(history(page).getByRole('heading', { level: 2, name: 'Run history' })).toBeVisible();
  await expect(history(page)).toContainText('Every run you start above is filed here, next to a few earlier ones.');

  await expect(rows(page)).toHaveCount(5);
  expect(await rows(page).evaluateAll((rs) => rs.map((r) => (r as HTMLElement).dataset.result))).toEqual([
    'succeeded',
    'recovered',
    'succeeded',
    'failed',
    'succeeded',
  ]);
  const first = info.project.name === 'phone' ? 3 : 5;
  for (let i = 0; i < first; i++) {
    const r = rows(page).nth(i);
    await expect(title(r)).toBeVisible();
    expect(await r.locator('[data-frame]').evaluateAll((fs) => fs.map((f) => (f as HTMLElement).dataset.frame))).toEqual(STEPS);
    await expect(r.locator('.sheet-frames')).toBeVisible();
  }

  const recovered = rows(page).nth(1);
  await expect(title(recovered)).toContainText(/^Run 7c1e · .+ · recovered after 5 attempts on Send template, 1 min 26 s/);
  await expect(frame(recovered, 'send-template').locator('[data-mark]')).toHaveCount(5);
  await expect(frame(recovered, 'send-template')).toContainText('5 attempts, 4 failed');

  if (info.project.name === 'phone') await history(page).getByRole('button', { name: 'Show all 5 runs' }).click();
  const failed = rows(page).nth(3);
  await expect(title(failed)).toContainText('failed at Send template: timed out, not retried, 31 s');
  await expect(frame(failed, 'send-template')).toHaveAttribute('data-status', 'failed');
  await expect(frame(failed, 'update-lead-status')).toHaveAttribute('data-exposure', 'unexposed');
  await expect(frame(failed, 'update-lead-status')).toContainText('Not run');
  await expect(frame(failed, 'outbox')).toContainText('1 fact delivered · workflow marked failing');
});

test('a finished run is filed as a new row at the top, its Send template frame showing the attempts', async ({ page }) => {
  await openPage(page);
  await walkRun(page, 'rate limit');

  await expect(rows(page)).toHaveCount(6);
  const top = rows(page).first();
  await expect(top).toHaveAttribute('data-run-id', '0001');
  await expect(title(top)).toContainText(/^Run 0001 · Lucía M\. · recovered after 5 attempts on Send template, 1 min 26 s/);
  const send = frame(top, 'send-template');
  await expect(send.locator('[data-mark]')).toHaveCount(5);
  await expect(send.locator('[data-mark]').last()).toHaveAttribute('data-mark', 'ok');
  await expect(frame(top, 'outbox')).toContainText('5 facts delivered · healthy');
  await expect(history(page).getByRole('status')).toHaveText('Run 0001 filed: recovered after 5 attempts on Send template, 1 min 26 s.');
  // The seeded rows are still there, under it.
  await expect(rows(page).nth(1)).toHaveAttribute('data-run-id', 'a91f');

  // The visitor's own run carries a real signed event too, computed when it was filed.
  await title(top).click();
  const { body, signature } = await signedEvent(top);
  expect(JSON.parse(body)).toMatchObject({ event: 'run.failed_retrying', run_id: '0001', attempt: 4 });
  expect(signature).toBe(await hmac(body));
});

test('a row opens by keyboard and enlarges its key frames; one row is open at a time', async ({ page }) => {
  await openPage(page);
  // Reach the recovered row's title with Tab from the row above it: nothing else is focusable in between.
  await title(rows(page).first()).focus();
  await page.keyboard.press('Tab');
  const recovered = rows(page).nth(1);
  await expect(title(recovered)).toBeFocused();
  const ring = await title(recovered).evaluate((el) => getComputedStyle(el).outlineStyle);
  expect(ring).toBe('solid');
  await expect(recovered.locator('.sheet-enlarged')).toBeHidden();
  await page.keyboard.press('Enter');
  await expect(recovered.locator('details')).toHaveAttribute('open', '');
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
  // The frames stay where they are while the row is open.
  await expect(recovered.locator('.sheet-frames')).toBeVisible();

  // The clean run above it: the trigger's payload and the last step's result.
  await page.keyboard.press('Shift+Tab');
  await expect(title(rows(page).first())).toBeFocused();
  await page.keyboard.press('Space');
  const clean = rows(page).first();
  await expect(clean.locator('[data-key="payload"]')).toContainText('"form"');
  await expect(clean.locator('[data-key="result"]')).toContainText('1 row updated');
  await expect(recovered.locator('details')).not.toHaveAttribute('open', '');
  await page.keyboard.press('Space');
  await expect(clean.locator('details')).not.toHaveAttribute('open', '');
});

test('the failed run opens to its single attempt and the terminal failure event', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'one viewport is enough for the content');
  await openPage(page);
  const failed = rows(page).nth(3);
  await title(failed).click();
  await expect(failed.locator('[data-key="attempts"] tbody tr')).toHaveCount(1);
  await expect(failed.locator('[data-key="attempts"] tbody tr')).toContainText('Failed: timed out after 30 s');
  const event = await signedEvent(failed);
  expect(JSON.parse(event.body)).toMatchObject({ event: 'run.failed', run_id: '1f60', attempt: 1, error: 'timed out' });
  expect(event.signature).toBe(await hmac(event.body));
});

/** Whether a frame is still unexposed: the shutter's cover lies over it. */
const covered = (r: Locator, id: string) => frame(r, id).evaluate((el) => getComputedStyle(el, '::after').content !== 'none');

/** Counts, from now on, every animation that starts inside `r`. */
async function countStarts(r: Locator) {
  await r.evaluate((el) => {
    const counted = el as HTMLElement & { starts?: number };
    counted.starts = 0;
    el.addEventListener('animationstart', () => counted.starts!++);
  });
  return () => r.evaluate((el) => (el as HTMLElement & { starts?: number }).starts ?? 0);
}

test('a filed row exposes once, when it first comes into view, and never again', async ({ page }, info) => {
  await openPage(page);
  // Filed while the visitor is still on the first screen.
  await walkRun(page, 'none');
  const filed = row(page, '0001');
  await expect(filed).toHaveCount(1);
  const starts = await countStarts(filed);
  await expect(filed.locator('.sheet-frames')).not.toBeInViewport();
  await page.waitForTimeout(800);
  expect(await starts()).toBe(0);
  for (const id of STEPS) expect(await covered(filed, id), id).toBe(true);

  // Into view: the six frames expose, one wipe each, then the cover is gone for good.
  await filed.locator('.sheet-frames').scrollIntoViewIfNeeded();
  await expect.poll(starts).toBe(6);
  await expect(filed).not.toHaveAttribute('data-exposing');
  for (const id of STEPS) expect(await covered(filed, id), id).toBe(false);

  // Out of view and back: nothing replays.
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForTimeout(200);
  await filed.locator('.sheet-frames').scrollIntoViewIfNeeded();
  if (info.project.name === 'phone') {
    // Three more runs push it below the newest three, out of sight; "Show all" displays it again.
    await page.evaluate(() => window.scrollTo(0, 0));
    for (let n = 0; n < 3; n++) await walkRun(page, 'none');
    await expect(filed).toBeHidden();
    await history(page).getByRole('button', { name: 'Show all 9 runs' }).click();
    await expect(filed).toBeVisible();
    await filed.locator('.sheet-frames').scrollIntoViewIfNeeded();
  }
  await page.waitForTimeout(800);
  expect(await starts()).toBe(6);
  expect(await covered(filed, 'send-template')).toBe(false);
});

test('with reduced motion a filed row is simply visible: no cover, nothing travelling', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'one viewport is enough for the motion');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await openPage(page);
  await walkRun(page, 'none');
  const filed = row(page, '0001');
  for (const id of STEPS) expect(await covered(filed, id), id).toBe(false);
  await filed.locator('.sheet-frames').scrollIntoViewIfNeeded();
  await page.waitForTimeout(800);
  for (const id of STEPS) expect(await covered(filed, id), id).toBe(false);
  await expect(filed).not.toHaveAttribute('data-exposing');
  expect((await seen(page)).travel).toEqual([]);
});

test('on a phone: frames in two columns, the newest three rows, "Show all" for the rest, 44 px targets, no sideways scroll', async ({
  page,
}, info) => {
  test.skip(info.project.name !== 'phone', 'phone composition');
  await openPage(page);
  const visible = async () => {
    const all = await rows(page).all();
    const shown: boolean[] = [];
    for (const r of all) shown.push(await r.isVisible());
    return shown;
  };
  expect(await visible()).toEqual([true, true, true, false, false]);

  const boxes = await rows(page).first().locator('[data-frame]').evaluateAll((fs) => fs.map((f) => f.getBoundingClientRect().toJSON()));
  const xs = [...new Set(boxes.map((b) => Math.round(b.x)))];
  expect(xs).toHaveLength(2);
  const ys = [...new Set(boxes.map((b) => Math.round(b.y)))];
  expect(ys).toHaveLength(3);
  for (const b of boxes) expect(b.right).toBeLessThanOrEqual(375);

  // Open the recovered row: the signed event's long lines wrap inside the frame.
  await title(rows(page).nth(1)).click();
  await expect(rows(page).nth(1).locator('[data-key="event"]')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

  const more = history(page).getByRole('button', { name: 'Show all 5 runs' });
  for (const target of [...(await history(page).locator('summary:visible').all()), more]) {
    const box = (await target.boundingBox())!;
    expect(box.height, await target.innerText()).toBeGreaterThanOrEqual(44);
    expect(box.width, await target.innerText()).toBeGreaterThanOrEqual(44);
  }
  await more.focus();
  await page.keyboard.press('Enter');
  expect(await visible()).toEqual([true, true, true, true, true]);
  await expect(more).toHaveCount(0);
  // The button is gone; focus moves to the first row it revealed instead of dropping to the page.
  await expect(title(rows(page).nth(3))).toBeFocused();
});

test('on a phone, when a filing pushes the focused row out of the three shown, focus moves to the nearest row still shown', async ({
  page,
}, info) => {
  test.skip(info.project.name !== 'phone', 'the phone shows three rows');
  await openPage(page);
  await pick(page, 'scenario-switch', 'none');
  await page.getByTestId('run-button').click();
  // While the run plays, the visitor reads the third row.
  const third = title(rows(page).nth(2));
  const id = await rows(page).nth(2).getAttribute('data-run-id');
  await third.focus();
  await expect.poll(async () => (await seen(page)).filed.length, { timeout: 60_000 }).toBe(1);
  // That row is now the fourth, hidden until "Show all"; the new third row's title has focus.
  await expect(row(page, id!)).toBeHidden();
  await expect(title(rows(page).nth(2))).toBeFocused();
});

test.describe('with script disabled', () => {
  test.use({ javaScriptEnabled: false });

  test('the five earlier runs are on the page, every one shown, and a row still opens', async ({ page }) => {
    await page.goto('/');
    await expect(rows(page)).toHaveCount(5);
    for (const r of await rows(page).all()) {
      await expect(title(r)).toBeVisible();
      await expect(r.locator('[data-frame]')).toHaveCount(6);
    }
    await expect(history(page).getByRole('button', { name: /Show all/ })).toBeHidden();
    const recovered = rows(page).nth(1);
    await title(recovered).click();
    await expect(recovered.locator('[data-key="attempts"] tbody tr')).toHaveCount(5);
    const { body, signature } = await signedEvent(recovered);
    expect(signature).toBe(await hmac(body));
  });
});
