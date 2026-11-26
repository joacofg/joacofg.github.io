import { routerResult } from '../engine/router/view';
import type { RouterFigure } from './router-figure';
import './router-figure';
import { reserveWidest } from './reserve-width';

/** The primary button's labels: ready, and while the data loads after a press. */
const RUN_BUTTON = { ready: 'Route the prompts', loading: 'Loading 1,250 prompts…' } as const;
/** How far ahead of the viewport the section starts loading the replay data. */
const NEAR = '600px 0px';

const count = new Intl.NumberFormat('en-US');
const threshold = (tau: number) => (Number.isFinite(tau) ? tau.toFixed(2) : 'none');

/**
 * The Projects section's own controller for its full-size router figure: Run,
 * Pause/Resume, Reset and the quality target, with a live region of its own.
 * It shares nothing with the first screen's stage (statement, field colour,
 * run history), and the two figures never drive each other.
 *
 * The replay data loads with the figure's own dynamic import when the section
 * comes near the viewport, or on the first press, whichever is first.
 */
class ProjectsRouter extends HTMLElement {
  #figure!: RouterFigure;
  #parts!: {
    run: HTMLButtonElement;
    pause: HTMLButtonElement;
    reset: HTMLButtonElement;
    target: HTMLInputElement;
    value: HTMLOutputElement;
    live: HTMLElement;
  };
  #data: 'none' | 'loading' | 'ready' | 'failed' = 'none';
  /** "Route the prompts" was pressed before the data arrived: route as soon as it does, unless Reset drops it. */
  #routeWhenLoaded = false;
  #near: IntersectionObserver | null = null;

  connectedCallback(): void {
    const q = <T extends HTMLElement>(id: string) => this.querySelector<T>(`[data-testid="${id}"]`)!;
    this.#figure = this.querySelector('router-figure')!;
    this.#parts = {
      run: q('projects-run'),
      pause: q('projects-pause'),
      reset: q('projects-reset'),
      target: q('quality-target'),
      value: q('quality-target-value'),
      live: this.querySelector('[aria-live="polite"]')!,
    };
    const p = this.#parts;
    p.run.addEventListener('click', () => this.#route());
    p.pause.addEventListener('click', () => this.#togglePause());
    p.reset.addEventListener('click', () => this.#reset());
    // Visuals follow every step of a drag; the live region speaks once it settles.
    p.target.addEventListener('input', () => this.#setTarget());
    p.target.addEventListener('change', () => this.#announceTarget());

    this.#figure.addEventListener('router:routing', (e) => {
      const { view } = e.detail;
      p.live.textContent = `Routing ${count.format(view.dots.length)} prompts at a ${view.target.toFixed(2)} quality target.`;
      this.#render();
    });
    this.#figure.addEventListener('router:result', (e) => {
      // A new target says its result on `change`, not on every step of the drag.
      if (e.detail.cause === 'run') p.live.textContent = routerResult(e.detail.view);
      this.#render();
    });

    this.#near = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) this.#load();
      },
      { rootMargin: NEAR },
    );
    this.#near.observe(this.closest('section') ?? this);

    const reserve = () => {
      reserveWidest(p.run, Object.values(RUN_BUTTON));
      reserveWidest(p.pause, ['Pause', 'Resume']);
    };
    reserve();
    window.addEventListener('resize', reserve);
    document.fonts.ready.then(reserve);
    this.#render();
    this.dataset.ready = '';
  }

  disconnectedCallback(): void {
    this.#near?.disconnect();
  }

  get #target(): number {
    return Number(this.#parts.target.value);
  }

  /** Starts loading the replay data once; on failure the figure shows the measured result and this section says so. */
  #load(): void {
    if (this.#data !== 'none') return;
    this.#near?.disconnect();
    this.#data = 'loading';
    this.#figure.load().then(
      () => {
        this.#data = 'ready';
        const route = this.#routeWhenLoaded;
        this.#routeWhenLoaded = false;
        this.#render();
        if (route) void this.#figure.play(this.#target);
      },
      () => {
        this.#data = 'failed';
        this.#routeWhenLoaded = false;
        this.#parts.live.textContent = this.#figure.errorText;
        this.#render();
      },
    );
  }

  #route(): void {
    if (this.#data === 'ready') {
      void this.#figure.play(this.#target);
      return;
    }
    if (this.#data === 'failed') return;
    this.#routeWhenLoaded = true;
    this.#load();
    this.#render();
  }

  #togglePause(): void {
    if (this.#figure.paused) this.#figure.resume();
    else this.#figure.pause();
    this.#render();
  }

  #reset(): void {
    this.#routeWhenLoaded = false;
    this.#figure.reset();
    this.#parts.live.textContent = '';
    this.#render();
  }

  #setTarget(): void {
    const target = this.#target;
    this.#parts.value.textContent = target.toFixed(2);
    this.#figure.setTarget(target);
    this.#load();
  }

  #announceTarget(): void {
    // Without the data there is no target to speak of: the live region keeps the error.
    if (this.#data === 'failed') return;
    const target = this.#target.toFixed(2);
    const view = this.#figure.view;
    const live = this.#parts.live;
    if (view && this.#figure.phase !== 'idle') {
      live.textContent = `Quality target ${target}: ${routerResult(view)}`;
    } else if (view) {
      live.textContent = `Quality target ${target}. Local gate at ${threshold(view.point.tau_local)}, economy gate at ${threshold(view.point.tau_economy)}.`;
    } else {
      live.textContent = `Quality target ${target}.`;
    }
  }

  #render(): void {
    const p = this.#parts;
    const waiting = this.#routeWhenLoaded;
    p.run.textContent = waiting ? RUN_BUTTON.loading : RUN_BUTTON.ready;
    const failed = this.#data === 'failed';
    p.run.disabled = waiting || failed;
    // Without the data nothing is left to steer: the target, Pause and Reset go off with Run.
    p.target.disabled = failed;
    p.reset.disabled = failed;
    p.pause.disabled = failed;
    p.pause.textContent = this.#figure.paused ? 'Resume' : 'Pause';
    // Only a replay in progress can be held; otherwise Pause says it has nothing to do, and keeps its place.
    p.pause.setAttribute('aria-disabled', String(this.#figure.phase !== 'routing'));
  }
}

customElements.define('projects-router', ProjectsRouter);
