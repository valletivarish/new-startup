import type { SourceManifest } from '../contract';

const typed: SourceManifest = {
  id: 'manual',
  order: 10,
  group: 'enter',
  label: 'Add one person',
  description: 'Type a name and mobile number.',
  tag: 'Typed in',
  permission: 'candidates.create',
  available: () => 'enabled',
};

export default typed;
