import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { site } from '../../src/content/site';
import { stack } from '../../src/content/stack';

const about = (page: Page) => page.locator('#about');
const stackSection = (page: Page) => page.locator('#stack');
const footer = (page: Page) => page.getByRole('contentinfo');

/**
 * A run of digits and phone separators holding eight digits or more, or a
 * country code. A run inside a word (a hex signature, an id) is not a number.
 */
function phoneLike(text: string): string[] {
  const runs = text.match(/(?<![A-Za-z0-9])\+?\d[\d ().-]{6,}\d(?![A-Za-z0-9])/g) ?? [];
  return [
    ...runs.filter((run) => run.replace(/\D/g, '').length >= 8),
    ...(text.match(/\+\s?\d{2}\b/g) ?? []),
  ];
}

/** The ladder drawing shown at this width (the page draws one for wide and one for narrow layouts). */
const ladder = (page: Page) => about(page).locator('svg[role="img"]:visible');

/** The rendered size in CSS pixels of each label in the drawing. */
async function labelSizes(svg: Locator): Promise<number[]> {
  return svg.evaluate((el) => {
    const scale = (el as SVGSVGElement).getScreenCTM()!.a;
    return [...el.querySelectorAll('text')].map((t) => parseFloat(getComputedStyle(t).fontSize) * scale);
  });
}

test.describe('about', () => {
  test('three titles in fifteen months, oldest first, with their dates', async ({ page }) => {
    await page.goto('/');
    await expect(about(page).getByRole('heading', { level: 2 })).toHaveText('FIFTEEN MONTHS, THREE TITLES.');
    const titles = about(page).getByTestId('titles').locator('li');
    await expect(titles).toHaveCount(3);
    const expected = [
      ['Support & Integrations Engineer', 'Jun 2025', '2025-06'],
      ['Lead Support & Integrations Engineer', 'Jan 2026', '2026-01'],
      ['Software Engineer', 'Sep 2026', '2026-09'],
    ];
    for (const [i, [title, date, datetime]] of expected.entries()) {
      await expect(titles.nth(i).getByRole('heading', { level: 3 })).toHaveText(title);
      await expect(titles.nth(i).locator('time')).toHaveText(date);
      await expect(titles.nth(i).locator('time')).toHaveAttribute('datetime', datetime);
    }
    await expect(titles.nth(1)).toContainText('team of 10');
    await expect(titles.nth(2)).toContainText('Darwin Workflows');
    await expect(about(page)).toContainText('All at Darwin AI, Buenos Aires.');
  });

  test('education, with the thesis linked to Projects', async ({ page }) => {
    await page.goto('/');
    const education = about(page).getByTestId('education');
    await expect(education).toContainText('B.S. in Computer Engineering');
    await expect(education).toContainText('Universidad de Belgrano, 2022 to 2026');
    await expect(education).toContainText('Electromechanical Technician');
    await expect(education).toContainText('Instituto León XIII, 2016 to 2021');
    await expect(education.getByRole('link', { name: 'Nebula' })).toHaveAttribute('href', '#projects');
  });

  test('the workflow drawn as a relay ladder: two rails, a contact and a coil per step, the retried coil in the accent', async ({
    page,
  }) => {
    await page.goto('/');
    const svg = ladder(page);
    await expect(svg).toHaveCount(1);
    await expect(svg).toHaveAccessibleName(/^A relay ladder drawing of the New lead to WhatsApp workflow/);
    await expect(svg.locator('[data-part="rail"]')).toHaveCount(2);
    const rungs = svg.locator('[data-part="rung"]');
    await expect(rungs).toHaveCount(5);
    for (const [i, name] of ['New lead', 'Look up dealer', 'Create contact', 'Send template', 'Update lead status'].entries()) {
      const rung = rungs.nth(i);
      await expect(rung.locator('[data-part="contact"]')).toHaveCount(1);
      await expect(rung.locator('[data-part="coil"]')).toHaveCount(1);
      await expect(rung.locator('text')).toContainText([String(i + 1)]);
      await expect(rung).toContainText(name);
    }
    // The step the default run retries carries the accent; every other stroke is the paper ink.
    const accent = await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--accent').trim());
    const strokes = await svg.evaluate((el) =>
      [...el.querySelectorAll('[data-part="coil"]')].map((c) => ({
        step: c.closest('[data-part="rung"]')!.getAttribute('data-step'),
        stroke: getComputedStyle(c).stroke,
      })),
    );
    const hex = (rgb: string) =>
      '#' + (rgb.match(/\d+/g) ?? []).slice(0, 3).map((n) => Number(n).toString(16).padStart(2, '0')).join('');
    expect(strokes.filter((s) => hex(s.stroke) === accent).map((s) => s.step)).toEqual(['send-template']);
    await expect(about(page)).toContainText(
      'A relay ladder was the first automation I learned to read. This one is the workflow at the top of the page, a rung per step; the bronze coil is Send template, the step the first run retries.',
    );
  });

  test('every label in the drawing is real text at 14 px or more, at every width from 320 up', async ({ page }, info) => {
    // The phone project checks its own 375 px; the desktop project walks the widths, including
    // each side of the layout switch (40rem) and of the desktop column (64rem).
    const widths = info.project.name === 'desktop' ? [320, 375, 639, 640, 768, 1023, 1024, 1280, 1440] : [375];
    for (const width of widths) {
      if (info.project.name === 'desktop') await page.setViewportSize({ width, height: 900 });
      await page.goto('/');
      await page.evaluate(() => document.fonts.ready);
      await about(page).scrollIntoViewIfNeeded();
      const sizes = await labelSizes(ladder(page));
      expect(sizes.length, `${width} px`).toBeGreaterThanOrEqual(15);
      expect(Math.min(...sizes), `${width} px`).toBeGreaterThanOrEqual(14);
    }
  });
});

