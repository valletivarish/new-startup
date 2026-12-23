/** web_actions rows as the settings the rest of the code uses. */

import { sql } from '@platform/db';

import type { ActionInputDef, ActionSettings } from './schema.js';

export const ACTION_COLUMNS = sql`id, name, description, kind, method, url, inputs, access_type, access_header, secret_id,
  headers, timeout_seconds, tries, retry_writes, keep_fields, failure_line, confirm_first, created_at::text, updated_at::text`;

export type ActionRow = {
  id: string;
  name: string;
  description: string;
  kind: 'read' | 'write';
  method: ActionSettings['method'];
  url: string;
  inputs: ActionInputDef[];
  access_type: ActionSettings['access']['type'];
  access_header: string | null;
  secret_id: string | null;
  headers: { name: string; value: string }[];
  timeout_seconds: number;
  tries: number;
  retry_writes: boolean;
  keep_fields: string[];
  failure_line: string;
  confirm_first: boolean;
  created_at: string;
  updated_at: string;
};

export const settingsOf = (r: ActionRow): ActionSettings => ({
  name: r.name,
  description: r.description,
  kind: r.kind,
  method: r.method,
  url: r.url,
  inputs: r.inputs,
  access: { type: r.access_type, secretId: r.secret_id, headerName: r.access_header },
  headers: r.headers,
  timeoutSeconds: r.timeout_seconds,
  tries: r.tries,
  retryWrites: r.retry_writes,
  keepFields: r.keep_fields,
  failureLine: r.failure_line,
  confirmFirst: r.confirm_first,
});
