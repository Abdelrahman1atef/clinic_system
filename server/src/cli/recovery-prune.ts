#!/usr/bin/env node
/**
 * #960: `recovery-prune` - how many backup copies the target keeps, and what it removed to get there.
 *
 * It exists as its own program because the pruning has to happen wherever the scheduler runs, and that is two places: the recovery service on a native
 * installation, and `backup.sh` in the container. Both call the same function (`retainOnTarget`); this is the shell's way in, so "how many copies we
 * keep" has one implementation and not two.
 *
 *   recovery-prune --target D:\clinic-backup
 *   recovery-prune --target /backups --settings /recovery/config.json --json
 *
 * The numbers come from the settings document when there is one, then the environment, then the product's defaults. Exit 0 when the prune ran, 1 when it
 * could not (a target that is not there is not a failure of the policy - it is reported as `no-target` and exits 0, because a clinic with a detached disk
 * still has a schedule to keep).
 */

import fs from 'fs';

import { policyFromSources, retainOnTarget, type RetentionPolicy } from '../recovery/retention';

interface Options {
  target: string | null;
  settings: string | null;
  json: boolean;
}

const parseArgs = (argv: string[]): Options => {
  const options: Options = { target: null, settings: null, json: false };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--target') options.target = argv[++index] ?? null;
    else if (arg === '--settings') options.settings = argv[++index] ?? null;
    else if (arg === '--json') options.json = true;
  }
  return options;
};

/** The retention block of a settings document, or null when it has none - a document that only names the destination is not an instruction to prune. */
export const readRetentionSettings = (file: string | null): Partial<RetentionPolicy> | null => {
  if (!file) return null;
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8')) as { retention?: Partial<RetentionPolicy> };
    return parsed?.retention ?? null;
  } catch {
    // A document that cannot be read leaves the environment and the defaults to answer: refusing to prune because a settings file is unreadable would
    // let a disk fill up over a typo.
    return null;
  }
};

export const run = (options: Options, env: Record<string, string | undefined> = process.env): number => {
  if (!options.target) {
    process.stderr.write('recovery-prune: --target is required\n');
    return 1;
  }
  if (!fs.existsSync(options.target)) {
    process.stdout.write(`${JSON.stringify({ ok: false, reason: 'no-target', target: options.target })}\n`);
    return 0;
  }
  const policy = policyFromSources({ settings: readRetentionSettings(options.settings), env });
  const outcome = retainOnTarget(options.target, policy);
  const line = {
    ok: true,
    target: options.target,
    policy: outcome.plan.policy,
    kept: outcome.plan.counts,
    kept_dates: outcome.plan.keptDates,
    removed: outcome.removed.map((entry) => ({
      path: entry.path,
      taken_at: entry.taken_at,
      removed_at: entry.removed_at,
      reason: entry.reason,
    })),
    failed: outcome.failed,
    size: outcome.plan.size,
  };
  process.stdout.write(`${JSON.stringify(line)}\n`);
  return outcome.failed.length > 0 ? 1 : 0;
};

/* istanbul ignore next -- the entry point, exercised by the Windows lanes and by `backup.sh`, not by a unit test */
if (require.main === module) {
  process.exitCode = run(parseArgs(process.argv.slice(2)));
}
