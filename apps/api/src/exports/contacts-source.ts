/**
 * Contacts as a file (G13): one row a person, from a list of ids, one list, or the same filter as the People
 * screen. The person's latest call gives the last result, the summary and the saved answers.
 */

import { sql } from '@platform/db';

import { ApiError } from '../errors.js';
import { contactWhere, type ContactFilter } from '../contacts/contact-filter.js';
import { loadFieldDefs } from '../contacts/contacts.service.js';
import { savedAnswers } from '../privacy/export.js';
import { istStamp, packCursor, transcriptText, unpackCursor, yesNo, cellOf, type Holds, type Rec, type Source, type Tx } from './source.js';

export type ContactsRequest = { ids: string[] } | { listId: string } | { filter: ContactFilter };

type Row = {
  id: string; cursor_at: string; name: string; phone: string; email: string | null; language: string | null; time_zone: string | null;
  tags: string[] | null; fields: Record<string, unknown> | null; service: boolean | null; promotional: boolean | null; blocked: boolean;
  call_id: string | null; call_at: string | null; outcome: string | null; summary: string | null; results: unknown; structured_answers: unknown;
  criteria: unknown; cfg_fields: unknown; cfg_outcomes: unknown; has_recording: boolean | null; transcript: unknown;
};

const consent = (v: boolean | null) => (v === true ? 'Given' : v === false ? 'Withdrawn' : 'None');

export async function contactsSource(tx: Tx, org: string, req: ContactsRequest, holds: Holds, apiUrl: string): Promise<Source> {
  const defs = [...(await loadFieldDefs(tx, org)).values()];
  let where;
  if ('ids' in req) {
    where = sql`c.organization_id = ${org} and c.id = any(array[${sql.join(req.ids.map((i) => sql`${i}::uuid`), sql`, `)}])`;
  } else {
    if ('listId' in req) {
      const found = await tx.execute(sql`select 1 from contact_lists where id = ${req.listId} and organization_id = ${org}`);
      if (!found[0]) throw ApiError.notFound('List');
    }
    const filter: ContactFilter = 'listId' in req ? { listId: req.listId } : req.filter;
    where = contactWhere(filter, { organizationId: org, canSearchPhone: holds.phone, fieldDefs: new Map(defs.map((d) => [d.key, d])) });
  }

  const link = (id: string) => `${apiUrl.replace(/\/$/, '')}/calls/${id}/recording`;

  return {
    headHeaders: [
      'Name',
      ...(holds.phone ? ['Phone', 'Email'] : []),
      'Language', 'Time zone', 'Tags', 'Agreed to calls', 'Agreed to promotional calls', 'On the do-not-call list',
      ...defs.map((d) => d.label),
      'Last call', 'Last result', 'Summary',
    ],
    tailHeaders: [...(holds.transcripts ? ['Transcript'] : []), ...(holds.recordings ? ['Recording link'] : [])],

    async count(t) {
      return (await t.execute<{ n: number }>(sql`select count(*)::int as n from contacts c where ${where}`))[0]?.n ?? 0;
    },

    async fetch(t, after, limit, light) {
      const cur = after ? unpackCursor(after) : null;
      const rows = await t.execute<Row>(sql`
        select c.id, c.created_at::text as cursor_at, c.name, c.phone, c.email, c.language, c.time_zone, c.tags, c.fields,
               (select cc.granted from contact_consents cc where cc.organization_id = c.organization_id and cc.contact_id = c.id
                  and cc.purpose = 'service' order by cc.created_at desc, cc.id desc limit 1) as service,
               (select cc.granted from contact_consents cc where cc.organization_id = c.organization_id and cc.contact_id = c.id
                  and cc.purpose = 'promotional' order by cc.created_at desc, cc.id desc limit 1) as promotional,
               exists (select 1 from suppressions s where s.organization_id = c.organization_id and s.phone = c.phone) as blocked,
               l.id as call_id, l.started_at::text as call_at, l.outcome, l.summary, l.results, l.structured_answers,
               l.criteria, l.cfg_fields, l.cfg_outcomes, l.has_recording,
               ${holds.transcripts && !light ? sql`l.transcript` : sql`null::jsonb`} as transcript
        from contacts c
        left join lateral (
          select v.id, v.started_at, v.outcome, v.summary, v.results, v.structured_answers,
                 v.provision_snapshot->'evaluationCriteria' as criteria,
                 av.configuration->'fields' as cfg_fields, av.configuration->'outcomes' as cfg_outcomes,
                 v.recording_key is not null as has_recording,
                 ${holds.transcripts && !light ? sql`v.transcript` : sql`null::jsonb`} as transcript
          from voice_sessions v
          left join agent_sessions s on s.id = v.session_id
          left join agent_versions av on av.id = s.agent_version_id
          where v.organization_id = c.organization_id and v.contact_id = c.id
          order by v.started_at desc nulls last, v.id desc limit 1
        ) l on true
        where ${where} ${cur ? sql`and (c.created_at, c.id) < (${cur[0]}::timestamptz, ${cur[1]}::uuid)` : sql``}
        order by c.created_at desc, c.id desc
        limit ${limit}`);

      return rows.map((r): Rec => {
        const outcomes = Array.isArray(r.cfg_outcomes) ? (r.cfg_outcomes as { code?: string; label?: string }[]) : [];
        const result = r.outcome ? (outcomes.find((o) => o.code === r.outcome)?.label ?? r.outcome) : '';
        return {
          cursor: packCursor(r.cursor_at, r.id),
          head: [
            r.name,
            ...(holds.phone ? [r.phone, r.email ?? ''] : []),
            r.language ?? '', r.time_zone ?? '', (r.tags ?? []).join('; '), consent(r.service), consent(r.promotional), yesNo(r.blocked),
            ...defs.map((d) => cellOf(r.fields?.[d.key])),
            istStamp(r.call_at), result, r.summary ?? '',
          ],
          answers: r.call_id ? savedAnswers({ results: r.results, structured_answers: r.structured_answers, fields: r.cfg_fields, criteria: r.criteria }) : {},
          tail: [
            ...(holds.transcripts ? [transcriptText(r.transcript)] : []),
            ...(holds.recordings ? [r.call_id && r.has_recording ? link(r.call_id) : ''] : []),
          ],
        };
      });
    },
  };
}
