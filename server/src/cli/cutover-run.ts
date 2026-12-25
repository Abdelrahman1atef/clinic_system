/**
 * 079 WP-15 T122-05 (G70 FR-061, INV-09): the caller the cutover services were missing, and the one the rollback drill drives.
 *
 * It parses arguments, calls the service and sets the exit code - nothing else. Everything that decides anything lives in `runStockCutover`, so this file
 * cannot become a second path to the ledger: if it could do something the service cannot, the service would stop being the authority.
 *
 *   node dist/cli/cutover-run.js --organization <uuid> --actor <uuid> [--map|--map-only --fingerprint <64 hex>] [--instant <iso>] [--json]
 *
 * `--map` takes the T122-01 mapping run first, which is what a clinic that has never been mapped needs; the fingerprint is required with it because the
 * mapping is evidence taken against a recovery point, and evidence with no recovery point is not evidence.
 *
 * Exit codes: 0 the cutover completed, 1 it was refused (the blockers are printed), 2 it could not be attempted at all.
 */
import dotenv from 'dotenv';

dotenv.config();

import prisma, { withRequestOrganization } from '../config/db';
import { runAsOrganization } from '../shared/request-context';
import { generateStockMapping } from '../modules/accounting/stock-cutover-mapping.service';
import { runStockCutover, type CutoverRun } from '../modules/accounting/stock-cutover-runner.service';

export interface CutoverRunOptions {
  organizationId: string;
  actorId: string;
  /** Take a mapping run before the cutover. */
  map: boolean;
  /** Take the mapping run and stop: the evidence, without the cutover. The drill takes its recovery point between the two. */
  mapOnly: boolean;
  /** The recovery point the mapping run is taken against. Required with `map`. */
  fingerprint?: string;
  /** The instant the cutover is asked for; defaults to now. */
  instant: Date;
}

export const runCutoverForOrganization = async (options: CutoverRunOptions): Promise<CutoverRun | null> =>
  runAsOrganization(options.organizationId, () =>
    withRequestOrganization(options.organizationId, async (tx) => {
      if (options.map) {
        if (!options.fingerprint) throw new Error('--map needs --fingerprint: a mapping run is evidence against a recovery point');
        await generateStockMapping(tx, {
          organizationId: options.organizationId,
          actorId: options.actorId,
          manifestFingerprint: options.fingerprint,
        });
      }
      if (options.mapOnly) {
        // The mapping run and nothing else: the drill takes its recovery point after this, so the evidence it re-runs from on the restored copy is the
        // evidence that was in the backup.
        return null;
      }
      return runStockCutover(tx, { organizationId: options.organizationId, actorId: options.actorId, instant: options.instant });
    }));

const usage = 'usage: cutover-run --organization <uuid> --actor <uuid> [--map --fingerprint <64 hex>] [--instant <iso>] [--json]';

export const parseArgs = (argv: readonly string[]): CutoverRunOptions => {
  const value = (flag: string) => {
    const index = argv.indexOf(flag);
    return index === -1 ? undefined : argv[index + 1];
  };
  const organizationId = value('--organization');
  const actorId = value('--actor');
  if (!organizationId || !actorId) throw new Error(usage);
  const instant = value('--instant');
  const parsed = instant ? new Date(instant) : new Date();
  if (!Number.isFinite(parsed.getTime())) throw new Error(`--instant is not a date: ${instant}`);
  const mapOnly = argv.includes('--map-only');
  return { organizationId, actorId, map: argv.includes('--map') || mapOnly, mapOnly, fingerprint: value('--fingerprint'), instant: parsed };
};

/** What the drill compares between the run before the restore and the run after it: the numbers, never the row ids, which a restore re-creates. */
export const comparisonOf = (run: CutoverRun) => run.comparison === null ? null : {
  branches: run.comparison.branches.map((branch) => ({
    branchId: branch.branchId, beforeValueMinor: branch.beforeValueMinor, afterValueMinor: branch.afterValueMinor, agree: branch.agree,
  })),
  beforeTotalMinor: run.comparison.beforeTotalMinor,
  afterTotalMinor: run.comparison.afterTotalMinor,
  agree: run.comparison.agree,
};

const main = async (): Promise<number> => {
  let options: CutoverRunOptions;
  try {
    options = parseArgs(process.argv.slice(2));
  } catch (error) {
    console.error((error as Error).message);
    return 2;
  }
  const json = process.argv.includes('--json');
  try {
    const run = await runCutoverForOrganization(options);
    if (run === null) {
      console.log(json ? JSON.stringify({ mapping: 'taken' }) : 'mapping run taken; no cutover was asked for');
      return 0;
    }
    if (json) {
      console.log(JSON.stringify({ executionId: run.executionId, status: run.status, attempts: run.attempts, mappingRunId: run.mappingRunId,
        carried: run.carried, blockers: run.blockers, comparison: comparisonOf(run) }, null, 2));
    } else {
      console.log(`cutover ${run.status} (execution ${run.executionId}, attempt ${run.attempts}, ${run.carried.length} branch(es) carried)`);
      for (const blocker of run.blockers) console.log(`  refused: ${blocker.reason} - ${blocker.detail}`);
      if (run.comparison) {
        console.log(`  before ${run.comparison.beforeTotalMinor} / after ${run.comparison.afterTotalMinor} (agree: ${run.comparison.agree}, posted: ${run.comparison.posted})`);
      }
    }
    return run.status === 'completed' ? 0 : 1;
  } catch (error) {
    console.error(`cutover could not be attempted: ${(error as Error).message}`);
    return 2;
  }
};

if (require.main === module) {
  main()
    .then(async (code) => { await prisma.$disconnect(); process.exit(code); })
    .catch(async (error) => { console.error(error); await prisma.$disconnect(); process.exit(2); });
}
