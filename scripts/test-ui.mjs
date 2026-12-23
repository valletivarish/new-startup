#!/usr/bin/env node
/* global setTimeout */
/**
 * pnpm test:ui — the browser suite (apps/web/e2e, Playwright on the local Chrome) against a real
 * stack, like test-clients.mjs: a dedicated `platform_ui_test` database on the compose Postgres, the
 * API (:3021), the worker, a stand-in for the voice service on the practice line (e2e/fake-voice.mjs), and the
 * web app (:3022, a production build so pages don't compile on first visit) pointing at that API.
 *
 * Nothing leaves the machine by default: the voice provider keys are not read from .env, so specs
 * that need a real voice loop (06, the browser test call in 11) skip. UI_PROVIDERS=1 opts in: the real
 * voice container runs in place of the stand-in and spends provider quota.
 *
 * Exotel and ElevenLabs settings are never passed to the API, and notification mail goes to the
 * API log (`console` transport), so nothing can reach a real phone or inbox.
 *
 * Extra arguments go to `playwright test` (e.g. `pnpm test:ui -g "jobs"`). Set UI_SKIP_BUILD=1 to
 * reuse the last web build, UI_STACK_ONLY=1 to start the stack and wait (for poking at it by hand). Exits with Playwright's exit code; tears everything down on any exit.
 * Logs of every process stay in the printed temp directory.
 */

import { spawn, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { closeSync, existsSync, mkdtempSync, openSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createConnection } from 'node:net';
import { homedir, tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { parseEnv } from 'node:util';

const root = resolve(import.meta.dirname, '..');
const ADMIN_EMAIL = 'ui-admin@example.test';
const API_PORT = process.env.UI_API_PORT ?? '3021';
// A second run on other ports gets its own database and container, so it never drops the first run's.
const DB = API_PORT === '3021' ? 'platform_ui_test' : `platform_ui_test_${API_PORT}`;
const VOICE_CONTAINER = API_PORT === '3021' ? 'platform-voice-ui-test' : `platform-voice-ui-test-${API_PORT}`;
const WEB_PORT = process.env.UI_WEB_PORT ?? '3022';
const VOICE_PORT = process.env.UI_VOICE_PORT ?? '8766';
const CHROME = process.env.UI_CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const PG = { app: 'app_local_dev', migrator: 'migrator_local_dev' };
const appUrl = `postgresql://platform_app:${process.env.POSTGRES_APP_PASSWORD ?? PG.app}@localhost:5434/${DB}`;
const migrationUrl = `postgresql://platform_migrator:${process.env.POSTGRES_MIGRATOR_PASSWORD ?? PG.migrator}@localhost:5434/${DB}`;

const logDir = mkdtempSync(join(tmpdir(), 'hrvoice-ui-'));
const children = [];
let voiceStarted = false;

function run(cmd, args, opts = {}) {
  const r = spawnSync(cmd, args, { cwd: root, stdio: ['pipe', 'inherit', 'inherit'], ...opts });
  if (r.status !== 0) throw new Error(`${cmd} ${args.join(' ')} exited ${r.status}`);
  return r;
}

// next build rewrites these two files; put them back as they were.
const nextOwned = ['apps/web/tsconfig.json', 'apps/web/next-env.d.ts'].map((f) => join(root, f));
const nextOwnedText = nextOwned.map((f) => readFileSync(f, 'utf8'));

function teardown() {
  for (const child of children) {
    try { process.kill(-child.pid, 'SIGTERM'); } catch { /* already gone */ }
  }
  if (voiceStarted) {
    const fd = openSync(join(logDir, 'voice.log'), 'w');
    spawnSync('docker', ['logs', VOICE_CONTAINER], { stdio: ['ignore', fd, fd] });
    closeSync(fd);
    spawnSync('docker', ['rm', '-f', VOICE_CONTAINER], { stdio: 'ignore' });
  }
  nextOwned.forEach((f, i) => {
    try { writeFileSync(f, nextOwnedText[i]); } catch { /* leave it */ }
  });
}
process.on('exit', teardown);
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => process.exit(130));

function portFree(port) {
  return new Promise((ok) => {
    const s = createConnection({ port, host: '127.0.0.1' });
    s.once('connect', () => { s.destroy(); ok(false); });
    s.once('error', () => ok(true));
  });
}

async function waitFor(url, label, ms = 120_000) {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    try {
      if ((await fetch(url)).ok) return;
    } catch { /* not up yet */ }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`${label} did not become healthy at ${url} (logs: ${logDir})`);
}

