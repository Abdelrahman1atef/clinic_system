/**
 * 026 (R10, D6, FR-009, contracts/operations.md `bootstrap`): the one-off command that creates a production
 * deployment's first organisation, its main branch and the first Owner — so production never ships with a known
 * default account. Compiled into the image as `dist/cli/bootstrap.js`; run locally with
 * `npx tsx src/cli/bootstrap.ts --org-name … --owner-email …`.
 *
 *   --org-name <name>            required
 *   --org-name-ar <name>         optional (Arabic name)
 *   --country <ISO-2>            required, one of the operating countries (SA, AE, KW, QA, BH, OM, EG, JO)
 *   --timezone <IANA tz>         optional, default: the country's
 *   --currency <ISO-4217>        optional, default: the country's - never a market nobody chose (#250)
 *   --branch-name <name>         optional, default "Main"
 *   --specialty <slug>           optional, default "dentistry": the specialty the setup chose, and with it the clinic's
 *                                type (a dental clinic for dentistry, a clinic otherwise). The modules a clinic runs follow
 *                                this, so the setup always passes one - a silent install gets the default, never nothing.
 *   --owner-email <email>        required
 *   --owner-first-name <name>    optional (empty when nobody types one: a name is the person's, not a stand-in)
 *   --owner-last-name <name>     optional (as above)
 *   --set-password <email>       instead of creating: set this clinic Owner's password again, from this machine (079, #153)
 *   --set-specialty <slug>       instead of creating: set this clinic's specialty again, from this machine (079 recovery) — the
 *                                repair for the one answer the setup takes and the app cannot change afterwards
 *   --owner-is-provider          optional flag: the Owner also treats patients (049, MVP v1.47 §5 SR8 — created with
 *                                *Is provider*, so a solo doctor-owner books and starts visits without visiting *Users*)
 *
 * 049 (MVP v1.47 §5 SR2): the clinic starts with its default consultation fees *not set* and its billing settings not
 * confirmed — its Owner's *Finish setup* list asks for them.
 *
 * The password comes from `OWNER_PASSWORD_FILE` (a file path — it never appears in shell history) or, when that is
 * not set and the process is interactive, a hidden TTY prompt. Refuses: the organisation already has an active
 * Owner; the password fails rule 7 or is a well-known weak password (shared/weak-passwords.ts) or contains the
 * e-mail's local part; a required argument is missing.
 *
 * 079 (WP-06): the same arguments can come from a JSON file named by `BOOTSTRAP_ARGS_FILE`, and a flag still wins over
 * the file. The installer needs that for the clinic's Arabic name: a name typed at a prompt and passed as a command-line
 * argument crosses a Windows console code page and `docker compose exec` before it reaches this process, and one
 * mis-decoded byte is a clinic whose name is mojibake. A file is copied byte for byte. `--check-args` prints what this
 * process parsed — the two names as UTF-8 hex, so the comparison at the other end never depends on a code page either —
 * and touches nothing.
 */
import readline from 'readline';
import fs from 'fs';
import { isWeakPassword } from '../shared/weak-passwords';
import * as organizationService from '../modules/organization/organization.service';
import * as branchService from '../modules/branch/branch.service';
import * as serviceService from '../modules/service/service.service';
import * as specialtyService from '../modules/specialty/specialty.service';
import type { BranchServiceSeedSummary } from '../modules/service/service.service';
import * as userRepository from '../modules/user/user.repository';
import * as roleRepository from '../modules/role/role.repository';
// 035 (MVP v1.31 §6 rules 28-33): the password is the person's, not the clinic's - it lives on `identities`, which the clinic's own database role
// cannot even read. So a reset goes through the identity module, exactly as the in-app change does, and the membership is only what says which clinic
// and whether this person is its Owner.
import * as identityService from '../modules/identity/identity.service';
import * as auditService from '../modules/audit/audit.service';
// The offline reset ends the sessions the old password opened; the auth service owns that, and it is the only import here that reaches past the
// repositories - `revokeUser` is two statements about tokens and is not worth a second implementation.
import * as authService from '../modules/auth/auth.service';
import { closeAudit } from '../modules/audit/audit.queue';
import prisma, { withRequestOrganization } from '../config/db';
import { capabilities, type DeploymentCapabilities } from '../config/env';
import { withBypass } from '../shared/bypass';
import { runAsOrganization } from '../shared/request-context';
import { openLocalBook } from '../modules/accounting/local-book.service';
import redis from '../config/redis';
import bcrypt from 'bcryptjs';
import { OPERATING_COUNTRY_CODES, operatingCountry } from '../shared/operating-countries';

