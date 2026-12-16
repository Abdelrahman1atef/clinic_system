import fs from 'fs';
import path from 'path';
import { assertProductionSecretsAreSafe, capabilitiesOf } from '../../src/config/env';

/**
 * WP-02 T016-01: the deployment profile and the guard baseline.
 *
 * The baseline was measured, not written: both guards were run over one broken setting at a time, each case on a fresh
 * valid hosted configuration, and the pairs recorded in `env-guard-baseline.json`. This test re-runs them and compares
 * as **sets in both directions**, because every guard throws on its first failure: a single run against a hosted
 * environment can only ever see one refusal, so a fixture captured that way would hold one entry and detect nothing.
 *
 * Three classes of entry are asserted differently, and the reason matters:
 *  - `reachable` fires from a configuration that can boot. These are compared message for message, both directions.
 *  - `unbootable-only` needs `ALLOW_SANDBOX_EINVOICING=false`, and that configuration is then refused at the e-invoice
 *    provider check, so the process never starts (#177). Measured with the flag off.
 *  - `never` cannot fire at all (#178). Asserted as still-never, so a change that deletes or revives it is noticed.
 */

type Vars = Record<string, any>;

const STRONG = 'k'.repeat(44);

/** A hosted configuration that produces no refusal at all. Break exactly one thing at a time from here. */
const hostedBase = (): Vars => ({
  DEPLOYMENT_PROFILE: 'hosted',
  LOCAL_CONSOLE_ENABLED: false,
  APP_ENV: 'production',
  NODE_ENV: 'production',
  DEV_QUICK_LOGIN: false,
  DEV_QUICK_LOGIN_ANY_ADDRESS: false,
  DEV_TIME_TRAVEL: false,
  MFA_ENFORCE_PRIVILEGED: true,
  ALLOW_LOG_CHANNELS: false,
  ALLOW_LOCAL_ORIGINS: false,
  JWT_SECRET: STRONG,
  CLIENT_URL: 'https://clinic.alnoor-dental.sa',
  ADMIN_URL: 'https://admin.alnoor-dental.sa',
  COOKIE_SECURE: true,
  REDIS_PASSWORD: 'redis-pw',
  CORS_ORIGINS: 'https://clinic.alnoor-dental.sa',
  PLATFORM_JWT_SECRET: 'p'.repeat(44),
  PLATFORM_ALLOWED_IPS: '10.0.0.0/8 192.168.0.0/16',
  PLATFORM_MASTER_KEY_FILE: '/etc/clinic/platform-master.key',
  DATABASE_BYPASS_URL: 'postgresql://clinic_bypass:bp@127.0.0.1:5432/clinic',
  BACKUP_HEARTBEAT_URL: 'https://hc.alnoor-dental.sa/ping/abc',
  BACKUP_HEARTBEAT_FILE: '',
  PUBLIC_CHALLENGE_SECRET: STRONG,
  EINVOICE_PROVIDER: 'sandbox',
  ALLOW_SANDBOX_EINVOICING: true,
  SELLER_NAME: 'Al Noor Dental Clinic',
  SELLER_NAME_AR: 'عيادة النور لطب الأسنان',
  SELLER_VAT_NUMBER: '310000000000003',
  SELLER_CR_NUMBER: '1010123456',
  SELLER_ADDRESS: 'Al Amir St, Al Mansurah',
  PAYMENT_GATEWAY: 'none',
  ALLOW_SANDBOX_BILLING: false,
  PAYMENT_WEBHOOK_SECRET: 'w'.repeat(44),
  EDGE_MODE: 'caddy',
  TLS_ASK_TOKEN: 't'.repeat(44),
  WHATSAPP_PROVIDER: 'none',
  SMS_PROVIDER: 'none',
  EMAIL_PROVIDER: 'none',
});

/** A local installation: one clinic, one machine, no console, no public site, no e-invoicing, heartbeat to a file. */
const localBase = (): Vars => ({
  ...hostedBase(),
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
});

type Case = { reason: string; apply: (v: Vars) => void };

