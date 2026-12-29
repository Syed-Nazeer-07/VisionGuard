import { describe, expect, it } from 'vitest';
import { parseEmailCallback, passwordSetupLink } from './emailCallback';

describe('password setup link', () => {
  it('is read by the reset-password page as a recovery link', () => {
    const link = new URL(passwordSetupLink('https://example.test', 'abc_123-x'));
    expect(link.pathname).toBe('/reset-password');
    expect(parseEmailCallback(link)).toMatchObject({ type: 'recovery', hash: 'abc_123-x', failed: false });
  });
});
