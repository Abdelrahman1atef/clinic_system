import dotenv from 'dotenv';
import path from 'path';
import { execSync } from 'child_process';
import { expandEnvVars } from './expand-env';
import { parseRedisUrl } from './redis-url';
import { PROCESS_ROLES, type ProcessRole } from '../shared/process-role';

dotenv.config();
// The three database URLs may reference DB_* values (`${DB_PASSWORD}`); Prisma gets them explicitly, so expand here.
expandEnvVars(['DATABASE_URL', 'DATABASE_BYPASS_URL', 'DATABASE_MIGRATION_URL', 'DATABASE_SESSION_STORE_URL']);

const required = (name: string): string => {
  const value = process.env[name];
  if (!value || value.trim() === '') {
    throw new Error(`${name} is required`);
  }
  return value;
};

const optional = (name: string, fallback: string): string => {
  const value = process.env[name];
  return value && value.trim() !== '' ? value : fallback;
};

/** A boolean switch: unset or empty → `fallback`; `true`/`1` or `false`/`0` (any case); anything else fails fast. */
export const flag = (name: string, fallback: boolean): boolean => {
  const value = process.env[name]?.trim().toLowerCase();
  if (!value) return fallback;
  if (value === 'true' || value === '1') return true;
  if (value === 'false' || value === '0') return false;
  throw new Error(`${name} must be true or false (got "${process.env[name]}")`);
};

/** A whole number in [min, max]: unset or empty → `fallback`; anything else fails fast. */
const intIn = (name: string, min: number, max: number, fallback: number): number => {
  const value = process.env[name]?.trim();
  if (!value) return fallback;
  const n = Number(value);
  if (!/^-?\d+$/.test(value) || !Number.isInteger(n) || n < min || n > max) {
    throw new Error(`${name} must be a whole number from ${min} to ${max} (got "${process.env[name]}")`);
  }
  return n;
};

/** An optional string of at most `max` characters: unset or empty → undefined; longer fails fast. */
const optionalMax = (name: string, max: number): string | undefined => {
  const value = process.env[name]?.trim();
  if (!value) return undefined;
  if (value.length > max) throw new Error(`${name} must be at most ${max} characters (got ${value.length})`);
  return value;
};

/** One of a fixed set of values: unset or empty → `fallback`; anything outside `values` fails fast. */
const oneOf = <T extends string>(name: string, values: readonly T[], fallback: T): T => {
  const value = process.env[name]?.trim();
  if (!value) return fallback;
  if ((values as readonly string[]).includes(value)) return value as T;
  throw new Error(`${name} must be one of ${values.join(', ')} (got "${value}")`);
};

/**
 * 023 (MVP v1.18 §13 rule 21, App. B): the driver behind each patient-message channel. `none` = not set up (the
 * channel is unavailable and automation skips it), `log` = marked sent and written to the server log (development).
 */
export const CHANNEL_PROVIDERS = {
  whatsapp: ['none', 'log', 'meta'],
  sms: ['none', 'log', 'http'],
  email: ['none', 'log', 'smtp'],
} as const;
export type WhatsAppProvider = (typeof CHANNEL_PROVIDERS.whatsapp)[number];
export type SmsProvider = (typeof CHANNEL_PROVIDERS.sms)[number];
export type EmailProvider = (typeof CHANNEL_PROVIDERS.email)[number];

const nodeEnv = optional('NODE_ENV', 'development');

/** Responsibility enforcement stays dormant until the data and endpoint rollout gates pass. */
export const CARE_EPISODE_POLICY_MODE = oneOf('CARE_EPISODE_POLICY_MODE', ['legacy', 'strict'] as const, 'legacy');

/** 026 (R10, App. B v1.21): production | staging | development — never defaulted from NODE_ENV except to `production`. */
export const APP_ENVS = ['production', 'staging', 'development'] as const;
export type AppEnv = (typeof APP_ENVS)[number];

/** 029 (R3, contracts/config.md): the levels a line may carry, most to least severe. */
export const LOG_LEVELS = ['error', 'warn', 'info', 'http', 'debug'] as const;
export type LogLevel = (typeof LOG_LEVELS)[number];
export const LOG_FORMATS = ['json', 'pretty'] as const;
export type LogFormat = (typeof LOG_FORMATS)[number];

/** 029 (R2): the `service` field — a short lower-case name; anything else fails fast. */
const serviceName = (): string => {
  const value = optional('SERVICE_NAME', 'api').trim();
  if (!/^[a-z][a-z0-9-]{1,30}$/.test(value)) throw new Error(`SERVICE_NAME must match [a-z][a-z0-9-]{1,30} (got "${value}")`);
  return value;
};

/**
 * 029 (R2): the release a line was written by. Images get it as a build argument; a development machine without it
 * asks git once at start-up (never in any other environment — images carry no git), and falls back to `dev`.
 */
const appVersion = (): string => {
  const set = optionalMax('APP_VERSION', 40);
  if (set) return set;
  if (nodeEnv !== 'development') return 'dev';
  try {
    const head = execSync('git rev-parse --short=12 HEAD', { stdio: ['ignore', 'pipe', 'ignore'], timeout: 2000 }).toString().trim();
    return /^[0-9a-f]{4,40}$/.test(head) ? head : 'dev';
  } catch {
    return 'dev';
  }
};

/**
 * Validated environment. Importing this module fails fast when a mandatory
 * variable is missing so the server never starts with an insecure default.
 */
/** 032 (D12): the seller defaults until the operator's details are decided — refused in production without the pilot flag (044). */
export const SELLER_PLACEHOLDERS = {
  SELLER_NAME: 'Clinic System Co.',
  SELLER_NAME_AR: 'شركة نظام العيادة',
  SELLER_VAT_NUMBER: '300000000000003',
  SELLER_CR_NUMBER: '1010000000',
  SELLER_ADDRESS: 'King Fahd Road',
  SELLER_CITY: 'Riyadh',
} as const;

// D3 P2: parsed once, before the object below reads it (an invalid REDIS_URL stops the start-up with a clear message).
const redisUrl = parseRedisUrl(process.env.REDIS_URL);