/** One broken setting per case. `reason` matches the fixture entry, so a reworded message fails by name. */
const reachableCases: Case[] = [
  { reason: 'DEV_QUICK_LOGIN refused outside development', apply: (v) => { v.DEV_QUICK_LOGIN = true; } },
  { reason: 'DEV_QUICK_LOGIN_ANY_ADDRESS refused', apply: (v) => { v.DEV_QUICK_LOGIN_ANY_ADDRESS = true; } },
  { reason: 'DEV_TIME_TRAVEL refused', apply: (v) => { v.DEV_TIME_TRAVEL = true; } },
  { reason: 'NODE_ENV=development refused with APP_ENV not development', apply: (v) => { v.NODE_ENV = 'development'; } },
  { reason: 'MFA_ENFORCE_PRIVILEGED=false refused', apply: (v) => { v.MFA_ENFORCE_PRIVILEGED = false; } },
  { reason: 'ALLOW_LOG_CHANNELS / ALLOW_LOCAL_ORIGINS refused with APP_ENV=production', apply: (v) => { v.ALLOW_LOG_CHANNELS = true; } },
  { reason: 'JWT_SECRET too short or a known example value', apply: (v) => { v.JWT_SECRET = 'short'; } },
  { reason: 'CLIENT_URL required', apply: (v) => { v.CLIENT_URL = ''; } },
  { reason: 'COOKIE_SECURE must be true', apply: (v) => { v.COOKIE_SECURE = false; } },
  { reason: 'REDIS_PASSWORD required', apply: (v) => { v.REDIS_PASSWORD = ''; } },
  { reason: 'CLIENT_URL must be https on a non-loopback, non-placeholder host', apply: (v) => { v.CLIENT_URL = 'http://localhost:5173'; } },
  { reason: 'ADMIN_URL must be https on a non-loopback, non-placeholder host', apply: (v) => { v.ADMIN_URL = 'https://admin.example.com'; } },
  { reason: 'ADMIN_URL must be a valid address', apply: (v) => { v.ADMIN_URL = 'not-a-url'; } },
  { reason: 'ADMIN_URL required (parsed configuration)', apply: (v) => { v.ADMIN_URL = ''; } },
  { reason: 'PLATFORM_JWT_SECRET required', apply: (v) => { v.PLATFORM_JWT_SECRET = ''; } },
  { reason: 'PLATFORM_ALLOWED_IPS required', apply: (v) => { v.PLATFORM_ALLOWED_IPS = ''; } },
  { reason: 'PLATFORM_ALLOWED_IPS must be space-separated', apply: (v) => { v.PLATFORM_ALLOWED_IPS = '10.0.0.0/8,192.168.0.0/16'; } },
  { reason: 'PLATFORM_MASTER_KEY_FILE required', apply: (v) => { v.PLATFORM_MASTER_KEY_FILE = ''; } },
  { reason: 'DATABASE_BYPASS_URL required', apply: (v) => { v.DATABASE_BYPASS_URL = ''; } },
  { reason: 'BACKUP_HEARTBEAT_URL required and http(s)', apply: (v) => { v.BACKUP_HEARTBEAT_URL = ''; } },
  { reason: 'PUBLIC_CHALLENGE_SECRET required', apply: (v) => { v.PUBLIC_CHALLENGE_SECRET = 'short'; } },
  { reason: 'EINVOICE_PROVIDER=sandbox refused without the pilot flag', apply: (v) => { v.ALLOW_SANDBOX_EINVOICING = false; } },
  { reason: 'PAYMENT_GATEWAY=sandbox refused without the pilot flag', apply: (v) => { v.PAYMENT_GATEWAY = 'sandbox'; } },
  { reason: 'PAYMENT_WEBHOOK_SECRET required when a gateway is configured', apply: (v) => { v.PAYMENT_GATEWAY = 'sandbox'; v.ALLOW_SANDBOX_BILLING = true; v.PAYMENT_WEBHOOK_SECRET = ''; } },
  { reason: 'TLS_ASK_TOKEN required when EDGE_MODE=caddy', apply: (v) => { v.TLS_ASK_TOKEN = ''; } },
  { reason: 'WHATSAPP_PROVIDER=log refused', apply: (v) => { v.WHATSAPP_PROVIDER = 'log'; } },
  { reason: 'SMS_PROVIDER=log refused', apply: (v) => { v.SMS_PROVIDER = 'log'; } },
  { reason: 'EMAIL_PROVIDER=log refused', apply: (v) => { v.EMAIL_PROVIDER = 'log'; } },
];

/** The seven seller-identity refusals: reachable only where the process then refuses to start (#177). */
const sellerCases: Case[] = [
  { reason: 'SELLER_NAME must not be a placeholder', apply: (v) => { v.SELLER_NAME = 'Clinic System Co.'; } },
  { reason: 'SELLER_NAME_AR must not be a placeholder', apply: (v) => { v.SELLER_NAME_AR = 'شركة نظام العيادة'; } },
  { reason: 'SELLER_VAT_NUMBER must not be a placeholder', apply: (v) => { v.SELLER_VAT_NUMBER = '300000000000003'; } },
  { reason: 'SELLER_CR_NUMBER must not be a placeholder', apply: (v) => { v.SELLER_CR_NUMBER = '1010000000'; } },
  { reason: 'SELLER_ADDRESS must not be a placeholder', apply: (v) => { v.SELLER_ADDRESS = 'King Fahd Road'; } },
  { reason: 'SELLER_VAT_NUMBER must be a 15-digit Saudi VAT number', apply: (v) => { v.SELLER_VAT_NUMBER = '123456789012345'; } },
  { reason: 'SELLER_CR_NUMBER must be a 10-digit commercial registration number', apply: (v) => { v.SELLER_CR_NUMBER = '123'; } },
];

