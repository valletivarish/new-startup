import { describe, expect, it } from 'vitest';
import { bodyOf, draftOf } from './action-draft';
import type { WebAction } from './api';

const saved = {
  id: 'a1',
  name: 'find_order',
  description: 'Looks up an order.',
  kind: 'read',
  method: 'GET',
  url: 'https://shop.example.com/orders/{orderNumber}',
  inputs: [],
  access: { type: 'bearer', secretId: 's1', headerName: null },
  headers: [],
  timeoutSeconds: 5,
  tries: 2,
  retryWrites: false,
  keepFields: [],
  failureLine: '',
  confirmFirst: false,
} as unknown as WebAction;

describe('bodyOf', () => {
  it('keeps the saved sign-in when the list of secrets has not loaded', () => {
    const body = bodyOf({ ...draftOf(saved), description: 'Changed.' }, [], saved);
    expect(body.access).toEqual({ type: 'bearer', secretId: 's1', headerName: null });
  });

  it('saves no sign-in when none was chosen', () => {
    const body = bodyOf({ ...draftOf(saved), secretId: '' }, [], saved);
    expect(body.access.type).toBe('none');
  });
});
