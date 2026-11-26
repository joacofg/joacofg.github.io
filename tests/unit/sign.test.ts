import { expect, test } from 'vitest';
import { signEvent } from '../../src/engine/workflow/sign';

test('signEvent returns the lowercase hex HMAC-SHA256 (RFC 4231 test case 2)', async () => {
  await expect(signEvent('Jefe', 'what do ya want for nothing?')).resolves.toBe(
    '5bdcc146bf60754e6a042426089575c75a003f089d2739839dec58b964ec3843',
  );
});