function start(name, args, env, cwd = root, cmd = 'pnpm') {
  const fd = openSync(join(logDir, `${name}.log`), 'a');
  const child = spawn(cmd, args, { cwd, env, detached: true, stdio: ['ignore', fd, fd] });
  closeSync(fd);
  children.push(child);
  child.on('exit', (code) => {
    if (code !== null && code !== 0) console.error(`${name} exited ${code} (log: ${logDir}/${name}.log)`);
  });
}

function tail(name, lines = 40) {
  try {
    const text = readFileSync(join(logDir, `${name}.log`), 'utf8').trimEnd().split('\n');
    console.error(`--- last ${lines} lines of ${name}.log ---\n${text.slice(-lines).join('\n')}`);
  } catch { /* no log */ }
}

/** The provider keys live in the main checkout's .env (a worktree has none of its own). */
function findDotenv() {
  const here = join(root, '.env');
  if (existsSync(here)) return here;
  const common = spawnSync('git', ['rev-parse', '--path-format=absolute', '--git-common-dir'], { cwd: root, encoding: 'utf8' }).stdout.trim();
  const main = join(dirname(common), '.env');
  if (existsSync(main)) return main;
  throw new Error('.env not found (looked in the worktree and the main checkout)');
}

async function main() {
  if (!existsSync(CHROME)) throw new Error(`Chrome not found at ${CHROME} (set UI_CHROME)`);
  for (const port of [Number(API_PORT), Number(WEB_PORT), Number(VOICE_PORT)]) {
    if (!(await portFree(port))) throw new Error(`port ${port} is in use; stop whatever is on it first`);
  }

  // Provider keys for the real voice loop. Values are only ever passed by env, never printed.
  const useProviders = process.env.UI_PROVIDERS === '1';
  const dotenv = useProviders ? parseEnv(readFileSync(findDotenv(), 'utf8')) : {};
  const providers = {};
  for (const k of useProviders ? ['DEEPGRAM_API_KEY', 'SARVAM_API_KEY', 'GEMINI_API_KEY', 'GEMINI_BASE_URL', 'GEMINI_MODEL'] : []) {
    const v = process.env[k] || dotenv[k];
    if (!v) throw new Error(`${k} is not set in .env`);
    providers[k] = v;
  }
  const voiceToken = randomBytes(24).toString('hex');
  const adc = join(homedir(), '.config/gcloud/application_default_credentials.json');
  if (useProviders && !existsSync(adc)) console.warn('· no gcloud application-default login: Google voices will fail');

  console.log('· postgres (local compose)');
  // Reuse the developer's running container (a worktree's compose project would clash with its name).
  const running = spawnSync('docker', ['ps', '-q', '--filter', 'name=^platform-postgres$', '--filter', 'health=healthy'], { encoding: 'utf8' }).stdout.trim();
  if (!running) run('docker', ['compose', '--env-file', findDotenv(), 'up', '-d', '--wait', 'postgres']);
  const psql = (sqlText, db = 'postgres') =>
    run('docker', ['exec', '-i', 'platform-postgres', 'psql', '-q', '-U', 'postgres', '-d', db], {
      input: sqlText,
      stdio: ['pipe', 'ignore', 'inherit'],
    });
  psql(`DROP DATABASE IF EXISTS ${DB} WITH (FORCE);\nCREATE DATABASE ${DB};`);
  const initDir = join(root, 'docker/postgres/init');
  for (const f of ['00-extensions-and-roles.sql', '01-tenant-context-functions.sql']) {
    const text = readFileSync(join(initDir, f), 'utf8')
      .replace(/CREATE ROLE [\s\S]*?;/g, '')
      .replaceAll('DATABASE platform ', `DATABASE ${DB} `);
    psql(`\\set ON_ERROR_STOP on\n${text}`, DB);
  }
  console.log('· migrate');
  run('pnpm', ['-s', 'db:migrate'], {
    env: { ...process.env, DATABASE_MIGRATION_URL: migrationUrl },
    stdio: ['ignore', 'ignore', 'inherit'],
  });

  if (useProviders) {
    console.log('· voice image');
    run('docker', ['build', '-q', '-t', 'platform-voice:dev', 'apps/voice'], { stdio: ['ignore', 'ignore', 'inherit'] });
    spawnSync('docker', ['rm', '-f', VOICE_CONTAINER], { stdio: 'ignore' });
    voiceStarted = true;
    run(
      'docker',
      [
        'run', '-d', '--name', VOICE_CONTAINER, '-p', `${VOICE_PORT}:8765`,
        '--add-host', 'host.docker.internal:host-gateway',
        ...(existsSync(adc) ? ['-v', `${adc}:/gcloud/adc.json:ro`, '-e', 'GOOGLE_APPLICATION_CREDENTIALS=/gcloud/adc.json', '-e', `GOOGLE_CLOUD_QUOTA_PROJECT=${process.env.GOOGLE_CLOUD_QUOTA_PROJECT || 'hrvoice-prod-10097299'}`] : []),
        '-e', `NEST_INTERNAL_URL=http://host.docker.internal:${API_PORT}`,
        ...['VOICE_INTERNAL_TOKEN', ...Object.keys(providers)].flatMap((k) => ['-e', k]),
        'platform-voice:dev',
      ],
      { env: { ...process.env, ...providers, VOICE_INTERNAL_TOKEN: voiceToken }, stdio: ['ignore', 'ignore', 'inherit'] },
    );
  } else {
    start('voice', ['apps/web/e2e/fake-voice.mjs'], { ...process.env, FAKE_VOICE_PORT: VOICE_PORT, NEST_INTERNAL_URL: `http://localhost:${API_PORT}`, VOICE_INTERNAL_TOKEN: voiceToken }, root, 'node');
  }

  // A clean env: nothing Exotel/ElevenLabs from the shell, so no carrier is configured.
  const base = Object.fromEntries(
    Object.entries(process.env).filter(([k]) => !/^(EXOTEL_|ELEVENLABS_|DATABASE_|CALLING_HOURS_NOW)/.test(k)),
  );
  // Outside calling hours the calling clock is the next noon in India: never behind the real clock (a campaign started now
  // must be due). In the daytime the real clock is used, so the calls made are today's for the browser too.
  const ist = new Date(Date.now() + 330 * 60_000);
  const daytime = ist.getUTCHours() >= 9 && ist.getUTCHours() < 19;
  const istDay = new Date(Date.now() + (330 + 720) * 60_000).toISOString().slice(0, 10);
  const webUrl = `http://localhost:${WEB_PORT}`;
  const apiEnv = {
    ...base,
    NODE_ENV: 'development',
    API_PORT,
    API_URL: `http://localhost:${API_PORT}`,
    WEB_URL: webUrl,
    DATABASE_URL: appUrl,
    BETTER_AUTH_SECRET: randomBytes(32).toString('hex'),
    COOKIE_SECURE: 'false',
    NOTIFICATION_TRANSPORT: 'console',
    LOG_LEVEL: 'info',
    RATE_LIMIT_MAX: '100000',
    RATE_LIMIT_USER_MAX: '100000',
    JOBS_ENABLED: 'true',
    ELEVENLABS_ENABLED: 'false',
    VOICE_OWN_LOOP_ENABLED: 'true',
    VOICE_INTERNAL_TOKEN: voiceToken,
    VOICE_SERVICE_URL: `http://localhost:${VOICE_PORT}`,
    PLATFORM_ADMIN_EMAILS: ADMIN_EMAIL,
    // Saving a secret needs a key, and actions may reach the small server a spec starts on 127.0.0.1 (refused in production).
    SECRETS_KEY: 'ui-suite-made-up-secrets-key',
    ACTIONS_ALLOW_PRIVATE: 'true',
    ...(daytime ? {} : { CALLING_HOURS_NOW: `${istDay}T12:00:00+05:30` }),
    ...providers.GEMINI_API_KEY && { GEMINI_API_KEY: providers.GEMINI_API_KEY, GEMINI_BASE_URL: providers.GEMINI_BASE_URL, GEMINI_MODEL: providers.GEMINI_MODEL },
    // Zoho has no keys here: the suite checks the "not available" state.
  };
  console.log(`· api + worker (logs: ${logDir})`);
  start('api', ['--filter', '@platform/api', 'exec', 'tsx', 'src/main.ts'], apiEnv);
  start('worker', ['--filter', '@platform/api', 'exec', 'tsx', 'src/jobs/worker.ts'], apiEnv);

  const webEnv = {
    ...base,
    API_URL: `http://localhost:${API_PORT}`,
    NEXT_DIST_DIR: '.next-ui',
    NEXT_TELEMETRY_DISABLED: '1',
  };
  if (!process.env.UI_SKIP_BUILD || !existsSync(join(root, 'apps/web/.next-ui/BUILD_ID'))) {
    console.log('· web build (a few minutes)');
    run('pnpm', ['--filter', '@platform/web', 'build'], { env: webEnv, stdio: ['ignore', 'ignore', 'inherit'] });
  }
  console.log('· web');
  start('web', ['--filter', '@platform/web', 'exec', 'next', 'start', '--port', WEB_PORT], webEnv);
  await waitFor(`http://localhost:${API_PORT}/health`, 'api');
  await waitFor(`${webUrl}/login`, 'web');
  await waitFor(`http://localhost:${VOICE_PORT}/health`, 'voice');

  if (process.env.UI_STACK_ONLY) {
    console.log(`· stack up for manual poking: web ${webUrl}, api http://localhost:${API_PORT} (Ctrl-C to stop)`);
    await new Promise(() => {});
  }
  console.log('· playwright apps/web/e2e');
  // The previous run's accounts and network log mean nothing to this fresh database.
  rmSync(join(root, 'apps/web/e2e/.state'), { recursive: true, force: true });
  const pw = spawnSync('pnpm', ['--filter', '@platform/web', 'exec', 'playwright', 'test', '--config', 'e2e/playwright.config.ts', ...process.argv.slice(2)], {
    cwd: root,
    stdio: 'inherit',
    env: {
      ...process.env,
      UI_WEB_URL: webUrl,
      UI_API_URL: `http://localhost:${API_PORT}`,
      UI_ADMIN_EMAIL: ADMIN_EMAIL,
      UI_CHROME: CHROME,
      UI_API_LOG: join(logDir, 'api.log'),
      UI_WORKER_LOG: join(logDir, 'worker.log'),
      UI_DB: DB,
      UI_PROVIDERS: useProviders ? '1' : '',
    },
  });
  spawnSync('node', ['apps/web/e2e/coverage.mjs'], { cwd: root, stdio: 'inherit' });
  if (pw.status !== 0) {
    tail('api');
    tail('worker', 15);
    tail('web', 15);
  }
  console.log(`· logs: ${logDir}`);
  return pw.status ?? 1;
}

main().then(
  (code) => process.exit(code),
  (err) => {
    console.error(err instanceof Error ? err.message : err);
    tail('api');
    tail('worker');
    process.exit(1);
  },
);