export const HASH_ROUNDS = 10;
const PASSWORD_MIN_LENGTH = 8;

/** 079 (specialty at setup): the product's own default, so an install that answers nothing is still a complete clinic. */
export const DEFAULT_SPECIALTY = 'dentistry';

export interface BootstrapArgs {
  orgName: string;
  orgNameAr?: string;
  /** 079: the specialty the setup chose (`--specialty`), always set - `DEFAULT_SPECIALTY` when nobody chose. */
  specialty: string;
  country: string;
  timezone: string;
  currency: string;
  branchName: string;
  ownerEmail: string;
  ownerFirstName: string;
  ownerLastName: string;
  /** 049 (MVP v1.47 §5 SR8): `--owner-is-provider`. */
  ownerIsProvider?: boolean;
}

export class BootstrapRefusal extends Error {}

/**
 * 079 (#153): "there is already an Owner" is not a refusal like the others - it is the answer a second run of the setup gets on a machine that is
 * already set up, and the installer has to tell the two apart. It is an exit code of its own (2) rather than a phrase to match, because a phrase is a
 * thing a log line can contain by accident.
 */
export class BootstrapAlreadyExists extends BootstrapRefusal {}

/** Spec §6 rule 7: 8+ characters with a lowercase, an uppercase and a digit. */
const meetsComplexity = (password: string): boolean =>
  password.length >= PASSWORD_MIN_LENGTH && /[a-z]/.test(password) && /[A-Z]/.test(password) && /[0-9]/.test(password);

/** Refuses a password failing rule 7, a well-known weak one, or one containing the e-mail's local part. */
export const assertStrongOwnerPassword = (password: string, email: string): void => {
  if (!meetsComplexity(password)) {
    throw new BootstrapRefusal(`the password must be at least ${PASSWORD_MIN_LENGTH} characters with upper, lower and a digit`);
  }
  if (isWeakPassword(password)) {
    throw new BootstrapRefusal('the password is too well-known — choose one nobody could guess');
  }
  const localPart = email.split('@')[0]?.toLowerCase();
  if (localPart && localPart.length >= 3 && password.toLowerCase().includes(localPart)) {
    throw new BootstrapRefusal("the password must not contain the e-mail's name");
  }
};

/**
 * #130: the rule, on its own so it can be checked without a database. A single-tenant installation holds one organisation; a clinic installs this for its own
 * clinic, and there is no owner-facing way to make a second. This command is the one path that could, by being run again with another name.
 */
export const refuseSecondOrganization = (held: number): void => {
  if (held > 0) {
    throw new BootstrapRefusal(
      'this installation is single-tenant: it already holds an organisation, and a clinic installs this for its own clinic - a second organisation is not a ' +
        'shape it has (see #130)',
    );
  }
};

