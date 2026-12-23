import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { describe, expect, it } from 'vitest';
import { REAL_CALLS_OFF, RealCallsOff } from './real-calls-off';

const render = (tickets: { subject: string; status: string }[] | undefined) => {
  const client = new QueryClient();
  if (tickets) client.setQueryData(['support', 'mine'], { tickets });
  return renderToStaticMarkup(h(QueryClientProvider, { client }, h(RealCallsOff)));
};

describe('RealCallsOff', () => {
  it('says the one sentence, with one button to ask, until a request exists', () => {
    const html = render([]);
    expect(html).toContain(REAL_CALLS_OFF);
    expect(html).toContain('Ask us to switch on real calls');
    expect(html).not.toContain('We have your request');
  });

  it('after a request (also after a reload) shows that it was received, and no button', () => {
    const html = render([{ subject: 'Switch on real calls', status: 'open' }]);
    expect(html).toContain('We have your request. We will email you.');
    expect(html).not.toContain('Ask us to switch on real calls');
  });

  it('asks again only when the earlier request was solved', () => {
    expect(render([{ subject: 'Switch on real calls', status: 'solved' }])).toContain('Ask us to switch on real calls');
    expect(render([{ subject: 'Something else', status: 'open' }])).toContain('Ask us to switch on real calls');
  });
});
