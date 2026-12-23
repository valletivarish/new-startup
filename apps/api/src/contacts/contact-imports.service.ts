/**
 * Bringing people in from a spreadsheet (G2 to G5, G10). Upload, check the mapping in a preview, then add.
 *
 * - Over 500 rows the work goes to the job queue and is done 500 at a time. Each batch is saved together
 *   with how far it got, so a restart carries on where it stopped and pressing "Add" twice changes nothing.
 * - A number already in Contacts is updated, never added twice; blank cells never erase; consent is only
 *   written for people who have none; the do-not-call list is read and never changed (G4, G10, G16).
 * - The file's text is kept only until the import finishes. Skipped rows are kept for the report.
 */

import { sql, withoutTenantContext, type Database } from '@platform/db';
import type { PgBoss } from 'pg-boss';

import { ApiError } from '../errors.js';
import { csvCell } from '../privacy/export.js';
import { parseDelimited, detectDelimiter, type Delimiter } from './delimited.js';
import { clean, readPerson, type FieldDef, type Person, type RawPerson } from './contact-values.js';
import { normalizeContactPhone } from './contact-phone.js';
import { loadFieldDefs, tenantOf, upsertPeople, type Actor, type Tx } from './contacts.service.js';

export const IMPORT_QUEUE = 'contacts.import';
export const MAX_IMPORT_BYTES = 10 * 1024 * 1024;
const MAX_IMPORT_COLUMNS = 200;
const MAX_IMPORT_CELL = 5000;
export const MAX_IMPORT_ROWS = 10_000;
/** Up to this many rows run inside the request; more go to the queue. */
export const INLINE_ROWS = 500;
const CHUNK_ROWS = 500;
const SYSTEM_USER = '00000000-0000-0000-0000-000000000000';
const DEFAULT_WORDING = 'Confirmed by the team when uploading a spreadsheet.';

export interface ImportJob {
  readonly organizationId: string;
  readonly userId: string;
  readonly importId: string;
}

export type Mapping = Record<string, string | null>;
const BASE_TARGETS = ['name', 'phone', 'email', 'language', 'timeZone', 'tags'] as const;

export interface Column {
  name: string;
  /** What we think this column is, from its heading. */
  target: string | null;
}

const ALIASES: Record<string, (typeof BASE_TARGETS)[number]> = {
  name: 'name', fullname: 'name', contactname: 'name', customername: 'name', personname: 'name', firstname: 'name', candidatename: 'name',
  phone: 'phone', phonenumber: 'phone', mobile: 'phone', mobilenumber: 'phone', mobileno: 'phone', cell: 'phone', cellphone: 'phone',
  whatsapp: 'phone', contactnumber: 'phone', tel: 'phone', telephone: 'phone', number: 'phone',
  email: 'email', emailaddress: 'email', mail: 'email', emailid: 'email',
  language: 'language', lang: 'language', preferredlanguage: 'language',
  timezone: 'timeZone', tz: 'timeZone',
  tags: 'tags', tag: 'tags', labels: 'tags',
};

function suggest(name: string, defs: ReadonlyMap<string, FieldDef>): string | null {
  const squashed = name.toLowerCase().replace(/[^a-z0-9]/g, '');
  if (ALIASES[squashed]) return ALIASES[squashed]!;
  for (const def of defs.values()) {
    if (squashed === def.key.replace(/_/g, '') || squashed === def.label.toLowerCase().replace(/[^a-z0-9]/g, '')) return `field:${def.key}`;
  }
  return null;
}

/** Unique, non-empty headings (a repeated one gets " (2)"). */
function headings(first: string[]): string[] {
  const seen = new Map<string, number>();
  return first.map((raw, i) => {
    const base = clean(raw) || `Column ${i + 1}`;
    const n = (seen.get(base) ?? 0) + 1;
    seen.set(base, n);
    return n === 1 ? base : `${base} (${n})`;
  });
}

interface Evaluated {
  /** The row's number in the spreadsheet (the heading is row 1). */
  row: number;
  cells: string[];
  /** E.164, when it could be read. */
  phone: string | null;
  person: Person | null;
  problems: string[];
}

