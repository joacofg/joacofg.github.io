import { seededRuns } from '../content/seeded-runs';
import type { RunRecord } from '../engine/workflow/view';
import { renderRow, resultInWords, signedFailure, type SignedEvent } from './contact-sheet';
import { createRunsStore } from './runs-store';

/** Rows shown on a phone until the visitor asks for all of them; run-history.css hides the rest. */
const PHONE_ROWS = 3;

/** How much of a new row's frames must be on screen before they expose. */
const SEEN = 0.25;

/** Whether `row` is still on the page and laid out (a phone hides the rows past the newest ones). */
const shown = (row: HTMLElement) => row.isConnected && row.getClientRects().length > 0;

const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/**
 * The run history. Astro renders the seeded rows at build time; this element
 * files each workflow run the first screen reports (`run:filed`) as a new row
 * at the top, keeps the rows in the store's order, and announces the filing.
 */
class RunHistory extends HTMLElement {
  #section!: HTMLElement;
  #list!: HTMLElement;
  #status!: HTMLElement;
  #more: HTMLButtonElement | null = null;
  #store = createRunsStore(seededRuns());
  /** The signed failure event of each filed run, computed when it was filed. */
  #signed = new Map<string, SignedEvent | null>();
  /** Filings wait for their signature in turn, so rows land in the order the runs ended. */
  #filing: Promise<void> = Promise.resolve();
  /** The watch on each new row that has not come into view yet. */
  #watching = new WeakMap<HTMLElement, IntersectionObserver>();

  connectedCallback(): void {
    this.#section = this.closest('section')!;
    this.#list = this.querySelector('[data-sheet]')!;
    this.#status = this.querySelector('[role="status"]')!;
    this.#more = this.querySelector('[data-testid="show-all"]');
    this.#more?.addEventListener('click', () => this.#showAll());
    this.#store.subscribe(() => this.#sync());
    document.addEventListener('run:filed', (e) => this.#file((e as CustomEvent<RunRecord>).detail));
    // Only with script can the rest be asked for, so only with script are they held back.
    this.#section.toggleAttribute('data-collapsed', this.#more !== null);
    this.#renderMore();
    this.dataset.ready = '';
  }

  #file(record: RunRecord): void {
    this.#filing = this.#filing.then(async () => {
      // Without Web Crypto (an insecure origin) the row is still filed, without its signed event.
      this.#signed.set(record.runId, await signedFailure(record).catch(() => null));
      this.#store.file(record);
      this.#status.textContent = `Run ${record.runId} filed: ${resultInWords(record)}.`;
    });
  }

  /**
   * Makes the list match the store: drops rows it no longer holds and inserts
   * new ones where they belong. If that removes or hides (on a phone, past the
   * rows shown) the row that had focus, focus moves to the nearest row still
   * shown instead of dropping to the page.
   */
  #sync(): void {
    const active = document.activeElement;
    const focusedRow = active instanceof HTMLElement && this.#list.contains(active) ? active.closest<HTMLElement>('.sheet-row') : null;
    const focusedAt = focusedRow ? [...this.#list.children].indexOf(focusedRow) : -1;
    const records = this.#store.all();
    const keep = new Set(records.map((r) => r.runId));
    const rows = new Map<string, HTMLElement>();
    for (const row of [...this.#list.children] as HTMLElement[]) {
      const id = row.dataset.runId!;
      if (keep.has(id)) {
        rows.set(id, row);
      } else {
        row.remove();
        this.#signed.delete(id);
        this.#watching.get(row)?.disconnect();
      }
    }
    records.forEach((record, i) => {
      const row = rows.get(record.runId) ?? this.#create(record);
      const at = this.#list.children[i] ?? null;
      if (at !== row) this.#list.insertBefore(row, at);
    });
    this.#renderMore();
    if (focusedRow && !shown(focusedRow)) this.#focusNearest(focusedAt);
  }

  /** Focuses the title of the row nearest to position `at` that is still shown. */
  #focusNearest(at: number): void {
    const rows = [...this.#list.children] as HTMLElement[];
    const nearest = rows
      .map((row, i) => ({ row, distance: Math.abs(i - at) }))
      .filter(({ row }) => shown(row))
      .sort((a, b) => a.distance - b.distance)[0];
    nearest?.row.querySelector<HTMLElement>('summary')?.focus();
  }

  #create(record: RunRecord): HTMLElement {
    const template = document.createElement('template');
    template.innerHTML = renderRow(record, this.#signed.get(record.runId) ?? null);
    const row = template.content.firstElementChild as HTMLElement;
    // A filed row has its own entrance (the frames' wipe) and is never held back by
    // the section's (reveal.ts): it starts entered, before any style is computed for it.
    row.classList.add('is-in');
    this.#exposeWhenSeen(row);
    return row;
  }

  /**
   * A run is filed while the visitor is still on the first screen, so a new
   * row waits unexposed and its frames expose once, when they first come into
   * view. The marker goes when the last frame's wipe ends (or is cut short),
   * so nothing can play it again. With reduced motion the frames are simply
   * visible.
   */
  #exposeWhenSeen(row: HTMLElement): void {
    if (reducedMotion() || !('IntersectionObserver' in window)) return;
    const frames = row.querySelector<HTMLElement>('.sheet-frames')!;
    const last = frames.lastElementChild;
    row.dataset.exposing = 'waiting';
    const watch = new IntersectionObserver(
      (entries) => {
        if (!entries.some((e) => e.isIntersecting)) return;
        watch.disconnect();
        this.#watching.delete(row);
        if (reducedMotion()) delete row.dataset.exposing;
        else row.dataset.exposing = 'playing';
      },
      { threshold: SEEN },
    );
    watch.observe(frames);
    this.#watching.set(row, watch);
    const exposed = (e: AnimationEvent) => {
      if (e.target !== last) return;
      delete row.dataset.exposing;
      row.removeEventListener('animationend', exposed);
      row.removeEventListener('animationcancel', exposed);
    };
    row.addEventListener('animationend', exposed);
    row.addEventListener('animationcancel', exposed);
  }

  #renderMore(): void {
    if (!this.#more) return;
    const n = this.#list.children.length;
    this.#more.hidden = n <= PHONE_ROWS;
    this.#more.textContent = `Show all ${n} runs`;
  }

  /** Shows every row; the button goes, and its focus moves to the first row it revealed. */
  #showAll(): void {
    this.#section.removeAttribute('data-collapsed');
    this.#more?.remove();
    this.#more = null;
    this.#list.children[PHONE_ROWS]?.querySelector<HTMLElement>('summary')?.focus();
  }
}

customElements.define('run-history', RunHistory);
