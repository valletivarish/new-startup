'use client';

import { useEffect } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { AppShell } from '@/components/AppShell';
import { getAssistant } from '@/components/assistants/assistants-api';
import { openPath } from '@/components/assistants/words';
import { PageMain } from '@/components/ui/page-header';
import { Skeleton } from '@/components/ui/skeleton';

/** The opening rule, as for jobs: a draft opens on Set up, a live assistant on its results. */
export default function AssistantOpening() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const a = useQuery({ queryKey: ['assistant', id], queryFn: () => getAssistant(id), staleTime: 10_000 });
  const settled = a.data !== undefined || a.isError;
  useEffect(() => {
    if (settled) router.replace(a.data ? openPath(a.data) : `/assistants/${id}/setup`);
  }, [settled, a.data, id, router]);
  return (
    <AppShell profile={null}>
      <PageMain>
        <Skeleton className="h-8 w-64" />
        <Skeleton className="mt-6 h-40 w-full" />
      </PageMain>
    </AppShell>
  );
}
