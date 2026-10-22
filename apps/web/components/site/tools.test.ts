import { describe, expect, it } from 'vitest';
import { integrationsAnswer, supportedTools, withoutNoCode } from './tools';

const ids = (flags: { zohoLive: boolean; noCodeLive: boolean }, group?: 'in' | 'out') =>
  supportedTools(flags)
    .filter((t) => !group || t.group === group)
    .map((t) => t.id);

describe('supportedTools', () => {
  it('shows only what is live when both flags are off', () => {
    expect(ids({ zohoLive: false, noCodeLive: false }, 'in')).toEqual(['careers', 'csv', 'manual', 'api', 'mcp']);
    expect(ids({ zohoLive: false, noCodeLive: false }, 'out')).toEqual(['dashboard', 'webhooks']);
  });

  it('adds Zoho Recruit only when its flag is on', () => {
    expect(ids({ zohoLive: true, noCodeLive: false })).toContain('zoho');
    expect(ids({ zohoLive: true, noCodeLive: false })).not.toContain('zapier');
  });

  it('adds the four no-code tools only when their flag is on', () => {
    const on = ids({ zohoLive: false, noCodeLive: true });
    expect(on).toEqual(expect.arrayContaining(['zapier', 'make', 'n8n', 'power-automate']));
    expect(on).not.toContain('zoho');
  });

  it('links a no-code tool to its listing only once the URL is known', () => {
    const tool = (url: string | null) =>
      supportedTools({ zohoLive: false, noCodeLive: true }, { zapier: url, make: null, n8n: null, 'power-automate': null }).find(
        (t) => t.id === 'zapier',
      );
    expect(tool(null)?.href).toBeNull();
    expect(tool('https://zapier.com/apps/hrvoice')?.href).toBe('https://zapier.com/apps/hrvoice');
  });

  it('never lists a tool that is not built', () => {
    const all = JSON.stringify(supportedTools({ zohoLive: true, noCodeLive: true })).toLowerCase();
    for (const name of ['keka', 'darwinbox', 'naukri', 'google sheets', 'slack', 'whatsapp', 'linkedin', 'indeed']) {
      expect(all).not.toContain(name);
    }
  });
});

describe('integrationsAnswer', () => {
  it('matches the tool list for the flags', () => {
    const off = integrationsAnswer({ zohoLive: false, noCodeLive: false });
    expect(off).not.toMatch(/Zoho|Zapier/);
    expect(off).toMatch(/CSV/);
    expect(integrationsAnswer({ zohoLive: true, noCodeLive: false })).toMatch(/Zoho Recruit/);
    expect(integrationsAnswer({ zohoLive: false, noCodeLive: true })).toMatch(/Zapier, Make, n8n and Power Automate/);
  });
});

describe('withoutNoCode', () => {
  const items = [{ href: '#mcp' }, { href: '#no-code' }, { href: '#errors' }];
  it('drops the no-code entry while its flag is off', () => {
    expect(withoutNoCode(items, { zohoLive: false, noCodeLive: false }).map((i) => i.href)).toEqual(['#mcp', '#errors']);
  });
  it('keeps every entry once the flag is on', () => {
    expect(withoutNoCode(items, { zohoLive: false, noCodeLive: true })).toEqual(items);
  });
});
