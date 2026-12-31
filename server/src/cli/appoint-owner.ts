/**
 * #920 / #743: appoint an Owner on a clinic that has none.
 *
 * The situation this exists for is the one measured on a clinic's machine on 2026-12-27: the clinic is on the disk and in the database, the setup that
 * ran over it asked for a clinic again, and the account the clinic was installed for was not in the users table. `--has-owner` answered 0, and every
 * shipped path refused:
 *
 *   - the app: `resolveRoles` refuses a role change that adds `owner` when the actor does not already hold it (`user.service.ts:41-48`), which is right -
 *     an admin must not be able to make themselves an Owner;
 *   - `--set-password`: refuses an account that is not already an Owner (`bootstrap.ts` `runSetPassword`);
 *   - the recovery code: the same function, the same refusal (`recovery/reset-admin.ts`);
 *   - `bootstrap` itself: it creates a clinic, and a second run over an existing one fails on the branch code before it reaches a user.
 *
 * So a clinic whose Owner account is gone had no way back in that was not a restore. This is that way back, and it is deliberately narrow:
 *
 *   1. it runs only when the clinic has **no active Owner at all**. One active Owner anywhere makes it refuse, and that refusal is tested by asking the
 *      command to do its worst rather than by testing the happy path;
 *   2. it writes the account through the same repository calls the app's own creation path uses - `userRepository.create` / `setRoles`, under the
 *      organisation's policies - not through a hand-written row;
 *   3. it records what it did in the clinic's own audit trail, naming itself as a setup repair, so the clinic's administrator can find it afterwards;
 *   4. it refuses rather than loops. Every condition that is not met is a refusal with a sentence, never a retry.
 *
 * What it is not: a general password tool, a role editor, or a way to hand ownership to somebody while an Owner exists. Those all have their own paths,
 * and widening this one would undo the guard the app's own service keeps.
 */
import fs from 'fs';
import bcrypt from 'bcryptjs';

import { withBypass } from '../shared/bypass';
import { runAsOrganization } from '../shared/request-context';
import * as userRepository from '../modules/user/user.repository';
import * as identityService from '../modules/identity/identity.service';
import * as roleRepository from '../modules/role/role.repository';
import * as auditService from '../modules/audit/audit.service';
import { closeAudit } from '../modules/audit/audit.queue';
import prisma from '../config/db';
import redis from '../config/redis';
import { HASH_ROUNDS, assertStrongOwnerPassword, BootstrapRefusal } from './bootstrap';

export interface AppointOwnerArgs {
  /** The address the new Owner signs in with. Required: an Owner nobody can name is not an Owner. */
  ownerEmail: string;
  ownerFirstName?: string;
  ownerLastName?: string;
  /** Only for an installation that holds more than one clinic. Absent means the only one. */
  organizationName?: string;
}

export interface AppointOwnerResult {
  organization: { id: string; name: string };
  user: { id: string; email: string };
  /** `created` when there was no account, `promoted` when there was one without the owner role. */
  outcome: 'created' | 'promoted';
}

/**
 * The rule, on its own so it can be tested without a database: a clinic that already has an active Owner has nothing to repair, and this command must be
 * unreachable there. Takes the count rather than reading it, the way `refuseSecondOrganization` does.
 */
export const refuseWhenAnOwnerExists = (activeOwners: number): void => {
  if (activeOwners > 0) {
    throw new BootstrapRefusal(
      'this clinic already has an active Owner, so there is nothing to repair. Appointing a second one is not what this command is for: ' +
        'an Owner adds people from the clinic\'s own Users screen.',
    );
  }
};

