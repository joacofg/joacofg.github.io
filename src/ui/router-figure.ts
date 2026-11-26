import { loadRouterData } from '../data/router';
import type { RouterData, Tier } from '../engine/router/cascade';
import { nextStop, planReplay, type ReplayPlan } from '../engine/router/replay';
import { routeAll, type RouterRunView } from '../engine/router/view';
import { drawFrame, type Frame, type Inks } from './router-draw';
import { MAX_PITCH, ORDER, buildGeometry, placeRide, type Box, type Geometry, type Point } from './router-geometry';

export type RouterPhase = 'idle' | 'routing' | 'done';

/** What the figure tells the page: a replay began, a final distribution is showing, dots landed. */
export type RouterEvents = {
  'router:routing': { view: RouterRunView };
  /** `cause` is 'run' when the dots finished travelling, 'target' when a new target replaced the run. */
  'router:result': { view: RouterRunView; cause: 'run' | 'target' };
  'router:progress': { landed: number; total: number };
};

const count = new Intl.NumberFormat('en-US');
/** The most replay time one frame may advance, in ms: after a gap with no frames (a hidden tab) the replay goes on, it does not jump. */
const MAX_FRAME_MS = 50;
const threshold = (tau: number) => (Number.isFinite(tau) ? tau.toFixed(2) : 'none');

/**
 * Nebula's cascade as a figure: an entry point, a local gate and an economy
 * gate with their thresholds, and three lanes. A replay sends the 1,250
 * evaluation prompts down it as dots, in row order and in batches; each dot
 * ends in its lane, hollow if that tier's answer was not good enough.
 *
 * Lines and dots are drawn on one canvas (`router-draw.ts`); every name,
 * threshold, count and figure is DOM text laid out by CSS. The figure reads
 * that layout only when it changes (a resize, a new run's lanes) and keeps the
 * geometry (`router-geometry.ts`), so a frame never forces layout. The figure
 * only reports what happens (`RouterEvents`); the page decides what to say.
 */
