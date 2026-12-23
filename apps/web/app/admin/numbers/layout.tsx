'use client';

/** Platform owner only: everyone else gets the same "not found" as any page that does not exist. */

import type { ReactNode } from 'react';
import { AppShell } from '@/components/AppShell';
import { EmptyState } from '@/components/ui/empty-state';
import { PageMain } from '@/components/ui/page-header';
import { useMe } from '@/lib/use-me';

export default function AdminNumbersLayout({ children }: { children: ReactNode }) {
  const me = useMe();
  if (me.isSuccess && me.data?.isPlatformAdmin !== true) {
    return (
      <AppShell profile={me.data}>
        <PageMain>
          <EmptyState title="Page not found" description="This page isn’t available in your workspace." />
        </PageMain>
      </AppShell>
    );
  }
  return <>{children}</>;
}