const fixture: {
  counts: Record<string, number>;
  refusals: Array<{ settings: string[]; line: string; reason: string; class: string; measured: boolean; message: string | null }>;
} = JSON.parse(fs.readFileSync(path.resolve(__dirname, 'env-guard-baseline.json'), 'utf8'));

const ofClass = (name: string) => fixture.refusals.filter((r) => r.class === name);

/** Run the guards over a base with one thing broken; return the refusal message, or null when nothing is refused. */
const refusal = (apply: (v: Vars) => void, base: Vars = hostedBase()): string | null => {
  try {
    apply(base);
    // The guard takes the parsed configuration; a case is a plain object with the same shape.
    assertProductionSecretsAreSafe(base as any);
    return null;
  } catch (error: any) {
    return error?.message ?? String(error);
  }
};

describe('the deployment profile derives its capabilities in one place', () => {
  it('hosted has the console, the public site, e-invoicing and an external heartbeat', () => {
    expect(capabilitiesOf({ DEPLOYMENT_PROFILE: 'hosted', LOCAL_CONSOLE_ENABLED: false })).toEqual({
      console: true,
      publicSite: true,
      einvoicing: true,
      heartbeat: 'external',
    });
  });

  it('local has none of them and a heartbeat file', () => {
    expect(capabilitiesOf({ DEPLOYMENT_PROFILE: 'local', LOCAL_CONSOLE_ENABLED: false })).toEqual({
      console: false,
      publicSite: false,
      einvoicing: false,
      heartbeat: 'file',
    });
  });

  it('local with the console forced on gets the console and nothing else', () => {
    expect(capabilitiesOf({ DEPLOYMENT_PROFILE: 'local', LOCAL_CONSOLE_ENABLED: true })).toEqual({
      console: true,
      publicSite: false,
      einvoicing: false,
      heartbeat: 'file',
    });
  });
});

describe('the hosted guard baseline', () => {
  it('a valid hosted configuration produces no refusal at all', () => {
    expect(refusal(() => {})).toBeNull();
  });

  it('produces exactly the fixture\'s reachable refusals, set for set, in both directions', () => {
    const expected = ofClass('reachable');
    // A case without a fixture entry, or a fixture entry without a case, is the failure this line catches first.
    expect(reachableCases.map((c) => c.reason).sort()).toEqual(expected.map((r) => r.reason).sort());

    const fired = reachableCases.map((c) => ({ reason: c.reason, message: refusal(c.apply) }));

    // Per case: the message is the fixture's message, verbatim, so a reworded guard fails by name.
    for (const entry of expected) {
      const got = fired.find((f) => f.reason === entry.reason);
      expect({ reason: entry.reason, message: got?.message }).toEqual({ reason: entry.reason, message: entry.message });
    }

    const firedMessages = new Set(fired.map((f) => f.message));
    const expectedMessages = new Set(expected.map((r) => r.message));
    // Added or reworded: the run refuses something the fixture does not hold.
    expect([...firedMessages].filter((m) => !expectedMessages.has(m))).toEqual([]);
    // Deleted or weakened: the fixture holds a refusal the run no longer produces.
    expect([...expectedMessages].filter((m) => !firedMessages.has(m))).toEqual([]);
  });

  it('still cannot fire the CORS_ORIGINS refusal (#178)', () => {
    const never = ofClass('never');
    expect(never).toHaveLength(1);
    expect(never[0].settings).toEqual(['CORS_ORIGINS']);
    // With CLIENT_URL unset the required-CLIENT_URL refusal throws first; with it set the condition is false.
    expect(never[0].message).toBeNull();
    expect(refusal((v) => { v.CORS_ORIGINS = ''; v.CLIENT_URL = ''; })).toBe('CLIENT_URL is required in production');
    expect(refusal((v) => { v.CORS_ORIGINS = ''; })).toBeNull();
  });

  it('fires the seven seller-identity refusals only where the process cannot start (#177)', () => {
    const expected = ofClass('unbootable-only');
    expect(sellerCases.map((c) => c.reason).sort()).toEqual(expected.map((r) => r.reason).sort());

    for (const entry of expected) {
      const broken = sellerCases.find((c) => c.reason === entry.reason)!;
      // With the pilot flag off the seller refusal fires...
      expect(refusal((v) => { v.ALLOW_SANDBOX_EINVOICING = false; broken.apply(v); })).toBe(entry.message);
      // ...and with it on, the same break is accepted, which is the gap #177 records.
      expect(refusal((v) => { broken.apply(v); })).toBeNull();
    }

    // The configuration that reaches them cannot boot: a real seller still stops at the provider.
    expect(refusal((v) => { v.ALLOW_SANDBOX_EINVOICING = false; })).toMatch(/EINVOICE_PROVIDER=sandbox is refused in production/);
  });

  it('records the site count and every class', () => {
    expect(fixture.refusals).toHaveLength(fixture.counts.refusal_sites);
    expect(fixture.counts.refusal_sites).toBe(36);
    expect(fixture.counts.reachable_from_bootable_configuration).toBe(ofClass('reachable').length);
    expect(fixture.counts.only_when_the_process_cannot_start).toBe(ofClass('unbootable-only').length);
    expect(fixture.counts.never).toBe(ofClass('never').length);
    expect(fixture.counts.reachable_from_bootable_configuration + fixture.counts.only_when_the_process_cannot_start + fixture.counts.never).toBe(36);
  });
});

