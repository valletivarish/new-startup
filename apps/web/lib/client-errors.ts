/** Shaped to the API's strict schema: stack at most 2000 characters, digest only when there is one. */
export function clientErrorBody(error: Error & { digest?: string }, path: string) {
  return {
    // The API rejects an empty message, which would drop the report: fall back to the error's name.
    message: String(error.message || error.name || 'Unknown error').slice(0, 500),
    stack: String(error.stack ?? '').slice(0, 2000),
    ...(error.digest ? { digest: error.digest.slice(0, 100) } : {}),
    path,
  };
}

/** Tells the server about a screen that crashed, so the team sees it. Never throws: reporting must not add a second failure. */
export function reportClientError(error: Error & { digest?: string }): void {
  if (typeof window === 'undefined') return;
  void fetch('/backend/client-errors', {
    method: 'POST',
    credentials: 'same-origin',
    keepalive: true,
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(clientErrorBody(error, window.location.pathname)),
  }).catch(() => {});
}

/** "Contact support" asks the Get help panel in the app header to open. */
export const OPEN_HELP_EVENT = 'hrvoice:open-help';
