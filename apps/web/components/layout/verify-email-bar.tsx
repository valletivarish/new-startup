'use client';

import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { X } from 'lucide-react';
import { ApiClientError, formatApiError, me as fetchMe, resendVerification, type Me } from '@/lib/api';
import { meQueryKey } from '@/lib/use-me';
import { Button } from '@/components/ui/button';
import { IconButton } from '@/components/ui/icon-button';
import { Alert } from '@/components/ui/notice';

const DISMISSED = 'verify-email-dismissed';
const dismissedBefore = () => {
  try {
    return window.sessionStorage.getItem(DISMISSED) === '1';
  } catch {
    return false;
  }
};

/**
 * Shown to a signed-in person whose email is not confirmed yet. "Send the link again" mails a new link; once
 * it is sent the bar checks every few seconds, and goes away by itself when the address is confirmed.
 */
export function VerifyEmailBar({ profile }: { profile: Me | null }) {
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [hidden, setHidden] = useState(false);
  const unverified = profile?.user.emailVerified === false && Boolean(profile.activeOrganization);
  const fresh = useQuery({
    queryKey: meQueryKey,
    queryFn: fetchMe,
    enabled: unverified && sent,
    refetchInterval: 4000,
  });
  const verified = fresh.data?.user.emailVerified === true;
  if (!unverified || verified || hidden || dismissedBefore()) return null;

  async function send() {
    setBusy(true);
    setError(null);
    try {
      await resendVerification();
      setSent(true);
    } catch (e) {
      setError(
        e instanceof ApiClientError && e.status === 429
          ? 'You’ve asked for a few links already. Wait a few minutes, then try again.'
          : formatApiError(e, 'We couldn’t send the link. Try again.'),
      );
    } finally {
      setBusy(false);
    }
  }

  function dismiss() {
    try {
      window.sessionStorage.setItem(DISMISSED, '1');
    } catch {
      // Storage blocked: it stays hidden until the page reloads.
    }
    setHidden(true);
  }

  return (
    <div className="flex items-start gap-2 px-3 pt-3">
      <Alert
        kind={error ? 'error' : 'info'}
        title="Confirm your email"
        className="min-w-0 flex-1"
        action={
          sent && !error ? null : (
            <Button variant="secondary" size="sm" loading={busy} onClick={() => void send()}>
              Send the link again
            </Button>
          )
        }
      >
        {error ??
          (sent
            ? `We sent a link to ${profile?.user.email}. Open it and this message goes away.`
            : `We emailed a link to ${profile?.user.email}. Open it to confirm this address.`)}
      </Alert>
      <IconButton label="Dismiss" variant="quiet" onClick={dismiss}>
        <X strokeWidth={1.5} />
      </IconButton>
    </div>
  );
}
