import { VirtualClock } from '../engine/clock';
import { Player, type Speed } from '../engine/player';
import { ROUTER_AFTER_LINE, routerResult, routerStatement, type RouterRunView } from '../engine/router/view';
import { startRun } from '../engine/workflow/executor';
import { Outbox, wireOutbox, type OutboxEvent } from '../engine/workflow/outbox';
import { LEADS, buildWorkflow, type ScenarioId } from '../engine/workflow/scenario';
import type { Lead, RunEvent, WorkflowDef } from '../engine/workflow/types';
import {
  ALL_STATEMENTS,
  afterLine,
  formatEngineTime,
  initialView,
  plainError,
  reduce,
  statementFor,
  type Field,
  type RunRecord,
  type RunView,
  type Statement,
} from '../engine/workflow/view';
import { renderLane } from './outbox-lane';
import { reserveWidest } from './reserve-width';
import type { RouterFigure, RouterPhase } from './router-figure';
import './router-figure';
import { renderLog } from './run-log';
import { StatementView } from './statement';
import { renderSteps } from './step-strip';

type Ev = RunEvent | OutboxEvent;
type System = 'workflow' | 'router';

/** How long a failed attempt stays on screen before the next event, at 1x. */
const FAILED_DWELL_MS = 900;
/** Screen time the result holds before the statement returns to the name. Not scaled by speed. */
const REST_AFTER_MS = 2_000;

const RUN_LABEL: Record<System, string> = {
  workflow: 'A small engine running in your browser, modelled on Darwin Workflows.',
  router: "Replaying Nebula's router on its own evaluation data.",
};

/** Everything one run owns. A fresh set per run; the stage holds at most one. */
type RunSet = {
  runId: string;
  lead: Lead;
  scenario: ScenarioId;
  workflow: WorkflowDef;
  player: Player<Ev>;
  outbox: Outbox;
  handle: { cancel(): void };
  /** Its terminal event has been shown. */
  ended: boolean;
  filed: boolean;
};

const setTimer = (ms: number, fn: () => void) => {
  const id = window.setTimeout(fn, ms);
  return () => window.clearTimeout(id);
};

/** A visitor's runs are counted: 0001, 0002, … The seeded runs' ids carry a letter, so the two never meet. */
const runIdFor = (n: number) => String(n).padStart(4, '0');

/** The primary button's labels: the workflow's, the router's, and the router's while its data loads. */
const RUN_BUTTON = { workflow: 'Run the workflow', router: 'Route the prompts', loading: 'Loading 1,250 prompts…' } as const;

/** Pause's labels: while a run plays, and while it is held. */
const PAUSE_BUTTON = { playing: 'Pause', paused: 'Resume' } as const;

const RESTING = ALL_STATEMENTS[0];
const count = new Intl.NumberFormat('en-US');

/**
 * The first screen. It owns the statement, the field colour, the controls
 * and the live region for both systems:
 * - Workflow engine: each run gets its own clock, outbox and player; every
 *   event is reduced into the `RunView` and the stage is rendered from it.
 * - LLM router: `<router-figure>` replays the cascade and reports what it
 *   shows (`router:routing`, `router:result`); the stage turns that into the
 *   statement and the announcements.
 * Starting a run, Reset, or switching system or scenario disposes the current run first.
 */
