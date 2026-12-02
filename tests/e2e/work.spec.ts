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
  await expect(paragraph).toContainText('millions of runs across thousands of workflows');
  expect(await paragraph.innerText()).not.toMatch(/created/i);
  expect(await work(page).innerText()).not.toMatch(/\bcreated\b/i);

  const [bg, ink] = await work(page).evaluate((el) => [getComputedStyle(el).backgroundColor, getComputedStyle(el).color]);
  expect(bg).toBe('rgb(242, 242, 242)');
  expect(ink).toBe('rgb(17, 17, 17)');
});

/** Opens a decision the way a visitor does: its button. */
async function openDecision(e: Locator) {
  await e.getByTestId('decision-toggle').click();
  await expect(e.getByTestId('decision-toggle')).toHaveAttribute('aria-expanded', 'true');
}

test('each decision reads at a glance: its heading, its summary, its picture and a closed button', async ({ page }) => {
  await page.goto('/');
  expect(await work(page).locator('[data-decision]').evaluateAll((els) => els.map((e) => e.getAttribute('data-decision')))).toEqual(
    decisions.map((d) => d.id),
  );
  for (const d of decisions) {
    const e = entry(page, d.id);
    await expect(e.getByRole('heading', { level: 3, name: d.title })).toBeVisible();
    await expect(e.getByTestId('decision-summary')).toHaveText(d.summary);
    const toggle = e.getByRole('button', { name: 'Options, costs and result' });
    await expect(toggle).toBeVisible();
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await expect(toggle).toHaveAttribute('aria-controls', `decision-${d.id}-detail`);
    await expect(e.getByTestId('decision-detail')).toBeHidden();

    const picture = e.getByRole('figure');
    await expect(picture).toHaveCount(1);
    await expect(picture).toBeVisible();
    const name = (await picture.getAttribute('aria-label')) ?? (await picture.locator('img').getAttribute('alt'));
    expect(name?.length ?? 0, d.id).toBeGreaterThan(20);
  }
});

test('opened, a decision shows its four labels and every option in its list; Close folds it and hands focus back', async ({ page }) => {
  await page.goto('/');
  for (const d of decisions) {
    const e = entry(page, d.id);
    await openDecision(e);
    for (const label of LABELS[d.id]) await expect(e.getByRole('heading', { level: 4, name: label })).toBeVisible();
    const options = e.getByTestId('rejected').getByRole('listitem');
    await expect(options).toHaveCount(d.rejected.length);
    for (const [i, { option, why }] of d.rejected.entries()) {
      await expect(options.nth(i)).toContainText(option);
      await expect(options.nth(i)).toContainText(why);
    }
    await expect(e.getByTestId('decision-chose')).toContainText(d.chose);
    await expect(e.getByTestId('decision-result')).toContainText(d.result);
    // Close sits inside what it closes: it is an action, not a second state to announce.
    const close = e.getByRole('button', { name: `Close: ${d.title}` });
    await expect(close).not.toHaveAttribute('aria-expanded');
    await close.click();
    await expect(e.getByTestId('decision-detail')).toBeHidden();
    await expect(e.getByTestId('decision-toggle')).toHaveAttribute('aria-expanded', 'false');
    await expect(e.getByTestId('decision-toggle')).toBeFocused();
  }
});

test('a decision opens and closes by keyboard, with a visible focus ring', async ({ page }) => {
  await page.goto('/');
  const e = entry(page, 'retries');
  const toggle = e.getByTestId('decision-toggle');
  await toggle.focus();
  expect(await toggle.evaluate((el) => getComputedStyle(el).outlineStyle)).toBe('solid');
  await page.keyboard.press('Enter');
  await expect(e.getByTestId('decision-detail')).toBeVisible();
  await page.keyboard.press('Space');
  await expect(e.getByTestId('decision-detail')).toBeHidden();
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
});

test('in print every decision is whole and no button is drawn', async ({ page }) => {
  await page.goto('/');
  await page.emulateMedia({ media: 'print' });
  for (const d of decisions) {
    const e = entry(page, d.id);
    await expect(e.getByTestId('decision-result')).toBeVisible();
    await expect(e.getByTestId('decision-toggle')).toBeHidden();
    await expect(e.getByTestId('decision-close')).toBeHidden();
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
    const text = await box(e.getByTestId('decision-summary'));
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
    await openDecision(e);
    const result = e.getByTestId('decision-result');
    // The reader at the decision's last part: its bottom at the foot of the viewport.
    await result.evaluate((el) => window.scrollBy(0, el.getBoundingClientRect().bottom - window.innerHeight));
    await expect(e.getByRole('figure'), id).toBeInViewport({ ratio: 1 });
  }
});

