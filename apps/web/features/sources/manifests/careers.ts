import type { SourceManifest } from '../contract';

const careers: SourceManifest = {
  id: 'careers_form',
  order: 50,
  group: 'share',
  label: 'Careers page form',
  description: 'Applicants apply on your own website and land here.',
  tag: 'Careers page',
  permission: 'candidates.create',
  available: () => 'enabled',
};

export default careers;