export const env = {
  CARE_EPISODE_POLICY_MODE,
  NODE_ENV: nodeEnv,
  PORT: parseInt(optional('PORT', '5000'), 10),
  /** D3 P3: `all` (default) = HTTP + workers in one process; `api` = HTTP only; `worker` = queue workers and schedulers only. */
  PROCESS_ROLE: oneOf<ProcessRole>('PROCESS_ROLE', PROCESS_ROLES, 'all'),
  /** D3 P3: a `worker` answers GET /health on this port (0 = no listener) for platforms that probe a port. */
  WORKER_HEALTH_PORT: parseInt(optional('WORKER_HEALTH_PORT', '0'), 10),
  DATABASE_URL: required('DATABASE_URL'),
  JWT_SECRET: required('JWT_SECRET'),
  JWT_EXPIRES_IN: optional('JWT_EXPIRES_IN', '15m'),
  /** Spec §6 Authentication Flow: refresh tokens live in Redis for 7 days. */
  JWT_REFRESH_EXPIRES_IN: optional('JWT_REFRESH_EXPIRES_IN', '7d'),
  /**
   * 079: where sessions live. Unset keeps Redis, which is what the hosted profile runs; the local profile sets `postgres`, because a clinic's own machine should
   * not need a second service. The seam is `modules/auth/session-store.ts` and neither implementation knows which profile it is in.
   */
  SESSION_STORE: (process.env.SESSION_STORE === 'postgres' ? 'postgres' : 'redis') as 'redis' | 'postgres',
  /**
   * 079 (#269): where the queue lives. Unset keeps BullMQ over Redis, which is what the hosted profile runs; the local profile sets `postgres`, so a clinic install
   * needs no second service. The seam is `shared/queue.ts`.
   */
  QUEUE_DRIVER: (process.env.QUEUE_DRIVER === 'postgres' ? 'postgres' : 'redis') as 'redis' | 'postgres',
  /**
   * 079: where the rate limiter's windows live. Unset keeps Redis, which is what the hosted profile runs; the local profile sets `postgres`, so a clinic request
   * path needs no second service. The seam is `shared/rate-limit.ts`.
   */
  LIMITER_STORE: (process.env.LIMITER_STORE === 'postgres' ? 'postgres' : 'redis') as 'redis' | 'postgres',
  /**
   * 079 (#272): where the read-through cache lives. Unset keeps Redis, which is what the hosted profile runs; the local profile sets `none`, and then
   * `remember()` queries straight through and caches nothing. **A cache is the one surface that must not fail closed**: an unreachable store costs latency and
   * nothing else, so `none` - or a Redis that does not answer - degrades the read to the database instead of stopping it. Contrast `shared/lock.ts`, where the
   * same absence refuses the operation.
   */
  CACHE_STORE: (process.env.CACHE_STORE === 'none' ? 'none' : 'redis') as 'redis' | 'none',
  /**
   * 079 (#360): where the sign-in's challenges live - the five-minute single-use token between a password and the second factor. Unset keeps Redis, which is what
   * the hosted profile runs; the local profile sets `postgres`, so a clinic's Owner can finish a first sign-in on a machine that has no Redis. The seam is
   * `shared/challenge.ts`.
   */
  CHALLENGE_STORE: (process.env.CHALLENGE_STORE === 'postgres' ? 'postgres' : 'redis') as 'redis' | 'postgres',
  /** Spec §6 rule 8: lock after N consecutive failures for M minutes. */
  LOGIN_MAX_FAILURES: parseInt(optional('LOGIN_MAX_FAILURES', '5'), 10),
  LOGIN_LOCK_MINUTES: parseInt(optional('LOGIN_LOCK_MINUTES', '15'), 10),
  PASSWORD_RESET_TTL_MINUTES: parseInt(optional('PASSWORD_RESET_TTL_MINUTES', '60'), 10),
  /** Where password-reset links point (the SPA). */
  CLIENT_URL: optional('CLIENT_URL', 'http://localhost:5173'),
  SMTP_HOST: process.env.SMTP_HOST || undefined,
  SMTP_PORT: parseInt(optional('SMTP_PORT', '587'), 10),
  /** E1 (audit C6-10): the platform's SMTP connection must upgrade to TLS (STARTTLS) unless the port is 465 (implicit TLS) - `false` only for a local test relay. */
  SMTP_REQUIRE_TLS: flag('SMTP_REQUIRE_TLS', true),
  SMTP_USER: process.env.SMTP_USER || undefined,
  SMTP_PASSWORD: process.env.SMTP_PASSWORD || undefined,
  EMAIL_FROM: optional('EMAIL_FROM', 'no-reply@clinic.local'),
  // D3 P2: `REDIS_URL` (redis:// or rediss://) wins over the individual variables, which keep working as before.
  REDIS_HOST: redisUrl?.host ?? optional('REDIS_HOST', 'localhost'),
  REDIS_PORT: redisUrl?.port ?? parseInt(optional('REDIS_PORT', '6379'), 10),
  REDIS_PASSWORD: redisUrl?.password ?? (process.env.REDIS_PASSWORD || undefined),
  /** D1 (audit OPS-10, C7-20): a managed Redis often needs TLS and an ACL user - `REDIS_TLS=true` (or `rediss://`), `REDIS_USERNAME`. */
  REDIS_TLS: redisUrl?.tls || flag('REDIS_TLS', false),
  REDIS_USERNAME: redisUrl?.username ?? (process.env.REDIS_USERNAME || undefined),
  /** D3 P2: a PEM file with the CA that signed a private Redis' certificate (managed services usually use a public CA and need none). */
  REDIS_TLS_CA_FILE: process.env.REDIS_TLS_CA_FILE || undefined,
  /** Logical Redis database; tests use a separate index so flushing never touches development data. */
  REDIS_DB: redisUrl?.db ?? parseInt(optional('REDIS_DB', '0'), 10),
  /**
   * 029 (R3): validated; `debug` in development, `error` under test, `info` everywhere else. Under test the level is
   * what decides whether a failure can be read: at `info` every request line floods the job output, at `silent` (the
   * old behaviour) an unexpected 500 arrived with no class, route or stack anywhere (#19). `error` keeps the suite
   * quiet and still names what broke.
   */
  LOG_LEVEL: oneOf<LogLevel>('LOG_LEVEL', LOG_LEVELS, nodeEnv === 'development' ? 'debug' : nodeEnv === 'test' ? 'error' : 'info'),
  /** 029 (R3): `json` (one object per line) everywhere but development, where `pretty` is the readable default. */
  LOG_FORMAT: oneOf<LogFormat>('LOG_FORMAT', LOG_FORMATS, nodeEnv === 'development' ? 'pretty' : 'json'),
  /** 029 (R2): the `service` field on every line. */
  SERVICE_NAME: serviceName(),
  /** 029 (R2): the `version` field, `/health` and the error-tracking release. */
  APP_VERSION: appVersion(),
  /** Parallel jobs the in-process audit worker handles (spec §17: non-blocking queued writes). */
  AUDIT_QUEUE_CONCURRENCY: parseInt(optional('AUDIT_QUEUE_CONCURRENCY', '5'), 10),
  /** Spec §16 Module 12 / Appendix B: root directory for stored document files (resolved absolute). */
  UPLOAD_DIR: path.resolve(optional('UPLOAD_DIR', './uploads')),
  /** Spec Appendix B: max upload size in bytes (default 20 MiB = 20971520, shown to users as "20 MB"). */
  MAX_FILE_SIZE: parseInt(optional('MAX_FILE_SIZE', '20971520'), 10),
  /** Spec Appendix B: storage backend. Only 'local' is implemented; anything else fails fast. */
  STORAGE_DRIVER: optional('STORAGE_DRIVER', 'local'),
  /**
   * Development only: one-click sign-in as any active user (modules/dev). Honoured only when NODE_ENV is explicitly
   * `development` — never under test or production, whatever this says (see modules/dev/dev.constants.ts).
   */
  DEV_QUICK_LOGIN: flag('DEV_QUICK_LOGIN', false),
  /** Owner request 2026-11-24 (hosted dev stage on Render): quick sign-in from any address, not only this machine. Development only. */
  DEV_QUICK_LOGIN_ANY_ADDRESS: flag('DEV_QUICK_LOGIN_ANY_ADDRESS', false),
  /**
   * #754 (owner's decision of 2026-12-25: Google sign-in on the hosted web build only): the OAuth client. All three or nothing - an
   * installation given half a client signs nobody in with Google and keeps its password form. `GOOGLE_REDIRECT_URI` is the exact
   * address registered on the client and is **required rather than derived from the request**, because a Host header is whatever the
   * caller sends. The desktop/local profile never reads any of them: `capabilities.googleSignIn` is false there.
   */
  GOOGLE_CLIENT_ID: optional('GOOGLE_CLIENT_ID', ''),
  GOOGLE_CLIENT_SECRET: process.env.GOOGLE_CLIENT_SECRET || '',
  GOOGLE_REDIRECT_URI: optional('GOOGLE_REDIRECT_URI', ''),
  /** Feature 055, development only: a header control that moves the API clock (modules/dev). Needs NODE_ENV=development too. */
  DEV_TIME_TRAVEL: flag('DEV_TIME_TRAVEL', false),
  /** 023 (App. B): WhatsApp Business Cloud API — `meta` needs the token, phone number id, app secret and verify token. */
  WHATSAPP_PROVIDER: oneOf<WhatsAppProvider>('WHATSAPP_PROVIDER', CHANNEL_PROVIDERS.whatsapp, 'none'),
  WHATSAPP_API_URL: optional('WHATSAPP_API_URL', 'https://graph.facebook.com/v21.0'),
  WHATSAPP_API_TOKEN: process.env.WHATSAPP_API_TOKEN || undefined,
  WHATSAPP_PHONE_NUMBER_ID: process.env.WHATSAPP_PHONE_NUMBER_ID || undefined,
  /** Verifies the HMAC-SHA256 signature of delivery reports (§13 rule 22). */
  WHATSAPP_APP_SECRET: process.env.WHATSAPP_APP_SECRET || undefined,
  /** Answers the provider's webhook verification handshake. */
  WHATSAPP_VERIFY_TOKEN: process.env.WHATSAPP_VERIFY_TOKEN || undefined,
  /** 023 (App. B): a JSON SMS gateway — `http` needs the URL and the key. */
  SMS_PROVIDER: oneOf<SmsProvider>('SMS_PROVIDER', CHANNEL_PROVIDERS.sms, 'none'),
  SMS_API_URL: process.env.SMS_API_URL || undefined,
  SMS_API_KEY: process.env.SMS_API_KEY || undefined,
  SMS_SENDER: process.env.SMS_SENDER || undefined,
  /** 023 (App. B): patient e-mail messages — `smtp` goes through the SMTP settings above (needs SMTP_HOST). */
  EMAIL_PROVIDER: oneOf<EmailProvider>('EMAIL_PROVIDER', CHANNEL_PROVIDERS.email, 'none'),
  /** 024 (MVP v1.19 §14 rule 16, App. B): campaign messages released per organisation per minute (1–600). */
  CAMPAIGN_RATE_PER_MINUTE: intIn('CAMPAIGN_RATE_PER_MINUTE', 1, 600, 60),
  /** 024 (App. B): sender name for promotional (campaign) SMS — Saudi promotional senders carry "-AD"; else SMS_SENDER. */
  SMS_MARKETING_SENDER: optionalMax('SMS_MARKETING_SENDER', 20),

  // ---- 026 (R10, R12, R18, App. B v1.21): pilot readiness -----------------------------------------------------
  /** production | staging | development — defaults to production only when NODE_ENV=production, else development. */
  APP_ENV: oneOf<AppEnv>('APP_ENV', APP_ENVS, nodeEnv === 'production' ? 'production' : 'development'),
  /** Extra allowed CORS origins, comma-separated (the `CLIENT_URL` origin is always allowed). */
  CORS_ORIGINS: optional('CORS_ORIGINS', ''),
  /** Reverse-proxy hops to trust for the client address (Express `trust proxy`); 0 = none (direct connections only). */
  TRUST_PROXY: intIn('TRUST_PROXY', 0, 10, 0),
  /** The session cookie's `Secure` attribute — must be true in production. */
  COOKIE_SECURE: flag('COOKIE_SECURE', nodeEnv === 'production'),
  /** JSON / urlencoded body limit (patient-import uploads use their own 8 MB limit). */
  MAX_JSON_BODY: optional('MAX_JSON_BODY', '1mb'),
  /** D5 rate-limit defaults, each configurable per environment. */
  RATE_LIMIT_SIGNIN: intIn('RATE_LIMIT_SIGNIN', 1, 1000000, 20),
  RATE_LIMIT_FORGOT: intIn('RATE_LIMIT_FORGOT', 1, 1000000, 5),
  RATE_LIMIT_RESET: intIn('RATE_LIMIT_RESET', 1, 1000000, 10),
  RATE_LIMIT_REFRESH: intIn('RATE_LIMIT_REFRESH', 1, 1000000, 60),
  RATE_LIMIT_API: intIn('RATE_LIMIT_API', 1, 10000000, 1200),
  /** Audit 2026-10-19 (AUD-23): provider callbacks (WhatsApp, payment gateway) per address per minute — generous, fails open. */
  RATE_LIMIT_WEBHOOK: intIn('RATE_LIMIT_WEBHOOK', 1, 10000000, 3000),
  /** Audit 2026-10-19 (AUD-23): refused (unsigned) payment callbacks recorded per address per 15 minutes — the rest are refused unrecorded. */
  RATE_LIMIT_WEBHOOK_REFUSED: intIn('RATE_LIMIT_WEBHOOK_REFUSED', 1, 1000000, 30),
  /** Optional error-tracking destination (Sentry-compatible); empty = nothing is ever sent. */
  ERROR_TRACKING_DSN: process.env.ERROR_TRACKING_DSN || undefined,
  /** D19/FR-056: shown in *Help* and on unexpected-error messages; absent = the line is hidden. */
  SUPPORT_PHONE: process.env.SUPPORT_PHONE || undefined,
  SUPPORT_WHATSAPP: process.env.SUPPORT_WHATSAPP || undefined,
  SUPPORT_EMAIL: process.env.SUPPORT_EMAIL || undefined,
  /** S3-compatible object storage (R18); required when STORAGE_DRIVER=s3. */
  S3_ENDPOINT: process.env.S3_ENDPOINT || undefined,
  S3_REGION: process.env.S3_REGION || undefined,
  S3_BUCKET: process.env.S3_BUCKET || undefined,
  S3_ACCESS_KEY_ID: process.env.S3_ACCESS_KEY_ID || undefined,
  S3_SECRET_ACCESS_KEY: process.env.S3_SECRET_ACCESS_KEY || undefined,
  S3_FORCE_PATH_STYLE: flag('S3_FORCE_PATH_STYLE', false),
  S3_SERVER_SIDE_ENCRYPTION: process.env.S3_SERVER_SIDE_ENCRYPTION || undefined,
  /** Development only (R17/R25): `remember()` skips the cached read so performance timing measures the real query. */
  CACHE_BYPASS: flag('CACHE_BYPASS', false),
  /** Test only: a MinIO endpoint that makes the S3 storage integration tests run instead of skip. */
  S3_TEST_ENDPOINT: process.env.S3_TEST_ENDPOINT || undefined,

  // ---- 079 (WP-02 T016-01): what this installation is -------------------------------------------------------------
  /**
   * What this installation is: `hosted` (a clinic on the platform's servers — today's behaviour, and the default, so
   * nothing changes until someone sets it) or `local` (one clinic, one machine, no internet). This is configuration and
   * never NODE_ENV: APP_ENV keeps answering the other question, how strict to be about secrets. The four capabilities
   * below are derived from it and are the only thing the guards — and, from T017, the routes — may read.
   */
  DEPLOYMENT_PROFILE: oneOf<'hosted' | 'local'>('DEPLOYMENT_PROFILE', ['hosted', 'local'] as const, 'hosted'),
  /**
   * 079 (#531): where the installer wrote this installation's recovery code. Empty means the place the installer, the reset tool and the docs name -
   * `%ProgramData%\Kelancare\Configuration\recovery-code.txt`. An installation whose data folder was moved sets it; the tests point it at a temporary
   * file, which is the only way the screen's offline reset can be exercised without a clinic's machine.
   */
  RECOVERY_CODE_FILE: optional('RECOVERY_CODE_FILE', ''),
  /**
   * Local profile only: force the operator console on. It exists so the capability and its guards cannot drift apart —
   * a local installation that asks for the console must hold the console's secrets, exactly as hosted does.
   */
  LOCAL_CONSOLE_ENABLED: flag('LOCAL_CONSOLE_ENABLED', false),
  /**
   * 079 (WP-02 T016-02): which installation this is, for the queue namespace. Two installations sharing one Redis must not be
   * able to take each other's jobs, and NODE_ENV cannot say which installation a process belongs to - it says how strict the
   * run is, which is a different question. Required for a local installation, where `deploy/local/start.sh --init` generates
   * one and writes it into `.env`; unset everywhere else, where it resolves to the environment name (see `installationId`).
   */
  INSTALLATION_ID: optional('INSTALLATION_ID', ''),
  /**
   * Local profile: the file the backup writes on success and readiness reads, in place of the external monitor's URL.
   * A disconnected clinic has no monitor to ping and the alert still has to exist (WP-05 T036-01, T071-01).
   */
  BACKUP_HEARTBEAT_FILE: optional('BACKUP_HEARTBEAT_FILE', ''),
  /**
   * 079 (licence): the desktop installation's data root (`%ProgramData%\Kelancare`), where its licence file and the record of the last time it looked
   * at the clock live. Optional and empty by default: a hosted installation has no such folder and no licence surface, and empty is the honest answer
   * there rather than a path guessed from another variable - a derived path is one rename away from reading the wrong folder.
   */
  CLINIC_DATA_ROOT: optional('CLINIC_DATA_ROOT', ''),

  // ---- 027 (MVP v1.22 §25, App. B): platform core ----------------------------------------------------------------
  /** Where the operator console is served (admin.<domain>); its origin is the only one allowed for platform cookies. */
  ADMIN_URL: optional('ADMIN_URL', 'http://localhost:5174'),
  /** Signs platform tokens (audience `platform`); must differ from JWT_SECRET so neither realm accepts the other's tokens. */
  PLATFORM_JWT_SECRET: process.env.PLATFORM_JWT_SECRET || undefined,
  /** Addresses/CIDRs allowed to reach the platform routes (space- or comma-separated; same value feeds Caddy). */
  PLATFORM_ALLOWED_IPS: optional('PLATFORM_ALLOWED_IPS', ''),
  /** File holding the key-encryption keys for stored channel credentials and TOTP secrets (never an env value). */
  PLATFORM_MASTER_KEY_FILE: process.env.PLATFORM_MASTER_KEY_FILE || undefined,
  PLATFORM_MASTER_KEY_ID: optional('PLATFORM_MASTER_KEY_ID', 'k1'),
  /** Bootstrap CLI: file holding the first platform owner's password. */
  PLATFORM_OWNER_PASSWORD_FILE: process.env.PLATFORM_OWNER_PASSWORD_FILE || undefined,
  /** Meta app used by WhatsApp Embedded Signup and the platform webhook route. */
  META_APP_ID: process.env.META_APP_ID || undefined,
  META_APP_SECRET: process.env.META_APP_SECRET || undefined,
  META_EMBEDDED_SIGNUP_CONFIG_ID: process.env.META_EMBEDDED_SIGNUP_CONFIG_ID || undefined,
  /**
   * 044 (MVP v1.42 §13 rule 22; audit MSG-02): the verify token of the platform Meta app's webhook (the shared address
   * `/api/v1/webhooks/whatsapp` that Embedded Signup numbers post to) — no platform shared number needed.
   */
  META_WEBHOOK_VERIFY_TOKEN: process.env.META_WEBHOOK_VERIFY_TOKEN || undefined,
  META_GRAPH_VERSION: optional('META_GRAPH_VERSION', 'v21.0'),
  /** Deploy only (read by deploy/Caddyfile and compose): the public hosts of the clinic app and the console. */
  APP_ADDRESS: process.env.APP_ADDRESS || undefined,
  ADMIN_ADDRESS: process.env.ADMIN_ADDRESS || undefined,

  // ---- 028 (MVP v1.23, App. B): commerce and growth --------------------------------------------------------------
  /** Audited bypass role (`clinic_bypass`, BYPASSRLS) for cross-organisation work; required in production. */
  DATABASE_BYPASS_URL: process.env.DATABASE_BYPASS_URL || undefined,
  /** Owner role used by migrations only (Prisma `directUrl`); optional at runtime. */
  DATABASE_MIGRATION_URL: process.env.DATABASE_MIGRATION_URL || undefined,
  /**
   * 079: the connection the session and rate-limit stores use - the `app_session_store` role, which can reach those two tables and nothing else. There is no
   * fallback: unset, `storeDb()` throws naming this variable and readiness reports the installation as not ready, rather than serving sign-in on a connection that
   * ignores row-level security. The installer sets it; a development machine exports it.
   */
  /** 079 (#279): the queue's own role. Absent means the queue refuses to start rather than serving on a wider connection. */
  DATABASE_QUEUE_URL: process.env.DATABASE_QUEUE_URL || undefined,
  DATABASE_SESSION_STORE_URL: process.env.DATABASE_SESSION_STORE_URL || undefined,
  /**
   * 043 (MVP §3 O8; audit 2026-10-25 OPS-01): the dead man's switch `deploy/backup/backup.sh` pings after each successful
   * backup — read here only so production refuses to start without one (the backup container shares this env file).
   */
  BACKUP_HEARTBEAT_URL: process.env.BACKUP_HEARTBEAT_URL?.trim() || undefined,
  /** Trial length in days for a new trial clinic (1–90). */
  TRIAL_DAYS: intIn('TRIAL_DAYS', 1, 90, 14),
  /** Days a clinic stays read-only after its trial ends before it is suspended (0–60). */
  TRIAL_GRACE_DAYS: intIn('TRIAL_GRACE_DAYS', 0, 60, 7),
  /** Months without activity before an unconverted lead is anonymised (6–60). */
  LEAD_RETENTION_MONTHS: intIn('LEAD_RETENTION_MONTHS', 6, 60, 24),
  /** Relying-party display name shown by the passkey prompt. */
  WEBAUTHN_RP_NAME: optional('WEBAUTHN_RP_NAME', 'Clinic platform'),
  /**
   * **Inert since #694** (owner's decision of 2026-12-24: no second factor on any profile). There is no factor for an Owner or Admin to be required to
   * use, so this flag no longer decides anything and no start-up reads it. It is still parsed so an existing environment file that sets it keeps
   * loading instead of failing on an unknown key; setting it, in either direction, changes nothing.
   *
   * #360 is the history: this used to be a setting rather than a constant, with a start-up refusal on the hosted profile so a clinic could not run
   * without a factor. The refusal was right while the factor existed and became a trap the moment it did not - it would have stopped a hosted
   * installation from starting over a setting that does nothing. Do not add a new rule that reads this flag; if the factor comes back, it comes back
   * with its own switch.
   */
  MFA_ENFORCE_PRIVILEGED: flag('MFA_ENFORCE_PRIVILEGED', true),

  // ---- 029 (FR-027, contracts/config.md): the logging drill script — never set in the API's own environment ---------
  /** A platform operator's access token; only the drill script (`src/cli/log-drill.ts`) reads this. */
  LOG_DRILL_TOKEN: process.env.LOG_DRILL_TOKEN || undefined,
  /** The log store's query address, for the drill script to poll. */
  LOKI_QUERY_URL: optional('LOKI_QUERY_URL', 'http://localhost:3100'),

  // ---- 031 (MVP v1.26 §26 G14–G26): the public site, its API and self-service sign-up ---------------------------------
  /** The public site's origin — CORS for `/api/public/*` and the links in lead e-mails. */
  PUBLIC_SITE_URL: optional('PUBLIC_SITE_URL', 'http://localhost:4321'),
  /** HMAC secret of the proof-of-work challenge (G15); required (≥ 32 characters) in production. */
  PUBLIC_CHALLENGE_SECRET: process.env.PUBLIC_CHALLENGE_SECRET || (nodeEnv === 'production' ? '' : 'dev-only-public-challenge-secret-0123456789'),
  /** Upper bound of the challenge's secret number — the work a browser does (tests set it low). */
  POW_MAX_NUMBER: intIn('POW_MAX_NUMBER', 10, 1_000_000, 100_000),
  /** Self-service sign-up on or off (G26). */
  SIGNUP_ENABLED: flag('SIGNUP_ENABLED', true),
  /** 034 (§25 L5): days after cancellation before a deletion may run — placeholder until decision D10. */
  TENANT_RETENTION_DAYS: intIn('TENANT_RETENTION_DAYS', 30, 3650, 90),
  /** 034 (§25 L13): `<slug>.<APP_BASE_DOMAIN>` serves the clinic app. */
  TENANT_SUBDOMAINS: flag('TENANT_SUBDOMAINS', false),
  /** 034: the base domain of clinic addresses (decision D12), e.g. example.com; `localhost` in development. */
  APP_BASE_DOMAIN: optional('APP_BASE_DOMAIN', '').toLowerCase().replace(/^\.+|\.+$/g, ''),
  /**
   * C3-20 (finish plan B3): the host name clinics point their custom domains at (an A / AAAA / CNAME target, e.g. `edge.example.com`).
   * When set, the daily check also confirms that an active custom domain still resolves to the same addresses as this name; one that
   * was re-pointed elsewhere counts as a failed check. Empty = the address is not checked (the TXT token alone, as before).
   */
  TENANT_DOMAIN_TARGET: optional('TENANT_DOMAIN_TARGET', '').toLowerCase(),
  /** 034 (§25 L18): optional shared secret the reverse proxy sends to /internal/tls-ask. */
  TLS_ASK_TOKEN: optional('TLS_ASK_TOKEN', ''),
  /**
   * D3 P4: `caddy` (default) = Caddy ends TLS and asks the API before certifying a clinic address (TLS_ASK_TOKEN is then required in
   * production); `proxy` = a provider balancer / ingress / Cloudflare ends TLS in front of a plain-HTTP Caddy, which asks nothing.
   * T029-01: `local` = Caddy ends TLS for a disconnected clinic from its own local CA - no ACME, no on-demand issuance, no ask endpoint,
   * so TLS_ASK_TOKEN is not required (and a token supplied anyway is simply unused). The web container reads the same variable
   * (deploy/web-entrypoint.sh).
   */
  EDGE_MODE: oneOf<'caddy' | 'local' | 'proxy'>('EDGE_MODE', ['caddy', 'local', 'proxy'] as const, 'caddy'),
  /** The terms and privacy version a sign-up accepts (G21). */
  TERMS_VERSION: optional('TERMS_VERSION', '2026-10-19'),
  /** The consent text version recorded with public lead forms (G18). */
  CONSENT_TEXT_VERSION: optional('CONSENT_TEXT_VERSION', '2026-10-19'),

  // ---- 032 (MVP v1.27 §25 part 3): subscription billing --------------------------------------------------------------
  /** The payment gateway driver: `sandbox` until decision D7 (refused in production unless ALLOW_SANDBOX_BILLING), `none` = payments off. */
  PAYMENT_GATEWAY: oneOf('PAYMENT_GATEWAY', ['sandbox', 'none'] as const, process.env.APP_ENV === 'production' ? 'none' : 'sandbox'),
  /** HMAC secret of gateway callbacks and sandbox page links (rule B5). */
  PAYMENT_WEBHOOK_SECRET: process.env.PAYMENT_WEBHOOK_SECRET || (process.env.APP_ENV === 'production' ? '' : 'dev-only-payment-webhook-secret-0123456789'),
  /** Pilot only: allow the sandbox gateway in a production deployment. */
  ALLOW_SANDBOX_BILLING: flag('ALLOW_SANDBOX_BILLING', false),
  /** Audit MSG-04 / C7-26: a `log` channel provider shows a message as sent and never delivers it — refused in production unless acknowledged (the e2e stack, a pilot). */
  ALLOW_LOG_CHANNELS: flag('ALLOW_LOG_CHANNELS', false),
  /** Audit C7-27: production refuses `http:`, `localhost` and `example` origins (template placeholders) — acknowledged only by the e2e stack or a local rehearsal. */
  ALLOW_LOCAL_ORIGINS: flag('ALLOW_LOCAL_ORIGINS', false),
  /** The e-invoicing provider: `sandbox` until ZATCA onboarding (rule B16). */
  EINVOICE_PROVIDER: oneOf('EINVOICE_PROVIDER', ['sandbox'] as const, 'sandbox'),
  /**
   * 044 (MVP v1.42 rule B16; audit 2026-10-25 FIN-03): a production pilot acknowledges that platform invoices go through the
   * sandbox provider — they are then printed as *Test document — not a tax invoice* and placeholder seller data is allowed.
   */
  ALLOW_SANDBOX_EINVOICING: flag('ALLOW_SANDBOX_EINVOICING', false),
  /** The sandbox provider's signing key (PEM, secp256k1); generated per process when empty. */
  EINVOICE_SANDBOX_KEY: optional('EINVOICE_SANDBOX_KEY', ''),
  /** The operator's own details on platform invoices (D12 placeholders until decided). */
  SELLER_NAME: optional('SELLER_NAME', SELLER_PLACEHOLDERS.SELLER_NAME),
  SELLER_NAME_AR: optional('SELLER_NAME_AR', SELLER_PLACEHOLDERS.SELLER_NAME_AR),
  SELLER_VAT_NUMBER: optional('SELLER_VAT_NUMBER', SELLER_PLACEHOLDERS.SELLER_VAT_NUMBER),
  SELLER_CR_NUMBER: optional('SELLER_CR_NUMBER', SELLER_PLACEHOLDERS.SELLER_CR_NUMBER),
  SELLER_ADDRESS: optional('SELLER_ADDRESS', SELLER_PLACEHOLDERS.SELLER_ADDRESS),
  SELLER_CITY: optional('SELLER_CITY', SELLER_PLACEHOLDERS.SELLER_CITY),
  /** VAT on platform invoices, percent (rule B15). */
  BILLING_VAT_RATE: intIn('BILLING_VAT_RATE', 0, 100, 15),
  /** Days after the first failed charge on which it is retried (rule B8). */
  BILLING_RETRY_DAYS: optional('BILLING_RETRY_DAYS', '1,3,7')
    .split(',')
    .map((part) => {
      const n = Number(part.trim());
      if (!Number.isInteger(n) || n < 1 || n > 60) throw new Error(`BILLING_RETRY_DAYS must list whole days from 1 to 60 (got "${process.env.BILLING_RETRY_DAYS}")`);
      return n;
    })
    .sort((a, b) => a - b),
  /** Days a past-due subscription keeps its clinic writable before it becomes unpaid / suspended (rule B9). */
  BILLING_GRACE_DAYS: intIn('BILLING_GRACE_DAYS', 1, 90, 14),
  /** Due date of bank-transfer invoices, days after issue (rule B12). */
  BANK_TRANSFER_DUE_DAYS: intIn('BANK_TRANSFER_DUE_DAYS', 1, 90, 14),
} as const;

