// A module, not a script: a script-shaped test file's top-level declarations become globals and collide with the same names in any other
// script-shaped file. This one has none today; the export is what keeps it that way.
export {};

/**
 * FR: the server refuses to start without JWT_SECRET (constitution VII — no fallback secrets).
 */
describe('environment validation (R7)', () => {
  const original = process.env.JWT_SECRET;

  afterEach(() => {
    process.env.JWT_SECRET = original;
  });

  it('throws when JWT_SECRET is missing', () => {
    delete process.env.JWT_SECRET;
    jest.isolateModules(() => {
      // dotenv.config() inside env.ts must not resurrect the value from .env
      jest.doMock('dotenv', () => ({ config: () => ({}) }));
      expect(() => require('../../src/config/env')).toThrow('JWT_SECRET is required');
    });
  });

  it('exposes typed defaults when the variables are present', () => {
    process.env.JWT_SECRET = 'x'.repeat(16);
    jest.isolateModules(() => {
      jest.doMock('dotenv', () => ({ config: () => ({}) }));
      const { env, isTest } = require('../../src/config/env');
      expect(env.JWT_SECRET).toBe('x'.repeat(16));
      expect(typeof env.PORT).toBe('number');
      expect(isTest).toBe(true);
    });
  });
});

/** 023 (MVP v1.18 §13 rule 21, App. B): the channel drivers are chosen by environment and checked at start-up. */
describe('message channel providers (023 T001)', () => {
  const NAMES = [
    'WHATSAPP_PROVIDER', 'WHATSAPP_API_URL', 'WHATSAPP_API_TOKEN', 'WHATSAPP_PHONE_NUMBER_ID', 'WHATSAPP_APP_SECRET',
    'WHATSAPP_VERIFY_TOKEN', 'SMS_PROVIDER', 'SMS_API_URL', 'SMS_API_KEY', 'SMS_SENDER', 'EMAIL_PROVIDER', 'SMTP_HOST',
    'META_APP_ID', 'META_APP_SECRET', 'META_EMBEDDED_SIGNUP_CONFIG_ID', 'META_WEBHOOK_VERIFY_TOKEN',
  ];
  const saved: Record<string, string | undefined> = {};

  beforeEach(() => {
    for (const name of NAMES) {
      saved[name] = process.env[name];
      delete process.env[name];
    }
  });
  afterEach(() => {
    for (const name of NAMES) {
      if (saved[name] === undefined) delete process.env[name];
      else process.env[name] = saved[name];
    }
  });

  const load = () => {
    let loaded: { env: Record<string, unknown> } | undefined;
    jest.isolateModules(() => {
      jest.doMock('dotenv', () => ({ config: () => ({}) }));
      loaded = require('../../src/config/env');
    });
    return loaded!.env;
  };

  it('defaults every channel to none (not set up) and the WhatsApp API to the Graph URL', () => {
    const env = load();
    expect(env.WHATSAPP_PROVIDER).toBe('none');
    expect(env.SMS_PROVIDER).toBe('none');
    expect(env.EMAIL_PROVIDER).toBe('none');
    expect(env.WHATSAPP_API_URL).toBe('https://graph.facebook.com/v21.0');
  });

  it('accepts the log driver without any setting', () => {
    Object.assign(process.env, { WHATSAPP_PROVIDER: 'log', SMS_PROVIDER: 'log', EMAIL_PROVIDER: 'log' });
    const env = load();
    expect([env.WHATSAPP_PROVIDER, env.SMS_PROVIDER, env.EMAIL_PROVIDER]).toEqual(['log', 'log', 'log']);
  });

  it.each([
    ['WHATSAPP_PROVIDER', 'twilio'],
    ['SMS_PROVIDER', 'meta'],
    ['EMAIL_PROVIDER', 'sendgrid'],
  ])('refuses an unknown %s (%s)', (name, value) => {
    process.env[name] = value;
    expect(load).toThrow(name);
  });

  it('refuses meta without its token, phone number id, app secret and verify token', () => {
    process.env.WHATSAPP_PROVIDER = 'meta';
    process.env.WHATSAPP_API_TOKEN = 'token';
    expect(load).toThrow(/WHATSAPP_PHONE_NUMBER_ID, WHATSAPP_APP_SECRET, WHATSAPP_VERIFY_TOKEN/);
    Object.assign(process.env, { WHATSAPP_PHONE_NUMBER_ID: '123', WHATSAPP_APP_SECRET: 'secret', WHATSAPP_VERIFY_TOKEN: 'verify' });
    expect(load().WHATSAPP_PROVIDER).toBe('meta');
  });

  // 044 (audit 2026-10-25 MSG-02): the platform's Meta app (Embedded Signup + the shared webhook) is all or nothing — a partial set
  // silently turned Embedded Signup off; the shared webhook's handshake needs its own verify token.
  it('refuses a partial Meta app setting, and accepts the full one without a platform shared number', () => {
    process.env.META_APP_SECRET = 'app-secret';
    expect(load).toThrow(/META_APP_ID, META_EMBEDDED_SIGNUP_CONFIG_ID, META_WEBHOOK_VERIFY_TOKEN/);
    Object.assign(process.env, { META_APP_ID: 'app', META_EMBEDDED_SIGNUP_CONFIG_ID: 'cfg', META_WEBHOOK_VERIFY_TOKEN: 'verify-token' });
    const env = load();
    expect(env.WHATSAPP_PROVIDER).toBe('none');
    expect(env.META_WEBHOOK_VERIFY_TOKEN).toBe('verify-token');
  });

  it('refuses the http SMS gateway without its URL and key', () => {
    process.env.SMS_PROVIDER = 'http';
    process.env.SMS_API_URL = 'https://sms.example.com/send';
    expect(load).toThrow('SMS_API_KEY');
    process.env.SMS_API_KEY = 'key';
    expect(load().SMS_PROVIDER).toBe('http');
  });

  it('refuses smtp e-mail without SMTP_HOST', () => {
    process.env.EMAIL_PROVIDER = 'smtp';
    expect(load).toThrow('SMTP_HOST');
    process.env.SMTP_HOST = 'smtp.example.com';
    expect(load().EMAIL_PROVIDER).toBe('smtp');
  });
});

