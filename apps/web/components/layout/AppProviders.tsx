'use client';

import dynamic from 'next/dynamic';
import { useState, type ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Idle } from '@/components/layout/idle';
import { OfflineBanner } from '@/components/ui/offline-banner';
import { isRetryable } from '@/lib/errors';
import { useOnline } from '@/lib/use-online';

// Needed only after the first second, and the public pages never use them: loaded once idle.
const CommandMenu = dynamic(() => import('@/components/layout/CommandMenu').then((m) => m.CommandMenu), { ssr: false });
const MovedNote = dynamic(() => import('@/components/layout/moved-note').then((m) => m.MovedNote), { ssr: false });
const Toaster = dynamic(() => import('@/components/ui/toaster').then((m) => m.Toaster), { ssr: false });

export function AppProviders({ children }: { children: ReactNode }) {
  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            staleTime: 30_000,
            refetchOnWindowFocus: false,
            // Up to 2 retries with backoff for no-connection and 5xx; a 4xx won't change by asking again.
            // Offline, queries pause (networkMode 'online') and refetch on reconnect.
            retry: (failureCount, error) => failureCount < 2 && isRetryable(error),
          },
        },
      }),
  );
  const online = useOnline();

  return (
    <QueryClientProvider client={queryClient}>
      {/* Always mounted so going offline is announced; reconnecting refetches through TanStack's onlineManager. */}
      {/* The app shell draws its own inside the canvas; this one would sit hidden under it and announce twice. */}
      <OfflineBanner online={online} className="[body:has([data-app-shell])_&]:hidden" />
      {children}
      <Idle>
        {/* Undo toasts: use toastUndo (8s). Decisions made in a Sheet raise theirs in the sheet's own toaster. */}
        <Toaster />
        <MovedNote />
        <CommandMenu />
      </Idle>
    </QueryClientProvider>
  );
}
