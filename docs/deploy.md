# Deploy, roll back, back up

How the live backend is deployed and kept safe. For what the founder must do first, see
[launch-checklist.md](launch-checklist.md).

**What runs where.** The web app is on Vercel (nexstopp.com). The backend is one Google Cloud VM,
`hrvoice-vm` (project `project-0fe1c39a-4c3b-4786-9eb`, zone `asia-south1-a`), running
`docker-compose.yml` + `docker-compose.gcp.yml`: postgres, migrate (exits when done), api, worker, voice, caddy
(HTTPS, `docker/Caddyfile.gcp`). The code sits in `~/app` on the VM, uploaded with `git archive` (the VM has no git
remote). Settings live in `~/app/.env` on the VM; `.env.example` lists every key.

Shorthand used below (run on the VM, in `~/app`):

```bash
C="docker compose -f docker-compose.yml -f docker-compose.gcp.yml --profile app"
```

From your laptop, `VM="--zone asia-south1-a --project project-0fe1c39a-4c3b-4786-9eb"`, then `gcloud compute ssh hrvoice-vm $VM`.

## 1. Deploy

**On your laptop**

1. On `main`, with everything committed: `git status` is clean. Note the version: `git rev-parse --short HEAD`.
2. `pnpm lint && node scripts/check-env.mjs && pnpm test:api && pnpm --filter @platform/web test`. All green.
3. Upload the new code, keeping the current one as a tarball for rollback. `.env` is not in the archive, so it stays:

   ```bash
   gcloud compute ssh hrvoice-vm $VM --command 'cd ~ && tar czf app-prev-$(date +%Y%m%d%H%M).tgz app && ls -t app-prev-*.tgz | tail -n +3 | xargs -r rm'
   git archive HEAD | gcloud compute ssh hrvoice-vm $VM --command 'tar -x -C ~/app'
   ```

**On the VM**

4. `cd ~/app && echo <the short version> > RELEASE` (so you can always tell what is live).
5. Check the settings are complete. Compose stops with a message naming any required one that is missing
   (`POSTGRES_*_PASSWORD`, `BETTER_AUTH_SECRET`, `API_HOST`, `API_URL`, `WEB_URL`, `SMTP_URL`, `EMAIL_FROM`,
   `VOICE_INTERNAL_TOKEN`, `SECRETS_KEY`, `ORIGIN_SECRET`): `$C config -q`. `ORIGIN_SECRET` (`openssl rand -hex 32`) must be the same here and in
   the website's settings on Vercel: it is how the server knows a request, and the visitor's address in it, came through the website.
   `SECRETS_KEY` opens the passwords customers save for their own systems: make it once
   (`openssl rand -base64 32`), and keep a copy outside the server, because nobody can get those passwords back without it. Also set, if the own voice loop is on: `VOICE_PUBLIC_URL` (public https; the API refuses plain http),
   `RECORDINGS_BUCKET`. The API refuses to start without them, and says which. Creating the recordings bucket is in
   [call-recordings.md](call-recordings.md); `VOICE_RECORDING_ENABLED=false` runs without recordings instead.
   Email: `SMTP_URL` must be your real email provider. The old default (mailpit, which delivers nothing) is now
   staging only: `SMTP_URL=smtp://mailpit:1025`, `ALLOW_MAILPIT=true`, and add `--profile mailpit` to `$C`.
6. **Back up the database first.** `./scripts/backup.sh` must end with `OK backup <time>`. Check it is in the bucket:
   `gcloud storage ls "gs://$(grep ^BACKUPS_BUCKET= .env | cut -d= -f2)/db/" | tail -2`. Do not go on without this. (First time: set it up under
   "Backups" below.)