class RunStage extends HTMLElement {
  #section!: HTMLElement;
  #statement!: StatementView;
  #figure!: RouterFigure;
  #parts!: {
    sub: HTMLElement;
    after: HTMLElement;
    afterLine: HTMLElement;
    historyLink: HTMLElement;
    tryTimeout: HTMLButtonElement;
    strip: HTMLElement;
    log: HTMLElement;
    lane: HTMLElement;
    engineTime: HTMLElement;
    routed: HTMLElement;
    clockLabel: HTMLElement;
    runLabel: HTMLElement;
    run: HTMLButtonElement;
    scenarios: HTMLElement;
    targets: HTMLElement;
    pause: HTMLButtonElement;
    live: HTMLElement;
    region: HTMLElement;
    slot: HTMLElement;
  };
  readonly #desktop = matchMedia('(min-width: 64rem)');
  readonly #wide = matchMedia('(min-width: 48rem)');
  /** How far below the region's top the strip or the router figure reaches, whichever is lower (from 64rem). */
  #floorDepth = 0;
  #system: System = 'workflow';
  #run: RunSet | null = null;
  #view: RunView = initialView(buildWorkflow('rate_limit'));
  #workflow: WorkflowDef = buildWorkflow('rate_limit');
  /** The statement shows the name: before any run, after Reset, and 2 s after a run's result. */
  #rested = true;
  /** The scenario whose after-line is showing, once a run has come back to the name. */
  #after: ScenarioId | null = null;
  #restTimer: number | null = null;
  #count = 0;
  #speed: Speed = 1;
  #events = 0;
  /** The router: its data, what the figure shows, and whether its after-line is up. */
  #data: 'none' | 'loading' | 'ready' | 'failed' = 'none';
  #routerPhase: RouterPhase = 'idle';
  #routerView: RouterRunView | null = null;
  #routerAfter = false;
  /** "Route the prompts" was pressed before the data arrived: route as soon as it does. */
  #routeWhenLoaded = false;
  #target = 0.95;

  connectedCallback(): void {
    const q = <T extends HTMLElement>(id: string) => this.querySelector<T>(`[data-testid="${id}"]`)!;
    this.#section = this.closest('section')!;
    this.#figure = this.querySelector('router-figure')!;
    this.#parts = {
      sub: this.querySelector('[data-sub]')!,
      after: this.querySelector('[data-after]')!,
      afterLine: q('after-line'),
      historyLink: q('run-history-link'),
      tryTimeout: q('try-timeout'),
      strip: q('step-strip'),
      log: q('run-log'),
      lane: q('outbox-lane').querySelector('[data-lane]')!,
      engineTime: q('engine-time'),
      routed: q('routed-count'),
      clockLabel: this.querySelector('[data-clock-label]')!,
      runLabel: this.querySelector('[data-run-label]')!,
      run: q('run-button'),
      scenarios: q('scenario-switch'),
      targets: q('quality-target'),
      pause: q('pause'),
      live: this.querySelector('[aria-live="polite"]')!,
      region: this.querySelector('.system-region')!,
      slot: this.querySelector('.switch-slot')!,
    };
    // From 64rem the step strip and the router figure must both lie inside the first viewport, whichever is shown.
    const floor = () => this.#parts.region.getBoundingClientRect().top + this.#floorDepth;
    // At rest CSS sizes the statement (the h1 carries the same size); the script reads it rather than work it out.
    const headline = q('statement').parentElement!;
    const restCap = () => (this.#resting() && this.#wide.matches ? parseFloat(getComputedStyle(headline).fontSize) : null);
    this.#statement = new StatementView(q('statement'), { floor, restCap, pairs: ALL_STATEMENTS });
    this.#reserveRoom();
    // Measure now, before the fonts arrive: the reserved height barely depends on the face, so nothing jumps when they do.
    this.#statement.measure();

    const run = this.#parts.run;
    run.addEventListener('click', () => {
      this.#goLive();
      if (this.#system === 'router') this.#route();
      else this.#start(this.#selectedScenario());
    });
    this.#parts.pause.addEventListener('click', () => this.#togglePause());
    q('step').addEventListener('click', () => this.#step());
    q('reset').addEventListener('click', () => this.#reset());
    this.#parts.tryTimeout.addEventListener('click', () => {
      this.querySelector<HTMLInputElement>('input[name="scenario"][value="write_timeout"]')!.checked = true;
      this.#start('write_timeout');
      // The button hides once the run starts; hand its focus to Run instead of dropping it to the page.
      run.focus();
    });
    q('speed').addEventListener('change', (e) => {
      this.#speed = Number((e.target as HTMLInputElement).value) as Speed;
      this.#run?.player.setSpeed(this.#speed);
      this.#figure.setSpeed(this.#speed);
    });
    // A new scenario cancels the run on screen, playing, held or finished, and leaves the workflow idle on the
    // scenario chosen; nothing starts until Run or Step.
    this.#parts.scenarios.addEventListener('change', () => this.#reset());
    q('system-switch').addEventListener('change', (e) => this.#setSystem((e.target as HTMLInputElement).value as System));
    this.#parts.targets.addEventListener('change', (e) => this.#setTarget(Number((e.target as HTMLInputElement).value)));
    this.#listenToFigure();

    this.#reserveWidths();
    window.addEventListener('resize', () => {
      this.#reserveWidths();
      this.#reserveRoom();
      this.#statement.resized();
    });
    document.fonts.ready.then(() => {
      this.#reserveWidths();
      this.#reserveRoom();
      this.#statement.measure();
    });

    // Test hook: ?statement=<i> shows ALL_STATEMENTS[i] without running anything, for the fit tests.
    // Inert in a visitor's browser: it answers only when the browser is driven by automation.
    const params = navigator.webdriver ? new URLSearchParams(location.search) : null;
    // Test hook: ?stage=live opens the demo as Run does, without running anything.
    if (params?.get('stage') === 'live') this.#goLive();
    const pick = params?.get('statement') ?? null;
    const pair = pick === null ? undefined : ALL_STATEMENTS[Number(pick)];
    if (pair) {
      // A pair shown this way only measures fit; keep the field idle.
      this.#statement.set(pair, { animate: false });
      this.dataset.ready = '';
      return;
    }
    this.#render();
    this.dataset.ready = '';
  }

  #resting(): boolean {
    return this.#section.dataset.stage !== 'live';
  }

  /**
   * The first press of Run opens the demo around it: the switches, the transport, the status and the
   * system region appear, and the statement is fitted above the strip. It stays open for the visit.
   */
  #goLive(): void {
    if (!this.#resting()) return;
    this.#section.dataset.stage = 'live';
    // At rest Pause was not on the page, so its width could not be held: hold it now.
    this.#reserveWidths();
    this.#reserveRoom();
    this.#statement.measure();
  }

  #selectedScenario(): ScenarioId {
    return (this.querySelector<HTMLInputElement>('input[name="scenario"]:checked')?.value ?? 'rate_limit') as ScenarioId;
  }

  // --- Systems ---------------------------------------------------------------

  /**
   * Switching system resets the workflow and stops the router's dots where
   * they end. Choosing the router shows its idle figure and starts loading its
   * data; nothing runs until the visitor presses "Route the prompts".
   */
  #setSystem(system: System): void {
    if (system === this.#system) return;
    // The figure reports only while the router is the system on screen.
    this.#system = system;
    this.#clearRest();
    this.#resetWorkflow();
    // Leaving the router freezes its dots on their final distribution; entering it starts from the idle figure.
    if (system === 'router') this.#figure.reset();
    else this.#figure.finish();
    this.#routerPhase = 'idle';
    this.#routerView = null;
    this.#routerAfter = false;
    this.#routeWhenLoaded = false;
    // Coming back to a router whose data failed to load: say so again.
    this.#parts.live.textContent = system === 'router' && this.#data === 'failed' ? this.#figure.errorText : '';
    this.#render();
    if (system === 'router') this.#load();
  }

  // --- Router ----------------------------------------------------------------

  #listenToFigure(): void {
    const mine = () => this.#system === 'router';
    this.#figure.addEventListener('router:routing', (e) => {
      if (!mine()) return;
      const { view } = e.detail;
      this.#clearRest();
      this.#routerPhase = 'routing';
      this.#routerView = view;
      this.#routerAfter = false;
      this.#parts.live.textContent = `Routing ${count.format(view.dots.length)} prompts at a ${view.target.toFixed(2)} quality target.`;
      this.#render();
    });
    this.#figure.addEventListener('router:result', (e) => {
      if (!mine()) return;
      const { view, cause } = e.detail;
      this.#clearRest();
      this.#routerPhase = 'done';
      this.#routerView = view;
      this.#routerAfter = false;
      this.#parts.live.textContent = cause === 'target' ? `Quality target ${view.target.toFixed(2)}: ${routerResult(view)}` : routerResult(view);
      this.#restTimer = window.setTimeout(() => {
        this.#restTimer = null;
        this.#routerAfter = true;
        this.#render();
        this.#announceAfter();
      }, REST_AFTER_MS);
      this.#render();
    });
    this.#figure.addEventListener('router:progress', (e) => {
      this.#parts.routed.textContent = `${count.format(e.detail.landed)} of ${count.format(e.detail.total)}`;
    });
  }

  /** Routes the prompts from the beginning; pressed while the data loads, as soon as it arrives. */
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

  /** Starts loading the replay data once; on failure the figure and the live region give the measured result instead. */
  #load(): void {
    if (this.#data !== 'none') return;
    this.#data = 'loading';
    this.#render();
    this.#figure.load().then(
      () => {
        this.#data = 'ready';
        const route = this.#routeWhenLoaded && this.#system === 'router';
        this.#routeWhenLoaded = false;
        this.#render();
        if (route) void this.#figure.play(this.#target);
      },
      () => {
        this.#data = 'failed';
        this.#routeWhenLoaded = false;
        if (this.#system === 'router') this.#parts.live.textContent = this.#figure.errorText;
        this.#render();
      },
    );
  }

  #setTarget(target: number): void {
    this.#target = target;
    this.#figure.setTarget(target);
    // A run on screen answers with its new result (router:result); otherwise say what changed.
    if (this.#figure.phase === 'idle') this.#parts.live.textContent = `Quality target ${target.toFixed(2)}.`;
  }

  // --- Workflow --------------------------------------------------------------

  #start(scenario: ScenarioId, { paused = false } = {}): RunSet {
    this.#dispose();
    const n = ++this.#count;
    const workflow = buildWorkflow(scenario);
    const clock = new VirtualClock();
    const set = { runId: runIdFor(n), lead: LEADS[(n - 1) % LEADS.length], scenario, workflow, ended: false, filed: false } as RunSet;
    set.player = new Player<Ev>({
      clock,
      setTimer,
      onEvent: (e) => this.#onEvent(set, e),
      onIdle: () => {
        this.#file(set);
        if (set !== this.#run) return;
        this.#renderPause();
        // Held past its result, the run is filed only now: show the link to it, and say the after-line with it.
        if (this.#after !== null && this.#parts.historyLink.hidden) {
          this.#render();
          this.#announceAfter();
        }
      },
      dwell: (e) => (e.type === 'attempt.failed' ? FAILED_DWELL_MS : 0),
    });
    set.player.setSpeed(this.#speed);
    set.outbox = new Outbox({ clock, emit: set.player.push });
    set.outbox.start();
    const record = wireOutbox(set.outbox);
    this.#run = set;
    // startRun emits its first events before it returns; they only queue in the player.
    set.handle = startRun({
      workflow,
      lead: set.lead,
      runId: set.runId,
      clock,
      emit: (e) => {
        set.player.push(e);
        record(e);
      },
    });
    this.#workflow = workflow;
    this.#view = initialView(workflow);
    this.#rested = false;
    this.#after = null;
    this.#render();
    if (!paused) set.player.play();
    return set;
  }

  /** Stops the current run so nothing from it reaches the view again; files it if it had ended. */
  #dispose(): void {
    const set = this.#run;
    this.#clearRest();
    if (!set) return;
    set.player.pause();
    set.handle.cancel();
    set.outbox.stop();
    this.#file(set);
    this.#run = null;
  }

  #clearRest(): void {
    if (this.#restTimer !== null) window.clearTimeout(this.#restTimer);
    this.#restTimer = null;
  }

  #file(set: RunSet): void {
    if (!set.ended || set.filed) return;
    set.filed = true;
    const record: RunRecord = { runId: set.runId, lead: set.lead, scenario: set.scenario, view: this.#view };
    document.dispatchEvent(new CustomEvent<RunRecord>('run:filed', { detail: record }));
  }

  #onEvent(set: RunSet, e: Ev): void {
    if (set !== this.#run) return;
    this.#view = reduce(this.#view, e);
    this.#events++;
    this.#announce(e);
    if (e.type === 'run.succeeded' || e.type === 'run.failed') {
      set.ended = true;
      this.#restTimer = window.setTimeout(() => {
        this.#restTimer = null;
        this.#rested = true;
        this.#after = set.scenario;
        this.#render();
        this.#announceAfter();
      }, REST_AFTER_MS);
    }
    this.#render();
  }

  #resetWorkflow(): void {
    this.#dispose();
    this.#workflow = buildWorkflow(this.#selectedScenario());
    this.#view = initialView(this.#workflow);
    this.#rested = true;
    this.#after = null;
  }

  #announce(e: Ev): void {
    const name = (stepId: string) => this.#view.steps.find((s) => s.id === stepId)?.name ?? stepId;
    let text: string | null = null;
    switch (e.type) {
      case 'run.started':
        text = 'Run started.';
        break;
      case 'attempt.failed':
        text = `${name(e.stepId)} failed: ${plainError(e.code)}.`;
        break;
      case 'retry.scheduled':
        text =
          e.phase === 'replay'
            ? `Replay of ${name(e.stepId)} in ${formatEngineTime(e.delayMs)}.`
            : `Retrying ${name(e.stepId)} in ${formatEngineTime(e.delayMs)}.`;
        break;
      case 'step.started':
        if (e.phase === 'replay') text = `Replaying ${name(e.stepId)}.`;
        break;
      case 'run.succeeded':
        text = `Run succeeded in ${formatEngineTime(e.durationMs)}.`;
        break;
      case 'run.failed':
        text = `Run failed at ${name(e.stepId)}.`;
        break;
    }
    if (text) this.#parts.live.textContent = text;
  }

  /** The after-line appears once the statement is back on the name: say it, with the link and the button that come with it. */
  #announceAfter(): void {
    const p = this.#parts;
    if (p.afterLine.hidden) return;
    const link = p.historyLink.hidden ? '' : ` ${p.historyLink.textContent}.`;
    const next = p.tryTimeout.hidden ? '' : ` Next to it: ${p.tryTimeout.textContent}.`;
    p.live.textContent = `${p.afterLine.textContent}${link}${next}`;
  }

  // --- Transport (both systems) ----------------------------------------------

  #togglePause(): void {
    if (this.#system === 'router') {
      if (this.#figure.paused) this.#figure.resume();
      else this.#figure.pause();
    } else {
      const player = this.#run?.player;
      if (!player) return;
      if (player.state === 'playing') player.pause();
      else if (player.state === 'paused') player.play();
    }
    this.#renderPause();
  }

  /** Advances one event (workflow) or one batch (router); with nothing in progress, starts a run held on its first. */
  #step(): void {
    if (this.#system === 'router') {
      this.#figure.step();
    } else {
      const set = this.#run && this.#run.player.state !== 'idle' ? this.#run : this.#start(this.#selectedScenario(), { paused: true });
      set.player.step();
    }
    this.#renderPause();
  }

  #reset(): void {
    if (this.#system === 'router') {
      this.#clearRest();
      this.#figure.reset();
      this.#routerPhase = 'idle';
      this.#routerAfter = false;
      // A press queued while the data loads is part of the run Reset clears.
      this.#routeWhenLoaded = false;
    } else {
      this.#resetWorkflow();
    }
    this.#parts.live.textContent = '';
    this.#render();
  }

  // --- Rendering ---------------------------------------------------------------

  /** The statement for the system on screen; the name whenever a run has come to rest. */
  #currentStatement(): Statement {
    if (this.#system === 'router') {
      return this.#routerAfter ? routerStatement(null, 'idle') : routerStatement(this.#routerView, this.#routerPhase);
    }
    const showName = this.#rested || this.#view.status === 'idle';
    return showName ? { lines: RESTING, field: 'idle' as Field, sub: '' } : statementFor(this.#view);
  }

  #render(): void {
    const router = this.#system === 'router';
    const statement = this.#currentStatement();
    this.#statement.set(statement.lines);
    this.#section.dataset.state = statement.field;
    this.#section.dataset.system = this.#system;

    const p = this.#parts;
    const after = router ? (this.#routerAfter ? ROUTER_AFTER_LINE : null) : this.#after === null ? null : afterLine(this.#after);
    p.sub.textContent = statement.sub;
    p.afterLine.hidden = after === null;
    p.afterLine.textContent = after ?? '';
    // A workflow run is filed in the run history below, once all its events have played; a router run is not.
    p.historyLink.hidden = router || after === null || !this.#run?.filed;
    p.tryTimeout.hidden = router || this.#after !== 'rate_limit';
    p.sub.hidden = after !== null;
    p.after.dataset.showing = after === null ? 'sub' : 'after';

    p.runLabel.textContent = RUN_LABEL[this.#system];
    p.scenarios.toggleAttribute('data-off', router);
    p.targets.toggleAttribute('data-off', !router);
    // Pressed while the data loads: say so, and take no second press.
    const waiting = router && this.#routeWhenLoaded;
    p.run.textContent = RUN_BUTTON[router ? (waiting ? 'loading' : 'router') : 'workflow'];
    p.run.disabled = router && (waiting || this.#data === 'failed');
    p.clockLabel.textContent = router ? 'Routed' : 'Engine time';
    p.engineTime.hidden = router;
    p.routed.hidden = !router;

    p.strip.innerHTML = renderSteps(this.#view, this.#workflow);
    p.log.innerHTML = renderLog(this.#view);
    p.lane.innerHTML = renderLane(this.#view);
    p.engineTime.textContent = formatEngineTime(this.#view.engineMs);
    this.dataset.events = String(this.#events);
    this.#renderPause();
  }

  /**
   * Holds the primary button and Pause at the width of their longest labels, so a label change never moves the
   * controls. From 48rem CSS holds the same widths before this runs (`--run-label`, `--pause-label`).
   */
  #reserveWidths(): void {
    reserveWidest(this.#parts.run, Object.values(RUN_BUTTON));
    reserveWidest(this.#parts.pause, Object.values(PAUSE_BUTTON));
  }

  /**
   * From 64rem the system region keeps the taller system's height and the
   * switch slot the wider switch's width, so nothing around them moves when
   * the system changes. Only the chosen system is on the page, so each is
   * shown in turn, measured and put back, within one task (nothing paints).
   */
  #reserveRoom(): void {
    const { region, slot, scenarios, targets } = this.#parts;
    region.style.minHeight = '';
    slot.style.minWidth = '';
    this.#floorDepth = 0;
    // At rest the region is not on the page; it is measured when the demo opens.
    if (!this.#desktop.matches || this.#resting()) return;
    const section = this.#section;
    const system = section.dataset.system;
    const off = [scenarios.hasAttribute('data-off'), targets.hasAttribute('data-off')];
    let height = 0;
    let width = 0;
    let depth = 0;
    for (const s of ['workflow', 'router'] as const) {
      section.dataset.system = s;
      scenarios.toggleAttribute('data-off', s === 'router');
      targets.toggleAttribute('data-off', s !== 'router');
      const top = region.getBoundingClientRect().top;
      height = Math.max(height, region.getBoundingClientRect().height);
      width = Math.max(width, slot.getBoundingClientRect().width);
      depth = Math.max(depth, (s === 'router' ? this.#figure : this.#parts.strip).getBoundingClientRect().bottom - top);
    }
    this.#floorDepth = depth;
    section.dataset.system = system;
    scenarios.toggleAttribute('data-off', off[0]);
    targets.toggleAttribute('data-off', off[1]);
    region.style.minHeight = `${Math.ceil(height)}px`;
    slot.style.minWidth = `${Math.ceil(width)}px`;
  }

  /** Pause or Resume; with nothing playing or held it has nothing to do, and says so, but keeps its place in the keyboard order. */
  #renderPause(): void {
    const router = this.#system === 'router';
    const state = this.#run?.player.state ?? 'idle';
    const paused = router ? this.#figure.paused : state === 'paused';
    const live = router ? this.#figure.phase === 'routing' : state !== 'idle';
    this.#parts.pause.textContent = PAUSE_BUTTON[paused ? 'paused' : 'playing'];
    this.#parts.pause.setAttribute('aria-disabled', String(!live));
  }
}

customElements.define('run-stage', RunStage);
