/** The Settings menu: one entry per real route under /settings, in display order. */

export interface SettingsContext {
  hasOrg: boolean;
  can: (permission: string) => boolean;
  /** A hiring system can be connected here, or one already is. */
  sourcesAvailable: boolean;
  /** This person may use the product (the products on their membership; owners and admins have all). */
  hasProduct: (id: string) => boolean;
}

export interface SettingsSection {
  slug: string;
  label: string;
  /** Needs a company (everything except Your account). */
  permission?: string;
  visible?: (ctx: SettingsContext) => boolean;
}

export const SETTINGS_SECTIONS: readonly SettingsSection[] = [
  { slug: 'company', label: 'General' },
  { slug: 'team', label: 'Members', visible: (c) => c.can('users.read') || c.can('users.invite') },
  { slug: 'roles', label: 'What each person can do', permission: 'roles.read' },
  { slug: 'calling', label: 'Calling' },
  {
    slug: 'receptionist',
    label: 'Incoming calls',
    permission: 'organization.read',
    visible: (c) => c.hasProduct('receptionvoice'),
  },
  { slug: 'do-not-call', label: 'Do not call', permission: 'contacts.read' },
  { slug: 'billing', label: 'Billing', permission: 'usage.read' },
  { slug: 'documents', label: 'Documents', permission: 'knowledge.read' },
  // The hiring-system page (/settings/sources) is opened from a row here; it has no menu entry of its own.
  { slug: 'connections', label: 'Connections', permission: 'integrations.read' },
  { slug: 'activity', label: 'Activity', permission: 'audit.read' },
  { slug: 'account', label: 'Your account' },
  { slug: 'advanced', label: 'For your programmer', permission: 'integrations.read' },
];

/** The hiring-system page: for someone who may read integrations, when a hiring system can be connected here or already is. */
export const canOpenSources = (ctx: SettingsContext): boolean => ctx.hasOrg && ctx.can('integrations.read') && ctx.sourcesAvailable;

/** The menu entry that is open: the hiring-system page sits under Connections. */
export const menuSlugFor = (current: string): string => (current === 'sources' ? 'connections' : current);

export function visibleSections(ctx: SettingsContext): SettingsSection[] {
  return SETTINGS_SECTIONS.filter((s) => {
    if (s.slug === 'account') return true;
    if (!ctx.hasOrg) return false;
    return (!s.permission || ctx.can(s.permission)) && (!s.visible || s.visible(ctx));
  });
}

/** Where someone without a company lands: the one part of Settings that is theirs, never a blank body. */
export const settingsFallbackSlug = (ctx: SettingsContext): string => visibleSections(ctx)[0]?.slug ?? 'account';

/** Old /settings?section= values to the page that now holds them. */
export const LEGACY_SECTION: Record<string, string> = {
  workspace: 'company',
  team: 'team',
  access: 'roles',
  activity: 'activity',
  connected: 'connections',
  developers: 'advanced',
  account: 'account',
};
