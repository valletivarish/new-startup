'use client';

/**
 * The one screen for a signed-in person with no workspace open, wherever they land in the app:
 * someone who was removed or paused, or who never had one. They can accept an invitation waiting
 * for their email, open a workspace they already belong to, or create their own, and can sign out.
 */

import { useState, type FormEvent } from 'react';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { ApiClientError } from '@/lib/errors';
import { meQueryKey } from '@/lib/use-me';
import {
  acceptMyInvitation,
  createOrganization,
  formatApiError,
  me as fetchMe,
  myInvitations,
  myOrganizations,
  resendVerification,
  signOut,
  switchOrganization,
  type Me,
} from '@/lib/api';
import { BrandLink } from '@/components/brand/logo-mark';
import { Button } from '@/components/ui/button';
import { Field, Input } from '@/components/ui/input';
import { Alert } from '@/components/ui/notice';
import { expiresPhrase, noWorkspaceCopy } from './no-workspace-copy';

/** A full page load drops everything cached for the old session or workspace. */
const openApp = () => window.location.assign('/jobs');

export function NoWorkspace({ profile: loaded }: { profile: Me }) {
  const [sentLink, setSentLink] = useState(false);
  const [sending, setSending] = useState(false);
  // Fresh while waiting for the confirmation link to be opened (in this tab or another), and when coming back to the tab.
  const fresh = useQuery({
    queryKey: meQueryKey,
    queryFn: fetchMe,
    initialData: loaded,
    staleTime: 0,
    refetchOnWindowFocus: true,
    refetchInterval: (query) => (sentLink && query.state.data?.user.emailVerified === false ? 4000 : false),
  });
  const profile = fresh.data ?? loaded;
  const verified = profile.user.emailVerified;
  const copy = noWorkspaceCopy(profile.lostAccess);
  // Invitations only show for a confirmed email, so they are asked for again once it is.
  const invites = useQuery({
    queryKey: ['no-workspace', 'invitations', verified],
    queryFn: myInvitations,
    retry: false,
  });
  const orgs = useQuery({ queryKey: ['no-workspace', 'organizations'], queryFn: myOrganizations, retry: false });
  const [busyId, setBusyId] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const invitations = invites.data?.invitations ?? [];
  const workspaces = orgs.data?.organizations ?? [];

  async function sendLink() {
    setSending(true);
    setError(null);
    try {
      await resendVerification();
      setSentLink(true);
    } catch (e) {
      setError(
        e instanceof ApiClientError && e.status === 429
          ? 'You’ve asked for a few links already. Wait a few minutes, then try again.'
          : formatApiError(e, 'We couldn’t send the link. Try again.'),
      );
    } finally {
      setSending(false);
    }
  }

  async function join(id: string) {
    setBusyId(id);
    setError(null);
    try {
      await acceptMyInvitation(id);
      openApp();
    } catch (e) {
      setError(
        formatApiError(
          e,
          'We couldn’t add you to that workspace. The invite may have expired. Try again, or ask for a new one.',
        ),
      );
      setBusyId(null);
    }
  }

  async function open(id: string) {
    setBusyId(id);
    setError(null);
    try {
      await switchOrganization(id);
      openApp();
    } catch (e) {
      setError(formatApiError(e, 'We couldn’t open that workspace. Try again.'));
      setBusyId(null);
    }
  }

  async function create(event: FormEvent) {
    event.preventDefault();
    const trimmed = name.trim();
    if (trimmed.length < 2 || creating) return;
    setCreating(true);
    setError(null);
    try {
      await createOrganization(trimmed);
      openApp();
    } catch (e) {
      setError(formatApiError(e, 'We couldn’t create the workspace. Try again.'));
      setCreating(false);
    }
  }

  function leave() {
    signOut()
      .then(() => window.location.assign('/login'))
      .catch((e: unknown) => setError(formatApiError(e, 'We couldn’t sign you out. Try again.')));
  }

  return (
    <div data-app-theme className="fixed inset-0 overflow-y-auto bg-ground text-text">
      <div className="mx-auto flex min-h-full w-full max-w-[36rem] flex-col px-4 py-4 sm:px-6 sm:py-6">
        <header className="flex items-center justify-between gap-3">
          <BrandLink href="/jobs" />
          <Button variant="secondary" onClick={leave}>
            Sign out
          </Button>
        </header>

        <main className="my-auto py-8">
          <div className="rounded-canvas bg-canvas p-6 shadow-card sm:p-8">
            <h1 className="m-0 text-page text-text">{copy.title}</h1>
            <p className="mb-0 mt-2 text-body text-text-2">{copy.lead}</p>
            <p className="mb-0 mt-3 text-meta text-text-3">
              Signed in as {profile.user.email}.{' '}
              <Link href="/settings/account" className="text-text-2 underline underline-offset-2">
                Your account
              </Link>
            </p>

            {error ? (
              <Alert kind="error" className="mt-5">
                {error}
              </Alert>
            ) : null}

            {!verified ? (
              <section aria-labelledby="nw-verify" className="mt-7 rounded-card border border-border bg-subtle p-4">
                <h2 id="nw-verify" className="m-0 text-body font-medium text-text">
                  Confirm your email to see invitations
                </h2>
                <p className="mb-0 mt-1 text-meta text-text-2" aria-live="polite">
                  {sentLink
                    ? `We sent a link to ${profile.user.email}. Open it and this page updates by itself.`
                    : `Invites sent to ${profile.user.email} show up here once you’ve confirmed it’s yours.`}
                </p>
                <Button
                  variant="secondary"
                  size="sm"
                  className="mt-3"
                  loading={sending}
                  disabled={sending}
                  onClick={() => void sendLink()}
                >
                  {sentLink ? 'Send the link again' : 'Send me a confirmation link'}
                </Button>
              </section>
            ) : null}

            {invitations.length > 0 ? (
              <section aria-labelledby="nw-invites" className="mt-7">
                <h2 id="nw-invites" className="m-0 text-title text-text">
                  Invites waiting for you
                </h2>
                <ul role="list" className="m-0 mt-3 grid list-none gap-2 p-0">
                  {invitations.map((invite) => (
                    <li
                      key={invite.id}
                      className="flex flex-wrap items-center justify-between gap-3 rounded-card border border-border p-4"
                    >
                      <div className="min-w-0">
                        <p className="m-0 break-words text-body font-medium text-text">{invite.organizationName}</p>
                        <p className="m-0 mt-0.5 break-words text-meta text-text-2">
                          {[
                            invite.invitedByName ? `Invited by ${invite.invitedByName}` : null,
                            `as ${invite.roleName}`,
                            expiresPhrase(invite.expiresAt),
                          ]
                            .filter(Boolean)
                            .join(' · ')}
                        </p>
                      </div>
                      <Button
                        loading={busyId === invite.id}
                        disabled={busyId !== null || creating}
                        onClick={() => void join(invite.id)}
                        aria-label={`Join ${invite.organizationName}`}
                      >
                        Join
                      </Button>
                    </li>
                  ))}
                </ul>
              </section>
            ) : null}

            {workspaces.length > 0 ? (
              <section aria-labelledby="nw-orgs" className="mt-7">
                <h2 id="nw-orgs" className="m-0 text-title text-text">
                  Your workspaces
                </h2>
                <ul role="list" className="m-0 mt-3 grid list-none gap-2 p-0">
                  {workspaces.map((org) => (
                    <li
                      key={org.id}
                      className="flex flex-wrap items-center justify-between gap-3 rounded-card border border-border p-4"
                    >
                      <p className="m-0 min-w-0 break-words text-body font-medium text-text">{org.name}</p>
                      <Button
                        variant="secondary"
                        loading={busyId === org.id}
                        disabled={busyId !== null || creating}
                        onClick={() => void open(org.id)}
                        aria-label={`Open ${org.name}`}
                      >
                        Open
                      </Button>
                    </li>
                  ))}
                </ul>
              </section>
            ) : null}

            <section aria-labelledby="nw-create" className="mt-7">
              <h2 id="nw-create" className="m-0 text-title text-text">
                Create a workspace
              </h2>
              <form onSubmit={(e) => void create(e)} className="mt-3 grid gap-3">
                <Field label="Company name" hint="Your team sees it in the sidebar and on every invite.">
                  <Input
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    required
                    minLength={2}
                    maxLength={100}
                    autoComplete="organization"
                    placeholder="Sharma Logistics"
                  />
                </Field>
                <Button
                  type="submit"
                  loading={creating}
                  disabled={busyId !== null || name.trim().length < 2}
                  className="justify-self-start"
                >
                  Create workspace
                </Button>
              </form>
            </section>

            {verified && invitations.length === 0 && !invites.isPending ? (
              <p className="mb-0 mt-6 text-meta text-text-3">
                Invited by email? Open the link in your invite email to join.
              </p>
            ) : null}
          </div>
        </main>
      </div>
    </div>
  );
}
