import bcrypt from 'bcryptjs';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { startAudit, waitForAudit } from '../setup/audit';
import { runBootstrap, assertStrongOwnerPassword, parseArgs, BootstrapRefusal, type BootstrapArgs } from '../../src/cli/bootstrap';

const ARGS: BootstrapArgs = {
  orgName: 'Bootstrap Test Clinic',
  country: 'SA',
  timezone: 'Asia/Riyadh',
  currency: 'SAR',
  branchName: 'Main',
  ownerEmail: 'owner@bootstrap-test.clinic',
  ownerFirstName: 'Owner',
  ownerLastName: 'Account',
};

/** 026 (R10, D6, FR-009, operations.md `bootstrap`): the production first-Owner command. */
describe('bootstrap CLI (R10, D6, FR-009)', () => {
  beforeEach(async () => {
    await resetDb();
    await startAudit();
  });
  afterAll(disconnectDb);

  it('creates the organisation, branch, provisioning and the first Owner', async () => {
    const result = await runBootstrap(ARGS, 'Tr0ub4dor-Strong!');
    expect(result.organization.name).toBe(ARGS.orgName);
    expect(result.branch.is_main).toBe(true);
    expect(result.owner.email).toBe(ARGS.ownerEmail);

    const roles = await prisma.role.count({ where: { organization_id: result.organization.id, is_system: true } });
    expect(roles).toBe(6);
    const ownerRole = await prisma.role.findUniqueOrThrow({ where: { organization_id_slug: { organization_id: result.organization.id, slug: 'owner' } } });
    const assignment = await prisma.userRole.findUnique({ where: { user_id_role_id: { user_id: result.owner.id, role_id: ownerRole.id } } });
    expect(assignment).not.toBeNull();

    const stored = await prisma.user.findUniqueOrThrow({ where: { id: result.owner.id } });
    const matches = await bcrypt.compare('Tr0ub4dor-Strong!', stored.password_hash);
    expect(matches).toBe(true);
  });

  it('records a bootstrap audit entry', async () => {
    const result = await runBootstrap(ARGS, 'Tr0ub4dor-Strong!');
    const entry = await waitForAudit({ entity_id: result.owner.id, action: 'create', description: 'bootstrap' });
    expect(entry.organization_id).toBe(result.organization.id);
  });

  it('refuses when the organisation already has an active Owner', async () => {
    await runBootstrap(ARGS, 'Tr0ub4dor-Strong!');
    await expect(runBootstrap({ ...ARGS, ownerEmail: 'second-owner@bootstrap-test.clinic' }, 'An0ther-Clinic-Secure!')).rejects.toThrow(BootstrapRefusal);
  });

  it('refuses a password that fails rule 7 (too short / missing a character class)', () => {
    expect(() => assertStrongOwnerPassword('short1A', ARGS.ownerEmail)).toThrow(BootstrapRefusal);
    expect(() => assertStrongOwnerPassword('alllowercase1', ARGS.ownerEmail)).toThrow(BootstrapRefusal);
    expect(() => assertStrongOwnerPassword('NoDigitsHere', ARGS.ownerEmail)).toThrow(BootstrapRefusal);
  });

  it('refuses a well-known weak password even when it passes rule 7', () => {
    expect(() => assertStrongOwnerPassword('Password1!', ARGS.ownerEmail)).toThrow(BootstrapRefusal);
    expect(() => assertStrongOwnerPassword('Clinic2026!', ARGS.ownerEmail)).toThrow(BootstrapRefusal);
  });

  it('refuses a password containing the e-mail\'s name', () => {
    expect(() => assertStrongOwnerPassword('Owner12345Aa', 'owner@bootstrap-test.clinic')).toThrow(BootstrapRefusal);
  });

  it('refuses missing required arguments', () => {
    expect(() => parseArgs(['--owner-email', 'owner@x.test'])).toThrow(BootstrapRefusal);
    expect(() => parseArgs(['--org-name', 'X'])).toThrow(BootstrapRefusal);
    // #250: the country is required too. A clinic is created here, by CLI, and there is no create endpoint to ask later - so this is the step that asks, and it
    // does not pick a market for the clinic by default.
    expect(() => parseArgs(['--org-name', 'X', '--owner-email', 'owner@x.test'])).toThrow(/--country is required/);
    expect(() => parseArgs(['--org-name', 'X', '--owner-email', 'owner@x.test', '--country', 'ZZ'])).toThrow(/not an operating country/);
  });

  it('takes the currency and time zone from the country rather than a default of its own', () => {
    const egypt = parseArgs(['--org-name', 'X', '--owner-email', 'owner@x.test', '--country', 'eg']);
    expect(egypt).toMatchObject({ country: 'EG', currency: 'EGP', timezone: 'Africa/Cairo', branchName: 'Main' });
    const kuwait = parseArgs(['--org-name', 'X', '--owner-email', 'owner@x.test', '--country', 'KW']);
    expect(kuwait).toMatchObject({ country: 'KW', currency: 'KWD', timezone: 'Asia/Kuwait' });
  });

  it('keeps an explicit currency or time zone, because that one was chosen', () => {
    const args = parseArgs(['--org-name', 'X', '--owner-email', 'owner@x.test', '--country', 'EG', '--currency', 'usd', '--timezone', 'Asia/Riyadh']);
    expect(args).toMatchObject({ country: 'EG', currency: 'USD', timezone: 'Asia/Riyadh' });
  });

  it('accepts a strong, non-well-known password', () => {
    expect(() => assertStrongOwnerPassword('Tr0ub4dor&3xyz', 'owner@bootstrap-test.clinic')).not.toThrow();
  });

  // 049 (MVP v1.47 §5 SR2, SR8): `--owner-is-provider` makes the Owner a provider; the clinic starts not set up for billing.
  it('reads --owner-is-provider (off unless given)', () => {
    expect(parseArgs(['--org-name', 'X', '--owner-email', 'owner@x.test']).ownerIsProvider).toBe(false);
    expect(parseArgs(['--org-name', 'X', '--owner-email', 'owner@x.test', '--owner-is-provider']).ownerIsProvider).toBe(true);
  });

  it('creates the Owner a provider when asked; the clinic\'s default fees start not set and billing unconfirmed', async () => {
    const result = await runBootstrap({ ...ARGS, ownerIsProvider: true }, 'Tr0ub4dor-Strong!');
    expect((await prisma.user.findUniqueOrThrow({ where: { id: result.owner.id } })).is_provider).toBe(true);
    const org = await prisma.organization.findUniqueOrThrow({ where: { id: result.organization.id } });
    expect(org).toMatchObject({ default_new_consultation_fee: null, default_follow_up_fee: null, billing_confirmed_at: null });
  });

  it('creates the Owner without *Is provider* by default', async () => {
    const result = await runBootstrap(ARGS, 'Tr0ub4dor-Strong!');
    expect((await prisma.user.findUniqueOrThrow({ where: { id: result.owner.id } })).is_provider).toBe(false);
  });
});