/** 079 (WP-02 T016-01): what this installation is, and the five things that follow from it. */
export type DeploymentProfile = 'hosted' | 'local';
export type DeploymentCapabilities = {
  /** The central operator console (many tenants). A clinic has one. */
  console: boolean;
  /** Signup, leads and the public bot check exist to acquire customers. */
  publicSite: boolean;
  /**
   * #754: an extra sign-in method that hands the person to Google. **Hosted only, and never the only door**: the desktop/local
   * installation has to open with no internet, so this capability is false there and `modules/auth/google` refuses its own routes.
   * It says the profile *may* offer Google; the OAuth client still has to be configured before anything is shown or reachable.
   */
  googleSignIn: boolean;
  /** ZATCA is an internet submission, and this build's only provider value is `sandbox`. */
  einvoicing: boolean;
  /** Where the backup's dead-man switch lives: an external monitor, or a file on the clinic's own disk. */
  heartbeat: 'external' | 'file';
  /**
   * A trial, which exists to turn a hosted clinic into a paying one: a banner counting down the days and a *start a free
   * trial* link beside the sign-in form. A machine the clinic bought and runs itself has neither a way to buy from it nor
   * a subscription behind it - the Owner complaint was exactly that ("a trial banner, on an offline product with no way
   * to buy"), so the local profile has no trial at all. `hosted` keeps it, because there it means something.
   */
  trial: boolean;
  /**
   * #130: **one clinic per installation.** A clinic installs this on its own Windows machine for its own clinic, so an installation that can hold two
   * organisations is a shape the product does not have - there is no owner-facing route that creates one, and the console that provisions tenants is not
   * served on that profile. The flag exists because the bootstrap command *can* be run twice on the same machine, and "there is only ever one" has to be
   * enforced somewhere a person can read it rather than left true by accident.
   */
  singleTenant: boolean;
  /**
   * **The second factor is off, on every profile - the owner's decision of 2026-12-24.** It was a hosted-only feature from 2026-12-23; he then had it
   * removed from hosted as well, and was told once, plainly, what that costs: hosted is the only surface reachable from the internet, so a leaked
   * password now stands between someone and a clinic's patient records with nothing behind it. He confirmed. This is a decision, not an oversight, and
   * the record of it - what it costs, what is left, and what is not covered - is #695.
   *
   * The feature is not deleted, so this is one line to reverse: the endpoints, the tables, the enrolment and challenge code and their tests all stay, and
   * they still work when a capability object asks for them - which is what the cases that exercise those endpoints hand in explicitly. What no
   * installation asks for any more is the requirement itself, and this flag is checked before both the privileged rule and the organisation's
   * `mfa_required_for_all`, so neither can switch it back on. An account that enrolled a factor on a build that asked for one signs in without it.
   */
  mfa: boolean;
};

