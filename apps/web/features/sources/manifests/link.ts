import type { SourceManifest } from '../contract';

const link: SourceManifest = {
  id: 'link',
  order: 40,
  group: 'share',
  label: 'Send a link to the candidate',
  description: 'They enter their own name and number, and pick when to be called.',
  tag: 'Link',
  permission: 'candidates.create',
  available: () => 'enabled',
};

export default link;
