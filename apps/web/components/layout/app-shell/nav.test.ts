import { describe, expect, it } from 'vitest';
import { HIRING_USE_CASE } from '../../../lib/use-case-definitions';
import { adminLinks, buildNav, gate, isActive, isAppPath, routeHeader } from './nav';

describe('app shell nav', () => {
  const nav = buildNav(HIRING_USE_CASE.labels);

  it('has these items, in order', () => {
    expect(nav.main.map((i) => [i.href, i.label, i.permission])).toEqual([
      ['/jobs', 'Jobs', undefined],
      ['/people', 'Candidates', 'candidates.read'],
      ['/assistants', 'Assistants', 'agents.read'],
      ['/campaigns', 'Campaigns', 'campaigns.read'],
      ['/contacts', 'Contacts', 'contacts.read'],
      ['/calls', 'Calls', 'calls.read'],
      ['/reports', 'Reports', 'analytics.read'],
      ['/settings', 'Settings', undefined],
    ]);
  });

  it('names the groups: Hiring, Calls, then Reports and Settings with no name', () => {
    expect(nav.main.map((i) => i.group)).toEqual(['Hiring', 'Hiring', 'Calls', 'Calls', 'Calls', 'Calls', '', '']);
  });

  it('keeps the phone tab bar to five items plus More, so no label is cut and Campaigns and Contacts are reachable', () => {
    expect(nav.main.filter((i) => !i.desktopOnly).map((i) => i.label)).toEqual(['Jobs', 'Candidates', 'Assistants', 'Calls', 'Settings']);
    expect(nav.main.filter((i) => i.desktopOnly).map((i) => i.label)).toEqual(['Campaigns', 'Contacts', 'Reports']);
  });

  it('puts calls first and Jobs and Candidates under More on a phone for someone who came to call customers', () => {
    for (const goal of ['customers', 'phone'] as const) {
      const n = buildNav(HIRING_USE_CASE.labels, undefined, goal).main;
      expect(n.map((i) => i.label)).toEqual(['Assistants', 'Campaigns', 'Contacts', 'Calls', 'Jobs', 'Candidates', 'Reports', 'Settings']);
      expect(n.filter((i) => !i.desktopOnly).map((i) => i.label)).toEqual(['Assistants', 'Campaigns', 'Contacts', 'Calls', 'Settings']);
    }
    expect(buildNav(HIRING_USE_CASE.labels, undefined, 'hiring').main.map((i) => i.label)).toEqual(nav.main.map((i) => i.label));
  });

  it('keeps the platform pages out of the sidebar and gated to the platform owner', () => {
    expect(adminLinks.map((i) => [i.href, i.label])).toEqual([
      ['/admin/costs', 'Costs'],
      ['/admin/support', 'Support inbox'],
      ['/admin/agents', 'Agents'],
      ['/admin/numbers', 'Calling numbers'],
    ]);
    expect(gate(adminLinks, ['candidates.read'])).toEqual([]);
    expect(gate(adminLinks, ['platform.admin'])).toHaveLength(4);
  });

  it('marks an item active on its page and the pages under it only', () => {
    expect(isActive('/jobs/abc/review', '/jobs')).toBe(true);
    expect(isActive('/jobs/abc/candidates', '/jobs')).toBe(true);
    expect(isActive('/jobsboard', '/jobs')).toBe(false);
    expect(isActive('/jobs/abc/review', '/people')).toBe(false);
    expect(isActive('/settings/team', '/settings')).toBe(true);
  });

  it('knows which paths live inside the app frame', () => {
    for (const path of ['/jobs', '/assistants', '/assistants/abc/setup', '/jobs/abc/review', '/people', '/settings/team', '/admin/agents/new', '/admin/costs']) {
      expect(isAppPath(path)).toBe(true);
    }
    for (const path of ['/', '/login', '/privacy', '/c/abc', '/design-system', '/jobsearch']) {
      expect(isAppPath(path)).toBe(false);
    }
  });

  it('names the header on routes whose heading needs no data', () => {
    expect(routeHeader('/admin/costs')).toEqual({ title: 'Costs' });
    expect(routeHeader('/admin/agents/new').breadcrumb?.map((c) => c.label)).toEqual(['Agents', 'Set up an agent']);
    expect(routeHeader('/jobs')).toEqual({});
  });

  it('holds gated items as pending until permissions are known, then filters them', () => {
    expect(gate(nav.main, undefined).map((i) => [i.label, i.pending])).toEqual([
      ['Jobs', false],
      ['Candidates', true],
      ['Assistants', true],
      ['Campaigns', true],
      ['Contacts', true],
      ['Calls', true],
      ['Reports', true],
      ['Settings', false],
    ]);
    expect(gate(nav.main, ['candidates.read']).map((i) => i.label)).toEqual(['Jobs', 'Candidates', 'Settings']);
    // No workspace: only the ungated items.
    expect(gate(nav.main, null).map((i) => i.label)).toEqual(['Jobs', 'Settings']);
  });
});
