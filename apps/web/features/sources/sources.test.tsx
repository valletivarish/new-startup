import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import * as Menu from '@radix-ui/react-dropdown-menu';
import { describe, expect, it } from 'vitest';
import { menuSources, SourceOptions, sourcePanels, sources, sourceTag } from './index';
import type { SourceCtx, SourceManifest } from './contract';

const everything: SourceCtx = { can: () => true, zohoConnected: true };
const nothing: SourceCtx = { can: () => false, zohoConnected: false };
const ids = (ctx: SourceCtx) => menuSources(ctx).map((o) => o.manifest.id);

function menuHtml(ctx: SourceCtx) {
  return renderToStaticMarkup(
    createElement(
      Menu.Root,
      { open: true },
      createElement(Menu.Content, null, createElement(SourceOptions, { ctx, onPick: () => {} })),
    ),
  );
}

describe('sources', () => {
  it('maps every stored value to a plain tag', () => {
    expect(sourceTag('manual')).toBe('Typed in');
    expect(sourceTag('resume')).toBe('Resume');
    expect(sourceTag('csv')).toBe('Spreadsheet');
    expect(sourceTag('careers_form')).toBe('Careers page');
    expect(sourceTag('zoho')).toBe('Zoho Recruit');
    expect(sourceTag('api')).toBe('Another app');
    expect(sourceTag('link')).toBe('Link');
    expect(sourceTag(null)).toBe('Typed in');
    expect(sourceTag('something-new')).toBe('Added');
  });

  it('hides Zoho until it is connected, and anything the person may not do', () => {
    expect(ids({ ...everything, zohoConnected: false })).not.toContain('zoho');
    expect(ids(everything)).toContain('zoho');
    expect(ids(nothing)).toEqual([]);
  });

  it('gives every manifest a panel that loads', async () => {
    for (const m of sources.all()) {
      expect(sourcePanels[m.id], m.id).toBeTypeOf('function');
      expect((await sourcePanels[m.id]!()).default, m.id).toBeTypeOf('function');
    }
  });

  it('leads with the spreadsheet, then one person, and folds the ways that need a programmer under More ways', () => {
    expect(ids(everything).slice(0, 2)).toEqual(['csv', 'manual']);
    const html = menuHtml(everything);
    for (const { manifest } of menuSources(everything).filter((o) => !o.manifest.more)) {
      expect(html).toContain(manifest.label);
      expect(html).toContain(manifest.description);
    }
    expect(html).toContain('More ways');
    expect(html).not.toContain('Connect your other software');
  });

  it('a source registered later shows in the menu and as a row tag, with no consumer edited', () => {
    const email: SourceManifest = {
      id: 'email',
      order: 15,
      group: 'connect',
      label: 'Forward an email',
      description: 'Send resumes to a mailbox and they land here.',
      tag: 'Email',
      available: () => 'enabled',
    };
    sources.register(email);
    expect(ids(everything)).toContain('email');
    expect(menuHtml(everything)).toContain('Forward an email');
    expect(sourceTag('email')).toBe('Email');
  });
});
