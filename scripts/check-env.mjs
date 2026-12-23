#!/usr/bin/env node
/**
 * Keeps three lists in step, so a new setting cannot be forgotten on the way to production:
 *   1. every key the API config schema (apps/api/src/config.ts) and the voice service read
 *      must be documented in .env.example (a commented `# KEY=` line counts);
 *   2. every one of them must be passed to its container by the compose files, unless it is
 *      listed in NOT_IN_PRODUCTION below with the reason;
 *   3. VOICE_INTERNAL_TOKEN must be required (`:?`) in the gcp overlay for api and voice.
 * Usage: node scripts/check-env.mjs   (exit 1 on any gap; no .env or secrets are read)
 */
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = process.env.CHECK_ENV_ROOT ?? resolve(dirname(fileURLToPath(import.meta.url)), '..'); // override: tests
const read = (p) => readFileSync(resolve(root, p), 'utf8');

// Config keys production does not set on purpose. Anything else must be passed by compose.
const NOT_IN_PRODUCTION = {
  NODE_ENV: 'set by the compose files',
  API_PORT: 'the container always listens on its default port',
  DATABASE_URL: 'built by compose from the role password',
  JOBS_ENABLED: 'only tests turn the queue off',
  SAMPLE_JOB_ON_SIGNUP: 'only tests turn it off',
  CALLING_HOURS_ENFORCED: 'only tests turn it off',
  ZOHO_TEST_BASE_URL: 'a fake Zoho for local tests, ignored in production',
  ACTIONS_ALLOW_PRIVATE: 'local tests only: the server refuses to start in production with it on',
  ELEVENLABS_MAX_TEST_MINUTES: 'cost guard, the code default is right (the base compose sets the others)',
  // Tuning knobs: the code default is what production runs. Pass one in compose only when you need to change it.
  DATABASE_POOL_MAX: 'tuning knob, code default',
  DATABASE_STATEMENT_TIMEOUT_MS: 'tuning knob, code default',
  SESSION_EXPIRY_SECONDS: 'tuning knob, code default',
  LOG_LEVEL: 'tuning knob, code default (info)',
  OTEL_SERVICE_NAME: 'tuning knob, code default',
  AUTH_EXTRA_ORIGINS: 'extra local dev origins, none in production',
  ORG_AGENT_LIMIT: 'tuning knob, code default',
  LLM_PROVIDER: 'only gemini exists',
  VOICE_MAX_CALL_SECONDS: 'tuning knob, code default; each company can set its own',
};

const configKeys = [...read('apps/api/src/config.ts').matchAll(/^ {2}([A-Z][A-Z0-9_]+): /gm)].map((m) => m[1]);

// Keys apps/voice reads, from the Python source (tests excluded).
const voiceDir = resolve(root, 'apps/voice');
const voiceKeys = new Set();
for (const f of readdirSync(voiceDir).filter((f) => f.endsWith('.py') && !f.startsWith('test_') && f !== 'fake_exotel.py')) {
  for (const m of readFileSync(resolve(voiceDir, f), 'utf8').matchAll(/(?:environ(?:\.get)?|getenv)[([]\s*["']([A-Z][A-Z0-9_]+)["']/g)) voiceKeys.add(m[1]);
}

// Environment keys per compose service, merged across the base file and the gcp overlay.
function serviceEnv(files) {
  const out = {};
  for (const file of files) {
    let svc = null;
    let inServices = false;
    for (const line of read(file).split('\n')) {
      if (/^services:/.test(line)) inServices = true;
      else if (/^\S/.test(line)) inServices = false;
      const s = inServices && line.match(/^ {2}([a-z][\w-]*):\s*$/);
      if (s) svc = s[1];
      const k = svc && line.match(/^ {6}([A-Z][A-Z0-9_]+):(.*)$/);
      if (k) (out[svc] ??= {})[k[1]] = k[2].trim();
    }
  }
  return out;
}
const env = serviceEnv(['docker-compose.yml', 'docker-compose.gcp.yml']);

const example = read('.env.example');
const documented = new Set([...example.matchAll(/^#?\s*([A-Z][A-Z0-9_]+)=/gm)].map((m) => m[1]));

const problems = [];
for (const k of new Set([...configKeys, ...voiceKeys])) {
  if (!documented.has(k)) problems.push(`${k}: missing from .env.example`);
}
for (const k of configKeys) {
  if (!(k in NOT_IN_PRODUCTION) && !(k in (env.api ?? {}))) problems.push(`${k}: not passed to the api by docker-compose(.gcp).yml`);
}
for (const k of voiceKeys) {
  if (!(k in (env.voice ?? {}))) problems.push(`${k}: not passed to the voice service by docker-compose.gcp.yml`);
}
for (const svc of ['api', 'voice']) {
  if (!/\$\{VOICE_INTERNAL_TOKEN:\?/.test(env[svc]?.VOICE_INTERNAL_TOKEN ?? '')) {
    problems.push(`VOICE_INTERNAL_TOKEN: must be required (\${VOICE_INTERNAL_TOKEN:?...}) for ${svc} in docker-compose.gcp.yml`);
  }
}

if (problems.length) {
  console.error(`check-env: ${problems.length} problem(s)\n  ${problems.join('\n  ')}`);
  process.exit(1);
}
console.log(`check-env: ok (${configKeys.length} api keys, ${voiceKeys.size} voice keys)`);
