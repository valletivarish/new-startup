'use client';

import Link from 'next/link';
import { notFound, redirect, useParams } from 'next/navigation';
import { LayoutGrid } from 'lucide-react';
import { AppShell } from '@/components/AppShell';
import { PageMain } from '@/components/ui/page';
import { PageHeader } from '@/components/ui/page-header';
import { EmptyState } from '@/components/ui/empty-state';
import { Button } from '@/components/ui/button';
import { useMe } from '@/lib/use-me';
import { PRODUCTS } from '@/lib/products';

/** A product that isn't built yet: its own page, so it never mixes into HRVoice's screens. */
export default function ProductPage() {
  const me = useMe();
  const id = useParams<{ id: string }>().id;
  const p = PRODUCTS.find((x) => x.id === id);
  // Only products that are not built yet have a page here: HRVoice lives at /jobs, anything else does not exist.
  if (!p) notFound();
  if (p.ready) redirect('/jobs');
  return (
    <AppShell profile={me.data ?? null}>
      <PageMain>
        <PageHeader title={p.name} description={p.does} />
        <EmptyState
          icon={<LayoutGrid />}
          title={`${p.name} is coming soon`}
          description="It isn’t available yet. HRVoice is the product you can use today."
          action={
            <Button asChild variant="secondary">
              <Link href="/jobs">Go to HRVoice</Link>
            </Button>
          }
          className="rounded-card border border-border"
        />
      </PageMain>
    </AppShell>
  );
}