/**
 * The capabilities of a profile, derived in one place so the guards and the routes cannot hold two copies of the same
 * logic (WP-02 T016-01 §3). Takes the parsed object rather than reading `process.env`, so a test can pass a profile.
 */
export const capabilitiesOf = (vars: Pick<typeof env, 'DEPLOYMENT_PROFILE' | 'LOCAL_CONSOLE_ENABLED'>): DeploymentCapabilities => {
  const local = vars.DEPLOYMENT_PROFILE === 'local';
  return {
    console: !local || vars.LOCAL_CONSOLE_ENABLED,
    publicSite: !local,
    // #754: Google sign-in needs the internet by definition, so a disconnected installation does not have it - whatever its settings say.
    googleSignIn: !local,
    einvoicing: !local,
    heartbeat: local ? 'file' : 'external',
    trial: !local,
    singleTenant: local,
    // The owner's decision of 2026-12-24: no second factor on any profile. Kept as a capability rather than removed with the code, so reversing it is
    // this line and the client contract does not change shape when it happens.
    mfa: false,
  };
};

/** The capabilities of the running installation. */
export const capabilities: DeploymentCapabilities = capabilitiesOf(env);

if (env.PLATFORM_JWT_SECRET !== undefined && env.PLATFORM_JWT_SECRET.length < 32) {
  throw new Error('PLATFORM_JWT_SECRET must be at least 32 characters');
}
if (env.PLATFORM_JWT_SECRET !== undefined && env.PLATFORM_JWT_SECRET === env.JWT_SECRET) {
  throw new Error('PLATFORM_JWT_SECRET must differ from JWT_SECRET');
}

