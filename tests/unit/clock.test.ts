import { expect, test } from 'vitest';
import { VirtualClock } from '../../src/engine/clock';

test('callbacks run in time order regardless of scheduling order', () => {
  const clock = new VirtualClock();
  const ran: string[] = [];
  clock.schedule(30, () => ran.push('c'));
  clock.schedule(10, () => ran.push('a'));
  clock.schedule(20, () => ran.push('b'));
  clock.advance(30);
  expect(ran).toEqual(['a', 'b', 'c']);
});

test('callbacks due at the same time run first-scheduled first', () => {
  const clock = new VirtualClock();
  const ran: string[] = [];
  clock.schedule(10, () => ran.push('first'));
  clock.schedule(10, () => ran.push('second'));
  clock.schedule(10, () => ran.push('third'));
  clock.advance(10);
  expect(ran).toEqual(['first', 'second', 'third']);
});

test('a callback scheduled inside the advanced window runs in the same advance', () => {
  const clock = new VirtualClock();
  const ran: string[] = [];
  clock.schedule(10, () => {
    ran.push('outer');
    clock.schedule(15, () => ran.push('inner'));
  });
  clock.advance(30);
  expect(ran).toEqual(['outer', 'inner']);
  expect(clock.now()).toBe(30);
  expect(clock.pending()).toBe(0);
});

test('cancel prevents the callback from running', () => {
  const clock = new VirtualClock();
  const ran: string[] = [];
  const cancel = clock.schedule(10, () => ran.push('cancelled'));
  clock.schedule(20, () => ran.push('kept'));
  cancel();
  expect(clock.pending()).toBe(1);
  clock.advance(30);
  expect(ran).toEqual(['kept']);
});

test('next() moves now() to the callback time and returns false on an empty queue', () => {
  const clock = new VirtualClock();
  let seenAt = -1;
  clock.schedule(25, () => (seenAt = clock.now()));
  expect(clock.next()).toBe(true);
  expect(clock.now()).toBe(25);
  expect(seenAt).toBe(25);
  expect(clock.next()).toBe(false);
  expect(clock.now()).toBe(25);
});

test('a negative delay is treated as zero', () => {
  const clock = new VirtualClock();
  clock.advance(5);
  clock.schedule(-10, () => {});
  expect(clock.peek()).toBe(5);
});

test('peek() returns the next callback time without running it', () => {
  const clock = new VirtualClock();
  let ran = false;
  expect(clock.peek()).toBeNull();
  clock.schedule(40, () => (ran = true));
  expect(clock.peek()).toBe(40);
  expect(ran).toBe(false);
  expect(clock.now()).toBe(0);
  expect(clock.pending()).toBe(1);
});
