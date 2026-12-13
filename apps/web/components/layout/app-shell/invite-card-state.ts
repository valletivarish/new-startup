/** Whether the sidebar's "Invite your team" card shows: only to someone with nobody else yet, and not once dismissed. */
export function showInviteCard(input: { memberCount: number | undefined; dismissed: boolean | undefined }): boolean {
  // Unknown (still loading, or no right to read the team) never flashes the card in.
  if (input.memberCount === undefined || input.dismissed === undefined) return false;
  return input.memberCount <= 1 && !input.dismissed;
}

const key = (userId: string) => `invite-card.dismissed.${userId}`;

export function readDismissed(userId: string): boolean {
  try {
    return window.localStorage.getItem(key(userId)) === '1';
  } catch {
    return false;
  }
}

export function writeDismissed(userId: string) {
  try {
    window.localStorage.setItem(key(userId), '1');
  } catch {
    // Private mode: it comes back next visit.
  }
}

export function clearDismissed(userId: string) {
  try {
    window.localStorage.removeItem(key(userId));
  } catch {
    // Nothing stored.
  }
}
