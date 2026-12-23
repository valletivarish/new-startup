import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import GlobalError from './global-error';

// Vitest compiles TSX with the classic runtime (same shim as components/candidates/person-state.test.ts).
Object.assign(globalThis, { React });

describe('global error page', () => {
  it('brings its own page and says what happened, with a way to try again and the error’s reference', () => {
    const error = Object.assign(new Error('layout broke'), { digest: 'abc123' });
    const html = renderToStaticMarkup(<GlobalError error={error} reset={() => {}} />);
    expect(html.startsWith('<html')).toBe(true);
    expect(html).toContain('Something went wrong');
    expect(html).toContain('Try again');
    expect(html).toContain('abc123');
  });
});
