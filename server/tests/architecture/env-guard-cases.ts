/**
 * WP-02 T016-01: the environments the guard baseline is measured from.
 *
 * Every case is a **complete environment**, not a hand-built configuration object, because the difference matters: the
 * parser fills defaults (`optional('CLIENT_URL', 'http://localhost:5173')`) and normalises empty strings, so a state a
 * plain object can hold is not always a state a start-up can be in. A refusal counts as reachable only when starting the
 * module with that environment produces it.
 *
 * One case per distinct refusal message, which is what the baseline counts: 35 of them, not 35 lines of code — the origin
 * check alone produces four different messages for four different inputs.
 *
 * `BASE_ENV` is a valid hosted installation that starts with no refusal at all. Each case is that environment with one
 * setting changed. Empty string and "unset" are the same thing to every parser in `config/env.ts`, so an empty value here
 * means "the variable is not set", and it also stops a stray `.env` in a developer's tree from filling it back in.
 */

export const BASE_ENV: Record<string, string> = {
  DEPLOYMENT_PROFILE: 'hosted',
  // 079 (WP-02 T016-02): the queue namespace key. Empty means "not set", which is valid for a hosted installation - it falls back to NODE_ENV - and
  // is refused for a local one, which is why LOCAL_ENV sets it.
  INSTALLATION_ID: '',
  LOCAL_CONSOLE_ENABLED: 'false',
  APP_ENV: 'production',
  NODE_ENV: 'production',
  DATABASE_URL: 'postgresql://clinic_app:dbpw@127.0.0.1:5432/clinic',
  DATABASE_BYPASS_URL: 'postgresql://clinic_bypass:bp@127.0.0.1:5432/clinic',
  JWT_SECRET: 'k'.repeat(44),
  PUBLIC_CHALLENGE_SECRET: 'k'.repeat(44),
  PLATFORM_JWT_SECRET: 'p'.repeat(44),
  TLS_ASK_TOKEN: 't'.repeat(44),
  PAYMENT_WEBHOOK_SECRET: 'w'.repeat(44),
  CLIENT_URL: 'https://clinic.alnoor-dental.sa',
  ADMIN_URL: 'https://admin.alnoor-dental.sa',
  COOKIE_SECURE: 'true',
  REDIS_URL: 'redis://:redis-pw@127.0.0.1:6379/0',
  REDIS_PASSWORD: 'redis-pw',
  CORS_ORIGINS: 'https://clinic.alnoor-dental.sa',
  PLATFORM_ALLOWED_IPS: '10.0.0.0/8 192.168.0.0/16',
  PLATFORM_MASTER_KEY_FILE: '/etc/clinic/platform-master.key',
  BACKUP_HEARTBEAT_URL: 'https://hc.alnoor-dental.sa/ping/abc',
  BACKUP_HEARTBEAT_FILE: '',
  EINVOICE_PROVIDER: 'sandbox',
  ALLOW_SANDBOX_EINVOICING: 'true',
  SELLER_NAME: 'Al Noor Dental Clinic',
  SELLER_NAME_AR: 'عيادة النور لطب الأسنان',
  SELLER_VAT_NUMBER: '310000000000003',
  SELLER_CR_NUMBER: '1010123456',
  SELLER_ADDRESS: 'Al Amir St, Al Mansurah',
  PAYMENT_GATEWAY: 'none',
  ALLOW_SANDBOX_BILLING: 'false',
  EDGE_MODE: 'caddy',
  // #360: stated rather than inherited. `tests/setup/env.ts` sets it false so that the thousands of sign-ins that are not about the factor keep working, and a
  // fixture that leaves it out is then not the complete environment this file promises to describe - it is the harness's environment with a production NODE_ENV.
  MFA_ENFORCE_PRIVILEGED: 'true',
  WHATSAPP_PROVIDER: 'none',
  SMS_PROVIDER: 'none',
  EMAIL_PROVIDER: 'none',
};

