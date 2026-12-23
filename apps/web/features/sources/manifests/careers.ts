import type { SourceManifest } from '../contract';

const careers: SourceManifest = {
  id: 'careers_form',
  order: 50,
  more: true,
  group: 'share',
  label: 'From your careers page',
  description: 'Applicants ask for a call on your website and appear here.',
  tag: 'Careers page',
  permission: 'candidates.create',
  available: () => 'enabled',
};

export default careers;
