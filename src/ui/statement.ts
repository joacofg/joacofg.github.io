/** The statement's size bounds from 768px up, in vw. */
const MIN_VW = 9;
const MAX_VW = 14;
/** Below 768px each pair is fitted to the width, up to this, in vw. */
const PHONE_MAX_VW = 26;

/**
 * The giant two-line headline. On load the name rises once (CSS, while the
 * element carries `data-entering`); after that each line that changes rises
 * from behind its own baseline (the `rise` class). Both are skipped under
 * reduced motion.
 *
 * Size: the font size is fitted so the widest line of the current pair fills
 * the width, under a cap (`--statement-cap`); the reserved height is two lines
 * at the cap, so a size change never moves what follows.
 * - Below 768px the cap is the largest size any pair in `pairs` can take at
 *   this width, at most 26vw, so each state is as large as it fits.
 * - From 768px up sizes stay within 9 to 14vw. While the first screen rests,
 *   CSS sets the cap (`--fold-idle`, first-screen.css) and `restCap` reads it,
 *   so the first paint already has it and nothing jumps when the script runs.
 *   Live, the cap also keeps the `floor` (the lowest edge that must stay in
 *   view: the step strip or the router figure, whichever reaches lower) inside
 *   the first viewport, from 64rem.
 */
export class StatementView {
  readonly #el: HTMLElement;
  readonly #lines: HTMLElement[];
  /** The viewport y of the lowest edge that must stay in the first viewport, if any. */
  readonly #floor: (() => number) | null;
  /** The cap CSS sets while the first screen rests, in px; `null` once it is live. */
  readonly #restCap: (() => number | null) | null;
  readonly #pairs: [string, string][];
  readonly #reduced = matchMedia('(prefers-reduced-motion: reduce)');
  readonly #phone = matchMedia('(max-width: 47.99rem)');
  readonly #desktop = matchMedia('(min-width: 64rem)');
  /** The largest size allowed for this viewport, in px; set by `measure()`. */
  #cap: number | null = null;
  /** The viewport width the cap was measured at. */
  #measuredWidth = 0;

  constructor(
    el: HTMLElement,
    opts: { floor?: () => number; restCap?: () => number | null; pairs?: [string, string][] } = {},
  ) {
    this.#el = el;
    this.#lines = [...el.querySelectorAll<HTMLElement>('[data-line]')];
    this.#floor = opts.floor ?? null;
    this.#restCap = opts.restCap ?? null;
    this.#pairs = opts.pairs ?? [];
  }

  /** Shows `lines`; only lines whose text changes are replaced. */
  set(lines: [string, string], { animate = true } = {}): void {
    let changed = false;
    lines.forEach((text, i) => {
      const line = this.#lines[i];
      if (line.textContent === text) return;
      // The load's rise ends with the first change; from here on each change rises on its own.
      delete this.#el.dataset.entering;
      changed = true;
      line.textContent = text;
      line.classList.remove('rise');
      if (animate && !this.#reduced.matches) {
        // Restart the rise from its first frame.
        void line.offsetWidth;
        line.classList.add('rise');
      }
    });
    if (changed) this.fit();
  }

  /**
   * On a resize. Below 768px the cap depends on the width alone, and phones
   * fire resize when the address bar shows or hides: measure only on a new width.
   */
  resized(): void {
    if (this.#phone.matches && window.innerWidth === this.#measuredWidth) return;
    this.measure();
  }

  /** Works out the cap for the current viewport, then fits. Call on connect, font load and resize. */
  measure(): void {
    const el = this.#el;
    const vw = window.innerWidth / 100;
    this.#measuredWidth = window.innerWidth;
    if (this.#phone.matches) {
      // The pair whose widest line is narrowest takes the largest size; reserve for it.
      const narrowest = Math.min(...this.#pairs.map((pair) => this.#widestEm(pair)));
      const best = Number.isFinite(narrowest) ? (this.#contentWidth() * 0.985) / narrowest : Infinity;
      this.#cap = Math.min(PHONE_MAX_VW * vw, best);
      this.#apply(this.#cap);
      return;
    }
    const rest = this.#restCap?.() ?? null;
    if (rest !== null) {
      this.#cap = rest;
      this.#apply(rest);
      return;
    }
    let cap = MAX_VW * vw;
    this.#apply(cap);
    const lowest = this.#floor;
    if (lowest && this.#desktop.matches) {
      // The statement's height is proportional to the cap (its reserved height is (2 x 0.88 + gap) x cap).
      for (let i = 0; i < 3; i++) {
        const over = lowest() + window.scrollY - window.innerHeight;
        if (over <= 0 || cap <= MIN_VW * vw) break;
        const perPx = el.offsetHeight / cap;
        cap = Math.max(MIN_VW * vw, cap - over / perPx - 1);
        this.#apply(cap);
      }
    }
    this.#cap = cap;
  }

  /** Fits the current pair under the cap. */
  fit(): void {
    if (this.#cap === null) {
      this.measure();
      return;
    }
    this.#apply(this.#cap);
  }

  /** Reserves height for `cap` and sets the font size so the widest line fills the width, within the bounds. */
  #apply(cap: number): void {
    const el = this.#el;
    el.style.setProperty('--statement-cap', `${cap.toFixed(2)}px`);
    const width = this.#contentWidth();
    const current = parseFloat(getComputedStyle(el).fontSize);
    el.classList.add('measuring');
    const widest = Math.max(...this.#lines.map((line) => line.offsetWidth));
    el.classList.remove('measuring');
    if (widest <= 0 || width <= 0) return;
    // A hair under the full width, so rounding never wraps a line.
    const ideal = (current * width * 0.985) / widest;
    const floor = this.#phone.matches ? 0 : MIN_VW * (window.innerWidth / 100);
    const size = Math.min(cap, Math.max(floor, ideal));
    el.style.fontSize = `${size.toFixed(2)}px`;
    el.dataset.fitted = 'true';
  }

  #contentWidth(): number {
    const style = getComputedStyle(this.#el);
    return this.#el.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
  }

  /** The width of `pair`'s widest line, in em of the statement's face. */
  #widestEm(pair: [string, string]): number {
    const probe = document.createElement('span');
    const line = getComputedStyle(this.#lines[0]);
    // Fixed, so a wide probe never adds to the page's scroll width while it is measured.
    probe.style.cssText = `position:fixed;top:0;left:0;visibility:hidden;white-space:nowrap;font-size:100px;font-family:${line.fontFamily};font-weight:${line.fontWeight};letter-spacing:-0.005em;text-transform:uppercase;`;
    document.body.append(probe);
    const widths = pair.map((text) => {
      probe.textContent = text;
      return probe.getBoundingClientRect().width / 100;
    });
    probe.remove();
    return Math.max(...widths);
  }
}
