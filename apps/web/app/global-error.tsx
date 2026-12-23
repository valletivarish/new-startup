'use client';

import { useEffect } from 'react';
import { Button } from '@/components/ui/button';
import { ErrorState } from '@/components/ui/error-state';
import { PageMain } from '@/components/ui/page-header';
import { CONTACT } from '@/components/site/contact';
import { reportClientError } from '@/lib/client-errors';
import './globals.css';

/**
 * The root layout itself threw, so no shell, providers or fonts exist: this page brings its own <html>.
 * Same words and report as error.tsx; "Contact support" is the company's email once one is set.
 */
export default function GlobalError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => reportClientError(error), [error]);
  return (
    <html lang="en">
      <body>
        <div data-app-theme className="min-h-dvh bg-ground text-text">
          <PageMain>
            <ErrorState
              headingLevel={1}
              title="Something went wrong"
              cause="HRVoice hit a problem and couldn’t load. Your work is safe."
              nextStep="Try again. If it keeps happening, contact support."
              supportRef={error.digest ?? null}
              action={
                <>
                  <Button onClick={reset}>Try again</Button>
                  {CONTACT.email ? (
                    <Button asChild variant="secondary">
                      <a href={`mailto:${CONTACT.email}`}>Contact support</a>
                    </Button>
                  ) : null}
                </>
              }
            />
          </PageMain>
        </div>
      </body>
    </html>
  );
}
