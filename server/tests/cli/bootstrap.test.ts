import bcrypt from 'bcryptjs';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { startAudit, waitForAudit } from '../setup/audit';
import { auditQueue, closeAudit } from '../../src/modules/audit/audit.queue';
import request from 'supertest';
import app from '../../src/app';
import { runBootstrap, runSetPassword, runSetSpecialty, setSpecialtyTarget, setPasswordTarget, countOwners, hasOwnerFlag, reportFilePath, BootstrapAlreadyExists, assertStrongOwnerPassword, parseArgs, readArgsFile, describeArgs, utf8Hex, BootstrapRefusal, type BootstrapArgs } from '../../src/cli/bootstrap';
import { seedRegistry } from '../../src/modules/specialty/specialty.seed';
import { seedBranchServicesReport } from '../../src/modules/service/service.service';
import { DEFAULT_SERVICES } from '../../src/modules/service/service.seed';
import { DENTAL_CATALOGUE } from '../../src/modules/service/dental-catalogue.seed';

const ARGS: BootstrapArgs = {
  orgName: 'Bootstrap Test Clinic',
  specialty: 'dentistry',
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

  // 079 (specialty at setup): the clinic's specialty is what decides which modules it runs, so the command the installer
  // runs must write one - the default when nobody chose, the chosen one when somebody did, and nothing at all otherwise.
  it('writes the specialty the setup chose, and the clinic type that follows it', async () => {
    const dental = await runBootstrap(ARGS, 'Tr0ub4dor-Strong!');
    const stored = await prisma.organization.findUniqueOrThrow({ where: { id: dental.organization.id } });
    expect(stored.type).toBe('dental_clinic');
    const held = await prisma.organizationSpecialty.findMany({ where: { organization_id: dental.organization.id }, include: { specialty: true } });
    expect(held.map((row) => row.specialty.slug)).toEqual(['dentistry']);
    expect(held[0].is_primary).toBe(true);
  });

  it('refuses a specialty this build does not know, before it writes anything', async () => {
    await expect(runBootstrap({ ...ARGS, orgName: 'Nowhere Clinic', specialty: 'astrology' }, 'Tr0ub4dor-Strong!')).rejects.toThrow(BootstrapRefusal);
    expect(await prisma.organization.count()).toBe(0);
  });

  // Owner report 2026-12-23 (#527): every Windows installation creates its clinic through this command, and it created the
  // organisation and the branch and left the price list empty - the console's provisioning seeded it and this path did not,
  // so a clinic installed from the installer had no services at all. The price list is part of what "the clinic exists"
  // means, so it is asserted here rather than assumed from the console's test.
  it('seeds the branch price list with the catalogue (#527)', async () => {
    const result = await runBootstrap(ARGS, 'Tr0ub4dor-Strong!');

    const services = await prisma.service.findMany({ where: { branch_id: result.branch.id } });
    expect(services.length).toBeGreaterThan(100);
    // Every row this run created, and the catalogue entries that landed on one of the 23 defaults instead of a new row.
    expect(result.services.added).toBe(services.length);
    expect(result.services.present).toBeGreaterThan(0);
    expect(result.services.renamed).toEqual([]);

    const denture = services.find((row) => row.code === 'DENT-37');
    expect(denture).toMatchObject({ name: 'Complete Acrylic Denture', status: 'active' });
    expect(Number(denture?.default_price)).toBe(1445);
    // The 23 defaults are seeded too, with their placeholder prices.
    expect(Number(services.find((row) => row.name === 'Consultation')?.default_price)).toBe(100);
    expect(await prisma.serviceCategory.count({ where: { organization_id: result.organization.id } })).toBe(15);

    // A second run adds nothing: a repair or a reinstall must not duplicate the price list.
    const second = await seedBranchServicesReport(result.branch.id, result.organization.id);
    expect(second.added).toBe(0);
    expect(second.present).toBe(DEFAULT_SERVICES.length + DENTAL_CATALOGUE.length);
    expect(second.renamed).toEqual([]);
    expect(await prisma.service.count({ where: { branch_id: result.branch.id } })).toBe(services.length);
  });

  // 079 (#153): the setup asks the CLI three questions, and every one of them is read here in the spelling the setup uses. The report flag is the one
  // that got this wrong: `create-owner.ps1` passes one token, `--report-file=<path>`, and a reader that only understood two silently wrote no report
  // while the script's success branch required one - so an install that created the clinic said it had not.
  // #130: the rule is proved on its own elsewhere; this is the call. A clinic's own installation holds one organisation, and the command that could make a
  // second is refused - not by a check somebody remembers to write, but by the one the command runs before it creates anything.
  it('refuses a second organisation on a single-tenant installation, and creates one where it is not', async () => {
    const singleTenant = { singleTenant: true };
    const first = await runBootstrap(ARGS, 'Tr0ub4dor-Strong!', singleTenant);
    expect(first.organization.name).toBe(ARGS.orgName);

    await expect(runBootstrap({ ...ARGS, orgName: 'Second Clinic', ownerEmail: 'second@bootstrap-test.clinic' }, 'Tr0ub4dor-Strong!', singleTenant)).rejects.toBeInstanceOf(BootstrapRefusal);
    // Refused before anything was written: the installation still holds exactly the one clinic.
    expect(await prisma.organization.count()).toBe(1);

    // And the flag is what decides it: a hosted deployment is not single-tenant, so the same call makes the second one.
    const second = await runBootstrap({ ...ARGS, orgName: 'Second Clinic', ownerEmail: 'second@bootstrap-test.clinic' }, 'Tr0ub4dor-Strong!', { singleTenant: false });
    expect(second.organization.name).toBe('Second Clinic');
    expect(await prisma.organization.count()).toBe(2);
  });

  it('reads every flag the setup passes, in the spelling it passes', () => {
    expect(reportFilePath(['--report-file=C:\\Temp\\kelancare-bootstrap-result.json'])).toBe('C:\\Temp\\kelancare-bootstrap-result.json');
    expect(reportFilePath(['--report-file', 'C:\\Temp\\kelancare-bootstrap-result.json'])).toBe('C:\\Temp\\kelancare-bootstrap-result.json');
    // An unrelated flag is not a report path, and a flag with nothing after it is not one either.
    expect(reportFilePath(['--env-file=C:\\ProgramData\\Kelancare\\Configuration\\.env'])).toBeNull();
    expect(reportFilePath(['--report-file'])).toBeNull();
    expect(hasOwnerFlag(['--has-owner'])).toBe(true);
    expect(hasOwnerFlag(['--report-file=x'])).toBe(false);
  });

  it('answers whether this installation has an Owner, which is what the setup asks before it shows its page', async () => {
    expect(await countOwners()).toBe(0);
    await runBootstrap(ARGS, 'Tr0ub4dor-Strong!');
    expect(await countOwners()).toBe(1);
  });

  it('records a bootstrap audit entry', async () => {
    const result = await runBootstrap(ARGS, 'Tr0ub4dor-Strong!');
    const entry = await waitForAudit({ entity_id: result.owner.id, action: 'create', description: 'bootstrap' });
    expect(entry.organization_id).toBe(result.organization.id);
  });

  it('refuses when the organisation already has an active Owner, and says so as its own answer', async () => {
    await runBootstrap(ARGS, 'Tr0ub4dor-Strong!');
    await expect(runBootstrap({ ...ARGS, ownerEmail: 'second-owner@bootstrap-test.clinic' }, 'An0ther-Clinic-Secure!')).rejects.toThrow(BootstrapRefusal);
    // 079 (#153): the setup reads this as exit code 2 - "a clinic is already here" - rather than as a failure, so it is a class of its own and not
    // a sentence for the installer to match.
    await expect(runBootstrap({ ...ARGS, ownerEmail: 'second-owner@bootstrap-test.clinic' }, 'An0ther-Clinic-Secure!')).rejects.toBeInstanceOf(BootstrapAlreadyExists);
  });

  // 079 (#153): a clinic's machine has no mail relay, so "forgot password" - a link, e-mailed - reaches nobody. This is the way back in, from the
  // machine itself, and it is proved the only way that matters: the Owner signs in with the new password and not with the old one.
  describe('--set-password (the offline way back in)', () => {
    it('sets the Owner\'s password, and the Owner signs in with it and not with the old one', async () => {
      await runBootstrap(ARGS, 'Tr0ub4dor-Strong!');
      const changed = await runSetPassword(ARGS.ownerEmail, 'Recovered-Pass123');
      expect(changed.email).toBe(ARGS.ownerEmail);

      expect((await request(app).post('/api/v1/auth/login').send({ email: ARGS.ownerEmail, password: 'Recovered-Pass123' })).status).toBe(200);
      expect((await request(app).post('/api/v1/auth/login').send({ email: ARGS.ownerEmail, password: 'Tr0ub4dor-Strong!' })).status).toBe(401);
    });

    it('records the reset in the audit trail, as the machine that did it', async () => {
      await runBootstrap(ARGS, 'Tr0ub4dor-Strong!');
      await runSetPassword(ARGS.ownerEmail, 'Recovered-Pass123');
      // Nothing watched this row until `--set-specialty` needed the same shape: `audit_logs_actor_check` allowed a system actor only for
      // `accounting_journal`, so this entry was refused by the database and the reset happened with no record of it. The row names no person
      // because there is none - an offline reset is the machine's act, and a made-up user id would be a false name in the trail.
      const audited = await waitForAudit({ entity_type: 'user', description: 'owner password reset (offline, from this machine)' });
      expect(audited.system_actor).toBe(true);
      expect(audited.user_id).toBeNull();
    });

    it('ends the sessions the old password opened', async () => {
      await runBootstrap(ARGS, 'Tr0ub4dor-Strong!');
      const before = await request(app).post('/api/v1/auth/login').send({ email: ARGS.ownerEmail, password: 'Tr0ub4dor-Strong!' });
      expect(before.status).toBe(200);
      await runSetPassword(ARGS.ownerEmail, 'Recovered-Pass123');
      // The token minted before the reset is refused on its next use, which is what a reset means for a session somebody else holds.
      expect((await request(app).get('/api/v1/auth/status').set('Authorization', `Bearer ${before.body.data.token}`)).status).toBe(401);
    });

    it('refuses an account sign-in already refuses, instead of setting a password that changes nothing', async () => {
      const result = await runBootstrap(ARGS, 'Tr0ub4dor-Strong!');
      // Sign-in refuses an identity that is not active (`auth.service.provePassword`), so this has to refuse too - and say so, rather than answer
      // "password set" to somebody who then cannot sign in with it.
      // `inactive` is the one status that is not `active` (schema: IdentityStatus), and sign-in refuses it.
      await prisma.identity.updateMany({ where: { email: ARGS.ownerEmail }, data: { status: 'inactive' } });
      await expect(runSetPassword(ARGS.ownerEmail, 'Recovered-Pass123')).rejects.toThrow(/sign-in refuses it/);
      const identity = await prisma.identity.findFirstOrThrow({ where: { email: ARGS.ownerEmail } });
      expect(await bcrypt.compare('Recovered-Pass123', identity.password_hash as string)).toBe(false);
      expect(result.owner.email).toBe(ARGS.ownerEmail);
    });

    it('refuses an e-mail no account has, an account that is not the Owner, and a weak password', async () => {
      const result = await runBootstrap(ARGS, 'Tr0ub4dor-Strong!');
      await expect(runSetPassword('nobody@bootstrap-test.clinic', 'Recovered-Pass123')).rejects.toThrow(/no account/);
      // A staff member who is not the Owner is not a password this command sets: it is the Owner's way back in, not a general tool.
      const staff = await prisma.user.create({
        data: { organization_id: result.organization.id, branch_id: result.branch.id, email: 'reception@bootstrap-test.clinic', first_name: 'Reception', last_name: 'Desk', password_hash: await bcrypt.hash('Whatever-Pass123', 10) },
      });
      // 064: the address is optional on a member now, so the test names the one it created rather than reading it back.
      await expect(runSetPassword('reception@bootstrap-test.clinic', 'Recovered-Pass123')).rejects.toThrow(/not the Owner/);
      await expect(runSetPassword(ARGS.ownerEmail, 'weak')).rejects.toThrow(BootstrapRefusal);
    });

    it('reads the flag, refuses it without a value, and refuses anything else on the line', () => {
      expect(setPasswordTarget(['--set-password', 'owner@clinic.test'])).toBe('owner@clinic.test');
      expect(setPasswordTarget(['--org-name', 'x'])).toBeNull();
      expect(() => setPasswordTarget(['--set-password'])).toThrow(BootstrapRefusal);
      expect(() => setPasswordTarget(['--set-password', '--org-name', 'x'])).toThrow(BootstrapRefusal);
      // A flag that is accepted and ignored is a person believing they asked for something.
      expect(() => setPasswordTarget(['--set-password', 'owner@clinic.test', '--org-name', 'x'])).toThrow(/also given --org-name x/);
    });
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

  it('takes the clinic specialty from the setup, dentistry unless it is given', () => {
    const base = ['--org-name', 'X', '--owner-email', 'owner@x.test', '--country', 'EG'];
    // A silent install still writes one: the modules a clinic runs follow the specialty, so "none" is never the answer.
    expect(parseArgs(base).specialty).toBe('dentistry');
    expect(parseArgs([...base, '--specialty', 'Dermatology']).specialty).toBe('dermatology');
  });

  // 049 (MVP v1.47 §5 SR2, SR8): `--owner-is-provider` makes the Owner a provider; the clinic starts not set up for billing.
  it('reads --owner-is-provider (off unless given)', () => {
    const base = ['--org-name', 'X', '--owner-email', 'owner@x.test', '--country', 'EG'];
    expect(parseArgs(base).ownerIsProvider).toBe(false);
    expect(parseArgs([...base, '--owner-is-provider']).ownerIsProvider).toBe(true);
  });

  // Owner's report 2026-12-22: the desktop setup creates the Owner before anyone types a name, and the name it showed
  // was one this command invented - "Owner" / "Account" - which reached the dashboard as *OWNER account*, in English,
  // inside the Arabic interface. A name nobody typed is not a name: it stays empty, and the interface greets a person
  // who has none. The flags still win when they are given.
  it('leaves the Owner\'s name empty when nobody gave one, instead of inventing a stand-in', async () => {
    const unnamed = parseArgs(['--org-name', 'X', '--owner-email', 'owner@x.test', '--country', 'EG']);
    expect(unnamed).toMatchObject({ ownerFirstName: '', ownerLastName: '' });
    expect(parseArgs(['--org-name', 'X', '--owner-email', 'owner@x.test', '--country', 'EG', '--owner-first-name', 'Ali', '--owner-last-name', 'Atef']))
      .toMatchObject({ ownerFirstName: 'Ali', ownerLastName: 'Atef' });

    const result = await runBootstrap({ ...ARGS, ownerFirstName: '', ownerLastName: '' }, 'Tr0ub4dor-Strong!');
    const stored = await prisma.user.findUniqueOrThrow({ where: { id: result.owner.id } });
    expect(stored.first_name).toBe('');
    expect(stored.last_name).toBe('');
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

/**
 * 079 (WP-06): the arguments file, and why the installer needs it.
 *
 * The clinic's Arabic name is typed at a prompt and has to reach this process unchanged. As a command-line argument it crosses a Windows
 * console code page, the Docker CLI and `docker compose exec` first, and one mis-decoded byte is a clinic whose name is mojibake that nobody
 * notices until a patient reads it. A JSON file is copied byte for byte, and `--check-args` reports the names as UTF-8 hex so the installer
 * can compare them without a code page in the way either.
 */
describe('bootstrap reads its arguments from a file, for the names a command line cannot carry (079 WP-06)', () => {
  const ARABIC = 'عيادة تجريبية';

  const writeFile = (content: string, options: { bom?: boolean } = {}): string => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bootstrap-args-'));
    const file = path.join(dir, 'args.json');
    fs.writeFileSync(file, (options.bom ? '\uFEFF' : '') + content, 'utf8');
    return file;
  };
  const json = (values: Record<string, unknown>): string => JSON.stringify(values);

  it('reads every field, and keeps the Arabic name byte for byte', () => {
    const file = writeFile(
      json({ orgName: 'Nour Clinic', orgNameAr: ARABIC, ownerEmail: 'Owner@Nour.Test', country: 'eg', branchName: 'Main', specialty: 'dermatology', ownerIsProvider: true })
    );
    const args = parseArgs([], readArgsFile(file));
    expect(args).toMatchObject({
      orgName: 'Nour Clinic',
      ownerEmail: 'owner@nour.test',
      country: 'EG',
      currency: 'EGP',
      timezone: 'Africa/Cairo',
      branchName: 'Main',
      specialty: 'dermatology',
      ownerIsProvider: true,
    });
    expect(args.orgNameAr).toBe(ARABIC);
    // Byte for byte, not "looks the same": the hex is what the installer compares.
    expect(utf8Hex(args.orgNameAr)).toBe(Buffer.from(ARABIC, 'utf8').toString('hex'));
    expect(utf8Hex(args.orgNameAr)).toMatch(/^[0-9a-f]+$/);
  });

  it('lets a flag win over the file, so the file is not a second place a setting hides', () => {
    const file = writeFile(json({ orgName: 'From File', ownerEmail: 'file@nour.test', country: 'EG' }));
    const args = parseArgs(['--org-name', 'From Flag', '--owner-email', 'flag@nour.test'], readArgsFile(file));
    expect(args.orgName).toBe('From Flag');
    expect(args.ownerEmail).toBe('flag@nour.test');
    expect(args.country).toBe('EG');
  });

  it('tolerates the byte order mark a Windows editor writes', () => {
    const file = writeFile(json({ orgName: 'Nour Clinic', ownerEmail: 'owner@nour.test', country: 'EG' }), { bom: true });
    expect(parseArgs([], readArgsFile(file)).orgName).toBe('Nour Clinic');
  });

  it('treats an empty Arabic name as no Arabic name, which is the column null', () => {
    const file = writeFile(json({ orgName: 'Nour Clinic', orgNameAr: '', ownerEmail: 'owner@nour.test', country: 'EG' }));
    expect(parseArgs([], readArgsFile(file)).orgNameAr).toBeUndefined();
  });

  it('refuses a file it cannot read, naming the file rather than the missing argument', () => {
    // "the clinic's name is required" would send an operator looking at the wrong thing.
    expect(() => readArgsFile('/nonexistent/bootstrap-args.json')).toThrow(/could not be read/);
    expect(() => readArgsFile('/nonexistent/bootstrap-args.json')).toThrow(BootstrapRefusal);
  });

  it('refuses a file that is not JSON, and one that is not an object', () => {
    const broken = writeFile('orgName: Nour Clinic');
    expect(() => readArgsFile(broken)).toThrow(/not valid JSON/);
    const array = writeFile('["Nour Clinic"]');
    expect(() => readArgsFile(array)).toThrow(/must hold a JSON object/);
  });

  it('prints what it parsed as ASCII only, the names as hex, so the comparison cannot depend on a code page', () => {
    const file = writeFile(json({ orgName: 'Nour Clinic', orgNameAr: ARABIC, ownerEmail: 'owner@nour.test', country: 'EG' }));
    const described = describeArgs(parseArgs([], readArgsFile(file)));
    const printed = JSON.stringify(described);
    expect(printed).toMatch(/^[\x20-\x7e]+$/);
    expect(described.orgNameArHex).toBe(Buffer.from(ARABIC, 'utf8').toString('hex'));
    expect(described.orgNameHex).toBe(Buffer.from('Nour Clinic', 'utf8').toString('hex'));
    expect(described.ownerEmail).toBe('owner@nour.test');
    expect(described.country).toBe('EG');
  });

  it('keeps the required-field refusals exactly as they were when there is no file', () => {
    expect(() => parseArgs([])).toThrow(/--org-name is required/);
    expect(() => parseArgs(['--org-name', 'X'])).toThrow(/--owner-email is required/);
    expect(() => parseArgs(['--org-name', 'X', '--owner-email', 'owner@x.test'])).toThrow(/--country is required/);
    expect(readArgsFile(undefined)).toEqual({});
  });
});

// Last, and outside every block: they share one client (#620).
afterAll(disconnectDb);

/**
 * 079 (specialty at setup, recovery): the repair for the one answer the setup takes and the product cannot change. It writes through the same
 * `assignInitial` the install path uses, so what a repaired clinic holds is what a correctly answered setup would have left it.
 */
describe('bootstrap --set-specialty (079 recovery)', () => {
  // Each case starts from an empty installation: the first two bootstrap a clinic themselves, and the third asserts the answer for an
  // installation that holds none. Without this the file's earlier cases leave their clinic behind - the bootstrap suite's last case
  // creates one, and the arguments-file block that follows it writes nothing - so every case here met "already has an active Owner".
  //
  // The reset also empties the tables the migration seeded and puts back only the Dentistry row the rest of the file needs, so a case
  // that repairs a clinic to another specialty seeds the registry the way the migration does first - the same call the signup, registry
  // and public suites make after a reset. It also lets the third case reach the "holds no clinic" refusal it asserts, since the slug is
  // resolved before the clinic is read.
  beforeEach(async () => {
    // The queue's connections are opened before this reset, and `resetDb` empties the Redis database under them (`redis.flushdb()`), so the
    // connections are closed first and started again after: a job queued after a flush has to be added to a queue somebody is listening on. This
    // is the order the file's own beforeEach already uses - reset, then `startAudit()` - for a block that has to reset a second time.
    await closeAudit();
    await resetDb();
    await seedRegistry();
    await startAudit();
  });

  const heldSlugs = async (organizationId: string) =>
    (
      await prisma.organizationSpecialty.findMany({
        where: { organization_id: organizationId },
        include: { specialty: { select: { slug: true } } },
        orderBy: { created_at: 'asc' },
      })
    ).map((row) => row.specialty.slug);

  it('replaces the clinic\'s specialty with the one the setup would have written, and records that it happened', async () => {
    const created = await runBootstrap(ARGS, 'Tr0ub4dor-Strong!');
    expect(await heldSlugs(created.organization.id)).toEqual(['dentistry']);

    const changed = await runSetSpecialty('dermatology');

    expect(changed.specialty).toBe('dermatology');
    expect(changed.organization).toBe(ARGS.orgName);
    expect(await heldSlugs(created.organization.id)).toEqual(['dermatology']);
    // The clinic keeps exactly one specialty, and it is the primary one: the install path writes the same single row.
    const rows = await prisma.organizationSpecialty.findMany({ where: { organization_id: created.organization.id } });
    expect(rows).toHaveLength(1);
    expect(rows[0].is_primary).toBe(true);
    // The audit row names the clinic, not the person: this runs as nobody the product knows. It is written by the queue's worker, so the assertion
    // waits for it - and when it does not arrive, the queue's own counts say which of the two things went wrong: jobs waiting or active mean the
    // entry was enqueued and not delivered, a failed job means the write itself was refused, and a queue at zero means `record` never enqueued on
    // this path at all. `drainAudit()` is not the instrument here: it deletes waiting jobs (`queue.bullmq.ts` `drain: handle().drain(true)`), which
    // is what `resetDb` uses it for.
    const audited = await waitForAudit({ organization_id: created.organization.id, entity_type: 'organization' }).catch(
      async (err: Error) => {
        const counts = await auditQueue().getJobCounts('waiting', 'active', 'delayed', 'failed');
        throw new Error(`${err.message} Queue: ${JSON.stringify(counts)} (all zeros = nothing was enqueued).`);
      },
    );
    expect(audited.description).toContain('specialty set');
  });

  it('refuses a slug this build does not hold, and leaves the clinic as it was', async () => {
    const created = await runBootstrap(ARGS, 'Tr0ub4dor-Strong!');
    await expect(runSetSpecialty('astrology')).rejects.toThrow(/not a specialty this build knows/);
    expect(await heldSlugs(created.organization.id)).toEqual(['dentistry']);
  });

  it('refuses on an installation that holds no clinic', async () => {
    await expect(runSetSpecialty('dermatology')).rejects.toThrow(/holds no clinic/);
  });

  it('refuses an empty slug rather than resolving the default', async () => {
    await expect(runSetSpecialty('   ')).rejects.toThrow(/needs the registry slug/);
  });
});
