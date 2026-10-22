import { describe, expect, it } from 'vitest';
import { createRegistry } from './registry';

describe('createRegistry', () => {
  it('sorts by order and keeps registration order for ties', () => {
    const r = createRegistry<{ id: string; order?: number }>();
    r.register({ id: 'b', order: 2 });
    r.register({ id: 'a', order: 1 });
    r.register({ id: 'c', order: 2 });
    expect(r.all().map((x) => x.id)).toEqual(['a', 'b', 'c']);
  });

  it('rejects a duplicate id', () => {
    const r = createRegistry<{ id: string }>();
    r.register({ id: 'a' });
    expect(() => r.register({ id: 'a' })).toThrow(/already registered/);
  });
});