/** The core of the command — no process I/O, so it is directly testable. */
export const runBootstrap = async (
  args: BootstrapArgs,
  password: string,
  // #130: the profile is a parameter, the way `installationFacts` takes its capabilities: the rule is the same for every profile, and a test has to be able
  // to run the command as the installation it is about.
  caps: Pick<DeploymentCapabilities, 'singleTenant'> = capabilities,
) => {
  assertStrongOwnerPassword(password, args.ownerEmail);

  // #130: a clinic's own installation holds one organisation - the product has no owner-facing way to make a second, and the console that provisions
  // tenants is not served on that profile. This command is the one path that could, by being run again with another name, so it is refused here rather than
  // left true by accident. A hosted deployment is not single-tenant and is unaffected.
  if (caps.singleTenant) refuseSecondOrganization(await withBypass('bootstrap', (client) => client.organization.count()));

  // 028: the organisation is looked up by name before any organisation is known — the audited bypass client (a CLI).
  const existing = await withBypass('bootstrap', (client) => client.organization.findFirst({ where: { name: args.orgName } }));
  if (existing) {
    const activeOwners = await runAsOrganization(existing.id, () => userRepository.countActiveOwners(existing.id));
    if (activeOwners > 0) {
      throw new BootstrapAlreadyExists(`organisation "${args.orgName}" already has an active Owner`);
    }
  }

  // The row this run found, or the clinic it created (the same row `serialize`d, plus `logo_url`): the rest of the command
  // works under its id, and the report it writes prints its name - so the type keeps the whole row, not just the id.
  let organization:
    | NonNullable<typeof existing>
    | Awaited<ReturnType<typeof organizationService.createOrganization>>
    | null = existing;
  if (!organization) {
    // 079 (specialty at setup): resolved before the clinic row, so an unknown slug is refused with nothing written.
    const specialty = await specialtyService.bySlug(args.specialty);
    if (!specialty) {
      throw new BootstrapRefusal(
        `--specialty "${args.specialty}" is not a specialty this build knows: pass the slug the registry holds (for example ${DEFAULT_SPECIALTY})`,
      );
    }
    // organizationService.createOrganization also provisions the six system roles, the clinical catalogue and the
    // default message templates/automations (spec §6 rule 1; the same steps provisionAllOrganizations runs at boot).
    organization = await organizationService.createOrganization({
      name: args.orgName,
      name_ar: args.orgNameAr ?? null,
      timezone: args.timezone,
      currency: args.currency,
      country: args.country,
      // 079: the type follows the specialty the setup chose - a dental clinic holds dentistry and runs the dental chart; any
      // other specialty is a general clinic, which keeps the specialty modules of what it actually holds.
      type: args.specialty === DEFAULT_SPECIALTY ? 'dental_clinic' : 'clinic',
      specialties: [{ specialty_id: specialty.id, is_primary: true }],
    });
  }

  // 028: from here on everything is that organisation's own data, written under its policies.
  return runAsOrganization(organization.id, async () => {
    const branch = await branchService.createBranch({ name: args.branchName, code: 'MAIN', country: args.country }, organization.id);
    // Owner report 2026-12-23: this command created the clinic and its branch and left the price list empty, while the
    // console's provisioning seeded it - so every clinic installed from the Windows installer started with no services at
    // all, and nothing in the product could fill them. The same insert-only seeder, so a repair or a reinstall fills gaps
    // and never overwrites a price the clinic set. Not the boot provisioner: a price list is curated, and re-applying it on
    // every start would put back a service the clinic renamed or stopped offering.
    let services: BranchServiceSeedSummary = { added: 0, present: 0, renamed: [] };
    let servicesError: string | null = null;
    try {
      services = await serviceService.seedBranchServicesReport(branch.id, organization.id);
    } catch (error) {
      // A price list is not worth a failed install: the clinic and its Owner are created either way, and `seed-services`
      // fills the list afterwards. The reason travels with the result rather than being swallowed - the setup's report
      // carries it and the line below says what to run.
      servicesError = error instanceof Error ? error.message : String(error);
    }
    const ownerRole = await roleRepository.findBySlug(organization.id, 'owner');
    if (!ownerRole) throw new BootstrapRefusal('the owner role was not provisioned — this should never happen');

    const password_hash = await bcrypt.hash(password, HASH_ROUNDS);
    const owner = await userRepository.create(
      {
        organization_id: organization.id,
        branch_id: branch.id,
        email: args.ownerEmail,
        // 064: the first Owner signs in with a name, like every other person — derived from the address, numbered if it is taken.
        username: await identityService.freeSignInName(args.ownerEmail),
        first_name: args.ownerFirstName,
        last_name: args.ownerLastName,
        password_hash,
        ...(args.ownerIsProvider ? { is_provider: true } : {}),
      },
      [ownerRole.id]
    );

    await auditService.record({
      organization_id: organization.id,
      branch_id: branch.id,
      user_id: owner.id,
      action: 'create',
      entity_type: 'user',
      entity_id: owner.id,
      description: 'bootstrap',
      changes: null,
      ip_address: null,
      user_agent: null,
    });

    // 079 WP-02 (#553): a clinic's own installation opens its books here, because nobody on that machine will press *Prepare* before the first
    // invoice and the books would otherwise record nothing for the life of the installation. `openLocalBook` is idempotent from the database, so a
    // reinstall or an update that runs this command again finds the book it already has and writes nothing. A hosted deployment is unaffected:
    // it has a plan, an administrator and a clinic that chooses its own cutover day.
    if (caps.singleTenant) {
      // `withRequestOrganization`, not the cross-tenant helper: it refuses unless the transaction's organisation is the one the context already
      // holds, so this call cannot be pointed at another clinic even if someone later passes a different id here (audit C1-09,
      // tests/architecture/bypass-transitive.test.ts).
      await withRequestOrganization(organization.id, (tx) => openLocalBook(tx, { organizationId: organization.id, actorId: owner.id }));
    }

    return { organization, branch, owner, services, servicesError };
  });
};

