import { describe, expect, it } from 'vitest';
import { NEW_EVENT_LABEL, newEventText } from './activity-words';

describe('activity log words for the new events', () => {
  it('names an action or secret in plain letters, with the host and never a path', () => {
    expect(newEventText('integrations.action_created', { name: 'find_order', method: 'GET', host: 'shop.example.test' })).toBe('Added the action “Find order” on shop.example.test');
    expect(newEventText('integrations.secret_replaced', { name: 'Order system key' })).toBe('Replaced the password “Order system key”');
    expect(newEventText('integrations.action_deleted', {})).toBe('Deleted the action');
  });
  it('counts what a website read did', () => {
    expect(newEventText('knowledge.website.imported', { added: 3, changed: 1, removed: 0, skipped: 2 })).toBe('Read a website: 3 pages added, 1 changed, 0 removed, 2 skipped');
  });
  it('knows every event the server writes, and no other', () => {
    expect(newEventText('hiring.job_created', {})).toBeNull();
    expect(Object.keys(NEW_EVENT_LABEL)).toHaveLength(15);
  });
});
