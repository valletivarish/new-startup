/**
 * Production refuses to start with a voice setup that would fail quietly later.
 * Pure config checks: no database involved.
 */
import { describe, expect, it } from 'vitest';
import { loadEnv } from '../src/config.js';

const prod = {
  NODE_ENV: 'production',
  DATABASE_URL: 'postgresql://platform_app:x@postgres:5432/platform',
  BETTER_AUTH_SECRET: 'a'.repeat(40),
  COOKIE_SECURE: 'true',
  NOTIFICATION_TRANSPORT: 'smtp',
  SMTP_URL: 'smtp://u:p@smtp.example.com:587',
  EMAIL_FROM: 'no-reply@nexstopp.com',
};
const ownLoop = {
  ...prod,
  VOICE_OWN_LOOP_ENABLED: 'true',
  VOICE_PUBLIC_URL: 'https://voice.nexstopp.com',
  VOICE_INTERNAL_TOKEN: 'tok',
  RECORDINGS_BUCKET: 'hrv-recordings',
};

describe('production voice config', () => {
  it('accepts a complete own-loop setup, and an own-loop-off setup with none of it', () => {
    expect(() => loadEnv(ownLoop)).not.toThrow();
    expect(() => loadEnv(prod)).not.toThrow();
  });

  it.each(['', 'http://voice:8765', 'http://localhost:8765', 'http://10.0.0.5:8765', 'http://172.20.1.2', 'http://voice.internal', 'http://voice.nexstopp.com', 'not a url'])(
    'refuses VOICE_PUBLIC_URL=%j',
    (url) => {
      expect(() => loadEnv({ ...ownLoop, VOICE_PUBLIC_URL: url })).toThrow(/VOICE_PUBLIC_URL/);
    },
  );

  it('refuses recording with no RECORDINGS_BUCKET, but allows recording off', () => {
    expect(() => loadEnv({ ...ownLoop, RECORDINGS_BUCKET: '' })).toThrow(/RECORDINGS_BUCKET/);
    expect(() => loadEnv({ ...ownLoop, RECORDINGS_BUCKET: '', VOICE_RECORDING_ENABLED: 'false' })).not.toThrow();
  });

  it('refuses an empty VOICE_INTERNAL_TOKEN', () => {
    expect(() => loadEnv({ ...ownLoop, VOICE_INTERNAL_TOKEN: '' })).toThrow(/VOICE_INTERNAL_TOKEN/);
  });

  it('does not apply outside production', () => {
    expect(() =>
      loadEnv({ ...ownLoop, NODE_ENV: 'development', VOICE_PUBLIC_URL: '', VOICE_INTERNAL_TOKEN: '', RECORDINGS_BUCKET: '' }),
    ).not.toThrow();
  });
});
