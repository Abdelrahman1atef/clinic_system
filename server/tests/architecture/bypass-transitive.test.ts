import fs from 'fs';
import path from 'path';
import { isAllowed, relative, sourceFiles, specifiersOf, srcDir } from './bypass-allowlist';

/**
 * Audit C1-09 (MVP §25 P58): `bypass-usage.test.ts` sees only a DIRECT import of the bypass client, so a module outside its allow-list could
 * still reach cross-clinic data through a helper that imports it, or through the other way round the row-level policies: `basePrisma`
 * (the unscoped client, `config/db.ts`) and `withOrganization` (`shared/tenant-tx.ts`, which sets any organisation). Three rules:
 *
 *  1. only `config/db.ts` and `shared/tenant-tx.ts` mention `basePrisma`, `withOrganization` or the `shared/tenant-tx` module in `src/`;
 *  2. the three `config/db.ts` helpers that read through the bypass client (row counts, applied migrations, storage keys in use) are
 *     imported only from the allow-list (the CLIs);
 *  3. a file OUTSIDE the allow-list may import from a file of ANOTHER module that itself imports the bypass client only what
 *     `APPROVED` lists (importer -> imported file: the functions it uses). A new edge, or a new function through an old edge, fails here
 *     and must be reviewed; an entry nobody uses any more fails too, so the list stays true. (A module's own repository is exempt:
 *     its place in the allow-list is the review.)
 */
const CLIENT = /(^|\/)(config\/db-bypass|shared\/bypass)$/;
const BYPASS_READERS_IN_DB = ['tableRowCounts', 'appliedMigrationNames', 'storageKeysInUse'];

const files = sourceFiles(srcDir).map((file) => ({ name: relative(file), text: fs.readFileSync(file, 'utf8') }));
const byName = new Map(files.map((f) => [f.name, f.text]));

const resolveImport = (importer: string, specifier: string): string | undefined => {
  if (!specifier.startsWith('.')) return undefined;
  const target = path.posix.normalize(path.posix.join(path.posix.dirname(importer), specifier));
  return [`${target}.ts`, `${target}/index.ts`].find((candidate) => byName.has(candidate));
};

/** `modules/<m>/...` is module `<m>`; every other file (shared/, middleware/, cli/, root files) is a module of its own. */
const moduleOf = (file: string): string => /^modules\/([^/]+)\//.exec(file)?.[1] ?? file;

const bypassBacked = new Set(
  files.filter((f) => f.name !== 'config/db.ts' && specifiersOf(f.text).some(({ specifier }) => CLIENT.test(specifier))).map((f) => f.name)
);

/** The functions a file takes from an import clause: `{ a, b as c }` -> a, b; `* as x` -> every `x.name` it uses. */
const namesTaken = (clause: string, text: string): string[] => {
  const names = new Set<string>();
  const named = /\{([^}]*)\}/.exec(clause);
  if (named) {
    for (const part of named[1].split(',')) {
      const name = part.trim().replace(/^type\s+/, '').split(/\s+as\s+/)[0].trim();
      if (name) names.add(name);
    }
  }
  const namespace = /\*\s+as\s+(\w+)/.exec(clause);
  if (namespace) for (const use of text.matchAll(new RegExp(`\\b${namespace[1]}\\.(\\w+)`, 'g'))) names.add(use[1]);
  const defaultImport = /^(\w+)\s*(,|$)/.exec(clause);
  if (defaultImport) names.add('default');
  return [...names].sort();
};

const reached = (): Record<string, string[]> => {
  const edges: Record<string, Set<string>> = {};
  for (const { name, text } of files) {
    if (isAllowed(name)) continue;
    for (const { specifier, clause } of specifiersOf(text)) {
      const target = resolveImport(name, specifier);
      if (!target || !bypassBacked.has(target) || moduleOf(target) === moduleOf(name)) continue;
      const key = `${name} -> ${target}`;
      edges[key] ??= new Set();
      for (const taken of namesTaken(clause, text)) edges[key].add(taken);
    }
  }
  return Object.fromEntries(Object.entries(edges).sort(([a], [b]) => a.localeCompare(b)).map(([key, set]) => [key, [...set].sort()]));
};

