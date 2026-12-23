/**
 * Owner report 2026-12-23 (#527): the bilingual dental catalogue ships in the repository (`dental-catalogue.seed.ts`,
 * 98 entries, 15 categories) and no installation path applied it to a clinic that already exists. `bootstrap` now seeds a
 * new installation; this is the supported way to fill one that was installed before that change, without a reinstall.
 *
 *   node dist/cli/seed-services.js [--org-id <uuid>] [--org-name <name>] [--branch-id <uuid>]
 *
 * It runs the same insert-only seeder provisioning and `bootstrap` use, as each organisation (row-level security), so a
 * second run adds nothing and a price, a status or a name the clinic set is never overwritten. It prints what it added,
 * what was already there, and the entries it found under a name the clinic chose: "nothing was added" and "nothing was
 * there" are different answers, and an operator has to be able to tell them apart.
 *
 * No `assertNotProduction` guard: like `bootstrap`, this is meant to run on a clinic's own installation.
 */
import prisma from '../config/db';
import redis from '../config/redis';
import { withBypass } from '../shared/bypass';
import * as serviceService from '../modules/service/service.service';

export interface SeedServicesArgs {
  orgId?: string;
  orgName?: string;
  branchId?: string;
}

export class SeedServicesRefusal extends Error {}

/**
 * `--flag value` and `--flag=value`, and an unknown flag is refused rather than ignored: a typo that silently seeds every
 * clinic on the machine is the failure this avoids (`bootstrap` learned the same lesson with `--set-password`).
 */
export const parseSeedArgs = (argv: string[]): SeedServicesArgs => {
  const out: SeedServicesArgs = {};
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const at = arg.startsWith('--') ? arg.indexOf('=') : -1;
    const flag = at === -1 ? arg : arg.slice(0, at);
    const inline = at === -1 ? undefined : arg.slice(at + 1);
    const value = (): string => {
      if (inline !== undefined) {
        if (inline === '') throw new SeedServicesRefusal(`${flag} needs a value after it`);
        return inline;
      }
      const next = argv[i + 1];
      if (next === undefined || next.startsWith('--')) throw new SeedServicesRefusal(`${flag} needs a value after it`);
      i += 1;
      return next;
    };
    if (flag === '--org-id') out.orgId = value();
    else if (flag === '--org-name') out.orgName = value();
    else if (flag === '--branch-id') out.branchId = value();
    else throw new SeedServicesRefusal(`unknown argument ${arg} - this command takes --org-id, --org-name and --branch-id`);
  }
  return out;
};

interface OrganizationRow {
  id: string;
  name: string;
  type: string;
  currency: string;
}

export interface BranchReport {
  branch: string;
  added: number;
  present: number;
  renamed: { seed: string; kept: string; code: string | null }[];
}

/** The report an operator reads, kept apart from the printing so a test can assert on it without capturing stdout. */
export const seedOrganizationServices = async (
  organization: OrganizationRow,
  branches: { id: string; name: string }[],
): Promise<BranchReport[]> => {
  const reports: BranchReport[] = [];
  for (const branch of branches) {
    const summary = await serviceService.seedBranchServicesReport(branch.id, organization.id);
    reports.push({ branch: branch.name, ...summary });
  }
  return reports;
};

const print = (organization: OrganizationRow, reports: BranchReport[]): void => {
  console.log(`${organization.name} (${organization.type}, ${organization.currency})`);
  for (const report of reports) {
    console.log(`  ${report.branch}: ${report.added} added, ${report.present} already present`);
    for (const renamed of report.renamed) {
      console.log(`    kept under another name: ${renamed.seed} -> "${renamed.kept}"${renamed.code ? ` (${renamed.code})` : ''}`);
    }
  }
  if (organization.type !== 'dental_clinic') {
    console.log('  note: the dental catalogue applies to a dental clinic; this clinic received the 23 default services only');
  }
  if (organization.currency.toUpperCase() !== 'SAR') {
    console.log('  note: catalogue prices are set in SAR; in this currency they stay at 0 and the entries inactive until the clinic sets them');
  }
};

const main = async () => {
  const args = parseSeedArgs(process.argv.slice(2));
  const organizations = await withBypass('seed-services', (client) =>
    client.organization.findMany({
      where: { ...(args.orgId ? { id: args.orgId } : {}), ...(args.orgName ? { name: args.orgName } : {}) },
      orderBy: { created_at: 'asc' },
      select: { id: true, name: true, type: true, currency: true },
    }),
  );
  if (organizations.length === 0) {
    throw new SeedServicesRefusal(
      args.orgId || args.orgName
        ? `no clinic on this installation matches ${args.orgId ?? args.orgName}`
        : 'this installation holds no clinic yet - run bootstrap first',
    );
  }

  let added = 0;
  let present = 0;
  let branches = 0;
  let kept = 0;
  for (const organization of organizations) {
    const rows = await withBypass('seed-services', (client) =>
      client.branch.findMany({
        where: { organization_id: organization.id, ...(args.branchId ? { id: args.branchId } : {}) },
        orderBy: { created_at: 'asc' },
        select: { id: true, name: true },
      }),
    );
    if (rows.length === 0) {
      throw new SeedServicesRefusal(
        args.branchId
          ? `clinic ${organization.name} has no branch ${args.branchId}`
          : `clinic ${organization.name} has no branch - a price list belongs to a branch, so there is nothing to seed`,
      );
    }
    const reports = await seedOrganizationServices(organization, rows);
    print(organization, reports);
    for (const report of reports) {
      added += report.added;
      present += report.present;
      kept += report.renamed.length;
      branches += 1;
    }
  }

  console.log(
    `Seeded ${organizations.length} clinic(s), ${branches} branch(es): ${added} added, ${present} already present, ` +
      `${kept} kept under a name the clinic chose.`,
  );
};

if (require.main === module) {
  void main()
    .catch((err: unknown) => {
      const message = err instanceof Error ? err.message : String(err);
      console.error(`seed-services refused: ${message}`);
      process.exitCode = 1;
    })
    .finally(async () => {
      await prisma.$disconnect();
      redis.disconnect();
    });
}
