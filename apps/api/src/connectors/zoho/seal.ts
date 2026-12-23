/**
 * Sealed secrets for connector tokens: AES-256-GCM, a fresh 12-byte IV per seal,
 * stored as base64url "v1.<iv>.<tag>.<ciphertext>". The key is derived (HKDF-SHA256)
 * from BETTER_AUTH_SECRET, so no new secret has to be managed.
 * ponytail: rotating BETTER_AUTH_SECRET makes stored tokens unreadable; the
 * connection then needs a reconnect. Tokens are moving to secrets/secret-box.ts (a key of its own): see createTokenSealer.
 */

import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto';

import { open as openSecret, seal as sealSecret, secretsReady } from '../../secrets/secret-box.js';

export interface Sealer {
  seal(plain: string): string;
  open(sealed: string): string;
}

export function createSealer(secret: string): Sealer {
  const key = Buffer.from(hkdfSync('sha256', secret, 'hrvoice-connectors', 'connector-tokens-v1', 32));
  return {
    seal(plain) {
      const iv = randomBytes(12);
      const cipher = createCipheriv('aes-256-gcm', key, iv);
      const body = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
      return ['v1', iv, cipher.getAuthTag(), body].map((p) => (typeof p === 'string' ? p : p.toString('base64url'))).join('.');
    },
    open(sealed) {
      const [v, iv, tag, body] = sealed.split('.');
      if (v !== 'v1' || !iv || !tag || body === undefined) throw new Error('unreadable sealed value');
      const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'base64url'));
      decipher.setAuthTag(Buffer.from(tag, 'base64url'));
      return Buffer.concat([decipher.update(Buffer.from(body, 'base64url')), decipher.final()]).toString('utf8');
    },
  };
}

/**
 * What the Zoho and calendar tokens are stored with (BRD 05 J11): the secrets key when this server has one, so a change of the
 * login secret no longer loses them. A token sealed the old way still opens; the next save writes it the new way. With no
 * secrets key the old way is kept, so nothing stops working. The old form starts "v1."; a new one starts with an 8-digit hex key version.
 */
export function createTokenSealer(secret: string): Sealer {
  const legacy = createSealer(secret);
  const old = (sealed: string) => sealed.startsWith('v1.');
  return {
    seal: (plain) => (secretsReady() ? sealSecret(plain) : legacy.seal(plain)),
    open: (sealed) => (old(sealed) ? legacy.open(sealed) : openSecret(sealed)),
  };
}