test.describe('stack', () => {
  test('five areas, each with its tools as one running line, no bars, badges or icons', async ({ page }) => {
    await page.goto('/');
    const section = stackSection(page);
    await expect(section.getByRole('heading', { level: 2 })).toHaveText('WHAT I WORK WITH.');
    const areas = section.locator('dt');
    await expect(areas).toHaveText(['Languages', 'Cloud and infrastructure', 'Data', 'Frameworks and testing', 'Tooling']);
    const tools = section.locator('dd');
    await expect(tools).toHaveCount(5);
    for (const [i, area] of stack.entries()) await expect(tools.nth(i)).toHaveText(area.tools.join(', '));
    await expect(tools.nth(4)).toContainText('Claude Code (agentic coding, daily)');
    // Plain text: no child elements, no pictures, no filled or bordered blocks.
    expect(await tools.evaluateAll((dds) => dds.map((dd) => dd.children.length))).toEqual([0, 0, 0, 0, 0]);
    await expect(section.locator('img, svg, progress, meter')).toHaveCount(0);
    // No hairlines or fills on the list, its rows or their two ends: space separates the rows.
    await expect(section.locator('.stack-row')).toHaveCount(5);
    const boxed = await section.locator('.stack-list, .stack-row, dt, dd').evaluateAll((els) =>
      els
        .filter((el) => {
          const s = getComputedStyle(el);
          const borders = [s.borderTopWidth, s.borderRightWidth, s.borderBottomWidth, s.borderLeftWidth];
          return s.backgroundColor !== 'rgba(0, 0, 0, 0)' || borders.some((w) => parseFloat(w) > 0);
        })
        .map((el) => el.className),
    );
    expect(boxed).toEqual([]);
  });
});

