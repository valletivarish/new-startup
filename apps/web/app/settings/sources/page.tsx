'use client';

import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';
import { ConnectedSystemsSection } from '@/components/settings/connected-systems';
import { Button } from '@/components/ui/button';
import { useSettings } from '../use-settings';

/** The hiring system: opened from its row on Connections, which stays the open entry in the menu. */
export default function SourcesSettingsPage() {
  const { profile } = useSettings();
  if (!profile) return null;
  return (
    <div className="space-y-4">
      <Button asChild variant="tertiary" size="sm">
        <Link href="/settings/connections">
          <ArrowLeft aria-hidden strokeWidth={1.5} />
          Back to Connections
        </Link>
      </Button>
      <ConnectedSystemsSection profile={profile} />
    </div>
  );
}
