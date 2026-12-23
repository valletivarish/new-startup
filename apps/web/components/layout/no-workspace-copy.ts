import type { LostAccess } from '@/lib/api';

/** The heading and the line under it for a signed-in person who has no workspace open. */
export function noWorkspaceCopy(lost: LostAccess | null | undefined): { title: string; lead: string } {
  if (lost?.reason === 'removed') {
    return {
      title: `You no longer have access to ${lost.organizationName}`,
      lead: 'An admin of your company removed you from it. You can join another company you’ve been invited to, or create your own.',
    };
  }
  if (lost?.reason === 'suspended') {
    return {
      title: `You can’t open ${lost.organizationName} right now`,
      lead: 'An admin of your company has paused your access. Ask them to let you back in, or join another company or create your own in the meantime.',
    };
  }
  return {
    title: 'You’re not in a company yet',
    lead: 'A company is where your team’s jobs, candidates and calls live. Join one you’ve been invited to, or create your own.',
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