if (env.STORAGE_DRIVER !== 'local' && env.STORAGE_DRIVER !== 's3') {
  throw new Error(`Unsupported STORAGE_DRIVER: ${env.STORAGE_DRIVER} (only 'local' and 's3' are implemented)`);
}

/** A provider chosen without its settings fails at start-up, not at the first message. */
const requireFor = (provider: string, names: string[]) => {
  const missing = names.filter((name) => !process.env[name]?.trim());
  if (missing.length) throw new Error(`${provider} requires ${missing.join(', ')}`);
};
if (env.WHATSAPP_PROVIDER === 'meta') {
  requireFor('WHATSAPP_PROVIDER=meta', ['WHATSAPP_API_TOKEN', 'WHATSAPP_PHONE_NUMBER_ID', 'WHATSAPP_APP_SECRET', 'WHATSAPP_VERIFY_TOKEN']);
}
// 044 (audit MSG-02): the platform's Meta app is all or nothing — a partial set silently turned Embedded Signup off.
if (env.META_APP_ID || env.META_APP_SECRET || env.META_EMBEDDED_SIGNUP_CONFIG_ID || env.META_WEBHOOK_VERIFY_TOKEN) {
  requireFor('the Meta app (META_*)', ['META_APP_ID', 'META_APP_SECRET', 'META_EMBEDDED_SIGNUP_CONFIG_ID', 'META_WEBHOOK_VERIFY_TOKEN']);
}
if (env.SMS_PROVIDER === 'http') requireFor('SMS_PROVIDER=http', ['SMS_API_URL', 'SMS_API_KEY']);
if (env.EMAIL_PROVIDER === 'smtp') requireFor('EMAIL_PROVIDER=smtp', ['SMTP_HOST']);
if (env.STORAGE_DRIVER === 's3') {
  requireFor('STORAGE_DRIVER=s3', ['S3_ENDPOINT', 'S3_REGION', 'S3_BUCKET']);
  // D3 P8: static keys are optional - with neither set the SDK's default credential chain applies (an instance, task or workload identity,
  // AWS_* environment variables, a profile). One without the other is a mistake, never a silent fall-back to the chain.
  const hasId = Boolean(process.env.S3_ACCESS_KEY_ID?.trim());
  const hasSecret = Boolean(process.env.S3_SECRET_ACCESS_KEY?.trim());
  if (hasId !== hasSecret) throw new Error('STORAGE_DRIVER=s3 requires S3_ACCESS_KEY_ID and S3_SECRET_ACCESS_KEY together (or neither, to use the SDK default credential chain)');
}

