import { describe, expect, it } from 'vitest';

import { createGcsObjectStorage, type GcsBucketLike } from '../src/knowledge/gcs-object-storage.js';

/** A bucket held in memory: what the store asks of Google, nothing more. */
function fakeBucket() {
  const files = new Map<string, { data: Buffer; contentType: string }>();
  const bucket: GcsBucketLike = {
    file: (name) => ({
      async save(data, options) {
        files.set(name, { data, contentType: options.contentType });
      },
      async download() {
        const f = files.get(name);
        if (!f) throw new Error('No such object');
        return [f.data];
      },
      async delete() {
        files.delete(name);
      },
      async exists() {
        return [files.has(name)];
      },
    }),
  };
  return { bucket, files };
}

describe('GCS object storage', () => {
  it('keeps each object under its organization, and round-trips the bytes', async () => {
    const { bucket, files } = fakeBucket();
    const store = createGcsObjectStorage('unused', bucket);
    const body = new Uint8Array([1, 2, 3, 4]);
    const stored = await store.put({ organizationId: 'org-1', key: 'recordings/a.mp3', contentType: 'audio/mpeg', body });
    expect(stored).toMatchObject({ key: 'recordings/a.mp3', byteSize: 4, contentType: 'audio/mpeg' });
    expect([...files.keys()]).toEqual(['org-1/recordings/a.mp3']);
    expect(files.get('org-1/recordings/a.mp3')!.contentType).toBe('audio/mpeg');
    expect([...(await store.get('org-1', 'recordings/a.mp3'))]).toEqual([1, 2, 3, 4]);
    expect(await store.exists('org-1', 'recordings/a.mp3')).toBe(true);
    // Another organization's name does not reach it.
    expect(await store.exists('org-2', 'recordings/a.mp3')).toBe(false);
    await store.delete('org-1', 'recordings/a.mp3');
    expect(await store.exists('org-1', 'recordings/a.mp3')).toBe(false);
  });

  it('refuses a key or organization that could climb out of its namespace', async () => {
    const store = createGcsObjectStorage('unused', fakeBucket().bucket);
    const body = new Uint8Array([1]);
    await expect(store.put({ organizationId: 'org-1', key: '../x', contentType: 'a/b', body })).rejects.toThrow(/unsafe key/);
    await expect(store.put({ organizationId: 'a/b', key: 'x', contentType: 'a/b', body })).rejects.toThrow(/unsafe organization/);
  });
});