test.describe('contact', () => {
  test('the footer is the contact section: email, LinkedIn, GitHub and the CV, and where he works from', async ({ page }) => {
    await page.goto('/');
    await expect(page.locator('#contact')).toHaveCount(1);
    await expect(footer(page)).toHaveAttribute('id', 'contact');
    await expect(footer(page).locator('.site-footer-name')).toHaveText(/Joaquin\s+Gamboa/);
    await expect(footer(page).getByRole('link', { name: site.email })).toHaveAttribute('href', `mailto:${site.email}`);
    await expect(footer(page).getByRole('link', { name: 'LinkedIn', exact: true })).toHaveAttribute('href', site.linkedin);
    await expect(footer(page).getByRole('link', { name: 'GitHub', exact: true })).toHaveAttribute('href', site.github);
    await expect(footer(page).getByRole('link', { name: 'Download CV (PDF)' })).toHaveAttribute('href', site.cvPath);
    await expect(footer(page)).toContainText('Buenos Aires or remote.');
    await expect(footer(page)).not.toContainText(/EU citizen|visa/i);
  });

  test('the nav lands on it', async ({ page }, info) => {
    test.skip(info.project.name !== 'desktop', 'the phone nav has no section links');
    await page.goto('/');
    await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Contact', exact: true }).click();
    await expect(page).toHaveURL(/#contact$/);
    await expect(footer(page)).toBeInViewport();
  });

  test('the CV is a PDF', async ({ request }) => {
    const response = await request.get(site.cvPath);
    expect(response.status()).toBe(200);
    expect(response.headers()['content-type']).toContain('application/pdf');
    expect((await response.body()).subarray(0, 5).toString()).toBe('%PDF-');
  });

  test('no landmark is empty', async ({ page }) => {
    await page.goto('/');
    const empty = await page.evaluate(() =>
      [...document.querySelectorAll('main, nav, footer, header, aside, section[aria-label], section[aria-labelledby]')]
        .filter((el) => !(el as HTMLElement).innerText?.trim() && !el.querySelector('img, svg, canvas'))
        .map((el) => el.outerHTML.slice(0, 80)),
    );
    expect(empty).toEqual([]);
  });
});

test.describe('metadata', () => {
  test('title, description, canonical, Open Graph and favicon', async ({ page, request }) => {
    await page.goto('/');
    await expect(page).toHaveTitle('Joaquin Gamboa, Software Engineer');
    const description = await page.locator('meta[name="description"]').getAttribute('content');
    expect(description).toMatch(/^I /);
    expect(description!.length).toBeLessThan(160);
    expect(description).not.toMatch(/\d/);
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute('href', 'https://joacofg.github.io/');
    await expect(page.locator('meta[property="og:url"]')).toHaveAttribute('content', 'https://joacofg.github.io/');
    await expect(page.locator('meta[property="og:title"]')).toHaveAttribute('content', 'Joaquin Gamboa, Software Engineer');
    await expect(page.locator('meta[property="og:image"]')).toHaveAttribute('content', 'https://joacofg.github.io/og.png');
    await expect(page.locator('meta[property="og:image:width"]')).toHaveAttribute('content', '1200');
    await expect(page.locator('meta[property="og:image:height"]')).toHaveAttribute('content', '630');
    await expect(page.locator('link[rel="icon"]')).toHaveAttribute('href', '/favicon.svg');

    const og = await request.get('/og.png');
    expect(og.status()).toBe(200);
    expect(og.headers()['content-type']).toContain('image/png');
    const png = await og.body();
    expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([1200, 630]);
    const icon = await request.get('/favicon.svg');
    expect(icon.status()).toBe(200);
    expect(icon.headers()['content-type']).toContain('image/svg+xml');
    expect(await icon.text()).not.toContain('<text');
  });

  test('one Person block of structured data, without a telephone', async ({ page }) => {
    await page.goto('/');
    const blocks = await page.locator('script[type="application/ld+json"]').allTextContents();
    expect(blocks).toHaveLength(1);
    const person = JSON.parse(blocks[0]);
    expect(person['@context']).toBe('https://schema.org');
    expect(person['@type']).toBe('Person');
    expect(person.name).toBe('Joaquin Gamboa');
    expect(person.jobTitle).toBe('Software Engineer');
    expect(person.url).toBe('https://joacofg.github.io/');
    expect(person.email).toBe(site.email);
    expect(person.sameAs).toEqual([site.github, site.linkedin]);
    expect(person.address).toMatchObject({ addressLocality: 'Buenos Aires', addressCountry: 'AR' });
    expect(person.alumniOf).toMatchObject({ name: 'Universidad de Belgrano' });
    expect(person.worksFor).toMatchObject({ name: 'Darwin AI' });
    expect(JSON.stringify(person).toLowerCase()).not.toContain('telephone');
  });

  test('no phone number in the page text or the structured data', async ({ page }) => {
    await page.goto('/');
    const text = await page.locator('body').innerText();
    const jsonLd = (await page.locator('script[type="application/ld+json"]').allTextContents()).join('\n');
    expect(phoneLike(text)).toEqual([]);
    expect(phoneLike(jsonLd)).toEqual([]);
    expect(await page.locator('a[href^="tel:"]').count()).toBe(0);
  });
});

test('a full-page accessibility scan has no serious or critical violations', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'scanned once, on desktop');
  // The finished page: with reduced motion no part waits dimmed below the fold, so every text is measured as read.
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/');
  await expect(page.locator('run-stage[data-ready]')).toHaveCount(1);
  const results = await new AxeBuilder({ page }).analyze();
  const blocking = results.violations
    .filter((v) => v.impact === 'serious' || v.impact === 'critical')
    .map((v) => ({ id: v.id, impact: v.impact, nodes: v.nodes.map((n) => n.target.join(' ')) }));
  expect(blocking).toEqual([]);
});

