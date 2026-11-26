import { expect, test, type Locator, type Page } from '@playwright/test';
import { alsoShipped, decisions } from '../../src/content/decisions';

const work = (page: Page) => page.locator('#work');
const entry = (page: Page, id: string) => work(page).locator(`[data-decision="${id}"]`);
/** The four labels of each decision; decision 4's list explains why the simpler tools do not fit. */
const LABELS: Record<string, string[]> = {
  retries: ['The problem', 'What I rejected', 'What I chose', 'What it changed'],
  'failure-events': ['The problem', 'What I rejected', 'What I chose', 'What it changed'],
  connections: ['The problem', 'What I rejected', 'What I chose', 'What it changed'],
  'cap-race': ['The problem', 'Why not something simpler', 'What I chose', 'What it changed'],
};

async function box(l: Locator) {
  const b = await l.boundingBox();
  if (!b) throw new Error('not rendered');
  return b;
}

test('the section follows the run history, on the paper field, with its heading and paragraph', async ({ page }) => {
  await page.goto('/');
  const ids = await page.locator('main > section').evaluateAll((s) => s.map((el) => el.id));
  expect(ids.slice(0, 3)).toEqual(['top', 'run-history', 'work']);

  await expect(work(page).getByRole('heading', { level: 2, name: 'The engine I lead.' })).toBeVisible();
  const paragraph = work(page).getByTestId('work-intro');
  await expect(paragraph).toContainText('I lead development of Darwin Workflows');
  await expect(paragraph).toContainText('millions of runs across hundreds of workflows');
  expect(await paragraph.innerText()).not.toMatch(/created/i);
  expect(await work(page).innerText()).not.toMatch(/\bcreated\b/i);

  const [bg, ink] = await work(page).evaluate((el) => [getComputedStyle(el).backgroundColor, getComputedStyle(el).color]);
  expect(bg).toBe('rgb(242, 242, 242)');
  expect(ink).toBe('rgb(17, 17, 17)');
});

test('each decision shows its heading, its four labels, every option in its list and a picture with alt text', async ({ page }) => {
  await page.goto('/');
  expect(await work(page).locator('[data-decision]').evaluateAll((els) => els.map((e) => e.getAttribute('data-decision')))).toEqual(
    decisions.map((d) => d.id),
  );
  for (const d of decisions) {
    const e = entry(page, d.id);
    await expect(e.getByRole('heading', { level: 3, name: d.title })).toBeVisible();
    for (const label of LABELS[d.id]) await expect(e.getByRole('heading', { level: 4, name: label })).toBeVisible();

    const options = e.getByTestId('rejected').getByRole('listitem');
    await expect(options).toHaveCount(d.rejected.length);
    for (const [i, { option, why }] of d.rejected.entries()) {
      await expect(options.nth(i)).toContainText(option);
      await expect(options.nth(i)).toContainText(why);
    }

    const picture = e.getByRole('figure');
    await expect(picture).toHaveCount(1);
    await expect(picture).toBeVisible();
    const name = (await picture.getAttribute('aria-label')) ?? (await picture.locator('img').getAttribute('alt'));
    expect(name?.length ?? 0, d.id).toBeGreaterThan(20);
  }
});

test('the retry fragment and the signed event are real interface, built from the engine', async ({ page }) => {
  await page.goto('/');
  const retry = entry(page, 'retries').locator('[data-ui]');
  await expect(retry.getByRole('table')).toBeVisible();
  await expect(retry.locator('[data-code="timeout"] [data-kind="write"]')).toHaveText('Stops');
  await expect(retry.locator('[data-code="timeout"] [data-kind="read"]')).toHaveText('Retries');
  await expect(retry.locator('[data-phase]')).toHaveText(['1 s', '4 s', '16 s', '1 min', '5 min', '15 min']);

  const event = entry(page, 'failure-events').locator('[data-ui]');
  await expect(event.locator('pre')).toContainText(/X-Signature: sha256=[0-9a-f]{64}/);
  await expect(event.locator('[data-seq]')).toHaveCount(5);
});