// ---- process entry point (argv parsing, password source, exit codes) --------------------------------------------

/**
 * 079 (#153): `--set-password <email>`, or null when the flag is not there. Read from the same argv the rest of this CLI parses, so one command has
 * one set of arguments and an unknown flag is still refused.
 */
export const setPasswordTarget = (argv: string[]): string | null => {
  const at = argv.indexOf('--set-password');
  if (at === -1) return null;
  const value = argv[at + 1];
  if (value === undefined || value.startsWith('--')) throw new BootstrapRefusal('--set-password needs the Owner\'s e-mail after it');
  // Nothing else on the line: `--set-password x --org-name y` used to accept the first and silently ignore the second, and a flag that is ignored is a
  // person believing they asked for something.
  const rest = argv.filter((arg) => arg !== '--set-password' && arg !== value);
  if (rest.length > 0) throw new BootstrapRefusal('--set-password takes one thing, the Owner\'s e-mail, and it was also given ' + rest.join(' '));
  return value;
};

/**
 * 079 (specialty at setup, recovery): `--set-specialty <slug>`, or null when the flag is not there. Read from the same argv as the rest, and one value
 * only, for the reason `--set-password` reads one: `--set-specialty x --org-name y` used to accept the first and ignore the second, and a flag that is
 * ignored is a person believing they asked for something.
 */
export const setSpecialtyTarget = (argv: string[]): string | null => {
  const at = argv.indexOf('--set-specialty');
  if (at === -1) return null;
  const value = argv[at + 1];
  if (value === undefined || value.startsWith('--')) throw new BootstrapRefusal('--set-specialty needs the registry slug of a specialty after it');
  const rest = argv.filter((arg) => arg !== '--set-specialty' && arg !== value);
  if (rest.length > 0) throw new BootstrapRefusal('--set-specialty takes one thing, the specialty\'s slug, and it was also given ' + rest.join(' '));
  return value;
};

/** The subset of `BootstrapArgs` a file may supply. Every field optional: a flag fills the rest, and a flag wins. */
export interface BootstrapArgsFile {
  orgName?: string;
  orgNameAr?: string;
  specialty?: string;
  country?: string;
  timezone?: string;
  currency?: string;
  branchName?: string;
  ownerEmail?: string;
  ownerFirstName?: string;
  ownerLastName?: string;
  ownerIsProvider?: boolean;
}

const ARGS_FILE_STRINGS = [
  'orgName',
  'orgNameAr',
  'specialty',
  'country',
  'timezone',
  'currency',
  'branchName',
  'ownerEmail',
  'ownerFirstName',
  'ownerLastName',
] as const;

/**
 * 079 (WP-06): read the arguments file, or `{}` when there is none. A file that cannot be read or parsed is refused with its
 * own path, because the failure it would otherwise produce is "the clinic's name is missing", which sends an operator looking
 * at the wrong thing.
 */
export const readArgsFile = (file: string | undefined): BootstrapArgsFile => {
  if (!file) return {};
  let raw: string;
  try {
    raw = fs.readFileSync(file, 'utf8');
  } catch {
    throw new BootstrapRefusal(`BOOTSTRAP_ARGS_FILE is set to ${file}, which could not be read`);
  }
  // A Windows editor writes a byte order mark, and `JSON.parse` refuses it. Strip it rather than failing on a file whose only
  // problem is the editor that saved it.
  if (raw.charCodeAt(0) === 0xfeff) raw = raw.slice(1);
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    throw new BootstrapRefusal(`BOOTSTRAP_ARGS_FILE (${file}) is not valid JSON: ${error instanceof Error ? error.message : String(error)}`);
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new BootstrapRefusal(`BOOTSTRAP_ARGS_FILE (${file}) must hold a JSON object`);
  }
  const from = parsed as Record<string, unknown>;
  const out: BootstrapArgsFile = {};
  const strings = out as Record<string, unknown>;
  for (const key of ARGS_FILE_STRINGS) {
    const value = from[key];
    if (typeof value === 'string') strings[key] = value;
  }
  if (typeof from.ownerIsProvider === 'boolean') out.ownerIsProvider = from.ownerIsProvider;
  return out;
};