test('on a phone each decision is stacked: heading, summary, picture at full width, the button, then the rest once opened', async ({
  page,
}, info) => {
  test.skip(info.project.name !== 'phone', 'phone composition');
  await page.goto('/');
  const content = await page.evaluate(() => document.documentElement.clientWidth);
  for (const d of decisions) {
    const e = entry(page, d.id);
    await openDecision(e);
    const parts = [
      e.getByRole('heading', { level: 3 }),
      e.getByTestId('decision-summary'),
      e.getByRole('figure'),
      e.getByTestId('decision-toggle'),
      e.getByTestId('decision-problem'),
      e.getByTestId('decision-rejected'),
      e.getByTestId('decision-chose'),
      e.getByTestId('decision-result'),
      e.getByTestId('decision-close'),
    ];
    const boxes = await Promise.all(parts.map(box));
    for (let i = 1; i < boxes.length; i++) expect(boxes[i].y, `${d.id} part ${i}`).toBeGreaterThanOrEqual(boxes[i - 1].y + boxes[i - 1].height - 1);
    const picture = boxes[2];
    expect(picture.width, d.id).toBeGreaterThan(content - 2 * 30);
    expect(picture.x + picture.width, d.id).toBeLessThanOrEqual(content);
    for (const b of [boxes[3], boxes[8]]) expect(b.height).toBeGreaterThanOrEqual(44);
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

/** The two real captures of Darwin Workflows that open the section, in reading order. */
const CAPTURES = [
  {
    id: 'run',
    alt: "Darwin Workflows' Executions view: a run that succeeded, with its three steps marked Succeeded: an inbound webhook, a three-minute wait and a format step.",
    caption: 'Darwin Workflows: one run, step by step. Development environment, test data.',
  },
  {
    id: 'retries',
    alt: "The Automatic retries setting in the workflow editor, with three options: use Darwin's default, always retry, don't retry later. A note says a transient error is retried within seconds and again after 1, 5 and 15 minutes, and a step that sends or writes is retried only when the error proves nothing was sent.",
    caption: 'The retry policy from the first decision below, as the setting it became in the editor.',
  },
] as const;
/** The narrowest the retries panel may render and stay legible, in CSS px. */
const RETRIES_MIN = 280;
/** The run's steps crop at its natural size (676 px at 2x), the widest it renders when stacked. */
const STEPS_MAX = 338;
/** Which file the run figure shows: the full Executions view from 64rem, the crop of its steps below. */
const FULL_VIEW = /\/darwin-workflows-run\.[^/]*\.(avif|webp)$/;
const STEPS_CROP = /\/darwin-workflows-run-steps\.[^/]*\.(avif|webp)$/;

const captures = (page: Page) => work(page).getByTestId('work-captures');
const capture = (page: Page, id: string) => captures(page).locator(`figure[data-capture="${id}"]`);

test('two real captures sit between the intro and the first decision, loaded, with their alt text and captions', async ({ page }) => {
  await page.goto('/');
  await expect(captures(page).getByRole('figure')).toHaveCount(2);
  expect(await captures(page).locator('figure').evaluateAll((fs) => fs.map((f) => f.getAttribute('data-capture')))).toEqual(
    CAPTURES.map((c) => c.id),
  );

  // In the document and on the page: the intro, then the captures, then the first decision.
  const order = await work(page).evaluate((section) => {
    const intro = section.querySelector('[data-testid="work-intro"]')!;
    const block = section.querySelector('[data-testid="work-captures"]')!;
    const first = section.querySelector('[data-decision]')!;
    const follows = (a: Element, b: Element) => Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
    return [follows(intro, block), follows(block, first)];
  });
  expect(order).toEqual([true, true]);
  const [intro, block, first] = await Promise.all([
    box(work(page).getByTestId('work-intro')),
    box(captures(page)),
    box(entry(page, decisions[0].id)),
  ]);
  expect(block.y).toBeGreaterThanOrEqual(intro.y + intro.height);
  expect(first.y).toBeGreaterThanOrEqual(block.y + block.height);

  for (const { id, alt, caption } of CAPTURES) {
    const img = capture(page, id).locator('img');
    await expect(img).toHaveCount(1);
    await expect(img).toHaveAttribute('alt', alt);
    expect(Number(await img.getAttribute('width')), id).toBeGreaterThan(0);
    expect(Number(await img.getAttribute('height')), id).toBeGreaterThan(0);
    await expect(img).toHaveAttribute('loading', 'lazy');
    await img.scrollIntoViewIfNeeded();
    await expect.poll(() => img.evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth > 0), { message: id }).toBe(true);
    // A responsive, modern-format image, never the PNG it was made from.
    expect(await img.evaluate((el: HTMLImageElement) => el.currentSrc), id).not.toMatch(/\.png(\?|$)/);
    await expect(capture(page, id).locator('figcaption')).toHaveText(caption);
  }

  for (const width of [375, 320]) {
    await page.setViewportSize({ width, height: 812 });
    // The first screen refits its statement after a resize; the page settles to no sideways scroll.
    await expect
      .poll(() => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), { message: `${width} px` })
      .toBe(0);
    expect((await box(capture(page, 'retries').locator('img'))).width, `${width} px`).toBeGreaterThanOrEqual(RETRIES_MIN);
  }
});

test('the run figure shows the full view from 64rem and the crop of its steps below, each loaded', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'the width is set explicitly');
  for (const [width, file] of [
    [375, STEPS_CROP],
    [768, STEPS_CROP],
    [1440, FULL_VIEW],
  ] as const) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/');
    const img = capture(page, 'run').locator('img');
    await img.scrollIntoViewIfNeeded();
    await expect.poll(() => img.evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth > 0), { message: `${width} px` }).toBe(true);
    expect(await img.evaluate((el: HTMLImageElement) => el.currentSrc), `${width} px`).toMatch(file);
    // One alt and one caption for both crops.
    await expect(img).toHaveAttribute('alt', CAPTURES[0].alt);
    await expect(capture(page, 'run').locator('figcaption')).toHaveText(CAPTURES[0].caption);
  }
});