/** One clinic, one machine, no internet: no console, no public site, no e-invoicing, a heartbeat file. */
export const LOCAL_ENV: Record<string, string> = {
  ...BASE_ENV,
  DEPLOYMENT_PROFILE: 'local',
  CLIENT_URL: 'https://clinic.local',
  ADMIN_URL: '',
  CORS_ORIGINS: '',
  PLATFORM_JWT_SECRET: '',
  PLATFORM_ALLOWED_IPS: '',
  PUBLIC_CHALLENGE_SECRET: '',
  SELLER_NAME: 'Clinic System Co.',
  SELLER_NAME_AR: 'شركة نظام العيادة',
  SELLER_VAT_NUMBER: '300000000000003',
  SELLER_CR_NUMBER: '1010000000',
  SELLER_ADDRESS: 'King Fahd Road',
  BACKUP_HEARTBEAT_URL: '',
  BACKUP_HEARTBEAT_FILE: '/var/lib/clinic/backup/last-success',
  // A local installation must name itself: two clinics restored from one image would otherwise share a queue namespace.
  INSTALLATION_ID: 'clinic-alnoor-01',
  // #360: and its sessions live in its own database, which is what "local profile" means and what the second-factor setting is allowed to depend on.
  SESSION_STORE: 'postgres',
};

/**
 * Load `config/env.ts` afresh with `env` as the whole environment. A developer's `server/.env` has two ways in - the module reads it, and
 * Prisma has already loaded it into this process - and `DEV_QUICK_LOGIN=true` there answered for every case that did not name it (#934).
 */
export const loadConfig = (env: Record<string, string>): any => {
  const saved = process.env;
  jest.resetModules();
  jest.doMock('dotenv', () => ({ __esModule: true, default: { config: () => ({ parsed: {} }) } }));
  try {
    process.env = { ...env };
    return require('../../src/config/env');
  } finally {
    process.env = saved;
  }
};

/** Start the configuration module against a complete environment and return the message it refused with, or null when it started. */
export const startUp = (env: Record<string, string>): string | null => {
  try {
    loadConfig(env);
    return null;
  } catch (error: any) {
    return error?.message ?? String(error);
  }
};

export type EnvCase = { reason: string; env: Record<string, string> };

const withBase = (overrides: Record<string, string>): Record<string, string> => ({ ...BASE_ENV, ...overrides });

/**
 * Reachable from a start-up: the environment below really does refuse to start. `reason` matches the fixture entry.
 */
export const reachableCases: EnvCase[] = [
  { reason: 'DEV_QUICK_LOGIN refused outside development', env: withBase({ DEV_QUICK_LOGIN: 'true' }) },
  { reason: 'DEV_QUICK_LOGIN_ANY_ADDRESS refused', env: withBase({ DEV_QUICK_LOGIN_ANY_ADDRESS: 'true' }) },
  { reason: 'DEV_TIME_TRAVEL refused', env: withBase({ DEV_TIME_TRAVEL: 'true' }) },
  { reason: 'NODE_ENV=development refused with APP_ENV not development', env: withBase({ NODE_ENV: 'development' }) },
  // #694: the case that stood here - a hosted start-up refused for MFA_ENFORCE_PRIVILEGED=false - is gone with the second factor it guarded. It is not
  // replaced: the flag is inert, and the baseline test asserts that such a start-up now runs.
  { reason: 'ALLOW_LOG_CHANNELS / ALLOW_LOCAL_ORIGINS refused with APP_ENV=production', env: withBase({ ALLOW_LOG_CHANNELS: 'true' }) },
  { reason: 'JWT_SECRET too short or a known example value', env: withBase({ JWT_SECRET: 'short' }) },
  { reason: 'COOKIE_SECURE must be true', env: withBase({ COOKIE_SECURE: 'false' }) },
  { reason: 'REDIS_PASSWORD required', env: withBase({ REDIS_URL: '', REDIS_PASSWORD: '' }) },
  { reason: 'CLIENT_URL must be https on a non-loopback, non-placeholder host', env: withBase({ CLIENT_URL: 'http://localhost:5173' }) },
  { reason: 'ADMIN_URL must be https on a non-loopback, non-placeholder host', env: withBase({ ADMIN_URL: 'https://admin.example.com' }) },
  { reason: 'ADMIN_URL must be a valid address', env: withBase({ ADMIN_URL: 'not-a-url' }) },
  { reason: 'PLATFORM_JWT_SECRET required', env: withBase({ PLATFORM_JWT_SECRET: '' }) },
  { reason: 'PLATFORM_ALLOWED_IPS required', env: withBase({ PLATFORM_ALLOWED_IPS: '' }) },
  { reason: 'PLATFORM_ALLOWED_IPS must be space-separated', env: withBase({ PLATFORM_ALLOWED_IPS: '10.0.0.0/8,192.168.0.0/16' }) },
  { reason: 'PLATFORM_MASTER_KEY_FILE required', env: withBase({ PLATFORM_MASTER_KEY_FILE: '' }) },
  { reason: 'DATABASE_BYPASS_URL required', env: withBase({ DATABASE_BYPASS_URL: '' }) },
  { reason: 'BACKUP_HEARTBEAT_URL required and http(s)', env: withBase({ BACKUP_HEARTBEAT_URL: '' }) },
  { reason: 'PUBLIC_CHALLENGE_SECRET required', env: withBase({ PUBLIC_CHALLENGE_SECRET: '' }) },
  { reason: 'EINVOICE_PROVIDER=sandbox refused without the pilot flag', env: withBase({ ALLOW_SANDBOX_EINVOICING: 'false' }) },
  { reason: 'PAYMENT_GATEWAY=sandbox refused without the pilot flag', env: withBase({ PAYMENT_GATEWAY: 'sandbox' }) },
  { reason: 'PAYMENT_WEBHOOK_SECRET required when a gateway is configured', env: withBase({ PAYMENT_GATEWAY: 'sandbox', ALLOW_SANDBOX_BILLING: 'true', PAYMENT_WEBHOOK_SECRET: '' }) },
  { reason: 'TLS_ASK_TOKEN required when EDGE_MODE=caddy', env: withBase({ TLS_ASK_TOKEN: '' }) },
  { reason: 'WHATSAPP_PROVIDER=log refused', env: withBase({ WHATSAPP_PROVIDER: 'log' }) },
  { reason: 'SMS_PROVIDER=log refused', env: withBase({ SMS_PROVIDER: 'log' }) },
  { reason: 'EMAIL_PROVIDER=log refused', env: withBase({ EMAIL_PROVIDER: 'log' }) },
];

