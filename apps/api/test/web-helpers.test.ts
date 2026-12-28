import { describe, expect, it } from 'vitest';
import { groupSecret, MIN_PASSWORD_LENGTH, passwordProblem, safeLink } from '../../web/lib/vault';

describe('web app helpers', () => {
  it('turns only web addresses into links', () => {
    expect(safeLink('https://bank.example/login')).toBe('https://bank.example/login');
    expect(safeLink('javascript:alert(1)')).toBeNull();
    expect(safeLink('data:text/html,<script>x</script>')).toBeNull();
    expect(safeLink('not a web address')).toBeNull();
  });

  it('groups a secret into fours, so it can be typed in by eye', () => {
    expect(groupSecret('ABCDEFGHIJKL')).toBe('ABCD EFGH IJKL');
  });

  it('asks for a master password of at least the minimum length', () => {
    expect(passwordProblem('x'.repeat(MIN_PASSWORD_LENGTH - 1))).not.toBeNull();
    expect(passwordProblem('x'.repeat(MIN_PASSWORD_LENGTH))).toBeNull();
  });
});
