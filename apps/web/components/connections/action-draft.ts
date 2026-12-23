/** The form's state, and the body the server takes made from it. */

import { keepFieldsFrom, keepFieldsText, nameFromText, plainName } from './words';
import type { ActionBody, ActionInput, InputType, Secret, WebAction } from './api';

export interface DraftInput {
  name: string;
  type: InputType;
  required: boolean;
  description: string;
  maxLength: number;
  choicesText: string;
}
export interface Draft {
  label: string;
  labelEdited: boolean;
  description: string;
  kind: 'read' | 'write';
  url: string;
  method: ActionBody['method'];
  inputs: DraftInput[];
  secretId: string;
  headerName: string;
  headers: { name: string; value: string }[];
  timeoutSeconds: number;
  tries: number;
  retryWrites: boolean;
  keepText: string;
  failureLine: string;
  confirmFirst: boolean;
}

export const BLANK: Draft = {
  label: '',
  labelEdited: false,
  description: '',
  kind: 'read',
  url: '',
  method: 'GET',
  inputs: [],
  secretId: '',
  headerName: '',
  headers: [],
  timeoutSeconds: 5,
  tries: 2,
  retryWrites: false,
  keepText: '',
  failureLine: '',
  confirmFirst: false,
};
export const newInput = (name = ''): DraftInput => ({ name, type: 'text', required: true, description: '', maxLength: 200, choicesText: '' });

export function draftOf(a: WebAction | null): Draft {
  if (!a) return BLANK;
  return {
    label: plainName(a.name),
    labelEdited: false,
    description: a.description,
    kind: a.kind,
    url: a.url,
    method: a.method,
    inputs: a.inputs.map((i) => ({ name: i.name, type: i.type, required: i.required, description: i.description, maxLength: i.maxLength, choicesText: i.choices.join('\n') })),
    secretId: a.access.secretId ?? '',
    headerName: a.access.headerName ?? '',
    headers: a.headers.map((h) => ({ ...h })),
    timeoutSeconds: a.timeoutSeconds,
    tries: a.tries,
    retryWrites: a.retryWrites,
    keepText: keepFieldsText(a.keepFields),
    failureLine: a.failureLine,
    confirmFirst: a.confirmFirst,
  };
}

/** The body the server takes. The name stays as saved until the person changes the words. */
export function bodyOf(d: Draft, secrets: readonly Secret[], saved: WebAction | null): ActionBody {
  const secret = secrets.find((s) => s.id === d.secretId);
  return {
    name: !saved || d.labelEdited ? nameFromText(d.label) : saved.name,
    description: d.description.trim(),
    kind: d.kind,
    method: d.method,
    url: d.url.trim(),
    inputs: d.inputs.map(
      (i): ActionInput => ({
        name: i.name.trim(),
        type: i.type,
        required: i.required,
        description: i.description.trim(),
        maxLength: i.maxLength,
        choices: i.type === 'choice' ? i.choicesText.split('\n').map((c) => c.trim()).filter(Boolean) : [],
      }),
    ),
    access: secret
      ? { type: secret.kind, secretId: secret.id, headerName: secret.kind === 'header' ? d.headerName.trim() || null : null }
      : // The secrets list did not load: keep the saved sign-in rather than saving the action without one.
        d.secretId && saved?.access.secretId === d.secretId
        ? { type: saved.access.type, secretId: saved.access.secretId, headerName: saved.access.headerName ?? null }
        : { type: 'none', secretId: null, headerName: null },
    headers: d.headers.filter((h) => h.name.trim() || h.value.trim()).map((h) => ({ name: h.name.trim(), value: h.value })),
    timeoutSeconds: d.timeoutSeconds,
    tries: d.tries,
    retryWrites: d.retryWrites,
    keepFields: keepFieldsFrom(d.keepText),
    failureLine: d.failureLine.trim(),
    confirmFirst: d.confirmFirst,
  };
}