describe('a local installation keeps the safety intent without the network', () => {
  it('starts with no console secrets, no public-site secret, no seller details, no e-invoice provider and a heartbeat file', () => {
    expect(refusal(() => {}, localBase())).toBeNull();
  });

  it('refuses to start when the heartbeat file is missing, because a backup that stops still has to be noticed', () => {
    expect(refusal((v) => { v.BACKUP_HEARTBEAT_FILE = ''; }, localBase())).toMatch(/BACKUP_HEARTBEAT_FILE is required in a local profile/);
  });

  it('requires the console\'s secrets again when the console is forced on', () => {
    expect(refusal((v) => { v.LOCAL_CONSOLE_ENABLED = true; }, localBase())).toMatch(/PLATFORM_JWT_SECRET is required/);
    // ...and accepts the installation once they are present, so the capability and the guard cannot drift apart.
    expect(refusal((v) => {
      v.LOCAL_CONSOLE_ENABLED = true;
      v.PLATFORM_JWT_SECRET = 'p'.repeat(44);
      v.ADMIN_URL = 'https://clinic.local:5174';
      v.PLATFORM_ALLOWED_IPS = '127.0.0.1/32';
    }, localBase())).toBeNull();
  });

  it('still refuses every developer switch', () => {
    expect(refusal((v) => { v.DEV_QUICK_LOGIN = true; }, localBase())).toMatch(/DEV_QUICK_LOGIN is refused/);
    expect(refusal((v) => { v.DEV_TIME_TRAVEL = true; }, localBase())).toMatch(/DEV_TIME_TRAVEL is refused/);
    expect(refusal((v) => { v.MFA_ENFORCE_PRIVILEGED = false; }, localBase())).toMatch(/MFA_ENFORCE_PRIVILEGED=false is refused/);
  });

  it('still refuses the shared hosted refusals: client address, secrets and cookies', () => {
    expect(refusal((v) => { v.CLIENT_URL = ''; }, localBase())).toMatch(/CLIENT_URL is required/);
    expect(refusal((v) => { v.CLIENT_URL = 'http://localhost:5173'; }, localBase())).toMatch(/CLIENT_URL must use https/);
    expect(refusal((v) => { v.JWT_SECRET = 'secret'; }, localBase())).toMatch(/JWT_SECRET is too short/);
    expect(refusal((v) => { v.COOKIE_SECURE = false; }, localBase())).toMatch(/COOKIE_SECURE must be true/);
  });

  it('does not ask a local clinic for seller details it cannot issue documents with', () => {
    // e-invoicing is off in a local profile, so the placeholder seller data the shipped defaults carry is not a refusal.
    expect(localBase().SELLER_NAME).toBe('Clinic System Co.');
    expect(refusal(() => {}, localBase())).toBeNull();
  });

  it('is never a way to stop being production-like', () => {
    // APP_ENV=staging with NODE_ENV=production is what switches the secret checks off, in both profiles.
    expect(refusal((v) => { v.APP_ENV = 'staging'; v.JWT_SECRET = 'secret'; }, localBase())).toBeNull();
    expect(refusal((v) => { v.JWT_SECRET = 'secret'; }, localBase())).toMatch(/JWT_SECRET is too short/);
  });
});
