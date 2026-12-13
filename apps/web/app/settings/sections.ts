/** The Settings menu: one entry per real route under /settings, in display order. */

export interface SettingsContext {
  hasOrg: boolean;
  can: (permission: string) => boolean;
  /** A hiring system can be connected here, or one already is. */
  sourcesAvailable: boolean;
}

export interface SettingsSection {
  slug: string;
  label: string;
  /** Menu group: the workspace's settings, or the person's own. */
  group: 'workspace' | 'you';
  /** Needs a workspace (everything except Your account). */
  permission?: string;
  visible?: (ctx: SettingsContext) => boolean;
}

export const SETTINGS_SECTIONS: readonly SettingsSection[] = [
  { slug: 'company', label: 'General', group: 'workspace' },
  { slug: 'team', label: 'Members', group: 'workspace', visible: (c) => c.can('users.read') || c.can('users.invite') },
  { slug: 'roles', label: 'Access levels', group: 'workspace', permission: 'roles.read' },
  { slug: 'calling', label: 'Calling', group: 'workspace' },
  { slug: 'documents', label: 'Company documents', group: 'workspace', permission: 'knowledge.read' },
  {
    slug: 'sources',
    label: 'Connected systems',
    group: 'workspace',
    permission: 'integrations.read',
    visible: (c) => c.sourcesAvailable,
  },
  { slug: 'activity', label: 'Activity log', group: 'workspace', permission: 'audit.read' },
  { slug: 'advanced', label: 'Developers', group: 'workspace', permission: 'integrations.read' },
  { slug: 'account', label: 'Your account', group: 'you' },
];

export function visibleSections(ctx: SettingsContext): SettingsSection[] {
  return SETTINGS_SECTIONS.filter((s) => {
    if (s.slug === 'account') return true;
    if (!ctx.hasOrg) return false;
    return (!s.permission || ctx.can(s.permission)) && (!s.visible || s.visible(ctx));
  });
}

/** Where someone without a workspace lands: the one part of Settings that is theirs, never a blank body. */
export const settingsFallbackSlug = (ctx: SettingsContext): string => visibleSections(ctx)[0]?.slug ?? 'account';

/** Old /settings?section= values to the page that now holds them. */
export const LEGACY_SECTION: Record<string, string> = {
  workspace: 'company',
  team: 'team',
  access: 'roles',
  activity: 'activity',
  connected: 'sources',
  developers: 'advanced',
  account: 'account',
};
