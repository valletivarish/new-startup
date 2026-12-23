'use client';

import { useEffect } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Button } from '@/components/ui/button';
import { ErrorState } from '@/components/ui/error-state';
import { PageMain } from '@/components/ui/page-header';
import { isAppPath } from '@/components/layout/app-shell/nav';
import { OPEN_HELP_EVENT, reportClientError } from '@/lib/client-errors';

/**
 * A screen threw while drawing. Inside the app the shell stays (this renders in its page area), so
 * the person can try again, ask for help, or use the sidebar. The error is sent to the server.
 */
export default function Error({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => reportClientError(error), [error]);
  const inApp = isAppPath(usePathname());
  return (
    <PageMain>
      <ErrorState
        headingLevel={1}
        title="Something went wrong"
        cause="This page hit a problem and couldn’t load. Your work on other pages is safe."
        nextStep="Try again. If it keeps happening, contact support."
        supportRef={error.digest ?? null}
        action={
          <>
            <Button onClick={reset}>Try again</Button>
            {inApp ? (
              <Button variant="secondary" onClick={() => window.dispatchEvent(new Event(OPEN_HELP_EVENT))}>
                Contact support
              </Button>
            ) : (
              <Button asChild variant="secondary">
                <Link href="/">Go to the home page</Link>
              </Button>
            )}
          </>
        }
      />
    </PageMain>
  );
}