/** 024 (MVP v1.19 §14 rule 16, App. B): campaign release rate and the promotional SMS sender. */
describe('campaign settings (024 T001)', () => {
  const NAMES = ['CAMPAIGN_RATE_PER_MINUTE', 'SMS_MARKETING_SENDER'];
  const saved: Record<string, string | undefined> = {};

  beforeEach(() => {
    for (const name of NAMES) {
      saved[name] = process.env[name];
      delete process.env[name];
    }
  });
  afterEach(() => {
    for (const name of NAMES) {
      if (saved[name] === undefined) delete process.env[name];
      else process.env[name] = saved[name];
    }
  });

  const load = () => {
    let loaded: { env: Record<string, unknown> } | undefined;
    jest.isolateModules(() => {
      jest.doMock('dotenv', () => ({ config: () => ({}) }));
      loaded = require('../../src/config/env');
    });
    return loaded!.env;
  };

  it('defaults the rate to 60 a minute and the marketing sender to none', () => {
    const env = load();
    expect(env.CAMPAIGN_RATE_PER_MINUTE).toBe(60);
    expect(env.SMS_MARKETING_SENDER).toBeUndefined();
  });

  it('accepts a rate from 1 to 600 and refuses anything else', () => {
    process.env.CAMPAIGN_RATE_PER_MINUTE = '1';
    expect(load().CAMPAIGN_RATE_PER_MINUTE).toBe(1);
    process.env.CAMPAIGN_RATE_PER_MINUTE = '600';
    expect(load().CAMPAIGN_RATE_PER_MINUTE).toBe(600);
    for (const bad of ['0', '601', 'fast', '2.5', '-1']) {
      process.env.CAMPAIGN_RATE_PER_MINUTE = bad;
      expect(load).toThrow('CAMPAIGN_RATE_PER_MINUTE');
    }
  });

  it('accepts a marketing sender of at most 20 characters', () => {
    process.env.SMS_MARKETING_SENDER = 'Clinic-AD';
    expect(load().SMS_MARKETING_SENDER).toBe('Clinic-AD');
    process.env.SMS_MARKETING_SENDER = 'x'.repeat(21);
    expect(load).toThrow('SMS_MARKETING_SENDER');
  });
});

