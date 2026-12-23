/** The routes of apps/api/src/{connections,actions}: connections, web actions, secrets and email templates. */

import { call } from '@/lib/api';

export type ConnectionKind = 'calendar' | 'records' | 'email';
export type ConnectionStatus = 'connected' | 'needs_attention' | 'not_connected';

export interface BookingHours {
  openHour: number;
  closeHour: number;
  workDays: number[];
}

export interface Connection {
  kind: ConnectionKind;
  label: string;
  status: ConnectionStatus;
  /** The server's own sentence for a state that is not "Connected". */
  message: string | null;
  checkedAt: string | null;
  calendar?: {
    account: string | null;
    calendarName: string | null;
    bookingHours: BookingHours;
    connectAvailable: boolean;
  };
}

export const CONNECTIONS_KEY = ['connections'] as const;
export const getConnections = () => call<{ items: Connection[] }>('/backend/connections');
export const checkConnection = (kind: ConnectionKind) => call<{ items: Connection[] }>(`/backend/connections/${kind}/check`, { method: 'POST' });
export const saveCalendarHours = (hours: BookingHours) =>
  call<{ items: Connection[] }>('/backend/connections/calendar/hours', { method: 'PUT', body: JSON.stringify(hours) });
export const connectCalendar = () =>
  call<{ url: string }>('/backend/receptionist/connect', { method: 'POST', body: JSON.stringify({ returnTo: 'connections' }) });
export const disconnectCalendar = () => call<void>('/backend/receptionist/account', { method: 'DELETE' });

// Web actions (BRD 05 4.2).
export type InputType = 'text' | 'number' | 'yes_no' | 'choice';
export interface ActionInput {
  name: string;
  type: InputType;
  required: boolean;
  description: string;
  maxLength: number;
  choices: string[];
}
export interface ActionAccess {
  type: 'none' | 'bearer' | 'basic' | 'header';
  secretId: string | null;
  headerName: string | null;
}
export interface ActionBody {
  name: string;
  description: string;
  kind: 'read' | 'write';
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  url: string;
  inputs: ActionInput[];
  access: ActionAccess;
  headers: { name: string; value: string }[];
  timeoutSeconds: number;
  tries: number;
  retryWrites: boolean;
  keepFields: string[];
  failureLine: string;
  confirmFirst: boolean;
}
export interface WebAction extends ActionBody {
  id: string;
  secretName: string | null;
  usedBy: { id: string; name: string }[];
  lastRun: { status: string; at: string } | null;
  createdAt: string;
  updatedAt: string;
}
export interface ActionTestResult {
  needsConfirmation?: boolean;
  warning?: string;
  ok?: boolean;
  sent?: { method: string; url: string; headers: Record<string, string>; body: string | null } | null;
  status?: number | null;
  reply?: string;
  assistantSees?: string;
  ms?: number;
  reason?: string | null;
}

export const ACTIONS_KEY = ['actions'] as const;
export const listActions = () => call<{ actions: WebAction[] }>('/backend/actions');
export const createAction = (body: ActionBody) => call<WebAction>('/backend/actions', { method: 'POST', body: JSON.stringify(body) });
export const updateAction = (id: string, body: ActionBody) => call<WebAction>(`/backend/actions/${id}`, { method: 'PUT', body: JSON.stringify(body) });
export const deleteAction = (id: string) => call<void>(`/backend/actions/${id}`, { method: 'DELETE' });
export const testAction = (id: string, input: { inputs: Record<string, string | number | boolean>; callerNumber?: string; confirmed?: boolean }) =>
  call<ActionTestResult>(`/backend/actions/${id}/test`, { method: 'POST', body: JSON.stringify(input) });

// Secrets (4.3): no route ever returns a value.
export type SecretKind = 'bearer' | 'header' | 'basic';
export interface Secret {
  id: string;
  name: string;
  kind: SecretKind;
  createdAt: string;
  updatedAt: string;
  usedBy: { id: string; name: string }[];
}
export const SECRETS_KEY = ['secrets'] as const;
export const listSecrets = () => call<{ secrets: Secret[] }>('/backend/secrets');
export const createSecret = (body: { name: string; kind: SecretKind; value: string; username?: string }) =>
  call<Secret>('/backend/secrets', { method: 'POST', body: JSON.stringify(body) });
export const replaceSecret = (id: string, body: { value: string; username?: string }) =>
  call<Secret>(`/backend/secrets/${id}`, { method: 'PUT', body: JSON.stringify(body) });
export const deleteSecret = (id: string) => call<void>(`/backend/secrets/${id}`, { method: 'DELETE' });

// Email templates.
export interface EmailTemplate {
  id: string;
  name: string;
  subject: string;
  body: string;
  sendTo: 'caller_address' | 'team_address';
  teamAddress: string | null;
  updatedAt: string;
}
export type EmailTemplateBody = Omit<EmailTemplate, 'id' | 'updatedAt'>;
export const TEMPLATES_KEY = ['email-templates'] as const;
export const listTemplates = () => call<{ items: EmailTemplate[]; emailConnected: boolean; message: string }>('/backend/email-templates');
export const createTemplate = (body: EmailTemplateBody) => call<EmailTemplate>('/backend/email-templates', { method: 'POST', body: JSON.stringify(body) });
export const updateTemplate = (id: string, body: Partial<EmailTemplateBody>) =>
  call<EmailTemplate>(`/backend/email-templates/${id}`, { method: 'PATCH', body: JSON.stringify(body) });
export const deleteTemplate = (id: string) => call<void>(`/backend/email-templates/${id}`, { method: 'DELETE' });