test('axe finds nothing at any impact, at rest and with every fold open after a run, on desktop and phone', async ({ page }) => {
  test.setTimeout(90_000);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/');
  await expect(page.locator('run-stage[data-ready]')).toHaveCount(1);
  const scan = async (when: string) => {
    const results = await new AxeBuilder({ page }).analyze();
    const found = results.violations.map((v) => ({ id: v.id, impact: v.impact, nodes: v.nodes.map((n) => n.target.join(' ')) }));
    expect(found, when).toEqual([]);
  };
  await scan('at rest');
  // Press Run on a run with no failure; once it is filed, open every fold on the page.
  await page.getByTestId('run-button').click();
  await page.getByTestId('scenario-switch').locator('label').filter({ hasText: /^none$/ }).click();
  await page.getByTestId('run-button').click();
  await expect(page.locator('#run-history [data-run-id]').first()).toBeVisible({ timeout: 30_000 });
  // The field back on the name, past its 180 ms colour change, so every colour is read as it rests.
  await expect(page.locator('#top')).toHaveAttribute('data-state', 'idle', { timeout: 10_000 });
  await page.waitForTimeout(400);
  await page.getByTestId('earlier-runs').click();
  for (const toggle of await page.locator('#work [data-testid="decision-toggle"]').all()) await toggle.click();
  await page.getByTestId('projects-method-toggle').click();
  await scan('after a run, every fold open');
});

test.describe('on a phone', () => {
  test.skip(({ isMobile }) => !isMobile, 'phone composition');

  test('about: titles stacked, the drawing at full width', async ({ page }) => {
    await page.goto('/');
    const boxes = await about(page).getByTestId('titles').locator('li').evaluateAll((lis) =>
      lis.map((li) => li.getBoundingClientRect().toJSON() as DOMRect),
    );
    for (let i = 1; i < boxes.length; i++) expect(boxes[i].top).toBeGreaterThanOrEqual(boxes[i - 1].bottom);
    const content = await about(page).evaluate((el) => {
      const s = getComputedStyle(el);
      return el.clientWidth - parseFloat(s.paddingLeft) - parseFloat(s.paddingRight);
    });
    const svg = (await ladder(page).boundingBox())!;
    expect(svg.width).toBeGreaterThanOrEqual(content - 1);
  });

  test('stack: each area above its tools', async ({ page }) => {
    await page.goto('/');
    const rows = await stackSection(page).locator('dt').evaluateAll((dts) =>
      dts.map((dt) => [dt.getBoundingClientRect().bottom, dt.nextElementSibling!.getBoundingClientRect().top]),
    );
    for (const [dtBottom, ddTop] of rows) expect(ddTop).toBeGreaterThanOrEqual(dtBottom - 1);
  });

  test('contact: the name on two lines, links stacked, every target at least 44 px', async ({ page }) => {
    await page.goto('/');
    const name = footer(page).locator('.site-footer-name');
    // The lines the name's words are set on, from the boxes of its text.
    const lines = await name.evaluate((el) => {
      const tops = new Set<number>();
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const range = document.createRange();
        range.selectNodeContents(node);
        for (const r of range.getClientRects()) if (r.width > 0) tops.add(Math.round(r.top));
      }
      return tops.size;
    });
    expect(lines).toBe(2);
    const { width, scroll } = await name.evaluate((el) => ({ width: el.clientWidth, scroll: el.scrollWidth }));
    expect(scroll).toBeLessThanOrEqual(width);

    const links = footer(page).getByTestId('contact-links').locator('a');
    await expect(links).toHaveCount(4);
    const tops = await links.evaluateAll((as) => as.map((a) => a.getBoundingClientRect().top));
    for (let i = 1; i < tops.length; i++) expect(tops[i]).toBeGreaterThan(tops[i - 1]);

    const targets = footer(page).locator('a');
    for (let i = 0; i < (await targets.count()); i++) {
      const box = (await targets.nth(i).boundingBox())!;
      const label = await targets.nth(i).innerText();
      expect(box.height, label).toBeGreaterThanOrEqual(44);
      expect(box.width, label).toBeGreaterThanOrEqual(44);
    }
    for (const name of ['Work', 'Projects', 'About']) await expect(footer(page).getByRole('link', { name, exact: true })).toBeVisible();
  });
});
