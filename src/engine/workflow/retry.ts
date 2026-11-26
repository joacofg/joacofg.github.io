import type { ErrorCode, RetryPolicy, StepKind } from './types';

/**
 * Whether a failed attempt may be tried again.
 *
 * A permanent error never is. A trigger or a read changes nothing, so any other
 * error is safe to retry. A write is retried only when the request never took
 * effect (rate-limited or unreachable): after a timeout or a server error it may
 * already have been applied, and repeating it could duplicate the write.
 */
export function isRetryable(kind: StepKind, code: ErrorCode): boolean {
  if (code === 'permanent') return false;
  if (kind !== 'write') return true;
  return code === 'rate_limit' || code === 'unreachable';
}

/**
 * The retry that follows the `failedAttempts`-th failure of a step: the
 * micro-retries first, then the replays, then `null` once both are used up.
 */
export function nextRetry(
  policy: RetryPolicy,
  failedAttempts: number,
): { phase: 'micro' | 'replay'; delayMs: number } | null {
  const { microDelaysMs, replayDelaysMs } = policy;
  const i = failedAttempts - 1;
  if (i < 0) return null;
  if (i < microDelaysMs.length) return { phase: 'micro', delayMs: microDelaysMs[i] };
  const r = i - microDelaysMs.length;
  if (r < replayDelaysMs.length) return { phase: 'replay', delayMs: replayDelaysMs[r] };
  return null;
}