/** Exported for `tests/cli/bootstrap.test.ts` — exercises the exact refusal the operator sees for a bad `argv`. */
export const parseArgs = (argv: string[], fromFile: BootstrapArgsFile = {}): BootstrapArgs => {
  const value = (name: string): string | undefined => {
    const index = argv.indexOf(`--${name}`);
    return index >= 0 ? argv[index + 1] : undefined;
  };
  // A flag wins over the file: the file is how the installer supplies a name that cannot survive a command line, not a second
  // place for a setting to hide.
  const pick = (flag: string, fromArgsFile: string | undefined): string | undefined => value(flag) ?? fromArgsFile;
  const orgName = pick('org-name', fromFile.orgName);
  // MVP v1.29 §6 rule 26 (audit AUD-04): sign-in e-mails are stored in lower case.
  const ownerEmail = pick('owner-email', fromFile.ownerEmail)?.trim().toLowerCase();
  const country = (pick('country', fromFile.country) ?? '').trim().toUpperCase();
  if (!orgName) throw new BootstrapRefusal('--org-name is required');
  if (!ownerEmail) throw new BootstrapRefusal('--owner-email is required');
  // #250: a clinic is created here, by CLI, and there is no create endpoint to ask later. So this is the step that has to ask: the country is required, and the
  // currency and time zone come from it rather than from a default that silently picks a market. `--currency` can still override for a clinic that bills in
  // something other than its country's currency - but the value is then one somebody chose.
  if (!country) throw new BootstrapRefusal('--country is required (one of ' + OPERATING_COUNTRY_CODES.join(', ') + ')');
  const countryDefaults = operatingCountry(country);
  if (!countryDefaults) throw new BootstrapRefusal('--country ' + country + ' is not an operating country (one of ' + OPERATING_COUNTRY_CODES.join(', ') + ')');
  // An empty name is not a name: the file may carry `"orgNameAr": ""` for a clinic that has none, and that is the column's null.
  const orgNameAr = pick('org-name-ar', fromFile.orgNameAr) || undefined;
  // 079 (specialty at setup): the installer asks what kind of clinic this is and passes the registry's slug. The default is
  // the product's own (dentistry): a silent install must still write a specialty, because the modules a clinic runs follow
  // it - an install that recorded none would show every module, which is the complaint this answers.
  const specialty = (pick('specialty', fromFile.specialty) ?? DEFAULT_SPECIALTY).trim().toLowerCase();
  return {
    orgName,
    orgNameAr,
    specialty,
    country,
    timezone: pick('timezone', fromFile.timezone) ?? countryDefaults.timezone,
    currency: (pick('currency', fromFile.currency) ?? countryDefaults.currency).toUpperCase(),
    branchName: pick('branch-name', fromFile.branchName) ?? 'Main',
    ownerEmail,
    // Owner's report 2026-12-22: these used to default to "Owner" / "Account", which is a stand-in for a person rather
    // than their name - and it reached the screen: every clinic created from the desktop setup greeted its Owner as
    // *OWNER account*, in English, inside the Arabic interface. A name nobody typed stays empty, and the interface
    // greets a person who has none (the Owner sets their own name under *Users*).
    ownerFirstName: pick('owner-first-name', fromFile.ownerFirstName) ?? '',
    ownerLastName: pick('owner-last-name', fromFile.ownerLastName) ?? '',
    ownerIsProvider: argv.includes('--owner-is-provider') || fromFile.ownerIsProvider === true,
  };
};

/** A hidden TTY prompt — the typed characters never echo. Used only when `OWNER_PASSWORD_FILE` is not set. */
const promptHiddenPassword = (question: string): Promise<string> =>
  new Promise((resolve, reject) => {
    if (!process.stdin.isTTY) {
      reject(new BootstrapRefusal('no OWNER_PASSWORD_FILE and no interactive terminal to prompt on'));
      return;
    }
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    const output = process.stdout;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (rl as any)._writeToOutput = (text: string) => output.write(/[\r\n]/.test(text) || text.trim() === question.trim() ? text : '*');
    rl.question(question, (answer) => {
      rl.close();
      output.write('\n');
      resolve(answer);
    });
  });

