// A module, not a script: without an import or export TypeScript treats this file as a script and its top-level `const`s become globals,
// which collide with the same names in any other script-shaped test file - `load` here once resolved to another file's function.
export {};

/**
 * 026 (FR-034, R10): a production environment must refuse to start with a missing/weak/placeholder secret.
 * `APP_ENV=staging` is exempt from these checks (a staging copy reuses looser values on purpose).
 */
const BASE = {
  NODE_ENV: 'production',
  APP_ENV: 'production',
  DATABASE_URL: 'postgresql://user:pass@localhost:5432/clinic',
  JWT_SECRET: 'a'.repeat(40),
  CLIENT_URL: 'https://clinic.acme.health',
  COOKIE_SECURE: 'true',
  REDIS_PASSWORD: 'a-strong-redis-password',
  CORS_ORIGINS: 'https://clinic.acme.health',
  PLATFORM_JWT_SECRET: 'p'.repeat(40),
  ADMIN_URL: 'https://admin.clinic.acme.health',
  PLATFORM_ALLOWED_IPS: '203.0.113.7',
  PLATFORM_MASTER_KEY_FILE: '/run/secrets/platform-master-key',
  DATABASE_BYPASS_URL: 'postgresql://clinic_bypass:pass@localhost:5432/clinic',
  // 031 (G15): the proof-of-work challenge's signing secret
  PUBLIC_CHALLENGE_SECRET: 'f3a9c1d2e4b5a6978877665544332211aabbccddeeff00112233445566778899',
  // 043 (audit 2026-10-25 OPS-01): the backup's dead man's switch
  BACKUP_HEARTBEAT_URL: 'https://hc.example.com/ping/0f1e2d3c',
  // 044 (audit FIN-03): the only e-invoicing provider is the sandbox — a production pilot acknowledges it.
  ALLOW_SANDBOX_EINVOICING: 'true',
  // #177: the seller-identity checks no longer depend on that flag, so the base is a clinic that can actually issue documents - real seller details,
  // as a hosted installation has. The cases below override these one at a time to prove each refusal.
  SELLER_NAME: 'Al Noor Dental Clinic',
  SELLER_NAME_AR: 'عيادة النور لطب الأسنان',
  SELLER_VAT_NUMBER: '310123456789003',
  SELLER_CR_NUMBER: '1010123456',
  SELLER_ADDRESS: 'King Fahd Road, Al Olaya',
  // Audit C7-25 (finish plan B1): the certificate check's token is required in production, with or without clinic addresses.
  TLS_ASK_TOKEN: 't'.repeat(40),
};

const NAMES = [
  'TENANT_SUBDOMAINS', 'APP_BASE_DOMAIN', 'TLS_ASK_TOKEN',
  'NODE_ENV', 'APP_ENV', 'DATABASE_URL', 'JWT_SECRET', 'CLIENT_URL', 'COOKIE_SECURE', 'REDIS_PASSWORD', 'CORS_ORIGINS',
  'STORAGE_DRIVER', 'PLATFORM_JWT_SECRET', 'ADMIN_URL', 'PLATFORM_ALLOWED_IPS', 'PLATFORM_MASTER_KEY_FILE',
  'DATABASE_BYPASS_URL', 'TRIAL_DAYS', 'TRIAL_GRACE_DAYS', 'LEAD_RETENTION_MONTHS', 'WEBAUTHN_RP_NAME',
  'PUBLIC_CHALLENGE_SECRET', 'PAYMENT_GATEWAY', 'PAYMENT_WEBHOOK_SECRET', 'ALLOW_SANDBOX_BILLING', 'BACKUP_HEARTBEAT_URL',
  'ALLOW_LOCAL_ORIGINS', 'ALLOW_LOG_CHANNELS', 'WHATSAPP_PROVIDER', 'SMS_PROVIDER', 'EMAIL_PROVIDER', 'DEV_QUICK_LOGIN', 'DEV_TIME_TRAVEL', 'MFA_ENFORCE_PRIVILEGED',
  'EDGE_MODE', 'S3_ENDPOINT', 'S3_REGION', 'S3_BUCKET', 'S3_ACCESS_KEY_ID', 'S3_SECRET_ACCESS_KEY', 'ALLOW_SANDBOX_EINVOICING', 'SELLER_NAME', 'SELLER_NAME_AR', 'SELLER_VAT_NUMBER', 'SELLER_CR_NUMBER', 'SELLER_ADDRESS', 'SELLER_CITY',
];

