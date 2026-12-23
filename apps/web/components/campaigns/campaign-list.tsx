import { ListCell, ListRow, ListRowPrimary, ListRows } from '@/components/ui/strip';
import type { Campaign } from './api';
import { StateBadge } from './campaign-page';
import { calledText, minutesWord, openPath, when } from './words';

/**
 * Every campaign as a row, the way assistants are: its name, then the assistant and when it was made (two campaigns with one
 * name are told apart by when they were made), how far it has got, the minutes it used when this person may see them, and its state.
 */
export function CampaignList({ campaigns }: { campaigns: Campaign[] }) {
  const minutes = campaigns.some((c) => c.minutesUsed !== null);
  return (
    <ListRows
      aria-label="Campaigns"
      columns={`minmax(0,2.2fr) minmax(0,1.2fr) ${minutes ? 'minmax(0,0.9fr) ' : ''}auto`}
      header={
        <>
          <span>Campaign</span>
          <span>Called</span>
          {minutes ? <span>Minutes used</span> : null}
          <span>State</span>
        </>
      }
    >
      {campaigns.map((c) => (
        <ListRow key={c.id}>
          <ListRowPrimary title={c.name} meta={[c.assistant?.name ?? 'No assistant', `Created ${when(c.createdAt)}`].join(' · ')} href={openPath(c)} />
          <ListCell>{calledText(c)}</ListCell>
          {minutes ? <ListCell className="max-md:hidden">{c.state === 'draft' || c.minutesUsed === null ? '' : minutesWord(c.minutesUsed)}</ListCell> : null}
          <ListCell kind="tag">
            <StateBadge state={c.state} />
          </ListCell>
        </ListRow>
      ))}
    </ListRows>
  );
}