const resolvePassword = async (): Promise<string> => {
  const path = process.env.OWNER_PASSWORD_FILE;
  if (path) return fs.readFileSync(path, 'utf8').trim();
  return promptHiddenPassword("Owner's password: ");
};

// Deliberately no `assertNotProduction` guard — bootstrap is the one command meant to run in production (R10).
/** UTF-8 bytes of a string, as hex: the one form of a name that no code page can change on the way back to the installer. */
export const utf8Hex = (value: string | undefined): string => Buffer.from(value ?? '', 'utf8').toString('hex');

/**
 * What `--check-args` prints: the arguments in ASCII only, the two names as the hex of their UTF-8 bytes. The installer compares that hex
 * with what was typed, so "the name reached the container intact" is a check and not a hope - and a comparison that never depends on a code
 * page, because both sides are ASCII.
 */
export const describeArgs = (args: BootstrapArgs): Record<string, unknown> => ({
  orgNameHex: utf8Hex(args.orgName),
  orgNameArHex: utf8Hex(args.orgNameAr),
  ownerEmail: args.ownerEmail,
  country: args.country,
  currency: args.currency,
  timezone: args.timezone,
  branchName: args.branchName,
  specialty: args.specialty,
  ownerIsProvider: args.ownerIsProvider,
});

/**
 * 079 (#153): what this process did, as JSON, for the installer to read instead of the console. Written on the way out, success or refusal, so the
 * step that decides whether the setup says "a clinic was created" is reading a fact rather than a sentence.
 */
const writeReport = (path: string | null, body: Record<string, unknown>): void => {
  if (path === null) return;
  try {
    fs.writeFileSync(path, JSON.stringify(body), 'utf8');
  } catch {
    // A report that cannot be written is not a reason to fail an install that worked; the exit code still says what happened.
  }
};

/**
 * `--report-file <path>` or `--report-file=<path>`, or null. Read from argv before parsing, because a refusal happens before the arguments are valid.
 *
 * Both spellings, because the caller that matters builds one token: `create-owner.ps1` passes `("--report-file=" + $ReportFile)`, and reading only the
 * two-token form meant no report was ever written - while that script's success branch requires one, so an install that created the clinic reported
 * that it had not. A reader that accepts one spelling and silently ignores the other is the same failure as a page that states a rule it never checks.
 */
export const reportFilePath = (argv: string[]): string | null => {
  const inline = argv.find((arg) => arg.startsWith('--report-file='));
  if (inline !== undefined) {
    const value = inline.slice('--report-file='.length);
    return value === '' ? null : value;
  }
  const at = argv.indexOf('--report-file');
  if (at === -1) return null;
  const value = argv[at + 1];
  return value === undefined || value.startsWith('--') ? null : value;
};

/** 079 (#153): `--has-owner`, the question the setup asks before it asks a person anything. */
export const hasOwnerFlag = (argv: string[]): boolean => argv.includes('--has-owner');

/**
 * 079 (#153): how many Owners this installation has, asked of the database rather than of a file. The setup uses it to decide whether to show its page
 * at all, and it is what stops a stale marker from making an install report success with nobody able to sign in.
 */
export const countOwners = async (): Promise<number> =>
  withBypass('has-owner', (client) => client.user.count({ where: { user_roles: { some: { role: { slug: 'owner' } } } } }));

/**
 * 079 (#153): the offline way back in.
 *
 * A clinic's machine has no mail relay (`EMAIL_PROVIDER=none`), so "forgot password" - which builds a link and e-mails it - reaches nobody: an Owner
 * who loses the password has no way in short of a support call. This is the way back, run from the machine itself, by someone who is already an
 * administrator on it: it sets a new password for the clinic's Owner and ends every session that password had opened.
 *
 * Refuses: an e-mail no account has; an account that is not its clinic's Owner (this is not a general password-setting tool); a password that fails
 * the same rules the first Owner's had to pass - rule 7, not a well-known password, not containing the e-mail's local part.
 */
/**
 * The one place an Owner's password is written again: the rules, the hash, the sessions it ends, and the audit row that says it happened without
 * saying what it was. Both ways back in - the local administrator and the recovery code that comes next - go through here, so they cannot drift apart.
 *
 * Who the person is, is decided on the platform-level read (`identityService`, the audited bypass client); which clinic, and whether they own it, is
 * decided inside `runAsOrganization`. On a clinic's machine the application connects as `clinic_app`, and `users` carries row-level security - so a
 * bare `prisma.user.findFirst` by e-mail answers zero rows, and this command would tell a locked-out clinic that its own Owner does not exist. The
 * test suite cannot see that: it connects as the owner role, which the policies do not apply to.
 */
