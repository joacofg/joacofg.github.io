import { playToEnd } from '../engine/workflow/play';
import { LEADS, buildWorkflow } from '../engine/workflow/scenario';
import { escapeHtml } from './html';

/**
 * The About section's picture: the site's own workflow, "New lead to
 * WhatsApp", drawn as a relay ladder. Two rails; one rung per step, numbered
 * by its position; on each rung a normally open contact on the left and a
 * coil on the right. The first rung closes on the incoming lead, every later
 * rung on a contact of the coil before it, so the steps run in order the way
 * a relay sequence does. The coil of the step the default run retries is
 * drawn in the accent.
 */

export type Rung = {
  step: string;
  name: string;
  /** The contact's tag: the input for the first rung, the coil it follows for the others. */
  contact: string;
  /** The coil's tag, by the rung's position. */
  coil: string;
  retried: boolean;
};

const workflow = buildWorkflow('rate_limit');

/**
 * The rungs, from the workflow's steps, computed once. The retried step is
 * read from one played run of the default scenario.
 */
export const RUNGS: readonly Rung[] = (() => {
  const { view } = playToEnd({ runId: 'ladder', scenario: 'rate_limit', lead: LEADS[0] });
  const retried = new Set(view.steps.filter((s) => s.attempts.length > 1).map((s) => s.id));
  return workflow.steps.map((s, i) => ({
    step: s.id,
    name: s.name,
    contact: i === 0 ? 'Lead in' : `CR${i}`,
    coil: `CR${i + 1}`,
    retried: retried.has(s.id),
  }));
})();

const rungs = RUNGS;

/** The drawing's accessible name. */
export const LADDER_LABEL = (() => {
  const later = rungs
    .slice(1)
    .map((r) => `${r.coil} ${r.name}${r.retried ? ', drawn in the accent as the step that retries' : ''}`);
  return (
    `A relay ladder drawing of the ${workflow.name} workflow: two rails and ${rungs.length} rungs, ` +
    `each a normally open contact and a coil. On rung 1, when a lead comes in, coil ${rungs[0].coil}, ${rungs[0].name}, is energised. ` +
    `Each later rung closes on the coil before it: ${later.slice(0, -1).join('; ')}; and ${later.at(-1)}.`
  );
})();

/**
 * Where things sit, in the drawing's own units (CSS pixels when the drawing
 * is shown at its viewBox width). Labels are 16 units, so they render at
 * 14 px or more in the narrowest column each layout is shown in: the narrow
 * one from a 284 px column (a 320 px screen), about 15.1 px; the wide one
 * from a 569 px column (seven columns at 1024 px), about 15.2 px.
 */
type Geometry = {
  width: number;
  /** The rails. */
  left: number;
  right: number;
  /** The rung numbers, left of the left rail. */
  number: number;
  /** The centres of the contacts and the coils. */
  contact: number;
  coil: number;
  /** The first rung and the distance between rungs. */
  top: number;
  pitch: number;
};

const LAYOUTS: Record<'wide' | 'narrow', Geometry> = {
  wide: { width: 600, left: 52, right: 568, number: 26, contact: 168, coil: 440, top: 64, pitch: 80 },
  narrow: { width: 300, left: 26, right: 288, number: 11, contact: 74, coil: 196, top: 64, pitch: 80 },
};

const TEXT = 16;
/** Half the height of a contact plate and of a coil. */
const HALF = 12;
/** Half the gap between a contact's plates. */
const GAP = 7;
/** A coil is two arcs of this radius, set this far from the coil's centre. */
const ARC = 16;
const ARC_SET = 5;
/** How far an arc bulges past its ends: where the wire meets it (to a hundredth). */
const BULGE = Math.round((ARC - Math.sqrt(ARC * ARC - HALF * HALF)) * 100) / 100;

const label = (x: number, y: number, text: string, cls = '') =>
  `<text x="${x}" y="${y}" font-size="${TEXT}" text-anchor="middle"${cls ? ` class="${cls}"` : ''}>${escapeHtml(text)}</text>`;

function rung(g: Geometry, r: Rung, i: number): string {
  const y = g.top + i * g.pitch;
  const c = g.contact;
  const k = g.coil;
  const wire = `M${g.left} ${y}H${c - GAP}M${c + GAP} ${y}H${k - ARC_SET - BULGE}M${k + ARC_SET + BULGE} ${y}H${g.right}`;
  const plates = `M${c - GAP} ${y - HALF}V${y + HALF}M${c + GAP} ${y - HALF}V${y + HALF}`;
  const arcs =
    `M${k - ARC_SET} ${y - HALF}A${ARC} ${ARC} 0 0 0 ${k - ARC_SET} ${y + HALF}` +
    `M${k + ARC_SET} ${y - HALF}A${ARC} ${ARC} 0 0 1 ${k + ARC_SET} ${y + HALF}`;
  return [
    `<g data-part="rung" data-step="${r.step}">`,
    `<text x="${g.number}" y="${y + 6}" font-size="${TEXT}" text-anchor="middle" class="ladder-number">${i + 1}</text>`,
    `<path class="ladder-wire" d="${wire}"/>`,
    `<g data-part="contact"><path d="${plates}"/></g>`,
    `<g data-part="coil"${r.retried ? ' data-accent' : ''}><path d="${arcs}"/></g>`,
    label(c, y - HALF - 8, r.contact, 'ladder-tag'),
    label(k, y - HALF - 8, r.coil, 'ladder-tag'),
    label(k, y + HALF + 20, r.name),
    `</g>`,
  ].join('');
}

/** The drawing as an SVG string, laid out for a wide column or a phone's. */
export function relayLadderSvg(layout: 'wide' | 'narrow'): string {
  const g = LAYOUTS[layout];
  const last = g.top + (rungs.length - 1) * g.pitch;
  const railTop = g.top - 34;
  const railBottom = last + 40;
  const height = railBottom + 8;
  return [
    `<svg class="relay-ladder" data-layout="${layout}" role="img" aria-label="${escapeHtml(LADDER_LABEL)}" `,
    `viewBox="0 0 ${g.width} ${height}" width="${g.width}" height="${height}" `,
    `fill="none" stroke-linecap="square" stroke-linejoin="miter">`,
    label(g.left, railTop - 8, 'L1', 'ladder-tag'),
    label(g.right, railTop - 8, 'L2', 'ladder-tag'),
    `<path data-part="rail" class="ladder-rail" d="M${g.left} ${railTop}V${railBottom}"/>`,
    `<path data-part="rail" class="ladder-rail" d="M${g.right} ${railTop}V${railBottom}"/>`,
    ...rungs.map((r, i) => rung(g, r, i)),
    `</svg>`,
  ].join('');
}
