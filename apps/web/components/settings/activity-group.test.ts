import { describe, expect, it } from 'vitest';
import { groupRepeats, type GroupableEvent } from './activity-group';

const ev = (id: string, minutesAgo: number, over: Partial<GroupableEvent & { text: string }> = {}) => ({
  id,
  actorUserId: 'u1',
  eventType: 'authz.sensitive_access',
  createdAt: new Date(Date.UTC(2026, 9, 23, 12, 0) - minutesAgo * 60_000).toISOString(),
  text: 'Opened contact details: Asha Rao',
  ...over,
});
const label = (e: { text: string }) => e.text;

describe('groupRepeats', () => {
  it('folds the same view by the same person into one row with a count', () => {
    const g = groupRepeats([ev('a', 0), ev('b', 2), ev('c', 5)], label);
    expect(g).toHaveLength(1);
    expect(g[0]).toMatchObject({ count: 3, firstAt: ev('c', 5).createdAt });
    expect(g[0]!.event.id).toBe('a');
  });
  it('keeps different records, people or gaps over 30 minutes apart', () => {
    expect(groupRepeats([ev('a', 0), ev('b', 1, { text: 'Opened contact details: Rahul' })], label)).toHaveLength(2);
    expect(groupRepeats([ev('a', 0), ev('b', 1, { actorUserId: 'u2' })], label)).toHaveLength(2);
    expect(groupRepeats([ev('a', 0), ev('b', 90)], label)).toHaveLength(2);
  });
  it('never folds changes', () => {
    const c = (id: string, m: number) => ev(id, m, { eventType: 'hiring.candidate_status_changed' });
    expect(groupRepeats([c('a', 0), c('b', 1)], label)).toHaveLength(2);
  });
});