7. Pick a quiet moment: replacing the voice container ends any call in progress (calls are capped at 8 minutes).
7b. Migration 0061 needs the `pg_trgm` extension. The migrator role can create it (it is a trusted extension and the role has CREATE on the database; every test run migrates that way), but a live database whose privileges were changed may refuse. Create it first as the superuser, once: `$C exec postgres psql -U postgres -d platform -c 'CREATE EXTENSION IF NOT EXISTS pg_trgm'`. Then 0061 skips it.
8. Build and start. `migrate` runs first and the api waits for it:

   ```bash
   $C up -d --build postgres migrate api worker voice caddy
   $C logs migrate | tail -3        # "migrations applied"
   $C ps                            # migrate: exited (0); the rest: healthy
   ```

   **The next deploy** (from the live version 599f3db) runs migrations 0045 to 0072 on the live database, about 2 seconds. They
   add tables and columns; a few replace a function or a check. The old api can fail incoming-call lookups for the few
   seconds between `migrate` and the new api; nothing is lost. Rehearsed on 23 Dec 2026: the live version was run here, three
   companies signed up and used it (9 jobs, 45 people, API keys), the same database was upgraded, and all three could sign in
   on the new version with every job and person there and their old API keys working.
   Right after it, link the people who were already there to Contacts (safe to run twice; without `--apply` it only counts):
   `$C exec api node scripts/backfill-contacts.mjs --apply`.
   New settings for this release: `SECRETS_KEY`, `ORIGIN_SECRET` (also on Vercel), and `DEMO_DAILY_CAP_INR` for the live demo
   on the home page (rupees a day; 0 keeps it closed; it also needs ElevenLabs credit).

### The way the 23 December 2026 release went (use this one)

It never touched the running version until the new one had been proven on the server itself. Total about 35 minutes, of which
the switch took 40 seconds. Scripts: `scripts/deploy/` (copy them to the server and run them as files; piped into `bash -s`,
`docker exec -i` eats the rest of the script).

1. Freeze: copy the files git knows about (`git ls-files -co --exclude-standard`) into an empty folder and test **that** folder.
2. `1-backup.sh` on the server: settings, database, code, and the running images tagged `:prev`.
3. Unpack the frozen folder into `~/app-next` and copy `~/app/.env` into it; add any new setting there.
4. `2-build.sh` builds beside the running version (about 12 minutes on the e2-medium).
5. `3-check.sh` upgrades a copy of the live database and starts the new api on it. Clean up as its last comment says.
6. `4-switch.sh` swaps the folders, upgrades the real database and starts everything. The old code stays in `~/app-old-<time>`.
7. Website: from the frozen folder with `.vercel/project.json` in it, `vercel deploy --prod --skip-domain`, test it with
   `vercel curl <path> --deployment <url>`, then `vercel promote <url>`. `vercel rollback` goes back.

Settings on the server that are deliberately off since that release: `EXOTEL_*` (commented out, so nobody can be phoned),
recordings (`VOICE_RECORDING_ENABLED=false`, no bucket), and real email (`mailpit`). `DEMO_DAILY_CAP_INR=300`.

## 2. Smoke test (about 3 minutes)

From your laptop, with `API=https://<API_HOST>`:

| Check | Command or action | Expect |
|---|---|---|
| API is up and mail is real | `curl -s $API/health` | `"status":"ok"`, `"email":"smtp"`, `"jobsBacklog":0` |
| Voice service is up | `curl -s $API/voice-health` | `{"status":"ok"}` |
| Internal routes are closed | `curl -s -o /dev/null -w '%{http_code}' $API/internal/voice/x` | `404` |
| Operator check | on the VM: `node scripts/ops-check.mjs` (reads `API_URL` and `SMTP_URL` from `.env`). From a laptop the mailpit check cannot see `SMTP_URL`; it warns instead, so rely on the next row | `PASS`, and no mailpit failure |
| Web reaches the api | open https://nexstopp.com/login, sign in | the app loads |
| Mail really leaves | in the app, ask for a password reset to your own address | the email arrives |
| A call works | open the sample job, **Hear a test call** (free) | you hear the voice and see the result |

If any row fails, roll back (section 3).

## 3. Roll back

Code only (nothing wrong with the data, or the new migrations were not applied):

```bash
cd ~ && tar czf app-bad.tgz app            # keep what failed, for inspection
tar xzf app-prev-<time>.tgz                # puts the previous code back in ~/app, .env included
cd app && $C up -d --build postgres migrate api worker voice caddy
```

Code and data (a migration went wrong, or bad data was written). This loses everything saved since the backup in step 6:

```bash
$C stop api worker voice
./scripts/restore.sh latest                # or a named file: ./scripts/restore.sh platform-<time>.dump
# then the previous code, as above (an old api must not run on the new schema)
```

