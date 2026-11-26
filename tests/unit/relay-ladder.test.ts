import { expect, test } from 'vitest';
import { buildWorkflow } from '../../src/engine/workflow/scenario';
import { LADDER_LABEL, RUNGS, relayLadderSvg } from '../../src/ui/relay-ladder';

test('one rung per step of the workflow, in order, each coil tagged by its position', () => {
  const rungs = RUNGS;
  expect(rungs.map((r) => r.name)).toEqual(buildWorkflow('rate_limit').steps.map((s) => s.name));
  expect(rungs.map((r) => r.coil)).toEqual(['CR1', 'CR2', 'CR3', 'CR4', 'CR5']);
});

test('the first rung closes on the incoming lead; every later rung on the coil of the step before it', () => {
  const rungs = RUNGS;
  expect(rungs[0].contact).toBe('Lead in');
  for (let i = 1; i < rungs.length; i++) expect(rungs[i].contact).toBe(rungs[i - 1].coil);
});

test('the retried step is the one the default run retries, and only that one', () => {
  expect(RUNGS.filter((r) => r.retried).map((r) => r.step)).toEqual(['send-template']);
});

for (const layout of ['wide', 'narrow'] as const) {
  test(`the ${layout} drawing: an image with its name, two rails, a contact and a coil per rung`, () => {
    const svg = relayLadderSvg(layout);
    expect(svg).toMatch(/^<svg [^>]*role="img"/);
    expect(svg).toContain(`aria-label="${LADDER_LABEL}"`);
    expect(svg.match(/data-part="rail"/g)).toHaveLength(2);
    expect(svg.match(/data-part="rung"/g)).toHaveLength(5);
    expect(svg.match(/data-part="contact"/g)).toHaveLength(5);
    expect(svg.match(/data-part="coil"/g)).toHaveLength(5);
    expect(svg.match(/data-accent/g)).toHaveLength(1);
    for (const r of RUNGS) expect(svg).toContain(`>${r.name}</text>`);
    // Every label at one size, large enough to keep 14 px in the narrowest column the layout is shown in.
    expect(new Set(svg.match(/font-size="[^"]+"/g))).toEqual(new Set(['font-size="16"']));
  });

  test(`the ${layout} drawing has square caps and no gradient, filter or shadow`, () => {
    const svg = relayLadderSvg(layout);
    expect(svg).toContain('stroke-linecap="square"');
    expect(svg).not.toMatch(/Gradient|filter|shadow|opacity/i);
  });
}

test('the narrow drawing is drawn for a phone column, the wide one for a desktop column', () => {
  const width = (layout: 'wide' | 'narrow') => Number(/viewBox="0 0 (\d+)/.exec(relayLadderSvg(layout))![1]);
  expect(width('narrow')).toBeLessThanOrEqual(340);
  expect(width('wide')).toBeGreaterThan(width('narrow'));
});

test('the name says what the drawing is', () => {
  expect(LADDER_LABEL).toMatch(/^A relay ladder drawing of the New lead to WhatsApp workflow/);
  for (const r of RUNGS) expect(LADDER_LABEL).toContain(r.name);
});
