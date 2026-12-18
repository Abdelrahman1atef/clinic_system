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
 *   --owner-email <email>        required
 *   --owner-first-name <name>    optional, default "Owner"
 *   --owner-last-name <name>     optional, default "Account"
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
 */
import readline from 'readline';
import fs from 'fs';
import { isWeakPassword } from '../shared/weak-passwords';
import * as organizationService from '../modules/organization/organization.service';
import * as branchService from '../modules/branch/branch.service';
import * as userRepository from '../modules/user/user.repository';
import * as roleRepository from '../modules/role/role.repository';
import * as auditService from '../modules/audit/audit.service';
import { closeAudit } from '../modules/audit/audit.queue';
import prisma from '../config/db';
import { withBypass } from '../shared/bypass';
import { runAsOrganization } from '../shared/request-context';
import redis from '../config/redis';
import bcrypt from 'bcryptjs';
import { OPERATING_COUNTRY_CODES, operatingCountry } from '../shared/operating-countries';

const HASH_ROUNDS = 10;
const PASSWORD_MIN_LENGTH = 8;

export interface BootstrapArgs {
  orgName: string;
  orgNameAr?: string;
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

/** The core of the command — no process I/O, so it is directly testable. */
export const runBootstrap = async (args: BootstrapArgs, password: string) => {
  assertStrongOwnerPassword(password, args.ownerEmail);

  // 028: the organisation is looked up by name before any organisation is known — the audited bypass client (a CLI).
  const existing = await withBypass('bootstrap', (client) => client.organization.findFirst({ where: { name: args.orgName } }));
  if (existing) {
    const activeOwners = await runAsOrganization(existing.id, () => userRepository.countActiveOwners(existing.id));
    if (activeOwners > 0) {
      throw new BootstrapRefusal(`organisation "${args.orgName}" already has an active Owner`);
    }
  }

  // organizationService.createOrganization also provisions the six system roles, the clinical catalogue and the
  // default message templates/automations (spec §6 rule 1; the same steps provisionAllOrganizations runs at boot).
  const organization =
    existing ??
    (await organizationService.createOrganization({
      name: args.orgName,
      name_ar: args.orgNameAr ?? null,
      timezone: args.timezone,
      currency: args.currency,
      country: args.country,
    }));

  // 028: from here on everything is that organisation's own data, written under its policies.
  return runAsOrganization(organization.id, async () => {
    const branch = await branchService.createBranch({ name: args.branchName, code: 'MAIN', country: args.country }, organization.id);
    const ownerRole = await roleRepository.findBySlug(organization.id, 'owner');
    if (!ownerRole) throw new BootstrapRefusal('the owner role was not provisioned — this should never happen');

    const password_hash = await bcrypt.hash(password, HASH_ROUNDS);
    const owner = await userRepository.create(
      {
        organization_id: organization.id,
        branch_id: branch.id,
        email: args.ownerEmail,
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

    return { organization, branch, owner };
  });
};

// ---- process entry point (argv parsing, password source, exit codes) --------------------------------------------

/** Exported for `tests/cli/bootstrap.test.ts` — exercises the exact refusal the operator sees for a bad `argv`. */
export const parseArgs = (argv: string[]): BootstrapArgs => {
  const value = (name: string): string | undefined => {
    const index = argv.indexOf(`--${name}`);
    return index >= 0 ? argv[index + 1] : undefined;
  };
  const orgName = value('org-name');
  // MVP v1.29 §6 rule 26 (audit AUD-04): sign-in e-mails are stored in lower case.
  const ownerEmail = value('owner-email')?.trim().toLowerCase();
  const country = (value('country') ?? '').trim().toUpperCase();
  if (!orgName) throw new BootstrapRefusal('--org-name is required');
  if (!ownerEmail) throw new BootstrapRefusal('--owner-email is required');
  // #250: a clinic is created here, by CLI, and there is no create endpoint to ask later. So this is the step that has to ask: the country is required, and the
  // currency and time zone come from it rather than from a default that silently picks a market. `--currency` can still override for a clinic that bills in
  // something other than its country's currency - but the value is then one somebody chose.
  if (!country) throw new BootstrapRefusal('--country is required (one of ' + OPERATING_COUNTRY_CODES.join(', ') + ')');
  const countryDefaults = operatingCountry(country);
  if (!countryDefaults) throw new BootstrapRefusal('--country ' + country + ' is not an operating country (one of ' + OPERATING_COUNTRY_CODES.join(', ') + ')');
  return {
    orgName,
    orgNameAr: value('org-name-ar'),
    country,
    timezone: value('timezone') ?? countryDefaults.timezone,
    currency: (value('currency') ?? countryDefaults.currency).toUpperCase(),
    branchName: value('branch-name') ?? 'Main',
    ownerEmail,
    ownerFirstName: value('owner-first-name') ?? 'Owner',
    ownerLastName: value('owner-last-name') ?? 'Account',
    ownerIsProvider: argv.includes('--owner-is-provider'),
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
const main = async () => {
  try {
    const args = parseArgs(process.argv.slice(2));
    const password = await resolvePassword();
    const result = await runBootstrap(args, password);
    console.log(`bootstrap complete: org=${result.organization.name} branch=${result.branch.code} owner=${result.owner.email}`);
  } catch (err) {
    console.error(`bootstrap refused: ${err instanceof Error ? err.message : String(err)}`);
    process.exitCode = 1;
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