The restore wipes every schema and replays the backup in one transaction, so it works on a database that already has tables, and a failed restore leaves the old data. After either rollback, run the smoke test again.

## 4. Uptime checks to create (once)

Google Cloud console, Monitoring, Uptime checks (free for a handful), project `project-0fe1c39a-4c3b-4786-9eb`. Alert
by email (and a phone number if you want) to the address the founder chooses:

1. `https://<API_HOST>/health`, every minute, must return 200 and contain `"status":"ok"`.
2. `https://<API_HOST>/voice-health`, every minute, 200 and `"status":"ok"` (the voice service).
3. `https://nexstopp.com`, every minute, 200 (the web app).
4. Backups: a free check at healthchecks.io, period 1 day, grace 2 hours. Put its URL in `.env` as `BACKUP_PING_URL`.
   It alerts when the backup fails (the script pings `/fail`) and when it never runs at all.

Test each alert once by stopping the thing (`$C stop voice`, then start it).

## 5. Backups

`scripts/backup.sh` (daily): dumps the database, checks the dump reads back, uploads it to
`gs://$BACKUPS_BUCKET/db/`, deletes uploads older than `BACKUP_RETENTION_DAYS` (default 14), and on any failure exits
non-zero, prints `BACKUP FAILED` and pings `BACKUP_PING_URL/fail`. Not in the backup: uploaded knowledge documents
(`STORAGE_BACKEND=local` keeps them in the `platform-storage` Docker volume on the VM) and call recordings, which live
in their own bucket.