function evaluate(data: string[][], names: string[], mapping: Mapping, defs: ReadonlyMap<string, FieldDef>): Evaluated[] {
  const columns = names.map((n, i) => ({ i, target: mapping[n] ?? null })).filter((c) => c.target && c.target !== 'ignore');
  return data.map((cells, index) => {
    const pick = (target: string) => columns.filter((c) => c.target === target).map((c) => clean(cells[c.i] ?? '')).filter(Boolean);
    const fields: Record<string, unknown> = {};
    for (const c of columns) {
      if (c.target!.startsWith('field:')) fields[c.target!.slice(6)] = clean(cells[c.i] ?? '');
    }
    const raw: RawPerson = {
      name: pick('name').join(' '),
      phone: pick('phone')[0] ?? '',
      email: pick('email')[0] ?? '',
      language: pick('language')[0] ?? '',
      timeZone: pick('timeZone')[0] ?? '',
      tags: pick('tags').flatMap((t) => t.split(/[,;|]/)).map((t) => t.trim()).filter(Boolean),
      fields,
    };
    const { person, problems } = readPerson(raw, defs);
    if (!raw.phone) problems.unshift('Phone number is missing.');
    return { row: index + 2, cells, phone: person.phone?.e164 ?? null, person, problems };
  });
}

interface Skip {
  row: number;
  reason: string;
  cells: string[];
}

const BLOCKED = 'On your do-not-call list.';
const REPEATED = 'The same number is in a later row; that row was used.';
const NO_NAME = 'Name is missing.';

/** Splits rows into the ones to save and the ones to skip, with the reason (needs the company's data). */
async function sort(tx: Tx, org: string, rows: readonly Evaluated[], lastRowOf: ReadonlyMap<string, number>) {
  const phones = [...new Set(rows.map((r) => r.phone).filter((p): p is string => !!p))];
  const asJson = JSON.stringify(phones);
  const [known, blocked] = await Promise.all([
    tx.execute<{ phone: string }>(sql`
      select phone from contacts where organization_id = ${org} and phone in (select jsonb_array_elements_text(${asJson}::jsonb))`),
    tx.execute<{ phone: string }>(sql`
      select phone from suppressions where organization_id = ${org} and phone in (select jsonb_array_elements_text(${asJson}::jsonb))`),
  ]);
  const existing = new Set(known.map((k) => k.phone));
  const blockedSet = new Set(blocked.map((b) => b.phone));
  const save: Evaluated[] = [];
  const fix: Skip[] = [];
  const stop: Skip[] = [];
  const repeated: Skip[] = [];
  for (const r of rows) {
    const skip = (reason: string) => ({ row: r.row, reason, cells: r.cells });
    if (r.phone && lastRowOf.get(r.phone) !== r.row) repeated.push(skip(REPEATED));
    else if (r.problems.length > 0) fix.push(skip(r.problems.join(' ')));
    else if (blockedSet.has(r.phone!)) stop.push(skip(BLOCKED));
    else if (!existing.has(r.phone!) && !r.person!.name) fix.push(skip(NO_NAME));
    else save.push(r);
  }
  return { save, fix, stop, repeated, existing };
}

const lastRows = (all: readonly Evaluated[]) => new Map(all.filter((r) => r.phone).map((r) => [r.phone!, r.row] as const));

type ImportRow = {
  id: string; status: string; file_name: string; delimiter: Delimiter; columns: Column[]; mapping: Mapping | null; total_rows: number;
  processed_rows: number; created_count: number; updated_count: number; skipped_count: number; agreed: boolean | null;
  consent_purpose: 'service' | 'promotional'; consent_wording: string | null; list_id: string | null; raw: string | null;
  error: string | null; created_at: string; finished_at: string | null; created_by_user_id: string | null;
};
const IMPORT_COLUMNS = sql`id, status, file_name, delimiter, columns, mapping, total_rows, processed_rows, created_count, updated_count,
  skipped_count, agreed, consent_purpose, consent_wording, list_id, raw, error, created_at::text, finished_at::text, created_by_user_id`;