test('from 48rem the captures share one row, tops level: 8 and 4 columns from 64rem, 6 and 6 below', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'side by side from 48rem');
  for (const width of [1440, 1024, 768]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/');
    const [run, retries] = await Promise.all([box(capture(page, 'run')), box(capture(page, 'retries'))]);
    const [runImg, retriesImg] = await Promise.all([box(capture(page, 'run').locator('img')), box(capture(page, 'retries').locator('img'))]);
    expect(Math.abs(runImg.y - retriesImg.y), `${width} px`).toBeLessThanOrEqual(1);
    expect(retries.x, `${width} px`).toBeGreaterThan(run.x + run.width);
    if (width >= 1024) expect(run.width, `${width} px`).toBeGreaterThan(retries.width * 1.5);
    else expect(Math.abs(run.width - retries.width), `${width} px`).toBeLessThanOrEqual(1);
    expect(retriesImg.width, `${width} px`).toBeGreaterThanOrEqual(RETRIES_MIN);
  }
});

test('on a phone the captures stack, the run first, its steps crop at the left edge and never wider than its natural size', async ({ page }, info) => {
  test.skip(info.project.name !== 'phone', 'phone composition');
  await page.goto('/');
  const content = await work(page).evaluate((section) => {
    const s = getComputedStyle(section);
    const r = section.getBoundingClientRect();
    return { left: r.left + parseFloat(s.paddingLeft), width: section.clientWidth - parseFloat(s.paddingLeft) - parseFloat(s.paddingRight) };
  });
  const [run, retries] = await Promise.all([box(capture(page, 'run')), box(capture(page, 'retries'))]);
  expect(retries.y).toBeGreaterThanOrEqual(run.y + run.height);
  for (const b of [run, retries]) {
    expect(Math.abs(b.x - content.left)).toBeLessThanOrEqual(1);
    expect(Math.abs(b.width - content.width)).toBeLessThanOrEqual(1);
  }
  const [runImg, retriesImg] = await Promise.all([box(capture(page, 'run').locator('img')), box(capture(page, 'retries').locator('img'))]);
  expect(Math.abs(runImg.x - content.left)).toBeLessThanOrEqual(1);
  expect(runImg.width).toBeLessThanOrEqual(STEPS_MAX);
  expect(runImg.width).toBeGreaterThanOrEqual(Math.min(STEPS_MAX, content.width) - 1);
  expect(Math.abs(retriesImg.width - content.width)).toBeLessThanOrEqual(1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test('when the page script starts late, every fold is already open and its button says so', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'one viewport is enough');
  // Past the head script's 3 s fallback, which takes the js class away and shows every fold.
  await page.route('**/_astro/*.js', async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 3_500));
    await route.continue();
  });
  await page.goto('/');
  await expect(page.locator('run-stage[data-ready]')).toHaveCount(1, { timeout: 15_000 });
  const e = entry(page, 'retries');
  await expect(e.getByTestId('decision-detail')).toBeVisible();
  await expect(e.getByTestId('decision-toggle')).toHaveAttribute('aria-expanded', 'true');
  // One press closes it, as it says.
  await e.getByTestId('decision-toggle').click();
  await expect(e.getByTestId('decision-detail')).toBeHidden();
  await expect(e.getByTestId('decision-toggle')).toHaveAttribute('aria-expanded', 'false');
  // What the page already showed stays: the earlier runs do not vanish under the visitor.
  await expect(page.locator('#run-history')).toBeVisible();
});

test.describe('with script off', () => {
  test.use({ javaScriptEnabled: false });

  test('the section reads the same, every decision whole and no button drawn', async ({ page }) => {
    await page.goto('/');
    for (const d of decisions) {
      const e = entry(page, d.id);
      await expect(e.getByRole('heading', { level: 3, name: d.title })).toBeVisible();
      await expect(e.getByTestId('decision-result')).toBeVisible();
      await expect(e.getByTestId('decision-toggle')).toBeHidden();
    }
    await expect(entry(page, 'failure-events').locator('pre')).toContainText('X-Signature: sha256=');
  });
});
