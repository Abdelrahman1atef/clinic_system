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
