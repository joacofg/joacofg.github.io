/**
 * Every fold on the page: a button marked `data-disclosure` opens and closes
 * the region its `aria-controls` names. The region carries `data-open` while
 * it is open (disclosure.css hides it otherwise, only with script), and every
 * button outside it that controls it says the same `aria-expanded`. A button
 * inside the region (a decision's Close) only closes it, carries no state, and
 * hands focus to the first button outside instead of dropping it to the page.
 * If the head script took the `js` class away before this ran (the page's
 * script came late), every fold is already showing: each is marked open, so
 * its button says what is on screen, and the class comes back so a fold the
 * visitor closes does close. `data-late` keeps what was shown on the page
 * (the run history's earlier runs, run-history.css).
 *
 * One listener on the document, so rows filed later (the run history) fold
 * the same way with nothing to wire.
 */

/** The buttons that control the region `id`, in page order. */
const controllers = (id: string) => [...document.querySelectorAll<HTMLButtonElement>(`button[data-disclosure][aria-controls="${CSS.escape(id)}"]`)];

/** The buttons that control the region `id` from outside it: the ones that say its state. */
const toggles = (id: string, region: HTMLElement) => controllers(id).filter((b) => !region.contains(b));

/** Opens or closes the region `id` and says so on every button that controls it. */
export function setOpen(id: string, open: boolean): void {
  const region = document.getElementById(id);
  if (!region) return;
  region.toggleAttribute('data-open', open);
  for (const button of toggles(id, region)) button.setAttribute('aria-expanded', String(open));
}

export function startDisclosures(): void {
  const root = document.documentElement;
  if (!root.classList.contains('js')) {
    for (const button of document.querySelectorAll<HTMLButtonElement>('button[data-disclosure][aria-controls]')) setOpen(button.getAttribute('aria-controls')!, true);
    root.setAttribute('data-late', '');
    root.classList.add('js');
  }
  document.addEventListener('click', (e) => {
    const button = (e.target as Element | null)?.closest<HTMLButtonElement>('button[data-disclosure][aria-controls]');
    if (!button) return;
    const id = button.getAttribute('aria-controls')!;
    const region = document.getElementById(id);
    if (!region) return;
    const inside = region.contains(button);
    const open = !inside && button.getAttribute('aria-expanded') !== 'true';
    setOpen(id, open);
    if (inside) {
      const outside = toggles(id, region)[0];
      outside?.focus();
      // The region folds away above the button's old place: bring the toggle back into view.
      outside?.scrollIntoView({ block: 'nearest' });
    }
  });
}
