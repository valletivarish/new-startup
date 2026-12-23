# Call recordings (own voice loop)

Every own-loop call (apps/voice) is recorded unless `VOICE_RECORDING_ENABLED=false`. Calls on the
ElevenLabs baseline are not stored by us: their audio is fetched from ElevenLabs when played.

## How it works

1. The call plan (`GET /internal/voice/calls/:id`) carries `record: true|false`.
2. apps/voice mixes the candidate and the agent into one 16 kHz mono track
   (Pipecat `AudioBufferProcessor`), encodes it to MP3 (`apps/voice/recording.py`) and, after
   posting the call's result, uploads it to `POST /internal/voice/calls/:id/recording` with the same
   `x-voice-token` as the result. A failed upload is retried, then spooled to disk and re-sent by
   the voice service's spool flush, exactly like a result.
3. The API stores the file through the object-storage port under `{organizationId}/recordings/{voiceSessionId}.mp3`
   and records the key, type and size on the `voice_sessions` row (migration 0042).
4. `GET /agents/:agentId/voice-sessions/:id/recording-status` answers `{ "available": true|false }` and
   `GET .../recording` streams the audio. Both need `calls.read_recording`, which is an audited
   sensitive permission, and only reach sessions of the caller's organization.
5. Deleting a candidate, or the sample job, deletes the audio from storage and clears the row's recording
   columns. (There is no retention purge or workspace deletion in the product yet; when they arrive they
   must call `RecordingStore.erase`.)

Size: the API accepts at most `(VOICE_MAX_CALL_SECONDS + 60) x 16,000` bytes (about 6.7 MB for the
default 6-minute cap); apps/voice drops audio beyond the cap and encodes at about 20 kB a second.

## Storage

| Environment | Setting | Where the audio goes |
|---|---|---|
| Development, tests | nothing | `STORAGE_ROOT` (default `.storage`, gitignored) |
| Production | `RECORDINGS_BUCKET=<bucket>` | that Google Cloud Storage bucket, signed in with Application Default Credentials |

Without `RECORDINGS_BUCKET`, production would write to the api container's own disk, which is lost
on every redeploy. Set the bucket before real calls.

### What the founder must set up in Google Cloud (nothing is created by the code)

1. **A bucket** in project `project-0fe1c39a-4c3b-4786-9eb`, in an India region (for example `asia-south1`), named
   for example `hrvoice-call-recordings`. Uniform bucket-level access on, public access prevented, no
   public ACLs, versioning off (deleting a person must really delete the audio).
2. **Access for the VM's service account** (the one the api container uses through the metadata server):
   `roles/storage.objectAdmin` on that bucket only (create, read, delete objects). Not project-wide.
3. **The VM's access scope** must include read/write Cloud Storage (`https://www.googleapis.com/auth/devstorage.read_write`
   or `cloud-platform`). The default Compute scopes are read-only for storage, so a VM created with defaults
   needs its scopes edited (VM stopped) or the service account's key mounted instead
   (`GOOGLE_APPLICATION_CREDENTIALS`).
4. **Set `RECORDINGS_BUCKET=hrvoice-call-recordings`** in the VM's environment and redeploy the api (and worker).
5. **Retention**: decide how long recordings are kept. Until a retention rule exists they are kept until the
   person is deleted. A bucket lifecycle rule (delete after N days) would also work but leaves the
   `voice_sessions` columns pointing at nothing; playback then answers "no recording".

## Open decision (not changed here)

Whether the call's opening line should say that the call is recorded is the founder's open decision.
The opening line is untouched by this feature.