/**
 * 079 (WP-02 T016-02): the key every queue name carries. An installation names itself, because two clinics restored from one image
 * would otherwise share a namespace and take each other's jobs - the failure the NODE_ENV suffix could not prevent, since it says how
 * strict a run is rather than which installation it belongs to.
 *
 * Where no id is set (hosted, and every test and development run) it resolves to the environment name, which is the value those queue
 * names already carry. That is deliberate and it is what makes this change rename nothing that exists: a deployment that does not set
 * an id keeps the queue names it has, and a local installation gets an id because it is refused without one. A restore brings the
 * database and not the `.env`, so the manifest records the id the backup was written under (WP-05 T036-01) and the drain is the step an
 * operator runs when the id on the machine is not the one in the manifest.
 */
export const installationId: string = (() => {
  const declared = env.INSTALLATION_ID;
  if (declared) {
    if (!/^[a-z0-9][a-z0-9-]{0,31}$/.test(declared)) {
      throw new Error('INSTALLATION_ID must be lowercase letters, digits and dashes only, at most 32 characters - it becomes part of every queue name');
    }
    return declared;
  }
  if (env.DEPLOYMENT_PROFILE === 'local') {
    throw new Error(
      'INSTALLATION_ID is required for a local installation, because it names every queue in Redis and two installations without one would share a namespace. ' +
        'Add INSTALLATION_ID=<id> to .env (lowercase letters, digits and dashes), or run deploy/local/start.sh, which generates one and writes it into the file you already have - ' +
        'not --init, which replaces the installation\'s secrets. A restored copy should carry the id the backup manifest records (docs/operations/backup-restore.md).',
    );
  }
  return env.NODE_ENV;
})();

export const isDevelopment = env.NODE_ENV === 'development';
export const isTest = env.NODE_ENV === 'test';
export const isProduction = env.NODE_ENV === 'production';

