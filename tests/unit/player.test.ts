import { describe, expect, test, vi } from 'vitest';
import { VirtualClock } from '../../src/engine/clock';
import { Player, screenDelay } from '../../src/engine/player';
import { startRun } from '../../src/engine/workflow/executor';
import { Outbox, wireOutbox, type OutboxEvent } from '../../src/engine/workflow/outbox';
import { LEADS, buildWorkflow } from '../../src/engine/workflow/scenario';
import type { RunEvent } from '../../src/engine/workflow/types';

type Ev = { at: number; id: string };

/** A fake `setTimer` that records every timer armed and lets the test fire the one that is live. */
function fakeTimer() {
  const timers: { ms: number; fn: () => void; cancelled: boolean; fired: boolean }[] = [];
  const setTimer = (ms: number, fn: () => void) => {
    const timer = { ms, fn, cancelled: false, fired: false };
    timers.push(timer);
    return () => {
      timer.cancelled = true;
    };
  };
  const live = () => timers.filter((t) => !t.cancelled && !t.fired);
  const fire = () => {
    const armed = live();
    expect(armed).toHaveLength(1);
    armed[0].fired = true;
    armed[0].fn();
  };
  return { setTimer, timers, live, fire, delays: () => timers.map((t) => t.ms) };
}

function setup(opts: { dwell?: (e: Ev) => number } = {}) {
  const clock = new VirtualClock();
  const timer = fakeTimer();
  const delivered: Ev[] = [];
  const onIdle = vi.fn();
  const player = new Player<Ev>({
    clock,
    setTimer: timer.setTimer,
    onEvent: (e) => delivered.push(e),
    onIdle,
    dwell: opts.dwell,
  });
  return { clock, timer, delivered, onIdle, player };
}

/** Schedules a callback on `clock` that pushes one event per entry of `ats`, at that engine time. */
function scheduleEvents(clock: VirtualClock, player: Player<Ev>, ats: number[]) {
  for (const at of ats) clock.schedule(at - clock.now(), () => player.push({ at: clock.now(), id: `e${at}` }));
}

describe('screenDelay', () => {
  test('is 0.6 of the engine gap, clamped to 250..900 ms, divided by the speed', () => {
    expect(screenDelay(182, 1)).toBe(250);
    expect(screenDelay(1000, 1)).toBe(600);
    expect(screenDelay(60_000, 1)).toBe(900);
    expect(screenDelay(1000, 0.5)).toBe(1200);
  });
});

