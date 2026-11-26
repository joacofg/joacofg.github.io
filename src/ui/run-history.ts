import { seededRuns } from '../content/seeded-runs';
import type { RunRecord } from '../engine/workflow/view';
import { renderRow, resultInWords, signedFailure, type SignedEvent } from './contact-sheet';
import { createRunsStore } from './runs-store';

/** How long after the section appears its first filing is announced. */
const ANNOUNCE_AFTER_MS = 150;

/**
 * The run history. Astro renders the earlier runs at build time, each one a
 * line whose button folds its frames away (disclosure.ts). This element waits
 * for the visitor's first run (`run:filed` from the first screen): then the
 * section appears as "Your runs", each run filed at the top with its frames
 * open, the earlier runs folded under one button, and the filing announced.
 */
class RunHistory extends HTMLElement {
  #section!: HTMLElement;
  #mine!: HTMLElement;
  #status!: HTMLElement;
  #store = createRunsStore(seededRuns());
  /** The signed failure event of each filed run, computed when it was filed. */
  #signed = new Map<string, SignedEvent | null>();
  /** Filings wait for their signature in turn, so rows land in the order the runs ended. */
  #filing: Promise<void> = Promise.resolve();

  connectedCallback(): void {
    this.#section = this.closest('section')!;
    this.#mine = this.querySelector('[data-mine]')!;
    this.#status = this.querySelector('[role="status"]')!;
    // The earlier runs fold now that a script can open them.
    for (const line of this.querySelectorAll('.run-line:not([aria-expanded])')) line.setAttribute('aria-expanded', 'false');
    this.#store.subscribe(() => this.#sync());
    document.addEventListener('run:filed', (e) => this.#file((e as CustomEvent<RunRecord>).detail));
    this.dataset.ready = '';
  }

  #file(record: RunRecord): void {
    this.#filing = this.#filing.then(async () => {
      // Without Web Crypto (an insecure origin) the row is still filed, without its signed event.
      this.#signed.set(record.runId, await signedFailure(record).catch(() => null));
      this.#store.file(record);
      const first = this.#section.hasAttribute('data-empty');
      if (first) {
        this.querySelector('[data-title]')!.textContent = 'Your runs';
        this.#section.removeAttribute('data-empty');
      }
      // The status sits in the section: on the first filing it has just come onto the page, and a screen
      // reader hears a change only in a region it already knows. Say it a moment later.
      const say = () => (this.#status.textContent = `Run ${record.runId} filed: ${resultInWords(record)}.`);
      if (first) window.setTimeout(say, ANNOUNCE_AFTER_MS);
      else say();
    });
  }

  /**
   * Makes the visitor's list match the store: drops rows it no longer holds
   * (the oldest, past the store's limit) and inserts new ones at the top. If a
   * dropped row had focus, focus moves to the newest row instead of dropping
   * to the page.
   */
  #sync(): void {
    const records = this.#store.mine();
    const keep = new Set(records.map((r) => r.runId));
    const rows = new Map<string, HTMLElement>();
    let lostFocus = false;
    for (const row of [...this.#mine.children] as HTMLElement[]) {
      const id = row.dataset.runId!;
      if (keep.has(id)) {
        rows.set(id, row);
        continue;
      }
      lostFocus ||= row.contains(document.activeElement);
      row.remove();
      this.#signed.delete(id);
    }
    records.forEach((record, i) => {
      const row = rows.get(record.runId) ?? this.#create(record);
      const at = this.#mine.children[i] ?? null;
      if (at !== row) this.#mine.insertBefore(row, at);
    });
    if (lostFocus) this.#mine.querySelector<HTMLElement>('.run-line')?.focus();
  }

  #create(record: RunRecord): HTMLElement {
    const template = document.createElement('template');
    template.innerHTML = renderRow(record, this.#signed.get(record.runId) ?? null, { open: true });
    return template.content.firstElementChild as HTMLElement;
  }
}

customElements.define('run-history', RunHistory);
