import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { createElement as h } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { IncomingCalls } from './incoming-calls';

function render(incomingNumber: string | null) {
  const client = new QueryClient();
  client.setQueryData(['organization-settings'], {
    autoAdvanceMeetsAll: false,
    defaultVoice: 'kore',
    callingHours: { startHour: 9, endHour: 20 },
    callAgainTimes: 2,
    incomingNumber,
    companyNumber: '+918041234567',
  });
  return renderToStaticMarkup(h(QueryClientProvider, { client }, h(IncomingCalls, { canEdit: true })));
}

describe('IncomingCalls', () => {
  it('asks for the company number first, then where to forward it, with tappable codes', () => {
    const html = render('+918069000001');
    expect(html).toContain('Your phone number');
    expect(html.indexOf('Your business number')).toBeLessThan(html.indexOf('Forward it to this number'));
    expect(html).toContain('value="+918041234567"');
    expect(html).toContain('**21*+918069000001#');
    expect(html).toContain('**67*+918069000001#');
    expect(html).toContain('**61*+918069000001#');
    expect(html).toContain('href="tel:**21*+918069000001%23"');
    expect(html).toContain('your phone company can confirm');
  });

  it('says plainly when no number is assigned yet', () => {
    const html = render(null);
    expect(html).toContain('will appear here when real calls are switched on');
    expect(html).toContain('**21*+918069000001#');
  });
});
