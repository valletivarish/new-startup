/**
 * Own-loop call recordings: where the audio lives and who may touch it.
 *
 * apps/voice uploads one mono file when a call ends. The audio goes to object storage (a GCS
 * bucket in production, local disk in development), keyed under the call's organization; the
 * voice_sessions row keeps the key, type and size. Playback, "is there a recording" and erasure
 * all go through the row, so a recording is only reachable through its own tenant's session.
 */

import { sql, withTenantContext, type Database } from '@platform/db';
import type { ObjectStorage } from '@platform/providers';

import type { Env } from '../../config.js';
import { createObjectStorage } from '../../knowledge/create-object-storage.js';
import { createGcsObjectStorage } from '../../knowledge/gcs-object-storage.js';

const SYSTEM_ACTOR_ID = '00000000-0000-0000-0000-000000000000';

/** What the bot may send: compact audio only. */
export const RECORDING_TYPES = ['audio/mpeg', 'audio/ogg', 'audio/wav'] as const;
const EXTENSION: Record<string, string> = { 'audio/mpeg': 'mp3', 'audio/ogg': 'ogg', 'audio/wav': 'wav' };

/**
 * The largest upload accepted for a call that may run `maxCallSeconds` (plus a minute of slack):
 * 16 kB a second is the ceiling of 128 kbit/s mono, far above what speech needs, and is smaller
 * than 16 kHz 16-bit WAV (32 kB a second), so only compressed audio fits.
 */
export const maxRecordingBytes = (maxCallSeconds: number): number => (maxCallSeconds + 60) * 16_000;

export interface RecordingStore {
  readonly enabled: boolean;
  /** Whether this audio is the kind and size a call of this length can produce. */
  accepts(audio: { body: Buffer; contentType: string }): boolean;
  /** Store the audio for the session `voiceSessionId` of `organizationId`; replaces an earlier one. */
  save(
    target: { organizationId: string; voiceSessionId: string },
    audio: { body: Buffer; contentType: string },
  ): Promise<void>;
  /** The audio, or null when this session has none (or it is gone from storage). */
  read(
    actor: { organizationId: string; userId: string },
    voiceSessionId: string,
  ): Promise<{ body: Buffer; contentType: string } | null>;
  /** Whether a recording is kept for this session (no audio is read). */
  has(actor: { organizationId: string; userId: string }, voiceSessionId: string): Promise<boolean>;
  /** Delete the recordings of a person's calls, or of a job's calls. Storage first, then the row. */
  erase(
    actor: { organizationId: string; userId: string },
    scope: { candidateId: string } | { jobId: string },
  ): Promise<number>;
}

export function createRecordingStorage(env: Env): ObjectStorage {
  return env.RECORDINGS_BUCKET ? createGcsObjectStorage(env.RECORDINGS_BUCKET) : createObjectStorage(env);
}

export function createRecordingStore(
  database: Database,
  env: Pick<Env, 'VOICE_RECORDING_ENABLED' | 'VOICE_MAX_CALL_SECONDS'>,
  storage: ObjectStorage,
  log: { warn(message: string): void } = { warn: () => undefined },
): RecordingStore {
  const asOrg = <T>(organizationId: string, userId: string, fn: Parameters<typeof withTenantContext<T>>[2]) =>
    withTenantContext(database.db, { organizationId, userId }, fn);

  async function keyOf(organizationId: string, userId: string, voiceSessionId: string) {
    const rows = await asOrg(organizationId, userId, (tx) =>
      tx.execute<{ recording_key: string | null; recording_content_type: string | null }>(sql`
        select recording_key, recording_content_type from voice_sessions
        where id = ${voiceSessionId} and organization_id = ${organizationId}`),
    );
    return rows[0]?.recording_key ? { key: rows[0].recording_key, type: rows[0].recording_content_type ?? 'audio/mpeg' } : null;
  }

  return {
    enabled: env.VOICE_RECORDING_ENABLED,

    accepts: ({ body, contentType }) =>
      (RECORDING_TYPES as readonly string[]).includes(contentType) &&
      body.length > 0 &&
      body.length <= maxRecordingBytes(env.VOICE_MAX_CALL_SECONDS),

    async save({ organizationId, voiceSessionId }, { body, contentType }) {
      if (!this.accepts({ body, contentType })) throw new Error('recording: unsupported audio');
      const key = `recordings/${voiceSessionId}.${EXTENSION[contentType]}`;
      await storage.put({ organizationId, key, contentType, body });
      await asOrg(organizationId, SYSTEM_ACTOR_ID, (tx) =>
        tx.execute(sql`
          update voice_sessions
          set recording_key = ${key}, recording_content_type = ${contentType}, recording_bytes = ${body.length}
          where id = ${voiceSessionId} and organization_id = ${organizationId}`),
      );
    },

    async read(actor, voiceSessionId) {
      const found = await keyOf(actor.organizationId, actor.userId, voiceSessionId);
      if (!found) return null;
      try {
        return { body: Buffer.from(await storage.get(actor.organizationId, found.key)), contentType: found.type };
      } catch {
        return null;
      }
    },

    async has(actor, voiceSessionId) {
      const found = await keyOf(actor.organizationId, actor.userId, voiceSessionId);
      return found ? storage.exists(actor.organizationId, found.key).catch(() => false) : false;
    },

    async erase(actor, scope) {
      const rows = await asOrg(actor.organizationId, actor.userId, (tx) =>
        tx.execute<{ id: string; recording_key: string }>(sql`
          select id, recording_key from voice_sessions
          where organization_id = ${actor.organizationId} and recording_key is not null
            and ${'candidateId' in scope ? sql`candidate_id = ${scope.candidateId}` : sql`job_id = ${scope.jobId}`}`),
      );
      for (const row of rows) {
        try {
          await storage.delete(actor.organizationId, row.recording_key);
        } catch (err) {
          // Keep the row so the key is not lost; the erase can be run again.
          log.warn(`recording ${row.id} could not be deleted: ${err instanceof Error ? err.message : String(err)}`);
          continue;
        }
        await asOrg(actor.organizationId, actor.userId, (tx) =>
          tx.execute(sql`
            update voice_sessions
            set recording_key = null, recording_content_type = null, recording_bytes = null
            where id = ${row.id} and organization_id = ${actor.organizationId}`),
        );
      }
      return rows.length;
    },
  };
}
