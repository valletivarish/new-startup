import type { SourceManifest } from '../contract';

const zoho: SourceManifest = {
  id: 'zoho',
  order: 60,
  more: true,
  group: 'connect',
  label: 'Zoho Recruit',
  description: 'People from your linked Zoho job come in on their own.',
  tag: 'Zoho Recruit',
  permission: 'integrations.read',
  available: (ctx) => (ctx.zohoConnected ? 'enabled' : 'hidden'),
};

export default zoho;