export class RouterFigure extends HTMLElement {
  #data: RouterData | null = null;
  #loading: Promise<void> | null = null;
  #target = 0.95;
  #view: RouterRunView | null = null;
  #plan: ReplayPlan | null = null;
  #phase: RouterPhase = 'idle';
  /** Replay time, in milliseconds at 1x. */
  #t = 0;
  #paused = false;
  #speed = 1;
  #frame = 0;
  #last = 0;
  /** What the numbers last showed, so they are written only when it changes. */
  #shown = '';
  /** Resolves the promise `play` returned, with the view the run ended on. */
  #settle: ((view: RouterRunView) => void) | null = null;
  #geo: Geometry | null = null;
  #inks: Inks = { tones: { local: '', economy: '', frontier: '' }, ink: '', dim: '' };
  /** The riding label's size for each sample prompt of the run, measured with the layout. */
  #rideSizes = new Map<string, { w: number; h: number }>();
  /** Where the riding label sat last frame, so it keeps its side while that side stays clear. */
  #rideSide = 0;
  #parts!: {
    body: HTMLElement;
    canvas: HTMLCanvasElement;
    entry: HTMLElement;
    gates: Record<'local' | 'economy', HTMLElement>;
    thresholds: Record<'local' | 'economy', HTMLElement>;
    bins: Record<Tier, HTMLElement>;
    counts: Record<Tier, HTMLElement>;
    saving: HTMLElement;
    quality: HTMLElement;
    marks: HTMLElement;
    numbers: HTMLElement[];
    block: HTMLElement;
    labels: HTMLElement[];
    error: HTMLElement;
    ride: HTMLElement;
    summary: HTMLElement;
  };
  readonly #reduced = matchMedia('(prefers-reduced-motion: reduce)');
  readonly #wide = matchMedia('(min-width: 64rem)');
  #observer: ResizeObserver | null = null;

  connectedCallback(): void {
    const one = <T extends HTMLElement>(selector: string) => this.querySelector<T>(selector)!;
    const byTier = (selector: (t: Tier) => string) =>
      Object.fromEntries(ORDER.map((t) => [t, one(selector(t))])) as Record<Tier, HTMLElement>;
    this.#parts = {
      body: one('.router-body'),
      canvas: one('canvas'),
      entry: one('[data-entry]'),
      gates: { local: one('[data-gate="local"]'), economy: one('[data-gate="economy"]') },
      thresholds: { local: one('[data-threshold="local"]'), economy: one('[data-threshold="economy"]') },
      bins: byTier((t) => `[data-tier="${t}"] [data-bin]`),
      counts: byTier((t) => `[data-tier="${t}"] [data-count]`),
      saving: one('[data-testid="router-saving"]'),
      quality: one('[data-testid="router-quality"]'),
      marks: one('[data-counts]'),
      numbers: [...this.querySelectorAll<HTMLElement>('[data-number]')],
      block: one('.router-numbers'),
      labels: [...this.querySelectorAll<HTMLElement>('.router-lane-label')],
      error: one('[data-testid="router-error"]'),
      ride: one('[data-ride]'),
      summary: one('[data-summary]'),
    };
    this.#observer = new ResizeObserver(this.#relayout);
    this.#observer.observe(this.#parts.body);
    this.#wide.addEventListener('change', this.#relayout);
    this.#layout();
    // The riding label's sizes are measured in the text face: read them again once it has arrived,
    // even when the swap leaves the body's size (and so the resize observer) unchanged.
    void document.fonts.ready.then(() => {
      if (this.isConnected) this.#layout();
    });
  }

  disconnectedCallback(): void {
    this.#observer?.disconnect();
    this.#wide.removeEventListener('change', this.#relayout);
    this.#stop();
  }

  /** Reads the layout again: on a resize and on a change of layout width (one handler, so it can be removed). */
  readonly #relayout = () => this.#layout();

  /** The corpus size, written in at build time, so the count reads right before the data arrives. */
  get #total(): number {
    return Number(this.dataset.total) || 0;
  }

  get phase(): RouterPhase {
    return this.#phase;
  }

  get paused(): boolean {
    return this.#phase === 'routing' && this.#paused;
  }

  get loaded(): boolean {
    return this.#data !== null;
  }

  /** The run on screen, or the distribution the current target would give once the data is in. */
  get view(): RouterRunView | null {
    return this.#view;
  }

  /** The sentence the figure shows when its data cannot load. */
  get errorText(): string {
    return this.#parts.error.textContent?.trim().replace(/\s+/g, ' ') ?? '';
  }

  /** Fetches the replay data once; later calls share the first load. On failure the figure shows the measured result in words. */
  load(): Promise<void> {
    this.#loading ??= loadRouterData().then(
      (data) => {
        this.#data = data;
        this.#route(this.#target);
        this.#layout();
      },
      (error: unknown) => {
        this.#parts.error.hidden = false;
        for (const p of this.#parts.numbers) p.hidden = true;
        throw error;
      },
    );
    return this.#loading;
  }

  /** Replays the corpus at `target` from the beginning; resolves with the view the run ends on. */
  async play(target: number): Promise<RouterRunView> {
    await this.load();
    return this.#begin(target, { paused: false });
  }

  /**
   * Chooses the operating point for `target`. While dots travel, or once a
   * run has finished, the figure shows the final distribution for the new
   * target at once.
   */
  setTarget(target: number): void {
    this.#target = target;
    if (!this.#data) return;
    this.#route(target);
    this.#layout();
    if (this.#phase !== 'idle') this.#complete('target');
  }

  setSpeed(speed: number): void {
    this.#speed = speed;
  }

  pause(): void {
    if (this.#phase !== 'routing' || this.#paused) return;
    this.#paused = true;
    this.#stop();
  }

  resume(): void {
    if (this.#phase !== 'routing' || !this.#paused) return;
    this.#paused = false;
    this.#loop();
  }

  /** Lands the next batch and holds there; with no run in progress, starts one held on its first batch. */
  step(): void {
    if (!this.#data) return;
    if (this.#phase !== 'routing') this.#begin(this.#target, { paused: true });
    else this.pause();
    if (this.#phase !== 'routing') return;
    this.#t = nextStop(this.#plan!, this.#t);
    this.#draw();
    if (this.#t >= this.#plan!.endMs) this.#complete('run');
  }

  /** Stops the run where it is and shows its final distribution. */
  finish(): void {
    if (this.#phase === 'routing') this.#complete('run');
  }

  /** Back to the idle figure: no dots, nothing counted. */
  reset(): void {
    this.#stop();
    this.#release();
    this.#phase = 'idle';
    this.#paused = false;
    this.#t = 0;
    this.#draw();
  }

  #begin(target: number, { paused }: { paused: boolean }): Promise<RouterRunView> {
    this.#stop();
    this.#release();
    if (target !== this.#target || !this.#view) {
      this.#target = target;
      this.#route(target);
      this.#layout();
    }
    const done = new Promise<RouterRunView>((resolve) => (this.#settle = resolve));
    this.#t = 0;
    this.#paused = paused;
    this.#phase = 'routing';
    if (this.#reduced.matches) {
      // No travel: the final distribution, at once.
      this.#complete('run');
      return done;
    }
    this.#emit('router:routing', { view: this.#view! });
    this.#draw();
    if (!paused) this.#loop();
    return done;
  }

  #route(target: number): void {
    this.#view = routeAll(this.#data!, target);
    this.#plan = planReplay(this.#view.dots);
    this.#parts.thresholds.local.textContent = threshold(this.#view.point.tau_local);
    this.#parts.thresholds.economy.textContent = threshold(this.#view.point.tau_economy);
  }

  #complete(cause: 'run' | 'target'): void {
    this.#stop();
    this.#phase = 'done';
    this.#paused = false;
    this.#t = this.#plan!.endMs;
    this.#draw();
    const view = this.#view!;
    this.#release();
    this.#emit('router:result', { view, cause });
  }

  /** Settles a pending `play` with the view the figure now shows. */
  #release(): void {
    const settle = this.#settle;
    this.#settle = null;
    if (settle && this.#view) settle(this.#view);
  }

  #loop(): void {
    this.#last = 0;
    const tick = (now: number) => {
      const dt = this.#last === 0 ? 0 : Math.min(now - this.#last, MAX_FRAME_MS);
      this.#last = now;
      this.#t = Math.min(this.#t + dt * this.#speed, this.#plan!.endMs);
      this.#draw();
      if (this.#t >= this.#plan!.endMs) {
        this.#frame = 0;
        this.#complete('run');
        return;
      }
      this.#frame = requestAnimationFrame(tick);
    };
    this.#frame = requestAnimationFrame(tick);
  }

  #stop(): void {
    if (this.#frame) cancelAnimationFrame(this.#frame);
    this.#frame = 0;
  }

  #emit<K extends keyof RouterEvents>(type: K, detail: RouterEvents[K]): void {
    this.dispatchEvent(new CustomEvent(type, { detail, bubbles: true }));
  }

  /**
   * Reads the layout: sizes the canvas for the device pixel ratio, the inks,
   * the geometry from the laid-out text, and the riding label's size for each
   * sample prompt. Runs on resize, on a change of layout width, and when a new
   * run changes how the lanes fill; never per frame.
   */
  #layout(): void {
    const { body, canvas } = this.#parts;
    const frame = body.getBoundingClientRect();
    // Not displayed (the other system is chosen on a narrow screen): keep the drawing until it shows again.
    if (frame.width === 0 || frame.height === 0) return;
    const ratio = window.devicePixelRatio || 1;
    canvas.width = Math.max(1, Math.round(frame.width * ratio));
    canvas.height = Math.max(1, Math.round(frame.height * ratio));
    const style = getComputedStyle(this);
    for (const t of ORDER) this.#inks.tones[t] = style.getPropertyValue(`--tier-${t}`).trim();
    this.#inks.ink = style.getPropertyValue('--ink').trim();
    this.#inks.dim = style.getPropertyValue('--track').trim();

    const box = (el: HTMLElement): Box => {
      const r = el.getBoundingClientRect();
      return { x: r.left - frame.left, y: r.top - frame.top, w: r.width, h: r.height };
    };
    const p = this.#parts;
    this.#geo = buildGeometry(
      {
        width: frame.width,
        height: frame.height,
        entry: box(p.entry),
        gates: { local: box(p.gates.local), economy: box(p.gates.economy) },
        bins: Object.fromEntries(ORDER.map((t) => [t, box(p.bins[t])])) as Record<Tier, Box>,
        text: [p.entry, p.gates.local, p.gates.economy, ...p.labels, p.block].map(box),
        pad: parseFloat(style.paddingTop) || 0,
      },
      this.#view?.dots ?? [],
      { wide: this.#wide.matches, maxPitch: this.dataset.size === 'full' ? MAX_PITCH.full : MAX_PITCH.strip },
    );
    this.#measureRides();
    this.#draw();
  }

  /** Sets each sample prompt in the riding label once, unseen, and keeps its size. */
  #measureRides(): void {
    const ride = this.#parts.ride;
    this.#rideSizes.clear();
    if (!this.#view || !this.#plan) return;
    const { hidden, textContent } = ride;
    const text = ride.dataset.text;
    ride.style.visibility = 'hidden';
    ride.hidden = false;
    for (const i of this.#plan.featured) {
      const prompt = this.#view.dots[i].text;
      if (prompt === undefined) continue;
      ride.textContent = `“${prompt}”`;
      this.#rideSizes.set(prompt, { w: ride.offsetWidth, h: ride.offsetHeight });
    }
    ride.textContent = textContent;
    if (text !== undefined) ride.dataset.text = text;
    ride.hidden = hidden;
    ride.style.visibility = '';
  }

  #draw(): void {
    const geo = this.#geo;
    const { canvas } = this.#parts;
    const ctx = canvas.getContext('2d');
    if (!geo || !ctx) return;
    const ratio = canvas.width / Math.max(1, geo.width);
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    const view = this.#view;
    const plan = this.#plan;
    const showing = view !== null && plan !== null && this.#phase !== 'idle';
    const scene = showing ? { view, plan, phase: this.#phase as 'routing' | 'done', t: this.#t } : null;
    const drawn = drawFrame(ctx, geo, scene, this.#inks);

    this.#renderRide(drawn.rider);
    this.dataset.phase = this.#phase;
    this.dataset.filled = String(drawn.filled);
    this.dataset.hollow = String(drawn.hollow);
    const key = `${this.#phase}|${view?.target}|${drawn.landed}`;
    if (key !== this.#shown) {
      this.#shown = key;
      this.#renderNumbers(showing, drawn);
    }
  }

  #renderRide(rider: { text: string; at: Point } | null): void {
    const ride = this.#parts.ride;
    const size = rider && this.#rideSizes.get(rider.text);
    const place = rider && size ? placeRide(this.#geo!, rider.at, size, this.#rideSide) : null;
    // Nowhere clear this frame: hide rather than cover the figure's text.
    if (!rider || !place) {
      ride.hidden = true;
      return;
    }
    if (ride.dataset.text !== rider.text) {
      ride.dataset.text = rider.text;
      ride.textContent = `“${rider.text}”`;
    }
    ride.hidden = false;
    this.#rideSide = place.side;
    ride.style.transform = `translate(${place.x.toFixed(1)}px, ${place.y.toFixed(1)}px)`;
  }

  #renderNumbers(showing: boolean, n: Frame): void {
    const p = this.#parts;
    const view = this.#view;
    this.dataset.landed = String(n.landed);
    if (!showing || !view || n.landed === 0) {
      for (const t of ORDER) p.counts[t].textContent = '–';
      // Nothing routed yet: no saving and no share to show.
      p.block.dataset.idle = '';
      p.saving.textContent = '';
      p.quality.textContent = '';
      p.marks.textContent = 'Not routed yet.';
      p.summary.textContent = '';
    } else {
      // While dots travel the figures run over what has landed; at the end they are the run's own.
      delete p.block.dataset.idle;
      const done = n.landed === view.dots.length;
      const good = n.filled;
      const bad = n.landed - good;
      const saving = done ? view.saving : 1 - n.cost / n.baseline;
      const quality = done ? view.quality : good / n.landed;
      for (const t of ORDER) p.counts[t].textContent = count.format(n.counts[t]);
      p.saving.textContent = `${Math.round(saving * 100)}%`;
      p.quality.textContent = `${(quality * 100).toFixed(1)}%`;
      p.marks.innerHTML = `<span class="router-mark" data-mark="filled"></span>${count.format(good)} answered well, <span class="router-mark" data-mark="hollow"></span>${count.format(bad)} not`;
      p.summary.textContent = done
        ? `At a ${view.target.toFixed(2)} quality target: local took ${count.format(view.share.local)} prompts, economy ${count.format(view.share.economy)} and frontier ${count.format(view.share.frontier)}; ${Math.round(view.saving * 100)}% cheaper than sending every prompt to gpt-4.1, with ${(view.quality * 100).toFixed(1)}% answered well.`
        : '';
    }
    this.#emit('router:progress', { landed: n.landed, total: view?.dots.length ?? this.#total });
  }
}

customElements.define('router-figure', RouterFigure);

declare global {
  interface HTMLElementTagNameMap {
    'router-figure': RouterFigure;
  }
  interface HTMLElementEventMap {
    'router:routing': CustomEvent<RouterEvents['router:routing']>;
    'router:result': CustomEvent<RouterEvents['router:result']>;
    'router:progress': CustomEvent<RouterEvents['router:progress']>;
  }
}
