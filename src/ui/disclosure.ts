/**
 * Every fold on the page: a button marked `data-disclosure` opens and closes
 * the region its `aria-controls` names. The region carries `data-open` while
 * it is open (disclosure.css hides it otherwise, only with script), and every
 * button that controls it says the same `aria-expanded`. Closing from inside
 * the region (a decision's Close) hands focus to the first button that
 * controls it, outside, instead of dropping it to the page.
 *
 * One listener on the document, so rows filed later (the run history) fold
 * the same way with nothing to wire.
 */

/** The buttons that control the region `id`, in page order. */
const controllers = (id: string) => [...document.querySelectorAll<HTMLButtonElement>(`button[data-disclosure][aria-controls="${CSS.escape(id)}"]`)];

/** Opens or closes the region `id` and says so on every button that controls it. */
export function setOpen(id: string, open: boolean): void {
  const region = document.getElementById(id);
  if (!region) return;
  region.toggleAttribute('data-open', open);
  for (const button of controllers(id)) button.setAttribute('aria-expanded', String(open));
}

export function startDisclosures(): void {
  document.addEventListener('click', (e) => {
    const button = (e.target as Element | null)?.closest<HTMLButtonElement>('button[data-disclosure][aria-controls]');
    if (!button) return;
    const id = button.getAttribute('aria-controls')!;
    const region = document.getElementById(id);
    if (!region) return;
    const open = button.getAttribute('aria-expanded') !== 'true';
    setOpen(id, open);
    if (!open && region.contains(button)) {
      const outside = controllers(id).find((b) => !region.contains(b));
      outside?.focus();
      // The region folds away above the button's old place: bring the toggle back into view.
      outside?.scrollIntoView({ block: 'nearest' });
    }
  });
}
