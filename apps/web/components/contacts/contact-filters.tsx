'use client';

/** The Contacts filters: search, list and OK to call; tag, do-not-call, last result and one own field, plus saved filters. Every part must match. */

import { SearchInput, Input, Select } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import type { Dispatch, SetStateAction } from 'react';
import type { ContactField, ContactFilter, ContactList, ContactView } from './api';
import { MoreFilters } from '@/components/shared/more-filters';
import { ManageViews } from './filter-dialogs';
import { filterChips, isUnfiltered, outcomeLabel } from './labels';

export function ContactFilters({
  draft,
  setDraft,
  filter,
  setFilter,
  tags,
  results,
  lists,
  fields,
  views,
  canSeeNumbers,
  canCreate,
  canUpdate,
  onSave,
}: {
  draft: string;
  setDraft: (v: string) => void;
  filter: ContactFilter;
  setFilter: Dispatch<SetStateAction<ContactFilter>>;
  tags: string[];
  results: string[];
  lists: ContactList[];
  fields: ContactField[];
  views: ContactView[];
  canSeeNumbers: boolean;
  canCreate: boolean;
  canUpdate: boolean;
  onSave: () => void;
}) {
  const setPart = (part: Partial<ContactFilter>) => setFilter((f) => ({ ...f, ...part }));
  const unfiltered = isUnfiltered(filter);
  const chips = filterChips(filter, {
    list: lists.find((l) => l.id === filter.listId)?.name,
    fields: Object.fromEntries(fields.map((f) => [f.key, f.label])),
  });
  const ownField = Object.keys(filter.fields ?? {})[0] ?? '';
  const ownDef = fields.find((f) => f.key === ownField);
  return (
    <div className="grid gap-3">
      <div className="grid grid-cols-2 gap-3 sm:flex">
        <SearchInput
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          placeholder={canSeeNumbers ? 'Search by name, email or mobile' : 'Search by name or email'}
          aria-label={canSeeNumbers ? 'Search contacts by name, email or mobile' : 'Search contacts by name or email'}
          className="max-sm:col-span-2 sm:max-w-sm"
        />
        <Select value={filter.listId ?? ''} onChange={(e) => setPart({ listId: e.target.value || undefined })} aria-label="List" className="sm:w-52">
          <option value="">Any list</option>
          {lists.map((l) => (
            <option key={l.id} value={l.id}>
              {l.name} ({l.count})
            </option>
          ))}
        </Select>
        <Select
          value={filter.consent ?? ''}
          onChange={(e) => setPart({ consent: (e.target.value || undefined) as ContactFilter['consent'] })}
          aria-label="OK to call"
          className="sm:w-56"
        >
          <option value="">Any answer</option>
          <option value="given">Yes</option>
          <option value="withdrawn">Asked us to stop</option>
          <option value="none">Not asked yet</option>
        </Select>
      </div>
      {!canSeeNumbers ? <p className="m-0 text-meta text-text-3">Searching by mobile number is off, because you can’t see numbers.</p> : null}
      <MoreFilters inUse={[filter.tag, filter.blocked !== undefined, filter.outcome, ownField].filter(Boolean).length}>
        <Select value={filter.tag ?? ''} onChange={(e) => setPart({ tag: e.target.value || undefined })} aria-label="Tag" className="sm:w-44">
          <option value="">Any tag</option>
          {[...new Set([...(filter.tag ? [filter.tag] : []), ...tags])].map((t) => (
            <option key={t} value={t}>
              {t}
            </option>
          ))}
        </Select>
        <Select
          value={filter.blocked === undefined ? '' : filter.blocked ? 'yes' : 'no'}
          onChange={(e) => setPart({ blocked: e.target.value === '' ? undefined : e.target.value === 'yes' })}
          aria-label="Do-not-call list"
          className="sm:w-52"
        >
          <option value="">Any do-not-call status</option>
          <option value="yes">On the do-not-call list</option>
          <option value="no">Not on the list</option>
        </Select>
        <Select value={filter.outcome ?? ''} onChange={(e) => setPart({ outcome: e.target.value || undefined })} aria-label="Last result" className="sm:w-48">
          <option value="">Any last result</option>
          {[...new Set([...(filter.outcome ? [filter.outcome] : []), ...results])].map((o) => (
            <option key={o} value={o}>
              {outcomeLabel(o)}
            </option>
          ))}
        </Select>
        {fields.length > 0 ? (
          <div className={ownDef ? 'flex gap-3 max-sm:col-span-2' : 'flex gap-3'}>
            <Select
              value={ownField}
              onChange={(e) => setPart({ fields: e.target.value ? { [e.target.value]: '' } : undefined })}
              aria-label="Own field"
              className="sm:w-44"
            >
              <option value="">Any field</option>
              {fields.map((f) => (
                <option key={f.key} value={f.key}>
                  {f.label}
                </option>
              ))}
            </Select>
            {ownDef ? (
              ownDef.type === 'choice' || ownDef.type === 'boolean' ? (
                <Select
                  value={filter.fields?.[ownField] ?? ''}
                  onChange={(e) => setPart({ fields: { [ownField]: e.target.value } })}
                  aria-label={`${ownDef.label} is`}
                  className="sm:w-40"
                >
                  <option value="">Pick one</option>
                  {(ownDef.type === 'boolean' ? ['yes', 'no'] : ownDef.options).map((o) => (
                    <option key={o} value={o}>
                      {o}
                    </option>
                  ))}
                </Select>
              ) : (
                <Input
                  value={filter.fields?.[ownField] ?? ''}
                  onChange={(e) => setPart({ fields: { [ownField]: e.target.value } })}
                  aria-label={`${ownDef.label} is`}
                  className="sm:w-40"
                />
              )
            ) : null}
          </div>
        ) : null}
      </MoreFilters>
      <div className="flex flex-wrap items-center gap-2">
        {views.length > 0 ? (
          <Select
            value=""
            onChange={(e) => {
              const view = views.find((v) => v.id === e.target.value);
              if (!view) return;
              setDraft(view.filter.q ?? '');
              setFilter(view.filter);
            }}
            aria-label="Saved filters"
            className="sm:w-52"
          >
            <option value="">Saved filters</option>
            {views.map((v) => (
              <option key={v.id} value={v.id}>
                {v.name}
              </option>
            ))}
          </Select>
        ) : null}
        {!unfiltered && canCreate ? (
          <Button variant="secondary" size="sm" onClick={() => onSave()}>
            Save this filter
          </Button>
        ) : null}
        {!unfiltered ? (
          <Button
            variant="tertiary"
            size="sm"
            onClick={() => {
              setDraft('');
              setFilter({});
            }}
          >
            Clear filters
          </Button>
        ) : null}
        {views.length > 0 && canUpdate ? <ManageViews views={views} /> : null}
      </div>
      {chips.length > 0 ? <p className="m-0 text-meta text-text-3">{chips.join(' · ')}</p> : null}
    </div>
  );
}
