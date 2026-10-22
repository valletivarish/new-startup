/**
 * Google Cloud Storage ObjectStorage, signed in with the machine's Application Default
 * Credentials (the VM's service account in production, `gcloud auth application-default login`
 * on a laptop). Keys are namespaced `{organizationId}/{key}` like the S3 and local stores, so a
 * tenant cannot address another's object. The bucket must already exist: this never creates it.
 */

import { Storage } from '@google-cloud/storage';
import type { ObjectStorage, StoredObject } from '@platform/providers';

function objectName(organizationId: string, key: string): string {
  const org = organizationId.trim();
  const object = key.trim();
  if (!org || org.includes('..') || org.includes('/') || org.includes('\\')) {
    throw new Error('storage: unsafe organization id');
  }
  if (!object || object.includes('..') || object.startsWith('/')) {
    throw new Error('storage: unsafe key');
  }
  return `${org}/${object}`;
}

/** The slice of the client this store uses, so tests can fake the bucket. */
export interface GcsBucketLike {
  file(name: string): {
    save(data: Buffer, options: { contentType: string; resumable: boolean }): Promise<unknown>;
    download(): Promise<[Buffer]>;
    delete(options: { ignoreNotFound: boolean }): Promise<unknown>;
    exists(): Promise<[boolean]>;
  };
}

export function createGcsObjectStorage(bucketName: string, bucket?: GcsBucketLike): ObjectStorage {
  const target: GcsBucketLike = bucket ?? new Storage().bucket(bucketName);
  return {
    name: 'gcs',

    async put({ organizationId, key, contentType, body }) {
      await target
        .file(objectName(organizationId, key))
        .save(Buffer.from(body), { contentType, resumable: false });
      return { key, byteSize: body.byteLength, contentType } satisfies StoredObject;
    },

    async get(organizationId, key) {
      const [data] = await target.file(objectName(organizationId, key)).download();
      return new Uint8Array(data);
    },

    async delete(organizationId, key) {
      await target.file(objectName(organizationId, key)).delete({ ignoreNotFound: true });
    },

    async exists(organizationId, key) {
      const [found] = await target.file(objectName(organizationId, key)).exists();
      return found;
    },
  };
}