export const runSetPassword = async (email: string, password: string) => {
  const normalized = email.trim().toLowerCase();
  if (normalized === '') throw new BootstrapRefusal('--set-password needs the Owner\'s e-mail');
  const identity = await identityService.findByEmail(normalized);
  if (!identity) throw new BootstrapRefusal('no account on this installation has the e-mail ' + normalized);
  // Sign-in refuses an identity that is not active (`auth.service.provePassword`), so a password set here would change nothing while saying it had.
  if (identity.status !== 'active') {
    throw new BootstrapRefusal('the account ' + normalized + ' is ' + identity.status + ', and sign-in refuses it. Setting its password would change nothing - the account has to be restored first.');
  }
  // This is the Owner's way back in, not a general password tool: a staff member's password is reset by their clinic's administrator in the app.
  const owners = (await identityService.membershipsOf(identity.id)).filter((m) => m.user_roles.some((r) => r.role.slug === 'owner'));
  if (owners.length === 0) throw new BootstrapRefusal(normalized + ' is not the Owner of its clinic - this sets an Owner\'s password, and nobody else\'s');
  for (const membership of owners) {
    if (membership.status !== 'active') {
      throw new BootstrapRefusal("the Owner's place in " + membership.organization.name + ' is ' + membership.status + ', and sign-in refuses it. Restore it first.');
    }
  }
  assertStrongOwnerPassword(password, normalized);
  // One password, wherever this person signs in: the password is theirs, not a clinic's, so an Owner of two clinics on this installation is reset
  // once rather than refused - and every clinic they own gets an audit row saying it happened.
  await identityService.setPassword(identity.id, await bcrypt.hash(password, HASH_ROUNDS));
  // A reset is what someone does when they cannot get in; a session somebody else holds must not outlive it.
  await authService.revokeIdentity(identity.id);
  for (const membership of owners) {
    await runAsOrganization(membership.organization_id, () =>
      auditService.record({
        organization_id: membership.organization_id,
        branch_id: membership.branch_id,
        user_id: null,
        system_actor: true,
        action: 'update',
        entity_type: 'user',
        entity_id: membership.id,
        description: 'owner password reset (offline, from this machine)',
        changes: null,
      }),
    );
  }
  return { email: normalized };
};

/**
 * 079 (specialty at setup): the repair for the one answer the setup takes and the product cannot change.
 *
 * The specialty is asked once, at install, because the modules a clinic runs follow it and no screen changes it afterwards. When that single answer
 * is wrong - a dermatology clinic installed as a dental one - this is the way back: the same command, run again on the machine by someone who is
 * already an administrator on it, writing the specialty the setup would have written. It writes through `assignInitial`, the writer
 * `createOrganization` uses at install, so a clinic repaired here holds exactly what a correctly answered setup would have left, and the product
 * gains no second way to write it. `organization.type` is left as the install set it: it decides the default specialty at creation and nothing
 * afterwards, while the modules follow the specialty itself.
 *
 * Refuses: an empty slug; a slug this build's registry does not hold; an installation that holds no clinic.
 */
export const runSetSpecialty = async (slug: string) => {
  const normalized = slug.trim().toLowerCase();
  if (normalized === '') throw new BootstrapRefusal('--set-specialty needs the registry slug of a specialty, for example ' + DEFAULT_SPECIALTY);
  const specialty = await specialtyService.bySlug(normalized);
  if (!specialty) {
    throw new BootstrapRefusal(
      `--set-specialty "${normalized}" is not a specialty this build knows: pass the slug the registry holds (for example ${DEFAULT_SPECIALTY})`,
    );
  }
  // Single-tenant: the one clinic this installation holds, read the way the bootstrap reads it - through the audited bypass client, because this
  // runs before any organisation is known.
  const organization = await withBypass('bootstrap', (client) => client.organization.findFirst({ orderBy: { created_at: 'asc' } }));
  if (!organization) throw new BootstrapRefusal('this installation holds no clinic to set a specialty on - run the setup first');
  await runAsOrganization(organization.id, async () => {
    await specialtyService.assignInitial(organization.id, [{ specialty_id: specialty.id, is_primary: true }]);
    // The same record a password reset leaves: who did it is nobody the product knows, and what changed is a clinic's whole set of modules.
    await auditService.record({
      organization_id: organization.id,
      branch_id: null,
      user_id: null,
      system_actor: true,
      action: 'update',
      entity_type: 'organization',
      entity_id: organization.id,
      description: 'specialty set (offline, from this machine)',
      changes: null,
    });
  });
  // The slug the registry matched, which is the one normalized here: `bySlug` selects the id and the module coverage, not the slug back.
  return { organization: organization.name, specialty: normalized };
};

