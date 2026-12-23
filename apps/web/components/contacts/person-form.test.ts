import { describe, expect, it } from 'vitest';
import { placeErrors } from './person-form';

describe('placeErrors', () => {
  it('puts the server’s "person" errors in the alert, not nowhere', () => {
    expect(placeErrors([{ field: 'person', message: '“Mars/Base” isn’t a time zone we know.' }], true)).toEqual({ next: {}, form: '“Mars/Base” isn’t a time zone we know.' });
  });
  it('keeps box errors under their box, and never asks for a number that was typed', () => {
    const r = placeErrors([{ field: 'phone', message: 'Add a phone number.' }, { field: 'person', message: 'Phone number doesn’t look right.' }, { field: 'email', message: 'Bad email.' }], true);
    expect(r).toEqual({ next: { email: 'Bad email.' }, form: 'Phone number doesn’t look right.' });
    expect(placeErrors([{ field: 'phone', message: 'Add a phone number.' }], false).next.phone).toBe('Add a phone number.');
  });
});