/**
 * Recorded 2026-11-05 (C1-09) from the code as it stands - the audit's transitive-user review (evidence C1, section d) found none of these
 * steering a bypass query at another clinic's clinical data: every cross-module edge from outside the bypass allow-list into a file that
 * imports the bypass client, with the functions it takes.
 */
const APPROVED: Record<string, string[]> = {
  'internal.router.ts -> modules/platform-lifecycle/platform-lifecycle.hosts.repository.ts': ['findByActiveDomain', 'findByFormerSlug', 'findBySlug'],
  'middleware/auth.middleware.ts -> modules/auth/auth.repository.ts': ['hasIdle', 'revokedBefore', 'touchIdle'],
  'middleware/platform-auth.middleware.ts -> modules/platform-admin/platform-admin.repository.ts': ['findById'],
  'modules/additional-cost/additional-cost.expiry.ts -> modules/platform-lifecycle/platform-lifecycle.hosts.repository.ts': ['additionalCostsDue'],
  'modules/audit/audit.repository.ts -> modules/platform-admin/platform-admin.repository.ts': ['findNamesByIds'],
  'modules/billing/billing.repository.ts -> shared/jobs.ts': ['organizationsForJob'],
  'modules/billing/billing.service.ts -> shared/jobs.ts': ['asOrganization'],
  // The worker enumerates activated tenant IDs before entering each tenant context to process its durable accounting events.
  'modules/accounting/accounting.processor.ts -> shared/jobs.ts': ['organizationsForJob'],
  // Care episodes check exactly one already organisation-scoped assignee's identity activation; no cross-tenant clinical rows are returned.
  'modules/care-episode/care-episode.assignment.ts -> modules/identity/identity.repository.ts': ['hasActiveIdentity'],
  'modules/care-episode/care-episode.service.ts -> modules/identity/identity.repository.ts': ['hasActiveIdentity'],
  // Refund approval rechecks that the requester still has an active clinic identity before executing a financial effect.
  'modules/payment/payment.refund-approval.ts -> modules/identity/identity.repository.ts': ['hasActiveIdentity', 'repository'],
  // Procedure-return approval makes the same identity recheck before executing the episode-scoped financial effect.
  'modules/invoice/invoice.return.ts -> modules/identity/identity.repository.ts': ['hasActiveIdentity'],
  'modules/campaign/campaign.repository.ts -> shared/jobs.ts': ['organizationsForJob'],
  'modules/campaign/campaign.runner.ts -> modules/message/message.queue.ts': ['enqueueQuietly'],
  'modules/campaign/campaign.runner.ts -> shared/jobs.ts': ['asOrganization'],
  'modules/clinic-einvoice/clinic-einvoice.report.ts -> shared/jobs.ts': ['asOrganization', 'organizationsForJob'],
  'modules/communication/communication.repository.ts -> shared/jobs.ts': ['organizationsForJob'],
  'modules/communication/communication.triggers.ts -> modules/message/message.queue.ts': ['enqueueQuietly', 'recoverQueued'],
  'modules/communication/communication.triggers.ts -> shared/jobs.ts': ['asOrganization', 'organizationsForJob'],
  'modules/data-request/data-request.service.ts -> modules/platform-lifecycle/platform-lifecycle.repository.ts': ['dataRequestsDueBetween', 'dataRequestsOverdue'],
  'modules/dev/dev.service.ts -> modules/platform-admin/platform-admin.repository.ts': ['findFirstActiveOwner'],
  'modules/mfa/mfa.repository.ts -> modules/identity/identity.repository.ts': [
    'claimStep',
    'clearFactor',
    'countOtherLiveMemberships',
    'enrol',
    'findById',
    'setRecoveryCodes',
    'swapRecoveryCodes',
  ],
  'modules/mfa/mfa.service.ts -> modules/auth/auth.repository.ts': [
    'clearLoginFailures',
    'lockAccount',
    'lockRemainingSeconds',
    'markRevokedBefore',
    'recordLoginFailure',
    'releaseLoginAttempt',
    'revokeAllRefreshTokens',
  ],
  'modules/tenant-address/tenant-address.service.ts -> modules/platform-lifecycle/platform-lifecycle.hosts.repository.ts': ['slugInUse'],
  'modules/tenant-deletion/tenant-deletion.service.ts -> modules/platform-lifecycle/platform-lifecycle.repository.ts': ['deletionsBetween', 'deletionsDue'],
  'modules/tenant-domain/tenant-domain.service.ts -> modules/platform-lifecycle/platform-lifecycle.hosts.repository.ts': ['domainOwner', 'domainsToCheck'],
  'modules/tenant-export/tenant-export.service.ts -> modules/platform-lifecycle/platform-lifecycle.repository.ts': [
    'archivesToRemove',
    'exportOwner',
    'exportsToExpire',
    'staleExports',
  ],
  'modules/tenant-host/tenant-host.service.ts -> modules/platform-lifecycle/platform-lifecycle.hosts.repository.ts': ['findBySlug'],
  // 079 (#531): the reset an administrator runs at the machine, with the installation's recovery code. Two reaches and both are the point of the
  // feature rather than a shortcut: the password goes through `runSetPassword`, so the rules, the revoked sessions and the clinic's own audit row are
  // the ones the product already has, and the refusal is recorded on the platform trail through the repository that owns that table.
  'recovery/reset-admin-cli.ts -> cli/bootstrap.ts': ['runSetPassword'],
  'recovery/reset-admin-cli.ts -> modules/platform-audit/platform-audit.repository.ts': ['create'],
  'modules/user/user.repository.ts -> modules/identity/identity.repository.ts': ['enrolmentOf'],
  // 079 (#279 part 2): `shared/queue.pg.ts` used to be on this list, because its two count reads went through the bypass client. They run on the queue's own
  // connection now (`getDb().executeSql`) and the import is gone, so the edge is no longer a bypass path and the entry is not just unused - it is false.
  // The rule that an entry nobody uses fails is what removed it.
  'shared/tenant-hosts.ts -> modules/platform-lifecycle/platform-lifecycle.hosts.repository.ts': ['HostOwner', 'addressFacts', 'findByActiveDomain', 'findByFormerSlug', 'findBySlug'],
};