const saved: Record<string, string | undefined> = {};

beforeEach(() => {
  for (const name of NAMES) {
    saved[name] = process.env[name];
    delete process.env[name];
  }
  Object.assign(process.env, BASE);
});

afterEach(() => {
  for (const name of NAMES) {
    if (saved[name] === undefined) delete process.env[name];
    else process.env[name] = saved[name];
  }
});

/** Loads a fresh copy of env.ts with the current `process.env`, never from `.env`. */
const load = (overrides: Record<string, string | undefined> = {}) => {
  // Overrides last for this one load only — a later call in the same test starts from BASE again.
  const before: Record<string, string | undefined> = {};
  for (const [key, value] of Object.entries(overrides)) {
    before[key] = process.env[key];
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  let error: unknown;
  jest.isolateModules(() => {
    jest.doMock('dotenv', () => ({ config: () => ({}) }));
    try {
      require('../../src/config/env');
    } catch (err) {
      error = err;
    }
  });
  for (const [key, value] of Object.entries(before)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  return error;
};

describe('production environment refusals (FR-034)', () => {
  it('starts cleanly with every required secret present', () => {
    expect(load()).toBeUndefined();
  });

  it('refuses a JWT_SECRET shorter than 32 characters', () => {
    const error = load({ JWT_SECRET: 'short-secret' });
    expect((error as Error)?.message).toMatch(/JWT_SECRET/);
  });

  it('refuses a well-known example JWT_SECRET', () => {
    const error = load({ JWT_SECRET: 'change-me-change-me-change-me-change-me' });
    expect((error as Error)?.message).toMatch(/JWT_SECRET/);
  });

  it('031: refuses a missing or short PUBLIC_CHALLENGE_SECRET', () => {
    expect((load({ PUBLIC_CHALLENGE_SECRET: '' }) as Error)?.message).toMatch(/PUBLIC_CHALLENGE_SECRET/);
    expect((load({ PUBLIC_CHALLENGE_SECRET: 'short' }) as Error)?.message).toMatch(/PUBLIC_CHALLENGE_SECRET/);
  });

  it('032: payments are off by default in production; the sandbox gateway needs ALLOW_SANDBOX_BILLING and a webhook secret', () => {
    expect(load()).toBeUndefined();
    expect((load({ PAYMENT_GATEWAY: 'sandbox' }) as Error)?.message).toMatch(/PAYMENT_GATEWAY=sandbox/);
    expect((load({ PAYMENT_GATEWAY: 'sandbox', ALLOW_SANDBOX_BILLING: 'true' }) as Error)?.message).toMatch(/PAYMENT_WEBHOOK_SECRET/);
    expect(load({ PAYMENT_GATEWAY: 'sandbox', ALLOW_SANDBOX_BILLING: 'true', PAYMENT_WEBHOOK_SECRET: 'w'.repeat(40) })).toBeUndefined();
  });

  // Audit MSG-04 / C7-26: a `log` channel provider says "sent" and delivers nothing.
  it.each(['WHATSAPP_PROVIDER', 'SMS_PROVIDER', 'EMAIL_PROVIDER'])('refuses %s=log in production, and ALLOW_LOG_CHANNELS cannot bring it back', (name) => {
    expect((load({ [name]: 'log' }) as Error)?.message).toMatch(new RegExp(`${name}=log`));
    // acknowledged only on a staging / e2e stack, never with APP_ENV=production
    expect(load({ [name]: 'log', ALLOW_LOG_CHANNELS: 'true', APP_ENV: 'staging' })).toBeUndefined();
    expect((load({ [name]: 'log', ALLOW_LOG_CHANNELS: 'true' }) as Error)?.message).toMatch(/ALLOW_LOG_CHANNELS/);
    expect(load({ [name]: 'none' })).toBeUndefined();
  });

  // Audit C7-27: the production template's placeholder origins are refused.
  it.each([
    ['CLIENT_URL', 'http://clinic.acme.health', /https/],
    ['ADMIN_URL', 'http://localhost:5174', /https/],
    ['ADMIN_URL', 'https://localhost:5174', /local host/],
    ['CLIENT_URL', 'https://clinic.example.com', /placeholder/],
    ['ADMIN_URL', 'https://admin.clinic.example.com', /placeholder/],
    ['CLIENT_URL', 'not a url', /valid address/],
  ])('C7-27: refuses %s=%s', (name, value, reason) => {
    const message = (load({ [name]: value, ...(name === 'CLIENT_URL' ? { CORS_ORIGINS: 'https://clinic.acme.health' } : {}) }) as Error)?.message;
    expect(message).toMatch(new RegExp(name));
    expect(message).toMatch(reason);
  });

  it('C7-27: ALLOW_LOCAL_ORIGINS acknowledges a staging / e2e stack, never production', () => {
    const local = { CLIENT_URL: 'http://localhost', CORS_ORIGINS: 'http://localhost', ADMIN_URL: 'http://admin.localhost', ALLOW_LOCAL_ORIGINS: 'true' };
    expect(load({ ...local, APP_ENV: 'staging' })).toBeUndefined();
    expect((load({ ...local, APP_ENV: 'production' }) as Error)?.message).toMatch(/ALLOW_LOCAL_ORIGINS.*APP_ENV=production/);
  });

  it('B1 review: ALLOW_LOG_CHANNELS and ALLOW_LOCAL_ORIGINS are refused when APP_ENV=production, even with nothing else wrong', () => {
    expect((load({ ALLOW_LOG_CHANNELS: 'true' }) as Error)?.message).toMatch(/ALLOW_LOG_CHANNELS.*APP_ENV=production/);
    expect((load({ ALLOW_LOG_CHANNELS: 'true', EMAIL_PROVIDER: 'log' }) as Error)?.message).toMatch(/ALLOW_LOG_CHANNELS.*APP_ENV=production/);
    expect((load({ ALLOW_LOCAL_ORIGINS: 'true' }) as Error)?.message).toMatch(/ALLOW_LOCAL_ORIGINS.*APP_ENV=production/);
  });

  // Audit SEC-13: the refusals key on the environment's real nature, not on APP_ENV alone.
  it('SEC-13: refuses the developer switches in production and in staging', () => {
    for (const app of ['production', 'staging']) {
      expect((load({ APP_ENV: app, DEV_QUICK_LOGIN: 'true' }) as Error)?.message).toMatch(/DEV_QUICK_LOGIN/);
      expect((load({ APP_ENV: app, DEV_TIME_TRAVEL: 'true' }) as Error)?.message).toMatch(/DEV_TIME_TRAVEL/);
      expect((load({ APP_ENV: app, NODE_ENV: 'development' }) as Error)?.message).toMatch(/NODE_ENV=development/);
    }
  });

  it('SEC-13: APP_ENV=staging keeps its looser secrets, and NODE_ENV=production with another APP_ENV is still production', () => {
    expect(load({ APP_ENV: 'staging', JWT_SECRET: 'short-secret', TLS_ASK_TOKEN: undefined })).toBeUndefined();
    expect((load({ APP_ENV: 'development', JWT_SECRET: 'short-secret' }) as Error)?.message).toMatch(/JWT_SECRET/);
  });

  // Finish plan D1 (audit OPS-06, C7-16): Caddy splits the list on whitespace only.
  it('OPS-06: refuses a comma-separated PLATFORM_ALLOWED_IPS and accepts a space-separated one', () => {
    expect((load({ PLATFORM_ALLOWED_IPS: '203.0.113.7,203.0.113.8' }) as Error)?.message).toMatch(/space-separated/);
    expect(load({ PLATFORM_ALLOWED_IPS: '203.0.113.7 203.0.113.8' })).toBeUndefined();
  });

  // D3 P8: static S3 keys are optional (the SDK's default credential chain), but never half of a pair.
  it('P8: STORAGE_DRIVER=s3 takes static keys together or not at all', () => {
    const s3 = { STORAGE_DRIVER: 's3', S3_ENDPOINT: 'https://s3.eu-central-1.amazonaws.com', S3_REGION: 'eu-central-1', S3_BUCKET: 'clinic-documents' };
    expect(load({ ...s3 })).toBeUndefined();
    expect(load({ ...s3, S3_ACCESS_KEY_ID: 'AKIA1234', S3_SECRET_ACCESS_KEY: 'secret' })).toBeUndefined();
    expect((load({ ...s3, S3_ACCESS_KEY_ID: 'AKIA1234' }) as Error)?.message).toMatch(/together/);
    expect((load({ ...s3, S3_SECRET_ACCESS_KEY: 'secret' }) as Error)?.message).toMatch(/together/);
    expect((load({ ...s3, S3_BUCKET: undefined }) as Error)?.message).toMatch(/S3_BUCKET/);
  });

  // D3 P4: the certificate question exists only when Caddy ends TLS itself.
  it('P4: TLS_ASK_TOKEN is required with EDGE_MODE=caddy (the default) and not with EDGE_MODE=proxy; another mode is refused', () => {
    expect((load({ TLS_ASK_TOKEN: undefined }) as Error)?.message).toMatch(/TLS_ASK_TOKEN/);
    expect((load({ TLS_ASK_TOKEN: undefined, EDGE_MODE: 'caddy' }) as Error)?.message).toMatch(/TLS_ASK_TOKEN/);
    expect(load({ TLS_ASK_TOKEN: undefined, EDGE_MODE: 'proxy' })).toBeUndefined();
    expect((load({ EDGE_MODE: 'cloudflare' }) as Error)?.message).toMatch(/EDGE_MODE/);
  });

  it('refuses a missing CLIENT_URL', () => {
    const error = load({ CLIENT_URL: '' });
    expect((error as Error)?.message).toMatch(/CLIENT_URL/);
  });

  it('refuses COOKIE_SECURE=false', () => {
    const error = load({ COOKIE_SECURE: 'false' });
    expect((error as Error)?.message).toMatch(/COOKIE_SECURE/);
  });

  it('refuses an empty REDIS_PASSWORD', () => {
    const error = load({ REDIS_PASSWORD: '' });
    expect((error as Error)?.message).toMatch(/REDIS_PASSWORD/);
  });

  it('accepts the same looser values under APP_ENV=staging', () => {
    const error = load({ APP_ENV: 'staging', COOKIE_SECURE: 'false', REDIS_PASSWORD: '', JWT_SECRET: 'short' });
    expect(error).toBeUndefined();
  });
});

describe('043 backup heartbeat (audit 2026-10-25 OPS-01)', () => {
  // A failed or missing backup is noticed only when a monitor stops hearing the heartbeat (MVP §3 O8) — production
  // without one ran with no backup and no alert (BKP-01 + OPS-01).
  it.each([[undefined], [''], ['   '], ['not a url'], ['ftp://hc.example.com/ping/1']])('refuses BACKUP_HEARTBEAT_URL=%p', (value) => {
    expect((load({ BACKUP_HEARTBEAT_URL: value }) as Error)?.message).toMatch(/BACKUP_HEARTBEAT_URL/);
  });

  it('is not required outside production', () => {
    expect(load({ APP_ENV: 'staging', BACKUP_HEARTBEAT_URL: undefined })).toBeUndefined();
  });
});

describe('044 platform e-invoices in production (audit 2026-10-25 FIN-03)', () => {
  // The sandbox provider marks every document cleared / reported and the seller defaults are placeholders: production
  // printed "Tax invoice" PDFs that were neither (VAT 300000000000003). Real seller data, or the pilot flag (documents then
  // say "Test document — not a tax invoice").
  const REAL_SELLER = {
    SELLER_NAME: 'Masader Health Co.', SELLER_NAME_AR: 'شركة مصادر الصحية', SELLER_VAT_NUMBER: '310123456700003',
    SELLER_CR_NUMBER: '1010123456', SELLER_ADDRESS: 'Olaya Street 12', SELLER_CITY: 'Riyadh',
  };

  it('starts with the sandbox only when ALLOW_SANDBOX_EINVOICING acknowledges it', () => {
    expect(load()).toBeUndefined();
    expect((load({ ALLOW_SANDBOX_EINVOICING: undefined, ...REAL_SELLER }) as Error)?.message).toMatch(/EINVOICE_PROVIDER=sandbox/);
  });

  it.each([[undefined], [''], ['300000000000003'], ['12345'], ['31012345670000']])(
    'refuses SELLER_VAT_NUMBER=%p without the pilot flag',
    (value) => {
      expect((load({ ALLOW_SANDBOX_EINVOICING: undefined, ...REAL_SELLER, SELLER_VAT_NUMBER: value }) as Error)?.message).toMatch(/SELLER_VAT_NUMBER/);
    },
  );

  it.each(['SELLER_NAME', 'SELLER_CR_NUMBER', 'SELLER_ADDRESS'])('refuses the placeholder %s without the pilot flag', (name) => {
    expect((load({ ALLOW_SANDBOX_EINVOICING: undefined, ...REAL_SELLER, [name]: undefined }) as Error)?.message).toMatch(new RegExp(name));
  });

  it('is not required outside production', () => {
    expect(load({ APP_ENV: 'staging', ALLOW_SANDBOX_EINVOICING: undefined })).toBeUndefined();
  });
});

describe('027 platform realm refusals (FR-043)', () => {
  it.each(['PLATFORM_JWT_SECRET', 'ADMIN_URL', 'PLATFORM_ALLOWED_IPS', 'PLATFORM_MASTER_KEY_FILE'])(
    'refuses production without %s',
    (name) => {
      expect((load({ [name]: undefined }) as Error)?.message).toMatch(new RegExp(name));
    },
  );

  it('refuses a PLATFORM_JWT_SECRET equal to JWT_SECRET', () => {
    const same = 'q'.repeat(40);
    expect((load({ JWT_SECRET: same, PLATFORM_JWT_SECRET: same }) as Error)?.message).toMatch(/PLATFORM_JWT_SECRET/);
  });

  it('refuses a PLATFORM_JWT_SECRET shorter than 32 characters', () => {
    expect((load({ PLATFORM_JWT_SECRET: 'short' }) as Error)?.message).toMatch(/PLATFORM_JWT_SECRET/);
  });
});

describe('028 commerce settings (T003)', () => {
  const envOf = (overrides: Record<string, string | undefined> = {}) => {
    for (const [key, value] of Object.entries(overrides)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    let loaded: { env: Record<string, unknown> } | undefined;
    let error: unknown;
    jest.isolateModules(() => {
      jest.doMock('dotenv', () => ({ config: () => ({}) }));
      try {
        loaded = require('../../src/config/env');
      } catch (err) {
        error = err;
      }
    });
    return { env: loaded?.env, error };
  };

  it('refuses production without DATABASE_BYPASS_URL', () => {
    expect((load({ DATABASE_BYPASS_URL: undefined }) as Error)?.message).toMatch(/DATABASE_BYPASS_URL/);
  });

  it('034: refuses clinic addresses without a strong TLS_ASK_TOKEN (the certificate check would answer anyone)', () => {
    const addresses = { TENANT_SUBDOMAINS: 'true', APP_BASE_DOMAIN: 'clinic.example.com' };
    expect((load({ ...addresses, TLS_ASK_TOKEN: undefined }) as Error)?.message).toMatch(/TLS_ASK_TOKEN/);
    expect((load({ ...addresses, TLS_ASK_TOKEN: 'short' }) as Error)?.message).toMatch(/TLS_ASK_TOKEN/);
    expect(load({ ...addresses, TLS_ASK_TOKEN: 't'.repeat(40) })).toBeUndefined();
    // Audit C7-25: required without clinic addresses too.
    expect((load({ TENANT_SUBDOMAINS: 'false', TLS_ASK_TOKEN: undefined }) as Error)?.message).toMatch(/TLS_ASK_TOKEN/);
  });

  it('defaults the trial, grace, retention and relying-party settings', () => {
    const { env } = envOf({ APP_ENV: 'staging' });
    expect(env).toMatchObject({
      TRIAL_DAYS: 14, TRIAL_GRACE_DAYS: 7, LEAD_RETENTION_MONTHS: 24, WEBAUTHN_RP_NAME: 'Clinic platform',
    });
  });

  it.each([
    ['TRIAL_DAYS', '0'], ['TRIAL_DAYS', '91'], ['TRIAL_GRACE_DAYS', '-1'], ['TRIAL_GRACE_DAYS', '61'],
    ['LEAD_RETENTION_MONTHS', '5'], ['LEAD_RETENTION_MONTHS', '61'], ['TRIAL_DAYS', 'abc'],
  ])('refuses %s=%s', (name, value) => {
    expect((envOf({ [name]: value }).error as Error)?.message).toMatch(new RegExp(name));
  });

  it('reads valid overrides', () => {
    const { env } = envOf({ TRIAL_DAYS: '30', TRIAL_GRACE_DAYS: '0', LEAD_RETENTION_MONTHS: '12' });
    expect(env).toMatchObject({ TRIAL_DAYS: 30, TRIAL_GRACE_DAYS: 0, LEAD_RETENTION_MONTHS: 12 });
  });
});
