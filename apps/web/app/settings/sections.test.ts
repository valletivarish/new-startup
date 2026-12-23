import { describe, expect, it } from 'vitest';
import { LEGACY_SECTION, SETTINGS_SECTIONS, canOpenSources, menuSlugFor, settingsFallbackSlug, visibleSections, type SettingsContext } from './sections';

const ctx = (perms: string[], over: Partial<SettingsContext> = {}): SettingsContext => ({
  hasOrg: true,
  can: (p) => perms.includes(p),
  sourcesAvailable: true,
  hasProduct: () => true,
  ...over,
});
const slugs = (c: SettingsContext) => visibleSections(c).map((s) => s.slug);

describe('settings sections', () => {
  it('keeps the agreed order', () => {
    expect(SETTINGS_SECTIONS.map((s) => s.slug)).toEqual([
      'company', 'team', 'roles', 'calling', 'receptionist', 'do-not-call', 'billing', 'documents', 'connections', 'activity', 'account', 'advanced',
    ]);
  });

  it('shows For your programmer only with integrations.read', () => {
    expect(slugs(ctx([]))).not.toContain('advanced');
    expect(slugs(ctx(['integrations.read']))).toContain('advanced');
  });

  it('shows Connections with integrations.read, and opens the hiring-system page only when one can be connected', () => {
    expect(slugs(ctx(['integrations.read']))).toContain('connections');
    expect(slugs(ctx([]))).not.toContain('connections');
    expect(slugs(ctx(['integrations.read']))).not.toContain('sources');
    expect(canOpenSources(ctx(['integrations.read']))).toBe(true);
    expect(canOpenSources(ctx(['integrations.read'], { sourcesAvailable: false }))).toBe(false);
    expect(canOpenSources(ctx([]))).toBe(false);
  });

  it('keeps Connections open as the menu entry on the hiring-system page', () => {
    expect(menuSlugFor('sources')).toBe('connections');
    expect(menuSlugFor('company')).toBe('company');
  });

  it('gates Team and Activity, and leaves only Account without a company', () => {
    expect(slugs(ctx([]))).not.toContain('team');
    expect(slugs(ctx(['users.invite']))).toContain('team');
    expect(slugs(ctx(['audit.read']))).toContain('activity');
    expect(slugs(ctx(['users.read', 'audit.read', 'integrations.read'], { hasOrg: false }))).toEqual(['account']);
  });

  it('shows Members to anyone who can invite or see people, and What each person can do with roles.read', () => {
    expect(slugs(ctx(['roles.read']))).not.toContain('team');
    expect(slugs(ctx(['roles.read']))).toContain('roles');
    expect(slugs(ctx(['users.read']))).toContain('team');
    expect(slugs(ctx(['users.read']))).not.toContain('roles');
  });

  it('shows Do not call only with contacts.read', () => {
    expect(slugs(ctx([]))).not.toContain('do-not-call');
    expect(slugs(ctx(['contacts.read']))).toContain('do-not-call');
  });

  it('shows Incoming calls with organization.read and product access', () => {
    expect(slugs(ctx([]))).not.toContain('receptionist');
    expect(slugs(ctx(['organization.read']))).toContain('receptionist');
    expect(slugs(ctx(['organization.read'], { hasProduct: () => false }))).not.toContain('receptionist');
  });

  it('shows Billing only with usage.read', () => {
    expect(slugs(ctx([]))).not.toContain('billing');
    expect(slugs(ctx(['usage.read']))).toContain('billing');
  });

  it('shows Documents only with knowledge.read', () => {
    expect(slugs(ctx([]))).not.toContain('documents');
    expect(slugs(ctx(['knowledge.read']))).toContain('documents');
  });

  it('sends someone without a company to Your account, everyone else to the first part they have', () => {
    expect(settingsFallbackSlug(ctx([], { hasOrg: false }))).toBe('account');
    expect(settingsFallbackSlug(ctx([]))).toBe('company');
  });

  it('maps the old ?section= values', () => {
    expect(LEGACY_SECTION).toEqual({
      workspace: 'company', team: 'team', access: 'roles', activity: 'activity',
      connected: 'connections', developers: 'advanced', account: 'account',
    });
  });
});
