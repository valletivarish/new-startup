/**
 * Environment configuration, validated with Zod at startup.
 * A misconfigured process refuses to boot rather than limping into runtime.
 */

import { z } from 'zod';

const EnvSchema = z.object({
  NODE_ENV: z
    .enum(['development', 'test', 'production'])
    .default('development'),
  API_PORT: z.coerce.number().int().min(1).max(65535).default(3001),
  API_URL: z.string().url().default('http://localhost:3001'),
  WEB_URL: z.string().url().default('http://localhost:3000'),
  /** Extra web origins sign-in accepts, comma separated (e.g. a second local dev server). */
  AUTH_EXTRA_ORIGINS: z
    .string()
    .optional()
    .transform((v) => (v ?? '').split(',').map((s) => s.trim()).filter(Boolean))
    .pipe(z.array(z.string().url())),

  DATABASE_URL: z
    .string()
    .min(1)
    .refine(
      (u) => !/platform_migrator/.test(u),
      'The API must connect as the application role, never the migrator',
    ),
  DATABASE_POOL_MAX: z.coerce.number().int().min(1).max(50).default(10),
  DATABASE_STATEMENT_TIMEOUT_MS: z.coerce.number().int().default(15_000),

  BETTER_AUTH_SECRET: z.string().min(16),
  SESSION_EXPIRY_SECONDS: z.coerce.number().int().min(300).default(604_800),
  COOKIE_SECURE: z
    .string()
    .default('false')
    .transform((v) => v === 'true'),

  /**
   * Whether Fastify trusts X-Forwarded-* headers. OFF by default: with no
   * proxy in front, trusting them lets any client spoof its IP and rotate
   * rate-limit buckets at will (audit finding). Set true only when deployed
   * behind the reverse proxy described in ADR-006.
   */
  TRUST_PROXY: z
    .string()
    .default('false')
    .transform((v) => v === 'true'),

  RATE_LIMIT_MAX: z.coerce.number().int().min(1).default(600),
  /** Per signed-in session / API key, per window. Anonymous traffic uses RATE_LIMIT_MAX per IP. */
  RATE_LIMIT_USER_MAX: z.coerce.number().int().min(1).default(1200),
  RATE_LIMIT_WINDOW_MS: z.coerce.number().int().min(1000).default(60_000),

  /**
   * Object storage: `local` (dev / single-VPS volume) or `s3` (R2/S3/MinIO).
   * Documents store opaque keys only — swapping backends does not rewrite rows.
   */
  STORAGE_BACKEND: z.enum(['local', 's3']).default('local'),
  STORAGE_ROOT: z.string().default('.storage'),
  S3_BUCKET: z
    .string()
    .optional()
    .transform((v) => (v && v.length > 0 ? v : undefined)),
  S3_REGION: z.string().default('auto'),
  S3_ENDPOINT: z
    .string()
    .optional()
    .transform((v) => (v && v.length > 0 ? v : undefined))
    .pipe(z.string().url().optional()),
  S3_ACCESS_KEY_ID: z
    .string()
    .optional()
    .transform((v) => (v && v.length > 0 ? v : undefined)),
  S3_SECRET_ACCESS_KEY: z
    .string()
    .optional()
    .transform((v) => (v && v.length > 0 ? v : undefined)),
  S3_FORCE_PATH_STYLE: z
    .string()
    .default('false')
    .transform((v) => v === 'true'),

  NOTIFICATION_TRANSPORT: z.enum(['console', 'smtp']).default('console'),
  EMAIL_FROM: z.string().default('no-reply@localhost'),
  /** Full SMTP URL, e.g. smtp://user:pass@smtp.example.com:587 — preferred over discrete fields. */
  SMTP_URL: z.string().optional(),
  SMTP_HOST: z.string().optional(),
  SMTP_PORT: z.coerce.number().int().min(1).max(65535).optional(),
  SMTP_USER: z.string().optional(),
  SMTP_PASS: z.string().optional(),
  SMTP_SECURE: z
    .string()
    .default('false')
    .transform((v) => v === 'true'),

  LOG_LEVEL: z
    .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
    .default('info'),

  OTEL_ENABLED: z
    .string()
    .default('false')
    .transform((v) => v === 'true'),
  OTEL_SERVICE_NAME: z.string().default('platform-api'),

  /**
   * Deliver email through the background queue (production shape) or inline
   * (tests, and any environment with no worker running).
   */
  JOBS_ENABLED: z
    .string()
    .default('true')
    .transform((v) => v === 'true'),

  // -------------------------------------------------------------------------
  // MVP-01 ElevenLabs browser-voice
  //
  // ELEVENLABS_ENABLED=false by default — the feature is entirely off until
  // an operator explicitly turns it on, so a misconfigured key can never
  // silently start spending money.
  // -------------------------------------------------------------------------

  /** Master kill switch. Off by default: no credentials needed unless enabled. */
  ELEVENLABS_ENABLED: z
    .string()
    .default('false')
    .transform((v) => v === 'true'),

  /**
   * ElevenLabs API key. Required only when ELEVENLABS_ENABLED=true.
   * The Zod superRefine below enforces this.
   */
  ELEVENLABS_API_KEY: z.string().default(''),

  /**
   * HMAC secret for webhook signature verification.
   * Obtained from the ElevenLabs dashboard → Webhooks → Signing Secret.
   */
  ELEVENLABS_WEBHOOK_SECRET: z.string().default(''),

  /** Default voice ID to assign to provisioned agents when none is specified. */
  ELEVENLABS_DEFAULT_VOICE_ID: z.string().default(''),

  /** Maximum single browser-demo session length in minutes (cost guard). */
  ELEVENLABS_MAX_TEST_MINUTES: z.coerce.number().int().min(1).max(30).default(5),

  /** Maximum number of browser-demo voice sessions per org per calendar day. */
  ELEVENLABS_DAILY_TEST_SESSIONS: z.coerce.number().int().min(1).max(100).default(10),

  /** Maximum total browser-demo voice minutes per org per calendar day. */
  ELEVENLABS_DAILY_TEST_MINUTES: z.coerce.number().int().min(1).max(300).default(30),

  /**
   * Maximum single live phone screen length in minutes.
   * Provisioned agents use max(test, phone) so phone screens are not cut at demo length.
   */
  ELEVENLABS_MAX_PHONE_MINUTES: z.coerce.number().int().min(5).max(60).default(20),

  /** Concurrent live phone screens allowed per company (pending + active). */
  ELEVENLABS_MAX_CONCURRENT_PHONE: z.coerce.number().int().min(1).max(20).default(3),

  /** Live phone screens per org per calendar day (separate from browser demo caps). */
  ELEVENLABS_DAILY_PHONE_SESSIONS: z.coerce.number().int().min(1).max(500).default(50),

  /**
   * Phone number id from the voice dashboard (linked carrier number).
   * When empty, live outbound stays blocked with a clear message.
   */
  ELEVENLABS_PHONE_NUMBER_ID: z.string().default(''),

  /**
   * Which linked carrier path to use for outbound.
   * Mapped to a concrete carrier only inside the voice adapter.
   * - primary: default international-linked path
   * - india: India-linked path when configured in the voice dashboard
   */
  ELEVENLABS_OUTBOUND_PROVIDER: z.enum(['primary', 'india']).default('primary'),

  /**
   * Set true only after the phone carrier finishes business verification
   * and any resume number can be dialed (not trial verified-only).
   * Controls desk messaging — does not change dial mechanics.
   */
  TELEPHONY_OPEN_OUTBOUND: z
    .string()
    .default('false')
    .transform((v) => v === 'true'),

  /** Comma-separated emails allowed into the cross-company cost dashboard. */
  PLATFORM_ADMIN_EMAILS: z.string().default(''),

  /**
   * Support inbox address. Replies to ticket emails go to support+<ref>@<its domain>,
   * which the inbound email webhook threads back onto the ticket.
   */
  SUPPORT_EMAIL: z.string().email().default('support@nexstopp.com'),
  /** HMAC secret for POST /webhooks/inbound-email. Empty = the route answers 404. */
  INBOUND_EMAIL_SECRET: z.string().default(''),

  /**
   * Zoho Recruit connector (a client registered in Zoho's API console). Both
   * empty = the connector is off and Settings doesn't offer it. The redirect
   * URI registered there is `${WEB_URL}/backend/integrations/zoho/callback`.
   */
  ZOHO_CLIENT_ID: z.string().default(''),
  ZOHO_CLIENT_SECRET: z.string().default(''),
  /** Where sign-in starts: the data centre the Zoho API client was created in. */
  ZOHO_ACCOUNTS_URL: z
    .string()
    .regex(/^https:\/\/accounts\.zoho\.(com|in|eu|com\.au|jp|com\.cn|ca|sa|uk)$/)
    .default('https://accounts.zoho.com'),
  /** Outside production only: the fake Zoho (pnpm test:clients) instead of Zoho's hosts. */
  ZOHO_TEST_BASE_URL: z.string().default(''),

  /** Key for secrets customers save (secrets/secret-box.ts), apart from the login secret. Empty = saving a secret says it is not set up. SECRETS_KEY_OLD opens values sealed before a change of key. */
  SECRETS_KEY: z.string().default(''),
  SECRETS_KEY_OLD: z.string().default(''),
  /** Lets actions and website import reach this machine's own addresses (tests, the practice setup). Refused in production. */
  ACTIONS_ALLOW_PRIVATE: z
    .string()
    .default('false')
    .transform((v) => v === 'true'),

  /**
   * The receptionist's business tools account (receptionist/adapters: Google Calendar and
   * Sheets today). Both empty = connecting tools is off. The redirect URI registered with the
   * provider is `${WEB_URL}/backend/receptionist/callback`.
   */
  TOOLS_OAUTH_CLIENT_ID: z.string().default(''),
  TOOLS_OAUTH_CLIENT_SECRET: z.string().default(''),

  /** A new workspace starts with a Sample job to hear a test call on. Off in tests that expect an empty workspace. */
  SAMPLE_JOB_ON_SIGNUP: z
    .string()
    .default('true')
    .transform((v) => v === 'true'),

  /** Calls need minutes (credits/): at zero, new calls wait for more minutes. Off only in tests. */
  CREDITS_ENFORCED: z
    .string()
    .default('true')
    .transform((v) => v === 'true'),
  /** The 10,000-minute plan in the billing catalog: offered only once our own phone line is live. */
  CREDITS_BIG_PACK_ENABLED: z
    .string()
    .default('false')
    .transform((v) => v === 'true'),
  /** Seller details printed on GST tax invoices. In production memberships are not sold, and no payment is accepted, until INVOICE_SELLER_GSTIN is a valid GSTIN. */
  INVOICE_SELLER_NAME: z.string().default('Nexstopp'),
  INVOICE_SELLER_GSTIN: z.string().default(''),
  INVOICE_SELLER_STATE: z.string().default('Telangana'),
  // CA to confirm: the invoice series and the SAC code.
  INVOICE_SERIES: z.string().regex(/^[A-Z0-9-]{1,6}$/).default('HRV'),
  INVOICE_SAC: z.string().regex(/^\d{6}$/).default('998599'),

  /** Real calls only go out in the company’s calling hours (9 am - 8 pm IST unless they change them). Off only in tests, which run at any hour. */
  CALLING_HOURS_ENFORCED: z
    .string()
    .default('true')
    .transform((v) => v === 'true'),
  /** Countries we dial, as calling codes with no plus, comma separated (91 = India). Any other number is refused by the call gate. */
  CALL_COUNTRY_CODES: z
    .string()
    .regex(/^\d{1,3}(,\d{1,3})*$/, 'CALL_COUNTRY_CODES is calling codes separated by commas, like 91 or 91,1')
    .default('91')
    .transform((v) => v.split(',')),
  /** Days an agreement to be called counts for service calls. Our phone line accepts none older than 7; change it only when a lawyer confirms. */
  CONSENT_SERVICE_DAYS: z.coerce.number().int().min(1).max(365).default(7),
  /** Most real calls live at once across every company (our phone line and voice servers). Over it, calls wait. */
  PLATFORM_MAX_CONCURRENT_CALLS: z.coerce.number().int().min(1).max(10_000).default(30),

  /** Own voice loop (apps/voice). Off = every job uses the ElevenLabs agent. */
  VOICE_OWN_LOOP_ENABLED: z
    .string()
    .default('false')
    .transform((v) => v === 'true'),
  /** Shared secret between apps/voice and the internal routes. */
  VOICE_INTERNAL_TOKEN: z.string().default(''),
  /** apps/voice base URL, for starting test calls on the fake line. */
  VOICE_SERVICE_URL: z.string().default('http://voice:8765'),
  /** apps/voice as browsers reach it, for talking to a job in the browser (empty = VOICE_SERVICE_URL). */
  VOICE_PUBLIC_URL: z.string().default(''),
  /** Rupees a day the live demo on the website may cost us. 0 = the demo is closed. */
  DEMO_DAILY_CAP_INR: z.coerce.number().min(0).max(100_000).default(0),
  /** Longest call when a company has not set its own (org_call_limits.max_call_seconds). */
  VOICE_MAX_CALL_SECONDS: z.coerce.number().int().min(60).max(1800).default(480),
  /** Record own-loop calls (both sides, one mono file) and keep them for playback. */
  VOICE_RECORDING_ENABLED: z
    .string()
    .default('true')
    .transform((v) => v !== 'false'),
  /**
   * Google Cloud Storage bucket for call recordings (production). Credentials are the machine's
   * Application Default Credentials. Unset: recordings go to the same storage as documents
   * (STORAGE_BACKEND, local disk under STORAGE_ROOT in development).
   */
  RECORDINGS_BUCKET: z.string().default(''),
  /** Voices for the own-loop arms. */
  OWN_LOOP_ELEVENLABS_VOICE_ID: z.string().default(''),
  OWN_LOOP_SARVAM_VOICE: z.string().default('shubh'),

  /** Exotel (own loop dials directly; baseline dials through ElevenLabs). */
  EXOTEL_ACCOUNT_SID: z.string().default(''),
  EXOTEL_API_KEY: z.string().default(''),
  EXOTEL_API_TOKEN: z.string().default(''),
  EXOTEL_API_SUBDOMAIN: z.string().default(''),
  EXOTEL_PHONE_NUMBER: z.string().default(''),
  /** Voicebot app whose stream URL points at wss://<api host>/voice/exotel. */
  EXOTEL_OWN_LOOP_APP_ID: z.string().default(''),

  /** Plivo (own loop). Numbers are the caller-ID pool, comma-separated E.164. */
  PLIVO_AUTH_ID: z.string().default(''),
  PLIVO_AUTH_TOKEN: z.string().default(''),
  PLIVO_PHONE_NUMBERS: z.string().default(''),
  /** Plivo V3 signature on answer/hangup: log (default) only logs a mismatch; enforce rejects it; off skips it. Set enforce after one real call logs no mismatch. */
  PLIVO_VERIFY_SIGNATURE: z.enum(['off', 'log', 'enforce']).default('log'),
  /** Passing a live call to a person (04 F6). Off until it has worked on one real Indian number; with no phone line adapter for it, it stays "not available yet" even when on. */
  HANDOVER_ENABLED: z
    .string()
    .default('false')
    .transform((v) => v === 'true'),

  /** Providers to dial through, in order of preference; later ones are the fallback. */
  TELEPHONY_PROVIDERS: z.string().default('plivo,exotel'),

  /** Maximum agents per organization until billing tables exist. */
  ORG_AGENT_LIMIT: z.coerce.number().int().min(1).max(1000).default(5),

  /**
   * Gemini Developer API key for Job JD assist (generate / format).
   * Optional — empty disables assist; HR can still type and save a JD.
   */
  /** Which model vendor answers (see src/llm/registry.ts). */
  LLM_PROVIDER: z.enum(['gemini']).default('gemini'),
  GEMINI_API_KEY: z.string().default(''),

  /**
   * Gemini REST base. Empty = Gemini Developer API. For Vertex AI set
   * https://aiplatform.googleapis.com/v1/projects/{project}/locations/global/publishers/google
   */
  GEMINI_BASE_URL: z.string().default(''),

  /** Model id for every model call (see src/llm). */
  GEMINI_MODEL: z.string().default('gemini-3.5-flash-lite'),
}).superRefine((env, ctx) => {
  // Fail-closed toward production (audit finding): a production process with
  // development-grade security settings must refuse to boot, not limp along.
  // ElevenLabs: when enabled, key and webhook secret must be present.
  if (env.ELEVENLABS_ENABLED) {
    if (!env.ELEVENLABS_API_KEY) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['ELEVENLABS_API_KEY'],
        message: 'ELEVENLABS_API_KEY is required when ELEVENLABS_ENABLED=true',
      });
    }
    if (!env.ELEVENLABS_WEBHOOK_SECRET) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['ELEVENLABS_WEBHOOK_SECRET'],
        message: 'ELEVENLABS_WEBHOOK_SECRET is required when ELEVENLABS_ENABLED=true',
      });
    }
  }

  if (env.NODE_ENV === 'production' && env.ACTIONS_ALLOW_PRIVATE) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['ACTIONS_ALLOW_PRIVATE'],
      message: 'ACTIONS_ALLOW_PRIVATE must be false in production: it lets actions reach private addresses',
    });
  }

  if (env.NODE_ENV === 'production') {
    if (!env.COOKIE_SECURE) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['COOKIE_SECURE'],
        message:
          'COOKIE_SECURE must be true in production — ADR-002 mandates Secure cookies',
      });
    }
    if (
      env.BETTER_AUTH_SECRET.length < 32 ||
      /do-not-use-in-production|local-development/.test(env.BETTER_AUTH_SECRET)
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['BETTER_AUTH_SECRET'],
        message:
          'Production requires a strong secret (>=32 chars, not the committed placeholder). Generate one: openssl rand -base64 32',
      });
    }
    if (env.NOTIFICATION_TRANSPORT === 'console') {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['NOTIFICATION_TRANSPORT'],
        message:
          'NOTIFICATION_TRANSPORT=console is not allowed in production — set smtp and SMTP_URL (or SMTP_HOST)',
      });
    }
  }

  // The own voice loop needs three things production cannot guess; each one fails quietly later
  // (a talk link nobody can open, recordings lost on redeploy, an open internal door), so refuse now.
  if (env.NODE_ENV === 'production' && env.VOICE_OWN_LOOP_ENABLED) {
    if (!env.VOICE_PUBLIC_URL || isInternalUrl(env.VOICE_PUBLIC_URL) || !env.VOICE_PUBLIC_URL.startsWith('https://')) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['VOICE_PUBLIC_URL'],
        message:
          'VOICE_PUBLIC_URL must be the public https address browsers reach the voice service at, not empty or an internal host (voice, localhost, a private IP), when VOICE_OWN_LOOP_ENABLED=true',
      });
    }
    if (!env.VOICE_INTERNAL_TOKEN) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['VOICE_INTERNAL_TOKEN'],
        message:
          'VOICE_INTERNAL_TOKEN is required when VOICE_OWN_LOOP_ENABLED=true (it guards the internal voice routes). Generate one: openssl rand -hex 32',
      });
    }
    // Recording only happens on the own loop, so the bucket matters only then.
    if (env.VOICE_RECORDING_ENABLED && !env.RECORDINGS_BUCKET) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['RECORDINGS_BUCKET'],
        message:
          'RECORDINGS_BUCKET is required in production while VOICE_RECORDING_ENABLED is on: without it recordings sit on the container disk and are lost on redeploy',
      });
    }
  }

  if (env.NOTIFICATION_TRANSPORT === 'smtp') {
    if (!env.SMTP_URL && !env.SMTP_HOST) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['SMTP_URL'],
        message: 'SMTP_URL or SMTP_HOST is required when NOTIFICATION_TRANSPORT=smtp',
      });
    }
    if (!env.EMAIL_FROM || env.EMAIL_FROM === 'no-reply@localhost') {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['EMAIL_FROM'],
        message: 'EMAIL_FROM must be a real From address when using SMTP',
      });
    }
  }

  if (env.STORAGE_BACKEND === 's3') {
    for (const [path, ok] of [
      ['S3_BUCKET', Boolean(env.S3_BUCKET)] as const,
      ['S3_ACCESS_KEY_ID', Boolean(env.S3_ACCESS_KEY_ID)] as const,
      ['S3_SECRET_ACCESS_KEY', Boolean(env.S3_SECRET_ACCESS_KEY)] as const,
    ]) {
      if (!ok) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: [path],
          message: `${path} is required when STORAGE_BACKEND=s3`,
        });
      }
    }
  }
});

/** True for an empty/invalid URL or a host only the VM's own network can reach. */
function isInternalUrl(value: string): boolean {
  let host: string;
  try {
    host = new URL(value).hostname.toLowerCase();
  } catch {
    return true;
  }
  return (
    !host.includes('.') || // docker service names (voice), localhost, [::1]
    /\.(local|internal|localhost)$/.test(host) ||
    /^(127\.|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.|0\.)/.test(host)
  );
}

export type Env = z.infer<typeof EnvSchema>;

export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  const parsed = EnvSchema.safeParse(source);
  if (!parsed.success) {
    const detail = parsed.error.issues
      .map((i) => `  ${i.path.join('.')}: ${i.message}`)
      .join('\n');
    throw new Error(`Invalid environment configuration:\n${detail}`);
  }
  return parsed.data;
}
