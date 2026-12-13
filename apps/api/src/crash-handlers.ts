/**
 * Process-level last resort, for errors no request or job caught.
 *
 *   unhandledRejection  logged and survived: one stray promise must not drop
 *                       every live call on this process.
 *   uncaughtException   logged, then exit(1): state may be corrupt, and the
 *                       container restarts us (restart: unless-stopped).
 */

import type { Logger } from 'pino';

export function installCrashHandlers(logger: Logger): void {
  process.on('unhandledRejection', (reason) => {
    logger.error({ err: reason instanceof Error ? reason : String(reason) }, 'process.unhandled_rejection');
  });
  process.on('uncaughtException', (err) => {
    logger.fatal({ err }, 'process.uncaught_exception');
    logger.flush?.();
    process.exit(1);
  });
}
