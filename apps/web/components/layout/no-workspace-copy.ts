import type { LostAccess } from '@/lib/api';

/** The heading and the line under it for a signed-in person who has no workspace open. */
export function noWorkspaceCopy(lost: LostAccess | null | undefined): { title: string; lead: string } {
  if (lost?.reason === 'removed') {
    return {
      title: `You no longer have access to ${lost.organizationName}`,
      lead: 'A workspace admin removed you from it. You can join another workspace you’ve been invited to, or create your own.',
    };
  }
  if (lost?.reason === 'suspended') {
    return {
      title: `You can’t open ${lost.organizationName} right now`,
      lead: 'A workspace admin has paused your access. Ask them to let you back in, or join another workspace or create your own in the meantime.',
    };
  }
  return {
    title: 'You’re not in a workspace yet',
    lead: 'A workspace is where your team’s jobs, candidates and calls live. Join one you’ve been invited to, or create your own.',
  };
}

/** When an invitation runs out, as a short phrase ("expires 26 Oct"). */
export function expiresPhrase(iso: string, now: Date = new Date()): string {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return '';
  const hours = Math.round((at.getTime() - now.getTime()) / 3_600_000);
  if (hours <= 0) return 'expires today';
  if (hours < 24) return `expires in ${hours} ${hours === 1 ? 'hour' : 'hours'}`;
  return `expires ${at.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}`;
}