test('also shipped, the stack line and the earlier chapter close the section', async ({ page }) => {
  await page.goto('/');
  const list = work(page).getByTestId('also-shipped').getByRole('listitem');
  await expect(list).toHaveText(alsoShipped);
  await expect(work(page)).toContainText('TypeScript, Node.js, AWS Lambda, Step Functions, PostgreSQL, SQS, EventBridge Scheduler, S3.');
  await expect(work(page)).toContainText('Before that I was technical lead of a team of 10');
});

test('neighbouring decisions never share a composition: the picture changes side and width', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'side by side from 64rem');
  await page.goto('/');
  const layout = [];
  for (const d of decisions) {
    const e = entry(page, d.id);
    const picture = await box(e.getByRole('figure'));
    const text = await box(e.getByTestId('decision-problem'));
    layout.push({ side: picture.x > text.x ? 'right' : 'left', width: Math.round(picture.width) });
    // Side by side: the picture starts level with the decision, not under its text.
    expect(picture.y, d.id).toBeLessThan(text.y + text.height);
  }
  for (let i = 1; i < layout.length; i++) {
    expect(layout[i].side, `${decisions[i].id} vs ${decisions[i - 1].id}`).not.toBe(layout[i - 1].side);
    expect(layout[i].width, `${decisions[i].id} vs ${decisions[i - 1].id}`).not.toBe(layout[i - 1].width);
  }
  // Every decision title is set at one size, clearly below the section heading: variety comes from composition only.
  const sizes = await work(page).locator('.decision h3').evaluateAll((hs) => hs.map((h) => parseFloat(getComputedStyle(h).fontSize)));
  expect(sizes).toHaveLength(4);
  expect(new Set(sizes).size).toBe(1);
  const h2 = await work(page).locator('h2').evaluate((h) => parseFloat(getComputedStyle(h).fontSize));
  expect(h2).toBeGreaterThan(sizes[0] * 1.5);
});

test('from 64rem a short picture stays in view while its decision is read to the end', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'side by side from 64rem');
  // A laptop screen, shorter than either decision.
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.goto('/');
  for (const id of ['connections', 'cap-race']) {
    const e = entry(page, id);
    const result = e.getByTestId('decision-result');
    // The reader at the decision's last part: its bottom at the foot of the viewport.
    await result.evaluate((el) => window.scrollBy(0, el.getBoundingClientRect().bottom - window.innerHeight));
    await expect(e.getByRole('figure'), id).toBeInViewport({ ratio: 1 });
  }
});

test('on a phone each decision is stacked: heading, problem, picture at full width, rejected, chosen, result', async ({ page }, info) => {
  test.skip(info.project.name !== 'phone', 'phone composition');
  await page.goto('/');
  const content = await page.evaluate(() => document.documentElement.clientWidth);
  for (const d of decisions) {
    const e = entry(page, d.id);
    const parts = [
      e.getByRole('heading', { level: 3 }),
      e.getByTestId('decision-problem'),
      e.getByRole('figure'),
      e.getByTestId('decision-rejected'),
      e.getByTestId('decision-chose'),
      e.getByTestId('decision-result'),
    ];
    const boxes = await Promise.all(parts.map(box));
    for (let i = 1; i < boxes.length; i++) expect(boxes[i].y, `${d.id} part ${i}`).toBeGreaterThanOrEqual(boxes[i - 1].y + boxes[i - 1].height - 1);
    const picture = boxes[2];
    expect(picture.width, d.id).toBeGreaterThan(content - 2 * 30);
    expect(picture.x + picture.width, d.id).toBeLessThanOrEqual(content);
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test.describe('with script off', () => {
  test.use({ javaScriptEnabled: false });

  test('the section reads the same: it is static', async ({ page }) => {
    await page.goto('/');
    for (const d of decisions) await expect(entry(page, d.id).getByRole('heading', { level: 3, name: d.title })).toBeVisible();
    await expect(entry(page, 'failure-events').locator('pre')).toContainText('X-Signature: sha256=');
  });
});
