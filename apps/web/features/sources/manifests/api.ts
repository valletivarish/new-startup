import type { SourceManifest } from '../contract';

const api: SourceManifest = {
  id: 'api',
  order: 70,
  group: 'connect',
  label: 'Connect your other software',
  description: 'Your IT team can send candidates to HRVoice automatically.',
  tag: 'API',
  permission: 'integrations.read',
  available: () => 'enabled',
};

export default api;
