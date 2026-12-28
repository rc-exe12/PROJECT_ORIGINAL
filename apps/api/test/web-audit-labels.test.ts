import { describe, expect, it } from 'vitest';
import { auditLabel } from '../../web/lib/audit';

describe('activity log labels', () => {
  it('names known events in plain words, and shows unknown ones as they are', () => {
    expect(auditLabel('password.changed')).toBe('Master password changed');
    expect(auditLabel('item.purged')).toBe('Item deleted for good');
    expect(auditLabel('something.new')).toBe('something.new');
  });
});