const main = async () => {
  const argv = process.argv.slice(2);
  const reportFile = reportFilePath(argv);
  // 079 (#153): `--has-owner` answers a question and stops. Three answers, because "I cannot tell" is not "there is none": a first install has no
  // database to ask, and the setup must show its page rather than treat that as a clinic that already exists.
  if (hasOwnerFlag(argv)) {
    try {
      const owners = await countOwners();
      console.log(`owners: ${owners}`);
      process.exitCode = owners > 0 ? 0 : 1;
    } catch (err) {
      console.error(`cannot tell: ${err instanceof Error ? err.message : String(err)}`);
      process.exitCode = 2;
    }
    return;
  }
  try {
    // 079 (#153): `--set-password <email>` is the other thing this one command does, and it is read before anything else because it is not a
    // bootstrap: there is no clinic to create, no `--org-name` to require, and a machine whose clinic already exists is exactly the machine that
    // needs it. The password comes from the same place a bootstrap's does - `OWNER_PASSWORD_FILE`, or a prompt.
    const setFor = setPasswordTarget(argv);
    if (setFor !== null) {
      const password = await resolvePassword();
      const changed = await runSetPassword(setFor, password);
      console.log(`password set: ${changed.email}`);
      return;
    }
    // 079 (recovery): `--set-specialty <slug>` is the third thing this one command does, and like `--set-password` it is not a bootstrap: there is
    // no clinic to create and no `--org-name` to require, and the machine whose clinic exists with the wrong specialty is exactly the machine that
    // needs it.
    const setSpecialty = setSpecialtyTarget(argv);
    if (setSpecialty !== null) {
      const changed = await runSetSpecialty(setSpecialty);
      console.log(`specialty set: ${changed.specialty} for ${changed.organization}`);
      return;
    }
    const args = parseArgs(argv, readArgsFile(process.env.BOOTSTRAP_ARGS_FILE));
    // 079 (WP-06): what this process parsed, in ASCII only, before anything is written. The installer compares the hex against
    // what was typed, so "the name reached the container intact" is a check rather than a hope.
    if (process.argv.includes('--check-args')) {
      console.log(JSON.stringify(describeArgs(args)));
      return;
    }
    const password = await resolvePassword();
    const result = await runBootstrap(args, password);
    writeReport(reportFile, {
      ok: true,
      organization: result.organization.name,
      owner: result.owner.email,
      servicesAdded: result.services.added,
      servicesPresent: result.services.present,
      servicesError: result.servicesError,
    });
    if (result.servicesError) {
      console.error(`bootstrap: the price list was not seeded - ${result.servicesError}. Run seed-services.js on this installation to fill it.`);
    }
    console.log(
      `bootstrap complete: org=${result.organization.name} branch=${result.branch.code} owner=${result.owner.email} ` +
        `services=${result.services.added} added, ${result.services.present} already present`,
    );
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    writeReport(reportFile, { ok: false, alreadyExists: err instanceof BootstrapAlreadyExists, refused: message });
    console.error(`bootstrap refused: ${message}`);
    process.exitCode = err instanceof BootstrapAlreadyExists ? 2 : 1;
  }
};

if (require.main === module) {
  // 026 (US6, T063 bugfix): without an explicit close, the audit queue's Redis connection (opened by
  // auditService.record inside runBootstrap) keeps the event loop alive and the process never exits on its own —
  // found running this against a real stack in e2e/global-setup.ts, where `docker compose exec` then waits
  // indefinitely for a command that already finished its work. Every other CLI (communication-tick,
  // storage-copy, verify-restore) already closes its connections the same way.
  void main().finally(async () => {
    await closeAudit();
    await prisma.$disconnect();
    redis.disconnect();
  });
}