describe('Player', () => {
  test('delivers events pushed before play() in order, the first with delay 0, never from push itself', () => {
    const { timer, delivered, player } = setup();
    player.push({ at: 0, id: 'a' });
    player.push({ at: 0, id: 'b' });
    expect(delivered).toEqual([]);
    expect(timer.timers).toHaveLength(0);
    expect(player.state).toBe('idle');

    player.play();
    expect(player.state).toBe('playing');
    expect(delivered).toEqual([]);
    expect(timer.delays()).toEqual([0]);
    timer.fire();
    expect(delivered.map((e) => e.id)).toEqual(['a']);
    timer.fire();
    expect(delivered.map((e) => e.id)).toEqual(['a', 'b']);
  });

  test('arms the screen delay of the engine gap since the previous event', () => {
    const { clock, timer, player } = setup();
    scheduleEvents(clock, player, [0, 400, 60_400]);
    player.play();
    timer.fire();
    timer.fire();
    timer.fire();
    expect(timer.delays()).toEqual([0, screenDelay(400, 1), screenDelay(60_000, 1)]);
    expect(timer.delays()).toEqual([0, 250, 900]);
  });

  test('two events at the same engine time are 250 ms apart, or the dwell of the first when longer', () => {
    const plain = setup();
    plain.player.push({ at: 5, id: 'a' });
    plain.player.push({ at: 5, id: 'b' });
    plain.player.play();
    plain.timer.fire();
    expect(plain.timer.delays()).toEqual([0, 250]);

    const held = setup({ dwell: () => 900 });
    held.player.push({ at: 5, id: 'a' });
    held.player.push({ at: 5, id: 'b' });
    held.player.play();
    held.timer.fire();
    expect(held.timer.delays()).toEqual([0, 900]);
  });

  test('exactly one timer is armed at a time and each firing delivers exactly one event', () => {
    const { clock, timer, delivered, player } = setup();
    player.push({ at: 0, id: 'a' });
    player.push({ at: 0, id: 'b' });
    scheduleEvents(clock, player, [10, 20]);
    player.play();
    for (let n = 1; n <= 4; n++) {
      expect(timer.live()).toHaveLength(1);
      timer.fire();
      expect(delivered).toHaveLength(n);
    }
    expect(timer.live()).toHaveLength(0);
  });

  test('calls clock.next() only when its queue is empty and never calls clock.advance', () => {
    const { clock, timer, player } = setup();
    const next = vi.spyOn(clock, 'next');
    const advance = vi.spyOn(clock, 'advance');
    player.push({ at: 0, id: 'a' });
    scheduleEvents(clock, player, [400, 800]);

    player.play();
    expect(next).not.toHaveBeenCalled();
    timer.fire(); // delivers a; the queue is empty, so one callback runs to queue the 400 event
    expect(next).toHaveBeenCalledTimes(1);
    timer.fire(); // delivers 400; one more callback queues 800
    expect(next).toHaveBeenCalledTimes(2);
    timer.fire(); // delivers 800; the clock is empty, so next() reports nothing left
    expect(next).toHaveBeenCalledTimes(3);
    expect(advance).not.toHaveBeenCalled();
  });

  test('pause() cancels the armed timer and nothing is delivered until play()', () => {
    const { clock, timer, delivered, player } = setup();
    scheduleEvents(clock, player, [0, 400]);
    player.play();
    timer.fire();
    expect(delivered).toHaveLength(1);

    player.pause();
    expect(player.state).toBe('paused');
    expect(timer.live()).toHaveLength(0);
    expect(delivered).toHaveLength(1);

    player.play();
    expect(timer.live()).toHaveLength(1);
    expect(timer.live()[0].ms).toBe(250);
    timer.fire();
    expect(delivered.map((e) => e.at)).toEqual([0, 400]);
  });

  test('step() delivers exactly one event synchronously and leaves the player paused', () => {
    const { clock, timer, delivered, player } = setup();
    scheduleEvents(clock, player, [0, 400, 800]);
    player.play();
    timer.fire();

    player.step();
    expect(delivered.map((e) => e.at)).toEqual([0, 400]);
    expect(player.state).toBe('paused');
    expect(timer.live()).toHaveLength(0);

    player.step();
    expect(delivered.map((e) => e.at)).toEqual([0, 400, 800]);
  });

  test('setSpeed(0.5) doubles the next delay', () => {
    const { clock, timer, player } = setup();
    scheduleEvents(clock, player, [0, 1000, 2000]);
    player.play();
    timer.fire();
    player.setSpeed(0.5);
    // The timer already armed keeps its delay; the next one armed is doubled.
    expect(timer.live()[0].ms).toBe(600);
    timer.fire();
    expect(timer.delays()).toEqual([0, 600, 1200]);

    const slow = setup();
    scheduleEvents(slow.clock, slow.player, [0, 1000]);
    slow.player.setSpeed(0.5);
    slow.player.play();
    slow.timer.fire();
    expect(slow.timer.delays()).toEqual([0, 1200]);
  });

  test('onIdle fires exactly once, after the last event, when the clock has nothing pending', () => {
    const { clock, timer, delivered, onIdle, player } = setup();
    scheduleEvents(clock, player, [0, 400]);
    player.play();
    timer.fire();
    expect(onIdle).not.toHaveBeenCalled();
    timer.fire();
    expect(delivered).toHaveLength(2);
    expect(onIdle).toHaveBeenCalledTimes(1);
    expect(player.state).toBe('idle');
    expect(timer.live()).toHaveLength(0);

    player.play();
    player.step();
    expect(onIdle).toHaveBeenCalledTimes(1);
  });

  test('step() on the last event goes idle and calls onIdle', () => {
    const { timer, onIdle, player } = setup();
    player.push({ at: 0, id: 'a' });
    player.step();
    expect(player.state).toBe('idle');
    expect(onIdle).toHaveBeenCalledTimes(1);
    expect(timer.timers).toHaveLength(0);
  });

  test('an exception thrown by onEvent does not stall the player', () => {
    const clock = new VirtualClock();
    const timer = fakeTimer();
    const delivered: string[] = [];
    const onIdle = vi.fn();
    const player = new Player<Ev>({
      clock,
      setTimer: timer.setTimer,
      onEvent: (e) => {
        delivered.push(e.id);
        if (e.id === 'a') throw new Error('render failed');
      },
      onIdle,
    });
    player.push({ at: 0, id: 'a' });
    player.push({ at: 0, id: 'b' });
    player.play();
    expect(() => timer.fire()).toThrow('render failed');
    expect(player.state).toBe('playing');
    expect(timer.live()).toHaveLength(1);
    timer.fire();
    expect(delivered).toEqual(['a', 'b']);
    expect(player.state).toBe('idle');
    expect(onIdle).toHaveBeenCalledTimes(1);
  });

  test('step() still goes idle when onEvent throws on the last event', () => {
    const clock = new VirtualClock();
    const timer = fakeTimer();
    const onIdle = vi.fn();
    const player = new Player<Ev>({
      clock,
      setTimer: timer.setTimer,
      onEvent: () => {
        throw new Error('render failed');
      },
      onIdle,
    });
    player.push({ at: 0, id: 'a' });
    expect(() => player.step()).toThrow('render failed');
    expect(player.state).toBe('idle');
    expect(onIdle).toHaveBeenCalledTimes(1);
  });

  test('plays a whole rate_limit run in engine order, one event per timer, with every failure shown on its own', () => {
    const clock = new VirtualClock();
    const timer = fakeTimer();
    const engine: (RunEvent | OutboxEvent)[] = [];
    const shown: (RunEvent | OutboxEvent)[] = [];
    const player = new Player<RunEvent | OutboxEvent>({ clock, setTimer: timer.setTimer, onEvent: (e) => shown.push(e) });
    const outbox = new Outbox({
      clock,
      emit: (e) => {
        engine.push(e);
        player.push(e);
      },
    });
    outbox.start();
    const record = wireOutbox(outbox);
    startRun({
      workflow: buildWorkflow('rate_limit'),
      lead: LEADS[0],
      runId: 'run-1',
      clock,
      emit: (e) => {
        engine.push(e);
        player.push(e);
        record(e);
      },
    });

    player.play();
    while (timer.live().length > 0) {
      const before = shown.length;
      timer.fire();
      expect(shown.length).toBe(before + 1);
    }
    expect(player.state).toBe('idle');
    expect(shown).toEqual(engine);
    expect(shown.filter((e) => e.type === 'attempt.failed')).toHaveLength(4);
  });
});
