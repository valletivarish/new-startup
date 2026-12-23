import type { SourceManifest } from '../contract';

const api: SourceManifest = {
  id: 'api',
  order: 70,
  group: 'connect',
  label: 'Connect your other software',
  description: 'Your programmer can send candidates to HRVoice automatically.',
  more: true,
  tag: 'Another app',
  permission: 'integrations.read',
  available: () => 'enabled',
};

export default api;
