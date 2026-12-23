/**
 * Search stays fast with 200,000 chunks in one workspace (BRD I6: "median under 300 ms, to be confirmed by measurement").
 *
 * Slow to set up (a minute or so), so it runs when asked: KNOWLEDGE_SCALE=1 npx vitest run test/knowledge-scale.test.ts
 * It prints the times it measured and fails if the median is over 300 ms or the slowest is over 1 second.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql, withTenantContext } from '@platform/db';

import { questionTerms } from '../src/knowledge/terms.js';
import { searchPassages } from '../src/knowledge/look-up.js';
import { createOrganization, registerUser, startApi, type ApiHarness } from './setup/api-harness.js';
import { appDatabase, superDatabase } from './setup/fixtures.js';

const run = process.env['KNOWLEDGE_SCALE'] === '1' ? describe : describe.skip;

run('search over 200,000 chunks in one workspace', () => {
  let api: ApiHarness;
  let organizationId: string;
  let userId: string;
  let sourceId: string;
  let otherOrganizationId: string;
  const app = appDatabase();

  beforeAll(async () => {
    api = await startApi();
    const owner = await registerUser(api, 'scale');
    userId = owner.userId;
    organizationId = await createOrganization(api, owner, `scale-${Math.floor(Math.random() * 1e9)}`);
    const other = await registerUser(api, 'scale-other');
    otherOrganizationId = await createOrganization(api, other, `scale-other-${Math.floor(Math.random() * 1e9)}`);
    const db = superDatabase().db;
    sourceId = (
      await db.execute<{ id: string }>(sql`
        insert into knowledge_sources (organization_id, name, type) values (${organizationId}, 'Everything', 'text') returning id`)
    )[0]!.id;
    // 2,000 documents of 100 chunks. Latin words follow a skewed spread (a few very common, most rare); one chunk in
    // five is Telugu, built from a small set of common words plus a rare four-letter word; every chunk has its own marker.
    await db.execute(sql`
      insert into knowledge_documents (organization_id, source_id, name, content_type, byte_size, checksum, status, version, indexed_version, chunk_count)
      select ${organizationId}, ${sourceId}, 'Document ' || n, 'text/plain', 1000, md5(n::text), 'ready', 1, 1, 100 from generate_series(1, 2000) n`);
    await db.execute(sql`
      insert into knowledge_document_versions (organization_id, document_id, version, name, content_type, byte_size, checksum, change, live_from)
      select organization_id, id, 1, name, content_type, byte_size, checksum, 'added', now() - interval '1 hour' from knowledge_documents where source_id = ${sourceId}`);
    await db.execute(sql`
      with telugu(w) as (select unnest(array['సిటీ','ఫుడ్స్','దుకాణం','ప్రతి','రోజు','ఉదయం','తొమ్మిది','గంటలకు','తెరుచుకుంటుంది','రాత్రి','ఎనిమిది','మూసివేస్తారు','ఆదివారం','సెలవు','ఉంటుంది','డెలివరీ','ఛార్జీ','రూపాయలు']))
      insert into knowledge_chunks (organization_id, source_id, document_id, document_version, chunk_index, content, token_estimate, kind, terms, content_hash)
      select ${organizationId}, ${sourceId}, d.id, 1, g, c.content, 40, 'document', c.terms, md5(c.content)
      from (select id, row_number() over (order by id) as n from knowledge_documents where source_id = ${sourceId}) d
      cross join generate_series(0, 99) g
      cross join lateral (
        select case when g % 5 = 0 then
                 (select string_agg(t.w, ' ') from (select w from telugu order by random() limit 12) t where g >= 0) || ' ' || translate(lpad(((d.n * 100 + g) % 10000)::text, 4, '0'), '0123456789', 'కఖగఘచఛజఝటఠ') || ' marker' || (d.n * 100 + g)
               else
                 (select string_agg('w' || (power(random(), 3) * 5000)::int, ' ') from generate_series(1, 30) k where k > -g) || ' zq' || (d.n * 100 + g)
               end as content
      ) base
      cross join lateral (
        select base.content as content,
               case when g % 5 = 0 then (select array_agg(distinct left(x, 4)) from regexp_split_to_table(base.content, ' ') x where x ~ '^[^A-Za-z0-9]') else '{}'::text[] end as terms
      ) c`);
    await db.execute(sql`analyze knowledge_chunks`);
    await db.execute(sql`analyze knowledge_documents`);
    await db.execute(sql`analyze knowledge_document_versions`);
    // Another workspace with a chunk holding the same marker: it must never come back.
    const otherSource = (
      await db.execute<{ id: string }>(sql`insert into knowledge_sources (organization_id, name, type) values (${otherOrganizationId}, 'Theirs', 'text') returning id`)
    )[0]!.id;
    const otherDoc = (
      await db.execute<{ id: string }>(sql`
        insert into knowledge_documents (organization_id, source_id, name, content_type, byte_size, checksum, status, version, indexed_version, chunk_count)
        values (${otherOrganizationId}, ${otherSource}, 'Theirs', 'text/plain', 10, 'x', 'ready', 1, 1, 1) returning id`)
    )[0]!.id;
    await db.execute(sql`
      insert into knowledge_document_versions (organization_id, document_id, version, name, content_type, byte_size, checksum, change, live_from)
      values (${otherOrganizationId}, ${otherDoc}, 1, 'Theirs', 'text/plain', 10, 'x', 'added', now() - interval '1 hour')`);
    await db.execute(sql`
      insert into knowledge_chunks (organization_id, source_id, document_id, document_version, chunk_index, content, kind, terms)
      values (${otherOrganizationId}, ${otherSource}, ${otherDoc}, 1, 0, 'zq777 belongs to the other workspace', 'document', '{}')`);
  }, 900_000);
  afterAll(async () => {
    await app.close();
    await api?.close();
  });

  const timed = async (question: string, tries = 30) => {
    const times: number[] = [];
    let last: Awaited<ReturnType<typeof searchPassages>> = [];
    for (let i = 0; i < tries; i++) {
      const began = performance.now();
      last = await withTenantContext(app.db, { organizationId, userId }, (tx) =>
        searchPassages(tx, organizationId, [sourceId], questionTerms(question)),
      );
      times.push(performance.now() - began);
    }
    times.sort((a, b) => a - b);
    return { median: times[Math.floor(times.length / 2)]!, slowest: times[times.length - 1]!, last };
  };

  it('has 200,000 chunks in the one workspace', async () => {
    const n = (await superDatabase().db.execute<{ n: number }>(sql`select count(*)::int as n from knowledge_chunks where organization_id = ${organizationId}`))[0]!.n;
    expect(n).toBe(200_000);
  });

  const queries: [string, string][] = [
    ['a rare English marker', 'zq1234 w3 w10'],
    ['common English words only', 'w1 w2 w3 w5 w8'],
    ['a sentence of rare and common words', 'what is w2 about zq50001 and w100 w7'],
    ['Telugu, common words and a rare one', 'దుకాణం ఎన్ని గంటలకు తెరుస్తారు కఖగఘ'],
    ['Telugu, common words only', 'సిటీ ఫుడ్స్ దుకాణం రోజు ఉదయం గంటలకు'],
    ['nonsense', 'qzxv blorptk wumble'],
  ];
  for (const [label, question] of queries) {
    it(`${label}: median under 300 ms, none over 1 s`, async () => {
      const { median, slowest, last } = await timed(question);
      console.log(`KNOWLEDGE_SCALE ${label}: median ${median.toFixed(1)} ms, slowest ${slowest.toFixed(1)} ms, ${last.length} passages`);
      expect(median).toBeLessThan(300);
      expect(slowest).toBeLessThan(1000);
    });
  }

  it('finds the chunk with the marker, and never the other workspace\'s', async () => {
    const { last } = await timed('zq777', 1);
    expect(last).toHaveLength(1);
    expect(last[0]!.text).toContain('zq777');
    expect(last[0]!.text).not.toContain('other workspace');
  });
});
