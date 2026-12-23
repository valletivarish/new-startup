import type { SourceManifest } from '../contract';

const csv: SourceManifest = {
  id: 'csv',
  order: 10,
  group: 'import',
  label: 'Upload a spreadsheet',
  description: 'Add many people at once from Excel or Google Sheets.',
  tag: 'Spreadsheet',
  permission: 'candidates.create',
  available: () => 'enabled',
};

export default csv;