// ---- 026 production refusals (FR-034, D5/D6/D7/D10) -----------------------------------------------------------

/** Values no production secret may equal (case-insensitive substring match covers "test-secret-not-for-production" etc). */
const KNOWN_EXAMPLE_SECRETS = ['secret', 'change-me', 'changeme', 'test-secret', 'password', 'clinic-secret', 'your-secret-key'];

/** Audit C7-27: why an origin cannot be a production address (null when it can): not https, a local host, or an `example` placeholder. */
export const placeholderOriginProblem = (value: string): string | null => {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return 'is not a valid address';
  }
  const host = url.hostname.toLowerCase();
  if (url.protocol !== 'https:') return `must use https (got ${url.protocol.replace(':', '')})`;
  if (host === 'localhost' || host.endsWith('.localhost') || /^127\./.test(host) || host === '::1' || host === '[::1]') return 'points at a local host';
  if (host.split('.').includes('example')) return 'is a template placeholder (example)';
  return null;
};

const isKnownExampleSecret = (value: string): boolean => {
  const lower = value.toLowerCase();
  return KNOWN_EXAMPLE_SECRETS.some((example) => lower === example || lower.includes(example));
};

/**
 * A production environment must not start with weak or placeholder secrets (FR-034). Checked once, at import time,
 * so a misconfigured production process exits before it binds a port. `APP_ENV=staging` is exempt (a staging copy
 * reuses looser values on purpose).
 */
/**
 * Audit SEC-13 (finish plan B1): the checks key on the environment's real nature, not on one label. `APP_ENV=staging` is still exempt from the
 * secret-strength refusals (a staging copy reuses looser values on purpose), but a process started with NODE_ENV=production is never treated
 * as development, and any non-development environment refuses the developer switches (`assertNoDeveloperSwitches`).
 */
const isProductionLike = (vars: typeof env): boolean => vars.APP_ENV === 'production' || (vars.NODE_ENV === 'production' && vars.APP_ENV !== 'staging');

/**
 * Audit SEC-13: the developer conveniences — one-click sign-in, the shifted clock, stack traces in answers (NODE_ENV=development), a
 * second factor that is not enforced for privileged users — are refused in production AND staging (a staging clinic holds real people's
 * habits, and a copy of real data).
 */
export const assertNoDeveloperSwitches = (vars: typeof env = env): void => {
  if (vars.APP_ENV === 'development' && vars.NODE_ENV !== 'production') return;
  if (vars.NODE_ENV === 'test') return;
  if (vars.DEV_QUICK_LOGIN) throw new Error('DEV_QUICK_LOGIN is refused outside development (APP_ENV is not development) — it signs anyone in with one click');
  if (vars.DEV_QUICK_LOGIN_ANY_ADDRESS) throw new Error('DEV_QUICK_LOGIN_ANY_ADDRESS is refused outside development');
  if (vars.DEV_TIME_TRAVEL) throw new Error('DEV_TIME_TRAVEL is refused outside development — it moves the clock');
  if (vars.NODE_ENV === 'development') throw new Error('NODE_ENV=development with APP_ENV=' + vars.APP_ENV + ' is refused — stack traces would reach the browser; set NODE_ENV=production');
  // #694: the second factor is gone on every profile, so the #360 refusal below it had to go too. It refused a hosted start-up that set
  // MFA_ENFORCE_PRIVILEGED=false, which was right while the factor existed and became a start-up failure over a setting that no longer does anything -
  // the one shape of dead code that stops an installation rather than sitting quietly. The flag is still parsed (an existing environment file must keep
  // loading); nothing reads it.
};