**Set up once** (needs the founder's go-ahead for the bucket, see the launch checklist):

```bash
gcloud storage buckets create gs://$BACKUPS_BUCKET --project project-0fe1c39a-4c3b-4786-9eb \
  --location asia-south1 --uniform-bucket-level-access --public-access-prevention
gcloud storage buckets add-iam-policy-binding gs://$BACKUPS_BUCKET \
  --member serviceAccount:hrvoice-vertex@project-0fe1c39a-4c3b-4786-9eb.iam.gserviceaccount.com \
  --role roles/storage.objectAdmin
# on the VM: BACKUPS_BUCKET, BACKUP_PING_URL in ~/app/.env, then
echo '30 20 * * * root cd /home/'"$USER"'/app && ./scripts/backup.sh >> /var/log/hrvoice-backup.log 2>&1' | sudo tee /etc/cron.d/hrvoice-backup
./scripts/backup.sh       # run once by hand; expect "OK backup"
```

(20:30 UTC is 02:00 IST.) The VM's service account already has the `cloud-platform` scope, which covers storage.

**Restore** to the running database: stop api, worker and voice, then `./scripts/restore.sh latest` (or a file path or
a name from the bucket), then start them. To practise on a laptop instead, restore into a throwaway Postgres.

**Restore test** (run it again before launch and after changing the database setup; CI runs it on every push):
`./scripts/backup-restore-test.sh`. It starts two throwaway Postgres containers with the project's init scripts, applies
all migrations to the first, adds rows, runs `backup.sh` against a fake bucket (a directory), checks an old upload is
deleted and a broken upload store makes the script fail loudly, restores the newest backup into the second (clean)
one with `restore.sh latest`, and compares row counts and a hash of every row of every table.

> **22 Dec 2026: PASS, both cases:** restore into a clean database, and (the rollback case) restore over a database that already has the schema and a row written after the backup (the row is gone, a bad dump changes nothing). 74 tables (including pg-boss and drizzle) match on row count and row hash after restore;
> `platform_app` can still read and `platform_migrator` still owns the tables. The upload to the real bucket was not
> tested (no bucket yet); the upload step is `gcloud storage cp`.

## 6. Database passwords

Roles `platform_app` (the api) and `platform_migrator` (migrations) get their passwords from
`POSTGRES_APP_PASSWORD` and `POSTGRES_MIGRATOR_PASSWORD` the first time the database volume is created
(`docker/postgres/init/02-role-passwords.sh`). Production compose requires both, so a fresh VM never keeps the
development passwords. Generate with `openssl rand -hex 24` (hex only: they sit inside a URL). Local development needs
no `.env` change; the defaults still apply.

**A database that already exists keeps its old passwords.** The live one had them set by hand to match `.env`. To
check, or to rotate (new values; api and worker reconnect when recreated):

```bash
NEW_APP=$(openssl rand -hex 24); NEW_MIG=$(openssl rand -hex 24)
docker exec -i platform-postgres psql -U postgres -d platform -v ON_ERROR_STOP=1 -v app="$NEW_APP" -v mig="$NEW_MIG" <<'SQL'
ALTER ROLE platform_app PASSWORD :'app';
ALTER ROLE platform_migrator PASSWORD :'mig';
SQL
# put both in ~/app/.env (POSTGRES_APP_PASSWORD, POSTGRES_MIGRATOR_PASSWORD), then recreate:
$C up -d api worker && $C up migrate   # also recreates postgres: about 10 s with no database, so pick a quiet time
```

Between the `ALTER` and the recreate the api cannot open new connections; do it in a quiet minute. To check without
changing anything, recreate api and worker and watch `$C ps` for healthy.

## 7. Voice service and Google

The voice service signs in to Google (speech recognition, Chirp voices, Gemini speech) with the VM's service account
through the metadata server. There is no key file. This needs the VM to run as that service account with the
`cloud-platform` scope (`hrvoice-vertex`, set on 13 Dec 2026). One-line check from the VM:

```bash
$C exec -T voice python -c "import google.auth,google.auth.transport.requests as r; c,p=google.auth.default(scopes=['https://www.googleapis.com/auth/cloud-platform']); c.refresh(r.Request()); print('google credentials ok, project', p)"
```

It prints `google credentials ok` or fails with `DefaultCredentialsError` (checked 22 Dec 2026 on a laptop: it fails
there, as it should, with no metadata server; not yet run on the VM).

The voice container has a healthcheck (`/health` every 15 s) and `restart: unless-stopped`: a crash restarts it, and
`$C ps` shows `unhealthy` for a hung one. Models: the voice service uses `gemini-3.5-flash` (`VOICE_GEMINI_MODEL`),
the API uses `gemini-3.5-flash-lite` (`GEMINI_MODEL`). The voice service answers about twice as fast from the Mumbai
endpoint than from `global`: set `VOICE_GEMINI_BASE_URL` as shown in `.env.example`.

**What a deploy does to a live call.** Stopping or replacing the voice container (`up -d --build`, `stop`, a reboot)
closes every call stream at once: the caller is cut off in mid-sentence, nothing resumes the call, and its result is
saved as it stood (transcript so far, ended by the caller hanging up; the recording is uploaded too). `stop_grace_period`
is 40 minutes, longer than the longest call (30 minutes) plus the time to save, so no ended call loses its result;
it does not keep a call alive. So before any deploy that touches `voice`, wait until no call is live:

```bash
$C exec -T voice python -c "import urllib.request as u; print(u.urlopen('http://127.0.0.1:8765/health').read())"
# b'{"status":"ok","liveCalls":0}'  -> safe to replace the container
```

The voice service takes `VOICE_MAX_CALLS` live calls (default 25); one more is told "our lines are busy", ended in
Nest as `engine_error`, and not retried by the voice service. A stream that sends no start message within 10 s
(`VOICE_HANDSHAKE_SECS`) is closed, and a second stream for a call already live is closed without touching the live one.
Every log line of a call carries `call=<id>`; `docker logs` for `ERROR` lines shows each call that ended as
`engine_error`, each result that could not be delivered (kept in the spool volume and re-sent every minute), and each
call that moved to a backup supplier, with the supplier and the reason.

## 8. New VM from nothing

1. Put the code in `~/app`, copy `.env.example` to `.env`, fill in the required keys (section 1, step 5) with random
   values (`openssl rand -hex 24` for passwords, `openssl rand -base64 33` for `BETTER_AUTH_SECRET`).
2. `$C up -d --build postgres migrate api worker voice caddy`. On a new volume the role passwords are set from `.env`
   at the first boot. Proven 22 Dec 2026 with random passwords: postgres, migrate (exit 0), api, worker and voice all
   healthy, the development passwords rejected, the random ones accepted.
3. Restore data if you have a backup (`./scripts/restore.sh latest`), then the smoke test.
