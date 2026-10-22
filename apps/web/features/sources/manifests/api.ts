import type { SourceManifest } from '../contract';

const api: SourceManifest = {
  id: 'api',
  order: 70,
  group: 'connect',
  label: 'Send from your own system',
  description: 'Your developers can add people with the API.',
  tag: 'API',
  permission: 'integrations.read',
  available: () => 'enabled',
};

export default api;