export const assertProductionSecretsAreSafe = (vars: typeof env = env): void => {
  assertNoDeveloperSwitches(vars);
  const caps = capabilitiesOf(vars);
  // Finish plan B1 review: the two escape switches below exist for the e2e / staging stack (APP_ENV=staging) only — in production one
  // line of environment would bring back exactly what MSG-04 / C7-26 / C7-27 close. A clinic without an SMS or e-mail channel uses
  // `none` (a visible failure), never `log` (a silent success).
  if (vars.APP_ENV === 'production' && (vars.ALLOW_LOG_CHANNELS || vars.ALLOW_LOCAL_ORIGINS)) {
    throw new Error('ALLOW_LOG_CHANNELS and ALLOW_LOCAL_ORIGINS are refused when APP_ENV=production — they are for the e2e / staging stack (APP_ENV=staging) only');
  }
  if (!isProductionLike(vars)) return;
  if (vars.JWT_SECRET.length < 32 || isKnownExampleSecret(vars.JWT_SECRET)) {
    throw new Error('JWT_SECRET is too short or a known example value — set a strong, unique secret in production');
  }
  // #178: `optional()` fills a loopback default for both addresses, so "the parsed value is empty" is a state no start-up can be in, and these
  // refusals could never fire: a hosted installation that never set CLIENT_URL booted with a localhost origin and failed later, at the origin
  // check, with a message about its shape rather than about the setting it never made. The guard asks the environment whether the operator set
  // the value; `vars` still carries the value that is checked once it is set.
  if (!process.env.CLIENT_URL?.trim()) {
    throw new Error('CLIENT_URL is required in production');
  }
  if (!vars.COOKIE_SECURE) {
    throw new Error('COOKIE_SECURE must be true in production');
  }
  if (!vars.REDIS_PASSWORD || !vars.REDIS_PASSWORD.trim()) {
    throw new Error('REDIS_PASSWORD is required in production');
  }
  // Audit C7-27: the production template ships `http://localhost:5174`-style values; refuse them rather than break origins and passkeys quietly.
  if (!vars.ALLOW_LOCAL_ORIGINS) {
    // 079 (WP-02 T016-01): the client address is always checked; the console's address only when the console is mounted.
    // `optional()` fills a loopback default, so an ungated loop would make a local installation declare an address for a
    // service it does not run — the "describe something you don't have" defect this task exists to remove
    // (profile-design.md §8: ADMIN_URL unset for a local profile).
    const origins: readonly ('CLIENT_URL' | 'ADMIN_URL')[] = caps.console ? ['CLIENT_URL', 'ADMIN_URL'] : ['CLIENT_URL'];
    for (const name of origins) {
      // An address the operator did not set is "required", not "invalid", and the required checks say so by name: checking the parsed value
      // here would report `optional()`'s loopback default as a shape problem, which is the defect #178 records. So the question is whether the
      // environment carries it, not whether the parsed default does.
      if (!process.env[name]?.trim()) continue;
      const problem = placeholderOriginProblem(vars[name]);
      if (problem) {
        // T029-01: on the clinic's own machine a loopback address is refused too - but the fix is a name that resolves there, not a
        // public domain. Say which file to edit, because "points at a local host" alone sends an installer looking for a DNS provider.
        const onItsOwnMachine = vars.DEPLOYMENT_PROFILE === 'local' && problem === 'points at a local host';
        const instead = onItsOwnMachine
          ? `${name} must be the clinic's own name, not a loopback address: add a line "127.0.0.1 <name>" to this machine's hosts file ` +
            `(/etc/hosts on Linux, C:\\Windows\\System32\\drivers\\etc\\hosts on Windows, opened as administrator) and set ${name} to ` +
            `https://<name> - Caddy's local certificate covers that name`
          : `set the clinic's real https address (ALLOW_LOCAL_ORIGINS=true only on the e2e / staging stack, never with APP_ENV=production)`;
        throw new Error(`${name} ${problem} — ${instead}`);
      }
    }
  }
  // 079 (WP-02 T016-01): the console's secrets exist for a console that is mounted. A local installation without one
  // holds none of them, and `LOCAL_CONSOLE_ENABLED=true` puts every one of these back, so the capability cannot drift.
  if (caps.console) {
    if (!vars.PLATFORM_JWT_SECRET || isKnownExampleSecret(vars.PLATFORM_JWT_SECRET)) {
      throw new Error('PLATFORM_JWT_SECRET is required in production (a strong secret, different from JWT_SECRET)');
    }
    // #178: the same reason as CLIENT_URL above - the parsed value carries the loopback default, so the operator's own environment is asked.
    if (!process.env.ADMIN_URL?.trim()) {
      throw new Error('ADMIN_URL is required in production');
    }
    if (!vars.PLATFORM_ALLOWED_IPS.trim()) {
      throw new Error('PLATFORM_ALLOWED_IPS is required in production (the console must not be open to the internet)');
    }
    // D1 (audit OPS-06, C7-16): Caddy reads this list when its configuration loads and splits it on whitespace only - one comma makes
    // the range invalid and takes the app, the console and the public site down together. The API would accept a comma; Caddy does not.
    if (vars.PLATFORM_ALLOWED_IPS.includes(',')) {
      throw new Error('PLATFORM_ALLOWED_IPS must be space-separated, not comma-separated - Caddy reads it as written and a comma breaks its whole configuration');
    }
  }
  if (!vars.PLATFORM_MASTER_KEY_FILE) {
    throw new Error('PLATFORM_MASTER_KEY_FILE is required in production');
  }
  if (!vars.DATABASE_BYPASS_URL) {
    throw new Error('DATABASE_BYPASS_URL is required in production (the audited bypass role of row-level security)');
  }
  // 043 (audit 2026-10-25 OPS-01): without a heartbeat monitor a backup that stops is never noticed (BKP-01 ran unseen).
  // 079 (WP-02 T016-01): a disconnected clinic has no monitor to ping, so the local profile's equivalent is a file the
  // backup writes on success and readiness reads. The requirement does not disappear with the network, only its address.
  if (caps.heartbeat === 'external') {
    if (!vars.BACKUP_HEARTBEAT_URL || !/^https?:\/\/\S+$/.test(vars.BACKUP_HEARTBEAT_URL)) {
      throw new Error('BACKUP_HEARTBEAT_URL is required in production (an http(s) address of the monitor the hourly backup pings)');
    }
  } else if (!vars.BACKUP_HEARTBEAT_FILE || !vars.BACKUP_HEARTBEAT_FILE.trim()) {
    throw new Error('BACKUP_HEARTBEAT_FILE is required in a local profile (the file the backup writes and readiness reads) — a backup that stops has to be noticed without a monitor to ping');
  } else if (/^[a-z][a-z0-9+.-]*:\/\//i.test(vars.BACKUP_HEARTBEAT_FILE.trim())) {
    // The local equivalent of the monitor is a file. An address here would be read as a path by everything that touches
    // it, so it is refused at start-up rather than failing on the first backup.
    throw new Error('BACKUP_HEARTBEAT_FILE must be a filesystem path, not a URL — the local dead-man switch is a file the backup writes and readiness reads (use BACKUP_HEARTBEAT_URL in the hosted profile)');
  }
  // 079: the bot check signs the public site's forms. No public site, no secret to sign with.
  if (caps.publicSite && (vars.PUBLIC_CHALLENGE_SECRET.length < 32 || isKnownExampleSecret(vars.PUBLIC_CHALLENGE_SECRET))) {
    throw new Error('PUBLIC_CHALLENGE_SECRET is required in production (at least 32 characters) — it signs the public bot check');
  }
  // 032 (rule B5, research R4/R15): a sandbox gateway takes no real money — production allows it only for a pilot.
  // 044 (MVP v1.42 rules B15/B16; audit 2026-10-25 FIN-03): production printed "Tax invoice" PDFs from the sandbox provider with
  // placeholder seller data. Real seller data and a real provider — or the pilot flag, which marks every document a test.
  // 079: e-invoicing is an internet submission. With it off there is no document to sign, so no seller details to check.
  // 079 (#177): the seller-identity checks are not part of the pilot decision. They used to sit inside `!ALLOW_SANDBOX_EINVOICING`, and that flag is
  // mandatory to boot - `EINVOICE_PROVIDER` has one accepted value, `sandbox`, and production refuses it without the flag - so the seven refusals
  // below could never fire in a configuration that started. A hosted clinic printed documents headed as tax invoices carrying the placeholder
  // seller name, VAT number and commercial registration, and nothing objected. The flag now skips only the provider choice, at the end.
  if (caps.einvoicing) {
    // The city is not checked: the placeholder (Riyadh) is also a real seller's city.
    for (const name of ['SELLER_NAME', 'SELLER_NAME_AR', 'SELLER_VAT_NUMBER', 'SELLER_CR_NUMBER', 'SELLER_ADDRESS'] as const) {
      if (!vars[name].trim() || vars[name] === SELLER_PLACEHOLDERS[name]) {
        throw new Error(`${name} is a placeholder in production — set the operator's real details (decision D12)`);
      }
    }
    if (!/^3\d{13}3$/.test(vars.SELLER_VAT_NUMBER)) {
      throw new Error('SELLER_VAT_NUMBER must be a 15-digit Saudi VAT number starting and ending with 3');
    }
    if (!/^\d{10}$/.test(vars.SELLER_CR_NUMBER)) throw new Error('SELLER_CR_NUMBER must be a 10-digit commercial registration number');
    if (vars.EINVOICE_PROVIDER === 'sandbox' && !vars.ALLOW_SANDBOX_EINVOICING) {
      throw new Error('EINVOICE_PROVIDER=sandbox is refused in production — its documents are not tax invoices; onboard with ZATCA or set ALLOW_SANDBOX_EINVOICING=true for a pilot');
    }
  }
  if (vars.PAYMENT_GATEWAY === 'sandbox' && !vars.ALLOW_SANDBOX_BILLING) {
    throw new Error('PAYMENT_GATEWAY=sandbox is refused in production — set the real gateway (decision D7) or ALLOW_SANDBOX_BILLING=true for a pilot');
  }
  if (vars.PAYMENT_GATEWAY !== 'none' && (vars.PAYMENT_WEBHOOK_SECRET.length < 32 || isKnownExampleSecret(vars.PAYMENT_WEBHOOK_SECRET))) {
    throw new Error('PAYMENT_WEBHOOK_SECRET is required in production (at least 32 characters) — it checks gateway callbacks');
  }
  // 034 (§25 L18) + audit C7-25: the reverse proxy's certificate check must prove itself — always, not only with clinic addresses on
  // (custom domains ask too, and without a token anyone on the network could make the clinic request certificates).
  // D3 P4: only with EDGE_MODE=caddy - behind a balancer (proxy) no certificate is ever asked for, so there is nothing to protect.
  if (vars.EDGE_MODE === 'caddy' && (vars.TLS_ASK_TOKEN.length < 32 || isKnownExampleSecret(vars.TLS_ASK_TOKEN))) {
    throw new Error('TLS_ASK_TOKEN is required in production (at least 32 random characters) — Caddy sends it to /internal/tls-ask (EDGE_MODE=proxy and EDGE_MODE=local need none: neither ever asks for a certificate)');
  }
  // Audit MSG-04 / C7-26: a `log` channel provider reports messages as sent and delivers nothing.
  if (!vars.ALLOW_LOG_CHANNELS) {
    for (const name of ['WHATSAPP_PROVIDER', 'SMS_PROVIDER', 'EMAIL_PROVIDER'] as const) {
      if (vars[name] === 'log') throw new Error(`${name}=log is refused in production — messages would show as sent and never leave; choose a real provider or none (ALLOW_LOG_CHANNELS=true only on the e2e / staging stack, never with APP_ENV=production)`);
    }
  }
};

assertProductionSecretsAreSafe();
