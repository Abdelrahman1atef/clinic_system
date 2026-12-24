import bcrypt from 'bcryptjs';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import {
  PlatformBootstrapRefusal, assertStrongPlatformPassword, parsePlatformBootstrapArgs, runPlatformBootstrap,
} from '../../src/cli/platform-bootstrap';
import { PlatformResetRefusal, runPlatformResetFactor } from '../../src/cli/platform-reset-factor';
import { createAdmin } from '../setup/platform';

/**
 * 027 T037 (FR-020, research R5, MVP v1.22 §25 P8): the platform bootstrap command — the password only from a file or
 * the prompt (never argv), a weak password refused, a second run refused once an owner exists, the account starts
 * `active` (#694: no factor to wait for), a platform audit entry `auth.bootstrap` — and the single-owner authenticator reset.
 */
const ARGS = { email: 'first.owner@platform.test', name: 'First Owner' };
const GOOD = 'Tr0ub4dor-Strong!';

beforeEach(resetDb);
afterAll(disconnectDb);

describe('platform bootstrap', () => {
  // #694 inverted: this expected `status: 'pending_factor'`, the state the first sign-in set the authenticator up from. With no second factor the
  // owner is active at creation - `pending_factor` would be a state nothing can clear, and every guarded route reads `active`.
  it('creates the first owner active, with a hashed password', async () => {
    const admin = await runPlatformBootstrap(ARGS, GOOD);
    expect(admin).toMatchObject({ email: ARGS.email, role: 'platform_owner', status: 'active', totp_secret: null });
    const stored = await prisma.platformAdmin.findUniqueOrThrow({ where: { id: admin.id } });
    expect(stored.password_hash).not.toContain(GOOD);
    expect(await bcrypt.compare(GOOD, stored.password_hash!)).toBe(true);
  });

  it('creates the owner active when the development quick sign-in asks for it', async () => {
    const admin = await runPlatformBootstrap(ARGS, GOOD, { devActive: true });
    expect(admin).toMatchObject({ role: 'platform_owner', status: 'active' });
  });

  it('writes a platform audit entry naming the operating-system user and host', async () => {
    const admin = await runPlatformBootstrap(ARGS, GOOD);
    const entry = await prisma.platformAuditLog.findFirstOrThrow({ where: { action: 'auth.bootstrap' } });
    expect(entry).toMatchObject({ platform_admin_id: admin.id, role: 'platform_owner', outcome: 'success', target_id: admin.id });
    expect(entry.changes).toMatchObject({ os_user: expect.any(String), host: expect.any(String) });
    expect(JSON.stringify(entry)).not.toContain(GOOD);
  });

  it('refuses a second run once any platform owner exists', async () => {
    await runPlatformBootstrap(ARGS, GOOD);
    await expect(runPlatformBootstrap({ email: 'second@platform.test', name: 'Second' }, 'An0ther-Strong-One!')).rejects.toThrow(PlatformBootstrapRefusal);
    expect(await prisma.platformAdmin.count()).toBe(1);
  });

  it('refuses a second run even when the only owner is deactivated', async () => {
    await createAdmin({ role: 'platform_owner', status: 'deactivated' });
    await expect(runPlatformBootstrap(ARGS, GOOD)).rejects.toThrow(PlatformBootstrapRefusal);
  });

  it('is not blocked by operators of other roles', async () => {
    await createAdmin({ role: 'platform_viewer' });
    await expect(runPlatformBootstrap(ARGS, GOOD)).resolves.toMatchObject({ role: 'platform_owner' });
  });

  it('refuses an e-mail that is already an administrator', async () => {
    await createAdmin({ role: 'platform_viewer', email: ARGS.email });
    await expect(runPlatformBootstrap(ARGS, GOOD)).rejects.toThrow(/already/);
  });
});

describe('password rules', () => {
  it.each([
    ['too short', 'Sh0rt'],
    ['no digit', 'NoDigitsHereAtAll'],
    ['no upper case', 'alllowercase123'],
    ['well known', 'Password1!'],
    ['contains the e-mail name', 'xxFirst.OwnerxxA1'],
  ])('refuses a password that is %s', (_name, password) => {
    expect(() => assertStrongPlatformPassword(password, ARGS.email)).toThrow(PlatformBootstrapRefusal);
  });

  it('accepts a strong one', () => {
    expect(() => assertStrongPlatformPassword(GOOD, ARGS.email)).not.toThrow();
  });
});

describe('arguments', () => {
  it('requires an e-mail', () => {
    expect(() => parsePlatformBootstrapArgs([])).toThrow(/--email/);
    expect(parsePlatformBootstrapArgs(['--email', 'a@b.co'])).toEqual({ email: 'a@b.co', name: 'Platform Owner' });
  });

  it('refuses a password on the command line', () => {
    expect(() => parsePlatformBootstrapArgs(['--email', 'a@b.co', '--password', GOOD])).toThrow(/command line/);
    expect(() => parsePlatformBootstrapArgs(['--email', 'a@b.co', `--password=${GOOD}`])).toThrow(/command line/);
  });
});

describe('authenticator reset from the server', () => {
  // #694: the status stays `active` - there is no set-up to send the account back to. What the command still does, and what the owner relied on when a
  // device was lost, is clear the stored factor and end every session.
  it('clears the factor, ends sessions and records the reset', async () => {
    const admin = await createAdmin();
    const updated = await runPlatformResetFactor(admin.email);
    expect(updated).toMatchObject({ status: 'active', totp_secret: null, totp_last_step: null });
    expect(updated.recovery_codes).toEqual([]);
    const entry = await prisma.platformAuditLog.findFirstOrThrow({ where: { action: 'auth.factor_reset_cli' } });
    expect(entry).toMatchObject({ target_id: admin.id, outcome: 'success' });
  });

  it('refuses an unknown or deactivated administrator', async () => {
    await expect(runPlatformResetFactor('nobody@platform.test')).rejects.toThrow(PlatformResetRefusal);
    const off = await createAdmin({ status: 'deactivated' });
    await expect(runPlatformResetFactor(off.email)).rejects.toThrow(PlatformResetRefusal);
  });
});