export const appointOwnerOnExistingClinic = async (args: AppointOwnerArgs, password: string): Promise<AppointOwnerResult> => {
  const email = args.ownerEmail.trim().toLowerCase();
  if (email === '') throw new BootstrapRefusal('--owner-email is required: an Owner needs an address to sign in with');
  // The same rules the first Owner's password had to pass. A repair that set a weak password would be a way in for anybody who guessed it.
  assertStrongOwnerPassword(password, email);

  // The clinic. Named only when an installation holds more than one; otherwise the only one there is.
  const organization = await withBypass('bootstrap', (client) =>
    args.organizationName
      ? client.organization.findFirst({ where: { name: args.organizationName } })
      : client.organization.findFirst({ orderBy: { created_at: 'asc' } }),
  );
  if (!organization) {
    throw new BootstrapRefusal(
      'this installation holds no clinic, so there is no Owner to appoint. Install the clinic first: this command repairs an installation whose Owner ' +
        'account is gone, it does not create one.',
    );
  }

  // Rule 1. Read through the clinic's own policies, the way the app reads it.
  const activeOwners = await runAsOrganization(organization.id, () => userRepository.countActiveOwners(organization.id));
  refuseWhenAnOwnerExists(activeOwners);

  const ownerRole = await runAsOrganization(organization.id, () => roleRepository.findBySlug(organization.id, 'owner'));
  if (!ownerRole) {
    throw new BootstrapRefusal(
      'the clinic at ' + organization.name + ' has no owner role provisioned, which means its roles were never created. That is a different fault from a ' +
        'missing Owner account, and this command cannot repair it.',
    );
  }

  // The account: promoted when the address already has a row here (an account that lost the role, or was left inactive), created when it has none.
  const existing = await runAsOrganization(organization.id, () => userRepository.findByEmail(organization.id, email));
  let userId: string;
  let outcome: 'created' | 'promoted';
  // `users.branch_id` is NOT NULL (`schema.prisma`), so an account cannot be written without one. A clinic with no branch at all is a different fault
  // from a missing Owner - it means the organisation was created without the branch `bootstrap` always makes - and inventing an id here would put a
  // user in a branch that does not exist. So the path narrows: refuse, with the reason, rather than default it to something plausible.
  const branch = await withBypass('bootstrap', (client) =>
    client.branch.findFirst({ where: { organization_id: organization.id }, orderBy: { created_at: 'asc' } }),
  );
  if (!branch) {
    throw new BootstrapRefusal(
      'the clinic at ' + organization.name + ' has no branch, and an account has to belong to one. That is a different fault from a missing Owner ' +
        'account, and this command cannot repair it.',
    );
  }
  let branchId = branch.id;

  if (existing) {
    const current = await runAsOrganization(organization.id, () => userRepository.findById(existing.id, organization.id));
    if (!current) throw new BootstrapRefusal('the account ' + email + ' could not be read back from ' + organization.name);
    const roleIds = [...new Set([...current.roles.map((role) => role.id), ownerRole.id])];
    await runAsOrganization(organization.id, () => userRepository.setRoles(existing.id, roleIds));
    // An account that was deactivated is not an account anybody can sign in with, and `countActiveOwners` would still answer 0 after the role landed.
    if (current.status !== 'active') {
      await runAsOrganization(organization.id, () => userRepository.update(existing.id, { status: 'active' }));
    }
    userId = existing.id;
    branchId = current.branch_id ?? branch.id;
    outcome = 'promoted';
  } else {
    const password_hash = await bcrypt.hash(password, HASH_ROUNDS);
    // 064: a person created here signs in with a name as well as the address, derived from it (and numbered if it is taken).
    const username = await identityService.freeSignInName(email);
    const created = await runAsOrganization(organization.id, () =>
      userRepository.create(
        {
          organization_id: organization.id,
          branch_id: branch.id,
          email,
          username,
          // Both columns are NOT NULL with no default, and the product's own bootstrap passes an empty string when nobody typed a name
          // (`bootstrap.ts`, `ownerFirstName: string`). An appointment follows the same convention rather than inventing a null.
          first_name: args.ownerFirstName ?? '',
          last_name: args.ownerLastName ?? '',
          password_hash,
        },
        [ownerRole.id],
      ),
    );
    userId = created.id;
    outcome = 'created';
  }

  // Rule 3: the clinic's own trail, naming this for what it is. A repair that leaves no record is a repair the clinic's administrator cannot find when
  // they ask who gave that account its rights.
  await runAsOrganization(organization.id, () =>
    auditService.record({
      organization_id: organization.id,
      branch_id: branchId,
      user_id: null,
      action: outcome === 'created' ? 'create' : 'update',
      entity_type: 'user',
      entity_id: userId,
      description: 'setup repair: an Owner appointed on a clinic that had no active Owner',
      // A system actor: nobody signed in to do this, the machine's setup did. The entry still says who it was for and what it did.
      system_actor: true,
      changes: { email: { before: null, after: email }, outcome: { before: null, after: outcome } },
      ip_address: null,
      user_agent: null,
    }),
  );

  return { organization: { id: organization.id, name: organization.name }, user: { id: userId, email }, outcome };
};

/** What the CLI prints. Kept out of the function above so a test never reads prose. */
export const describeAppointOwner = (result: AppointOwnerResult): string =>
  `owner appointed: ${result.user.email} on "${result.organization.name}" (${result.outcome})`;

// ---- the command ---------------------------------------------------------------------------------------------------
//
// `node dist/cli/appoint-owner.js --owner-email <address> [--owner-first-name <name>] [--owner-last-name <name>] [--organization-name <name>]`
//
// The password comes from `OWNER_PASSWORD_FILE`, the same way `bootstrap` takes it: a path, never an argument, so it is not in a shell history or in a
// process listing on a machine somebody else administers. Nothing here prompts: the setup supplies the file.

const flag = (name: string): string | undefined => {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : undefined;
};

const main = async (): Promise<void> => {
  const passwordFile = process.env.OWNER_PASSWORD_FILE ?? '';
  if (passwordFile === '' || !fs.existsSync(passwordFile)) {
    throw new BootstrapRefusal('OWNER_PASSWORD_FILE is not set, or names a file that is not there: the password is never taken from the command line');
  }
  const password = fs.readFileSync(passwordFile, 'utf8').trim();
  const args: AppointOwnerArgs = {
    ownerEmail: flag('--owner-email') ?? '',
    ownerFirstName: flag('--owner-first-name'),
    ownerLastName: flag('--owner-last-name'),
    organizationName: flag('--organization-name'),
  };
  const result = await appointOwnerOnExistingClinic(args, password);
  console.log(describeAppointOwner(result));
};

if (require.main === module) {
  void main()
    .catch((err: unknown) => {
      const message = err instanceof Error ? err.message : String(err);
      console.error('appoint-owner refused: ' + message);
      process.exitCode = 1;
    })
    .finally(async () => {
      // The audit queue holds a Redis connection, the same reason `bootstrap` closes its own: without this the process never exits and whatever called
      // it waits for a command that already finished.
      await closeAudit();
      await prisma.$disconnect();
      redis.disconnect();
    });
}
