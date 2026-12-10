/** What a CSV download of the activity log covers, said in words and in the file name. */

type Kind = 'all' | 'stage';

const day = (iso: string) => {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(Date.UTC(y!, m! - 1, d!)).toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  });
};

/** "All dates", "From 1 Oct 2026", "Up to 22 Oct 2026" or "1 Oct 2026 to 22 Oct 2026". */
export function exportRangeLabel(from: string, to: string): string {
  if (from && to) return `${day(from)} to ${day(to)}`;
  if (from) return `From ${day(from)}`;
  if (to) return `Up to ${day(to)}`;
  return 'All dates';
}

/** The saved file's name: the dates it covers are in it, so two downloads never look alike. */
export function exportFileName(kind: Kind, from: string, to: string, today: string): string {
  const base = kind === 'stage' ? 'stage-moves' : 'activity-log';
  if (from && to) return `${base}-${from}-to-${to}.csv`;
  if (from) return `${base}-from-${from}.csv`;
  if (to) return `${base}-up-to-${to}.csv`;
  return `${base}-${today}.csv`;
}