/** 029 (contracts/config.md, App. B v1.24): the line's service / version, the level and the output layout. */
describe('logging settings (029 T002)', () => {
  const NAMES = ['SERVICE_NAME', 'APP_VERSION', 'LOG_FORMAT', 'LOG_LEVEL', 'NODE_ENV', 'DEV_QUICK_LOGIN', 'DEV_TIME_TRAVEL'];
  const saved: Record<string, string | undefined> = {};

  beforeEach(() => {
    for (const name of NAMES) {
      saved[name] = process.env[name];
      delete process.env[name];
    }
    process.env.NODE_ENV = 'test';
    // A developer's server/.env sets these two and the config refuses them outside development (the tests below load it as production / staging);
    // CI has neither. Off here, restored after (Phase 6 retest, 2026-11-09).
    process.env.DEV_QUICK_LOGIN = 'false';
    process.env.DEV_TIME_TRAVEL = 'false';
  });
  afterEach(() => {
    for (const name of NAMES) {
      if (saved[name] === undefined) delete process.env[name];
      else process.env[name] = saved[name];
    }
  });

  const load = (gitHead?: string | Error) => {
    let loaded: { env: Record<string, unknown> } | undefined;
    jest.isolateModules(() => {
      jest.doMock('dotenv', () => ({ config: () => ({}) }));
      jest.doMock('child_process', () => ({
        ...jest.requireActual('child_process'),
        execSync: jest.fn(() => {
          if (gitHead instanceof Error) throw gitHead;
          return `${gitHead ?? 'abcdef123456'}\n`;
        }),
      }));
      loaded = require('../../src/config/env');
    });
    return loaded!.env;
  };

  it('defaults under test to error level: quiet, but a failure can still say what broke (#19)', () => {
    const env = load();
    expect(env.SERVICE_NAME).toBe('api');
    expect(env.APP_VERSION).toBe('dev');
    expect(env.LOG_FORMAT).toBe('json');
    expect(env.LOG_LEVEL).toBe('error');
  });

  it('defaults outside development and test to info', () => {
    process.env.NODE_ENV = 'production';
    process.env.JWT_SECRET = saved.JWT_SECRET ?? 'test-secret-not-for-production';
    // #360: the harness sets MFA_ENFORCE_PRIVILEGED=false so sign-ins in other suites do not demand a factor; a production-shaped load states it, as a real
    // deployment does, or the guard refuses the environment for a reason this test is not about.
    const mfa = process.env.MFA_ENFORCE_PRIVILEGED;
    process.env.MFA_ENFORCE_PRIVILEGED = 'true';
    // APP_ENV defaults to production only from NODE_ENV=production; staging keeps the production refusals out of the way.
    const appEnv = process.env.APP_ENV;
    process.env.APP_ENV = 'staging';
    try {
      expect(load().LOG_LEVEL).toBe('info');
    } finally {
      if (appEnv === undefined) delete process.env.APP_ENV;
      else process.env.APP_ENV = appEnv;
      if (mfa === undefined) delete process.env.MFA_ENFORCE_PRIVILEGED;
      else process.env.MFA_ENFORCE_PRIVILEGED = mfa;
    }
  });

  it('defaults in development: pretty, debug, and the version from git when unset', () => {
    process.env.NODE_ENV = 'development';
    const env = load('0123456789ab');
    expect(env.LOG_FORMAT).toBe('pretty');
    expect(env.LOG_LEVEL).toBe('debug');
    expect(env.APP_VERSION).toBe('0123456789ab');
  });

  it('keeps dev as the version in development when git is unavailable', () => {
    process.env.NODE_ENV = 'development';
    expect(load(new Error('not a git repository')).APP_VERSION).toBe('dev');
  });

  it('never asks git outside development', () => {
    process.env.NODE_ENV = 'production';
    process.env.JWT_SECRET = saved.JWT_SECRET ?? 'test-secret-not-for-production';
    // #360: the harness sets MFA_ENFORCE_PRIVILEGED=false so sign-ins in other suites do not demand a factor; a production-shaped load states it, as a real
    // deployment does, or the guard refuses the environment for a reason this test is not about.
    const mfa = process.env.MFA_ENFORCE_PRIVILEGED;
    process.env.MFA_ENFORCE_PRIVILEGED = 'true';
    // APP_ENV defaults to production only from NODE_ENV=production; keep staging to skip the production refusals.
    const appEnv = process.env.APP_ENV;
    process.env.APP_ENV = 'staging';
    try {
      expect(load('0123456789ab').APP_VERSION).toBe('dev');
    } finally {
      if (appEnv === undefined) delete process.env.APP_ENV;
      else process.env.APP_ENV = appEnv;
      if (mfa === undefined) delete process.env.MFA_ENFORCE_PRIVILEGED;
      else process.env.MFA_ENFORCE_PRIVILEGED = mfa;
    }
  });

  it('accepts a set version, service name, level and format', () => {
    Object.assign(process.env, { APP_VERSION: '4bc7173a91f2', SERVICE_NAME: 'api-worker', LOG_LEVEL: 'http', LOG_FORMAT: 'pretty' });
    const env = load();
    expect([env.APP_VERSION, env.SERVICE_NAME, env.LOG_LEVEL, env.LOG_FORMAT]).toEqual(['4bc7173a91f2', 'api-worker', 'http', 'pretty']);
  });

  it.each([
    ['LOG_LEVEL', 'verbose'],
    ['LOG_LEVEL', 'INFO '],
    ['LOG_FORMAT', 'text'],
    ['SERVICE_NAME', 'API'],
    ['SERVICE_NAME', 'a'],
    ['SERVICE_NAME', 'has space'],
    ['APP_VERSION', 'x'.repeat(41)],
  ])('refuses to start with %s=%s', (name, value) => {
    process.env[name] = value;
    expect(() => load()).toThrow(name);
  });
});
