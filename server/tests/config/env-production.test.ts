/**
 * 026 (FR-034, R10): a production environment must refuse to start with a missing/weak/placeholder secret.
 * `APP_ENV=staging` is exempt from these checks (a staging copy reuses looser values on purpose).
 */
const BASE = {
  NODE_ENV: 'production',
  APP_ENV: 'production',
  DATABASE_URL: 'postgresql://user:pass@localhost:5432/clinic',
  JWT_SECRET: 'a'.repeat(40),
  CLIENT_URL: 'https://clinic.example.com',
  COOKIE_SECURE: 'true',
  REDIS_PASSWORD: 'a-strong-redis-password',
  CORS_ORIGINS: 'https://clinic.example.com',
  PLATFORM_JWT_SECRET: 'p'.repeat(40),
  ADMIN_URL: 'https://admin.clinic.example.com',
  PLATFORM_ALLOWED_IPS: '203.0.113.7',
  PLATFORM_MASTER_KEY_FILE: '/run/secrets/platform-master-key',
};

const NAMES = [
  'NODE_ENV', 'APP_ENV', 'DATABASE_URL', 'JWT_SECRET', 'CLIENT_URL', 'COOKIE_SECURE', 'REDIS_PASSWORD', 'CORS_ORIGINS',
  'STORAGE_DRIVER', 'PLATFORM_JWT_SECRET', 'ADMIN_URL', 'PLATFORM_ALLOWED_IPS', 'PLATFORM_MASTER_KEY_FILE',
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
  for (const [key, value] of Object.entries(overrides)) {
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
