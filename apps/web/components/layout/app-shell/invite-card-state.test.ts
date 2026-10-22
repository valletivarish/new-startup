import { describe, expect, it } from 'vitest';
import { showInviteCard } from './invite-card-state';

describe('showInviteCard', () => {
  it('shows to a workspace of one that has not dismissed it', () => {
    expect(showInviteCard({ memberCount: 1, dismissed: false })).toBe(true);
  });
  it('hides once someone else is in the workspace', () => {
    expect(showInviteCard({ memberCount: 2, dismissed: false })).toBe(false);
  });
  it('hides once dismissed', () => {
    expect(showInviteCard({ memberCount: 1, dismissed: true })).toBe(false);
  });
  it('does not flash in while the team or the dismissal is unknown', () => {
    expect(showInviteCard({ memberCount: undefined, dismissed: false })).toBe(false);
    expect(showInviteCard({ memberCount: 1, dismissed: undefined })).toBe(false);
  });
});
