'use client';

import { UserInitials } from '@/components/shared/user-initials';
import { Checkbox } from '@/components/ui/checkbox';
import { StatusBadge } from '@/components/ui/state-tag';
import { ListCell, ListRow, ListRowPrimary } from '@/components/ui/strip';
import { formatPhone } from '@/lib/format';
import type { Contact } from './api';
import { cantCallLabel, outcomeLabel, phoneText } from './labels';

export function ContactRow({ row, open, checked, onCheck }: { row: Contact; open: boolean; checked: boolean; onCheck: ((on: boolean) => void) | undefined }) {
  const consent = row.consent.service.state;
  return (
    <ListRow
      selected={open}
      checkbox={onCheck ? <Checkbox aria-label={`Select ${row.name}`} checked={checked} onChange={(e) => onCheck(e.target.checked)} /> : undefined}
    >
      <ListRowPrimary
        avatar={<UserInitials name={row.name} />}
        title={row.name}
        meta={[phoneText(row, formatPhone), row.email, row.tags.length ? row.tags.join(', ') : null].filter(Boolean).join(' · ')}
        href={`/contacts/${row.id}`}
      />
      <ListCell kind="meta" className="truncate">
        {row.lastCall ? outcomeLabel(row.lastCall.outcome) || 'Called' : 'Not called'}
      </ListCell>
      <ListCell kind="tag">
        {row.blocked ? (
          <StatusBadge tone="danger">Do not call</StatusBadge>
        ) : !row.callable ? (
          <StatusBadge tone="neutral">{cantCallLabel(row)}</StatusBadge>
        ) : consent === 'given' ? (
          <StatusBadge tone="success">Yes</StatusBadge>
        ) : consent === 'withdrawn' ? (
          <StatusBadge tone="danger">Asked us to stop</StatusBadge>
        ) : (
          <StatusBadge tone="neutral">Not asked yet</StatusBadge>
        )}
      </ListCell>
    </ListRow>
  );
}
