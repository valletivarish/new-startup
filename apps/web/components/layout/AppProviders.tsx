'use client';

import { useState, type ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { CommandMenu } from '@/components/layout/CommandMenu';
import { MovedNote } from '@/components/layout/moved-note';
import { OfflineBanner } from '@/components/ui/offline-banner';
import { Toaster } from '@/components/ui/toaster';
import { queryRetry, queryRetryDelay } from '@/lib/query-retry';
import { useOnline } from '@/lib/use-online';

export function AppProviders({ children }: { children: ReactNode }) {
  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            staleTime: 30_000,
            refetchOnWindowFocus: false,
            // One quick retry for no-connection and 5xx so an error shows fast; never for a 4xx.
            // Offline, queries pause (networkMode 'online') and refetch on reconnect.
            retry: queryRetry,
            retryDelay: queryRetryDelay,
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
      <CommandMenu />
      <MovedNote />
      {/* Undo toasts: use toastUndo (8s). Decisions made in a Sheet raise theirs in the sheet's own toaster. */}
      <Toaster />
    </QueryClientProvider>
  );
}
