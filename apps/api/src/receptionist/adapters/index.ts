/** Every tools account the receptionist can connect, by id. Adding a vendor = one adapter + one entry. */

import type { Env } from '../../config.js';
import type { ToolsAccountProvider } from '../ports.js';
import { createGoogleTools } from './google.js';

export function createToolsProviders(env: Env, fetchFn: typeof fetch = fetch): ToolsAccountProvider[] {
  return [createGoogleTools(env.TOOLS_OAUTH_CLIENT_ID, env.TOOLS_OAUTH_CLIENT_SECRET, fetchFn)];
}