describe('bypass and context-override discipline beyond the direct import (C1-09)', () => {
  it('basePrisma and withOrganization are used by no module: only config/db.ts and shared/tenant-tx.ts mention them', () => {
    const offenders = files
      .filter(({ name, text }) => !['config/db.ts', 'shared/tenant-tx.ts'].includes(name) && (/\b(basePrisma|withOrganization)\b/.test(text) || specifiersOf(text).some(({ specifier }) => /(^|\/)shared\/tenant-tx$/.test(specifier))))
      .map(({ name }) => name);
    expect(offenders).toEqual([]);
  });

  it('the config/db.ts helpers that read through the bypass client are imported only from the allow-list', () => {
    const offenders = files
      .filter(({ name }) => !isAllowed(name))
      .filter(({ name, text }) =>
        specifiersOf(text).some(({ specifier, clause }) => resolveImport(name, specifier) === 'config/db.ts' && BYPASS_READERS_IN_DB.some((helper) => new RegExp(`\\b${helper}\\b`).test(clause)))
      )
      .map(({ name }) => name);
    expect(offenders).toEqual([]);
  });

  it('a file outside the allow-list takes from a bypass-backed file of another module only what is approved', () => {
    const actual = reached();
    if (process.env.C109_PRINT) console.log(JSON.stringify(actual, null, 2));
    expect(actual).toEqual(APPROVED);
  });

  it('every file the approved list names exists and does import the bypass client', () => {
    const missing = Object.keys(APPROVED)
      .map((key) => key.split(' -> ')[1])
      .filter((target) => !bypassBacked.has(target));
    expect(missing).toEqual([]);
  });
});
