/**
 * Section parts enter once, when they first come into view: each part marked
 * `data-reveal`, and each child of a `data-reveal-items` list, row by row.
 * Parts that enter together are staggered in reading order.
 *
 * The hidden-before-entry state is CSS (src/styles/reveal.css) and applies
 * only under the `js` class, which an inline script in the page's head sets
 * before the first paint, and only without reduced motion. That script takes
 * the class away again if `startReveal` never runs, so nothing stays hidden
 * when script fails. `startReveal` marks the root `data-reveal-ready`, and
 * each part `is-in` when it enters.
 */

/** Between two parts that enter together. */
export const STAGGER_MS = 70;
/** The most steps in one sequence: later parts enter with the last step. */
export const MAX_STEPS = 4;
/** How far above the bottom of the viewport a part's top must be before it enters. */
const ENTRY_MARGIN = '0px 0px -10% 0px';

/** The delay of the part at `index` among the parts entering together, in ms. */
export function staggerDelay(index: number): number {
  return Math.min(Math.max(index, 0), MAX_STEPS - 1) * STAGGER_MS;
}

const inReadingOrder = (a: Element, b: Element) => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1);

function enter(parts: Element[]): void {
  parts.sort(inReadingOrder).forEach((part, i) => {
    (part as HTMLElement).style.setProperty('--reveal-delay', `${staggerDelay(i)}ms`);
    part.classList.add('is-in');
  });
}

/** Watches every part on the page; the page calls it once. */
export function startReveal(root: HTMLElement = document.documentElement): void {
  root.setAttribute('data-reveal-ready', '');
  const lists = [...document.querySelectorAll('[data-reveal-items]')];
  const parts = [...document.querySelectorAll('[data-reveal]'), ...lists.flatMap((list) => [...list.children])];

  // A row added later (a run filed into the run history) has its own entrance: it is never held back.
  const added = new MutationObserver((records) => {
    for (const r of records) for (const node of r.addedNodes) if (node instanceof Element) node.classList.add('is-in');
  });
  for (const list of lists) added.observe(list, { childList: true });

  if (!('IntersectionObserver' in window)) {
    enter(parts);
    return;
  }
  const watch = new IntersectionObserver(
    (entries) => {
      const entering = entries.filter((e) => e.isIntersecting).map((e) => e.target);
      for (const part of entering) watch.unobserve(part);
      enter(entering);
    },
    { rootMargin: ENTRY_MARGIN },
  );
  for (const part of parts) watch.observe(part);
}
