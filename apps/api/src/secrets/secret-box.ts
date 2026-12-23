/**
 * Sealing for secrets a customer saves (BRD 05 4.3): AES-256-GCM under SECRETS_KEY, a key of its own
 * that is apart from the login secret, so changing either never loses the other's data.
 *
 * A sealed text starts with the version of the key that sealed it: `<version>.<iv>.<tag>.<cipher>`.
 * The version is the first 8 hex digits of a hash of the key, so a rotated key needs no extra setting:
 * put the new one in SECRETS_KEY and the previous one in SECRETS_KEY_OLD; old values still open, and
 * each is sealed again under the new key the next time it is saved.
 *
 * With no SECRETS_KEY the server still starts; saving a secret then says so (see `secretsReady`).
 */

import { createCipheriv, createDecipheriv, createHash, hkdfSync, randomBytes } from 'node:crypto';

export class SecretsNotSetUp extends Error {
  constructor() {
    super('Secrets are not set up on this server yet.');
  }
}

interface Key {
  version: string;
  key: Buffer;
}

function keyFrom(text: string | undefined): Key | null {
  const t = text?.trim();
  if (!t) return null;
  return {
    version: createHash('sha256').update(t).digest('hex').slice(0, 8),
    key: Buffer.from(hkdfSync('sha256', t, 'nexstopp-secrets', 'aes-256-gcm', 32)),
  };
}

// Read at each call (the values are tiny); a test or a restart with new settings needs no reset.
const keys = () => ({ current: keyFrom(process.env['SECRETS_KEY']), old: keyFrom(process.env['SECRETS_KEY_OLD']) });

export const secretsReady = () => keys().current !== null;

export function seal(plain: string): string {
  const { current } = keys();
  if (!current) throw new SecretsNotSetUp();
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', current.key, iv);
  const cipher = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
  return [current.version, iv.toString('base64url'), c.getAuthTag().toString('base64url'), cipher.toString('base64url')].join('.');
}

/** The text that was sealed. Throws when the key is gone or the text was changed: never returns garbage. */
export function open(sealed: string): string {
  const [version, iv, tag, cipher] = sealed.split('.');
  const { current, old } = keys();
  const key = [current, old].find((k) => k?.version === version);
  if (!key) throw new SecretsNotSetUp();
  if (!iv || !tag || !cipher) throw new Error('Sealed text is damaged.');
  const d = createDecipheriv('aes-256-gcm', key.key, Buffer.from(iv, 'base64url'));
  d.setAuthTag(Buffer.from(tag, 'base64url'));
  return Buffer.concat([d.update(Buffer.from(cipher, 'base64url')), d.final()]).toString('utf8');
}

/** True when the value was sealed under a key other than the current one: save it again to move it. */
export const needsResealing = (sealed: string) => sealed.split('.')[0] !== keys().current?.version;