/** The seller-identity refusals: reachable only where the process then refuses to start (#177). */
export const sellerCases: EnvCase[] = [
  { reason: 'SELLER_NAME must not be a placeholder', env: withBase({ ALLOW_SANDBOX_EINVOICING: 'true', SELLER_NAME: 'Clinic System Co.' }) },
  { reason: 'SELLER_NAME_AR must not be a placeholder', env: withBase({ ALLOW_SANDBOX_EINVOICING: 'true', SELLER_NAME_AR: 'شركة نظام العيادة' }) },
  { reason: 'SELLER_VAT_NUMBER must not be a placeholder', env: withBase({ ALLOW_SANDBOX_EINVOICING: 'true', SELLER_VAT_NUMBER: '300000000000003' }) },
  { reason: 'SELLER_CR_NUMBER must not be a placeholder', env: withBase({ ALLOW_SANDBOX_EINVOICING: 'true', SELLER_CR_NUMBER: '1010000000' }) },
  { reason: 'SELLER_ADDRESS must not be a placeholder', env: withBase({ ALLOW_SANDBOX_EINVOICING: 'true', SELLER_ADDRESS: 'King Fahd Road' }) },
  { reason: 'SELLER_VAT_NUMBER must be a 15-digit Saudi VAT number', env: withBase({ ALLOW_SANDBOX_EINVOICING: 'true', SELLER_VAT_NUMBER: '123456789012345' }) },
  { reason: 'SELLER_CR_NUMBER must be a 10-digit commercial registration number', env: withBase({ ALLOW_SANDBOX_EINVOICING: 'true', SELLER_CR_NUMBER: '123' }) },
];

/**
 * #178: the two address refusals are reachable now - the guard asks the environment whether the operator set the address, because `optional()`
 * fills a loopback default that no start-up can see through. The `CORS_ORIGINS` refusal is gone: `CLIENT_URL` is required and is always an
 * allowed origin, so "no allowed origin" was a condition a start-up could not be in. The case below proves the gap it covered is still shut.
 */
export const addressCases: EnvCase[] = [
  { reason: 'CLIENT_URL required', env: withBase({ CLIENT_URL: '' }) },
  { reason: 'ADMIN_URL required', env: withBase({ ADMIN_URL: '' }) },
];

/** A hosted installation that adds no extra origin boots: the client address alone is a complete origin list. */
export const noExtraOriginCase: EnvCase = { reason: 'CORS_ORIGINS not required', env: withBase({ CORS_ORIGINS: '' }) };

export const allCases: EnvCase[] = [...reachableCases, ...sellerCases, ...addressCases];
