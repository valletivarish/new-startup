'use client';

/**
 * The one screen for a signed-in person with no workspace open, wherever they land in the app:
 * someone who was removed or paused, or who never had one. They can accept an invitation waiting
 * for their email, open a workspace they already belong to, or create their own, and can sign out.
 */

import { useState, type FormEvent } from 'react';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import {
  acceptMyInvitation,
  createOrganization,
  formatApiError,
  myInvitations,
  myOrganizations,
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

export function NoWorkspace({ profile }: { profile: Me }) {
  const copy = noWorkspaceCopy(profile.lostAccess);
  const invites = useQuery({ queryKey: ['no-workspace', 'invitations'], queryFn: myInvitations, retry: false });
  const orgs = useQuery({ queryKey: ['no-workspace', 'organizations'], queryFn: myOrganizations, retry: false });
  const [busyId, setBusyId] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const invitations = invites.data?.invitations ?? [];
  const workspaces = orgs.data?.organizations ?? [];

  async function join(id: string) {
    setBusyId(id);
    setError(null);
    try {
      await acceptMyInvitation(id);
      openApp();
    } catch (e) {
      setError(formatApiError(e, 'We couldn’t add you to that workspace. The invitation may have run out. Try again, or ask for a new one.'));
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
    <div className="fixed inset-0 overflow-y-auto bg-ground text-text">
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

            {invitations.length > 0 ? (
              <section aria-labelledby="nw-invites" className="mt-7">
                <h2 id="nw-invites" className="m-0 text-title text-text">
                  Invitations waiting for you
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

            {invitations.length === 0 && !invites.isPending ? (
              <p className="mb-0 mt-6 text-meta text-text-3">Invited by email? Open the link in your invitation to join.</p>
            ) : null}
          </div>
        </main>
      </div>
    </div>
  );
}
