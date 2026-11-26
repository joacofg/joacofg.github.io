import { expect, test } from 'vitest';
import { isRetryable, nextRetry } from '../../src/engine/workflow/retry';
import { DEFAULT_POLICY, type ErrorCode, type StepKind } from '../../src/engine/workflow/types';

test.each<[StepKind, ErrorCode, boolean]>([
  ['write', 'rate_limit', true], ['write', 'unreachable', true],
  ['write', 'timeout', false],   ['write', 'server_error', false],
  ['read', 'timeout', true],     ['read', 'server_error', true],
  ['read', 'permanent', false],  ['write', 'permanent', false],
])('%s + %s retryable = %s', (kind, code, want) => expect(isRetryable(kind, code)).toBe(want));

test('schedule is 1s, 4s, 16s then 1, 5, 15 min, then nothing', () => {
  const got = [1, 2, 3, 4, 5, 6, 7].map((n) => nextRetry(DEFAULT_POLICY, n));
  expect(got.slice(0, 3)).toEqual([1_000, 4_000, 16_000].map((delayMs) => ({ phase: 'micro', delayMs })));
  expect(got.slice(3, 6)).toEqual([60_000, 300_000, 900_000].map((delayMs) => ({ phase: 'replay', delayMs })));
  expect(got[6]).toBeNull();
});