const progress = (r: ImportRow) => ({
  id: r.id,
  status: r.status as 'uploaded' | 'previewed' | 'running' | 'done' | 'failed',
  fileName: r.file_name,
  totalRows: r.total_rows,
  processedRows: r.processed_rows,
  percent: r.total_rows === 0 ? 100 : Math.floor((r.processed_rows / r.total_rows) * 100),
  created: r.created_count,
  updated: r.updated_count,
  skipped: r.skipped_count,
  error: r.error,
  listId: r.list_id,
  createdAt: new Date(r.created_at).toISOString(),
  finishedAt: r.finished_at ? new Date(r.finished_at).toISOString() : null,
});

export interface ImportDeps {
  database: Database;
  /** Null when there is no worker (tests, a one-process setup): the work then runs in the request. */
  boss: PgBoss | null;
}

export function createContactImports(deps: ImportDeps) {
  const tenant = tenantOf(deps.database);

  async function load(tx: Tx, org: string, id: string, lock = false): Promise<ImportRow | null> {
    const rows = await tx.execute<ImportRow>(sql`select ${IMPORT_COLUMNS} from contact_imports where id = ${id} and organization_id = ${org} ${lock ? sql`for update` : sql``}`);
    return rows[0] ?? null;
  }

  const rowsOf = (imp: ImportRow) => {
    const all = parseDelimited(imp.raw ?? '', imp.delimiter);
    return { names: imp.columns.map((c) => c.name), data: all.slice(1) };
  };

  /** Works through the saved file 500 rows at a time; stops after `maxBatches` (tests stop it half way). */
  async function run(job: ImportJob, maxBatches = Infinity): Promise<'done' | 'running'> {
    const actor: Actor = { organizationId: job.organizationId, userId: job.userId };
    for (let batch = 0; batch < maxBatches; batch += 1) {
      const finished = await tenant(actor, async (tx) => {
        const imp = await load(tx, actor.organizationId, job.importId, true);
        if (!imp || imp.status !== 'running') return true;
        const defs = await loadFieldDefs(tx, actor.organizationId);
        const { names, data } = rowsOf(imp);
        const all = evaluate(data, names, imp.mapping ?? {}, defs);
        const start = imp.processed_rows;
        const end = Math.min(start + CHUNK_ROWS, all.length);
        const { save, fix, stop, repeated } = await sort(tx, actor.organizationId, all.slice(start, end), lastRows(all));

        const saved = await upsertPeople(
          tx,
          actor.organizationId,
          save.map((r) => ({ ...r.person!, phone: r.phone! })),
          'csv',
        );
        const ids = JSON.stringify(saved.map((s) => s.id));
        if (saved.length > 0 && imp.agreed) {
          // Only people with no record for this purpose get one: an older answer never replaces a newer one.
          await tx.execute(sql`
            insert into contact_consents (organization_id, contact_id, purpose, granted, source, wording, created_by_user_id)
            select ${actor.organizationId}::uuid, t.id::uuid, ${imp.consent_purpose}, true, 'import', ${imp.consent_wording},
                   (select id from users where id = ${imp.created_by_user_id}::uuid)
            from jsonb_array_elements_text(${ids}::jsonb) as t(id)
            where not exists (select 1 from contact_consents cc where cc.organization_id = ${actor.organizationId}
              and cc.contact_id = t.id::uuid and cc.purpose = ${imp.consent_purpose})`);
        }
        if (saved.length > 0 && imp.list_id) {
          await tx.execute(sql`
            -- In the order of the file: a campaign calls a list oldest first.
            insert into contact_list_members (organization_id, list_id, contact_id, added_at)
            select ${actor.organizationId}::uuid, ${imp.list_id}::uuid, t.id::uuid, now() + t.n * interval '1 microsecond'
            from jsonb_array_elements_text(${ids}::jsonb) with ordinality as t(id, n)
            on conflict do nothing`);
        }
        const skipped = [...fix, ...stop, ...repeated].sort((a, b) => a.row - b.row);
        const done = end >= all.length;
        // Counts, position and skipped rows move together, so a batch is either all in or not at all.
        await tx.execute(sql`
          update contact_imports set
            processed_rows = ${end},
            created_count = created_count + ${saved.filter((s) => s.inserted).length},
            updated_count = updated_count + ${saved.filter((s) => !s.inserted).length},
            skipped_count = skipped_count + ${skipped.length},
            skipped = skipped || ${JSON.stringify(skipped)}::jsonb,
            status = ${done ? 'done' : 'running'},
            raw = ${done ? sql`null` : sql`raw`},
            finished_at = ${done ? sql`now()` : sql`null`},
            updated_at = now()
          where id = ${imp.id} and organization_id = ${actor.organizationId}`);
        return done;
      });
      if (finished) return 'done';
    }
    return 'running';
  }

  async function get(actor: Actor, id: string) {
    return tenant(actor, async (tx) => {
      const imp = await load(tx, actor.organizationId, id);
      return imp ? progress(imp) : null;
    });
  }

  return {
    run,
    get,

    async upload(actor: Actor, file: { fileName: string; text: string }) {
      if (Buffer.byteLength(file.text, 'utf8') > MAX_IMPORT_BYTES) {
        throw ApiError.validation([{ field: 'file', message: `The file is bigger than ${MAX_IMPORT_BYTES / 1024 / 1024} MB. Split it into smaller files.` }]);
      }
      // An Excel or other binary file read as text: Postgres cannot store a NUL, and nothing in it is a person.
      if ([file.text, file.fileName].some((t) => t.includes('\0')) || file.text.startsWith('PK\u0003\u0004') || file.text.includes('\ufffd\ufffd\ufffd')) {
        throw ApiError.validation([{ field: 'file', message: 'This looks like a spreadsheet file, not a CSV. Save it as CSV and upload again.' }]);
      }
      // A Latin-1 file read as UTF-8 turns an accented letter into U+FFFD: refuse it rather than save a damaged name.
      if (file.text.includes('\ufffd')) {
        throw ApiError.validation([{ field: 'file', message: 'This file is not saved as UTF-8, so some letters would be damaged. Save it as CSV (UTF-8) and upload again.' }]);
      }
      const delimiter = detectDelimiter(file.text, file.fileName);
      const rows = parseDelimited(file.text, delimiter);
      if (rows.some((r) => r.length > MAX_IMPORT_COLUMNS || r.some((c) => c.length > MAX_IMPORT_CELL))) {
        throw ApiError.validation([{ field: 'file', message: `A row has more than ${MAX_IMPORT_COLUMNS} columns or a cell longer than ${MAX_IMPORT_CELL} characters. Check the file is a plain CSV.` }]);
      }
      if (rows.length < 2) throw ApiError.validation([{ field: 'file', message: 'The file has no rows to add. The first row should be the column headings.' }]);
      if (rows.length - 1 > MAX_IMPORT_ROWS) {
        throw ApiError.validation([{ field: 'file', message: `The file has ${rows.length - 1} rows. The most we take at once is ${MAX_IMPORT_ROWS}.` }]);
      }
      return tenant(actor, async (tx) => {
        const defs = await loadFieldDefs(tx, actor.organizationId);
        const names = headings(rows[0]!);
        const columns: Column[] = names.map((name) => ({ name, target: suggest(name, defs) }));
        // Headings we do not know (another language): the first column where every filled cell is a phone number is the
        // number, and the first left that is only words is the name. The person sees both before anything is added.
        const cells = (i: number) => rows.slice(1, 51).map((r) => (r[i] ?? '').trim()).filter(Boolean);
        const guess = (target: 'phone' | 'name', fits: (v: string) => boolean) => {
          if (columns.some((c) => c.target === target)) return;
          const at = columns.findIndex((c, i) => c.target === null && cells(i).length > 0 && cells(i).every(fits));
          if (at >= 0) columns[at]!.target = target;
        };
        if (!columns.some((c) => c.target === 'phone')) {
          guess('phone', (v) => normalizeContactPhone(v) !== null);
          guess('name', (v) => /^[\p{L}\p{M}\s.'’-]+$/u.test(v));
        }
        // Two columns never default to the same single-value target; the person fixes the rest.
        const seen = new Set<string>();
        for (const c of columns) {
          if (c.target && ['phone', 'email', 'language', 'timeZone'].includes(c.target)) {
            if (seen.has(c.target)) c.target = null;
            seen.add(c.target!);
          }
        }
        const [saved] = await tx.execute<{ id: string }>(sql`
          insert into contact_imports (organization_id, created_by_user_id, file_name, delimiter, columns, total_rows, raw)
          values (${actor.organizationId}, (select id from users where id = ${actor.userId}::uuid), ${file.fileName.slice(0, 255)},
                  ${delimiter}, ${JSON.stringify(columns)}::jsonb, ${rows.length - 1}, ${file.text})
          returning id`);
        const sample = rows.slice(1, 6).map((cells) => Object.fromEntries(names.map((n, i) => [n, cells[i] ?? ''])));
        return { id: saved!.id, fileName: file.fileName, delimiter, totalRows: rows.length - 1, columns, sample };
      });
    },

    /** Saves the mapping and says what would happen. Nothing is added yet. */
    async preview(actor: Actor, id: string, mapping: Mapping) {
      return tenant(actor, async (tx) => {
        const imp = await load(tx, actor.organizationId, id, true);
        if (!imp) throw ApiError.notFound('Import');
        if (imp.status !== 'uploaded' && imp.status !== 'previewed') throw ApiError.conflict('This file has already been added.');
        const defs = await loadFieldDefs(tx, actor.organizationId);
        const names = imp.columns.map((c) => c.name);
        const errors: { field: string; message: string }[] = [];
        for (const [column, target] of Object.entries(mapping)) {
          if (!names.includes(column)) errors.push({ field: `mapping.${column}`, message: 'There is no such column in the file.' });
          else if (target && target !== 'ignore' && !(BASE_TARGETS as readonly string[]).includes(target) && !(target.startsWith('field:') && defs.has(target.slice(6)))) {
            errors.push({ field: `mapping.${column}`, message: `“${target}” isn’t something a column can be saved as.` });
          }
        }
        const targets = Object.values(mapping).filter((t): t is string => !!t && t !== 'ignore');
        for (const single of ['phone', 'email', 'language', 'timeZone']) {
          if (targets.filter((t) => t === single).length > 1) errors.push({ field: 'mapping', message: `Only one column can be the ${single === 'timeZone' ? 'time zone' : single}.` });
        }
        if (!targets.includes('phone')) errors.push({ field: 'mapping', message: 'Choose which column has the phone number. Nothing was added.' });
        if (errors.length) throw ApiError.validation(errors);

        const { data } = rowsOf(imp);
        const all = evaluate(data, names, mapping, defs);
        const sorted = await sort(tx, actor.organizationId, all, lastRows(all));
        await tx.execute(sql`
          update contact_imports set mapping = ${JSON.stringify(mapping)}::jsonb, status = 'previewed', updated_at = now()
          where id = ${id} and organization_id = ${actor.organizationId}`);
        const newPeople = sorted.save.filter((r) => !sorted.existing.has(r.phone!)).length;
        return {
          total: all.length,
          ready: newPeople,
          existing: sorted.save.length - newPeople,
          needsFixing: sorted.fix.length,
          blocked: sorted.stop.length,
          repeated: sorted.repeated.length,
          rows: [...sorted.fix, ...sorted.stop].sort((a, b) => a.row - b.row).slice(0, 20).map((s) => ({ row: s.row, reason: s.reason })),
        };
      });
    },

    /** Starts the work. Pressing it again returns where the import is, and changes nothing. */
    async confirm(actor: Actor, id: string, input: { agreed: boolean; wording?: string | undefined; purpose: 'service' | 'promotional'; listId: string | null }) {
      const started = await tenant(actor, async (tx) => {
        const org = actor.organizationId;
        const imp = await load(tx, org, id, true);
        if (!imp) throw ApiError.notFound('Import');
        if (imp.status === 'running' || imp.status === 'done' || imp.status === 'failed') return { imp, first: false, resume: imp.status === 'running' };
        if (imp.status !== 'previewed') throw ApiError.conflict('Check the preview first, then add the people.');
        if (input.listId) {
          const list = await tx.execute(sql`select 1 from contact_lists where id = ${input.listId} and organization_id = ${org}`);
          if (!list[0]) throw ApiError.notFound('List');
        }
        await tx.execute(sql`
          update contact_imports set status = 'running', agreed = ${input.agreed}, consent_purpose = ${input.purpose},
            consent_wording = ${input.agreed ? (input.wording ?? DEFAULT_WORDING) : null}, list_id = ${input.listId}, updated_at = now()
          where id = ${id} and organization_id = ${org}`);
        return { imp, first: true, resume: false };
      });
      if (started.first) {
        const job: ImportJob = { organizationId: actor.organizationId, userId: actor.userId, importId: id };
        if (deps.boss && started.imp.total_rows > INLINE_ROWS) {
          await deps.boss.send(IMPORT_QUEUE, job as unknown as object, { singletonKey: id, retryLimit: 5, retryDelay: 15, retryBackoff: true, expireInSeconds: 3600 });
        } else {
          await run(job);
        }
      }
      // No queue and a restart cut the import short: pressing Add again carries on (batches are saved as they go).
      else if (started.resume && !deps.boss) await run({ organizationId: actor.organizationId, userId: actor.userId, importId: id });
      return (await get(actor, id))!;
    },

    /** The rows that were not added: their number in the file, why, and what they said. */
    async skippedCsv(actor: Actor, id: string, seesNumbers: boolean): Promise<string | null> {
      return tenant(actor, async (tx) => {
        const imp = await load(tx, actor.organizationId, id);
        // The cells hold numbers: the person who uploaded the file, or a role that may see numbers.
        if (!imp || (!seesNumbers && imp.created_by_user_id !== actor.userId)) return null;
        const skipped = await tx.execute<{ s: Skip }>(sql`
          select s from contact_imports, jsonb_array_elements(skipped) as s where id = ${id} and organization_id = ${actor.organizationId}`);
        const head = ['Row', 'Reason', ...imp.columns.map((c) => c.name)];
        const lines = [head.map(csvCell).join(',')];
        for (const { s } of skipped) lines.push([s.row, s.reason, ...s.cells].map(csvCell).join(','));
        return `${lines.join('\r\n')}\r\n`;
      });
    },

    /**
     * After a restart: imports left half done carry on. The queue's own retry covers a crash mid-batch; this covers a
     * job lost with the queue. Safe to run every start (one job per import).
     */
    async resumeRunning(): Promise<number> {
      if (!deps.boss) return 0;
      // organizations is not row-level protected; each company's imports are read under its own context.
      // ponytail: one query per company at start, like the Zoho tick; a security-definer list if the count grows large.
      const orgs = await withoutTenantContext(deps.database.db, (tx) => tx.execute<{ id: string }>(sql`select id from organizations`));
      let found = 0;
      for (const org of orgs) {
        const running = await tenant({ organizationId: org.id, userId: SYSTEM_USER }, (tx) =>
          tx.execute<{ id: string; created_by_user_id: string | null }>(sql`
            select id, created_by_user_id from contact_imports where organization_id = ${org.id} and status = 'running'`),
        );
        for (const r of running) {
          const job: ImportJob = { organizationId: org.id, userId: r.created_by_user_id ?? SYSTEM_USER, importId: r.id };
          await deps.boss.send(IMPORT_QUEUE, job as unknown as object, { singletonKey: r.id, retryLimit: 5, retryDelay: 15, retryBackoff: true, expireInSeconds: 3600 });
          found += 1;
        }
      }
      return found;
    },

    /** The queue's handler: a job that keeps failing marks the import failed so the screen can say so. */
    async work(job: ImportJob, retryCount: number, retryLimit: number): Promise<void> {
      try {
        await run(job);
      } catch (err) {
        if (retryCount >= retryLimit) {
          await tenant({ organizationId: job.organizationId, userId: job.userId }, (tx) =>
            tx.execute(sql`
              update contact_imports set status = 'failed', error = ${'The import stopped. The people added so far are saved; upload the file again to finish.'}, updated_at = now()
              where id = ${job.importId} and organization_id = ${job.organizationId} and status = 'running'`),
          );
          return;
        }
        throw err;
      }
    },
  };
}

export type ContactImports = ReturnType<typeof createContactImports>;
