/**
 * #960: what the backup disk keeps, and what it says it removed.
 *
 * The product pruned by age alone - `rclone delete --min-age 48h hourly/` and `--min-age 35d daily/` in `backup.sh` - which is a rule about time when the
 * thing a clinic is short of is a disk. Two measurements of 2026-12-27 decide the shape here, and they are the reason this file exists rather than a
 * different number in the shell:
 *
 *   - about 90% of a small clinic's dump is schema that never changes (1.78 MiB of the 1.87 MiB a fresh clinic starts at), so the count can be generous
 *     without costing much: 24 hourly and 30 daily copies of a small clinic is 150 MB, and of a busy one a few GB;
 *   - documents are stored once, in a shared mirror (`files/<path>.age`), and are not multiplied by the number of copies kept. The copies are what the
 *     disk is actually spent on, which is why the cap is about the volume and not about the count.
 *
 * The rules, in the order they apply, and each one is something an operator was told:
 *
 *   1. 24 hourly and 30 daily dumps are kept. Beyond that the oldest of that kind goes first, and the reason is `count`.
 *   2. Pre-restore copies and the copies a failed restore leaves are in the same pool - they are ordinary `hourly/<stamp>.dump.age` files written by the
 *      same script - so they are removed by the same rule and are not protected by their name.
 *   3. When the pool passes 20% of the volume it lives on, the oldest goes first until it is under, and the reason is `size`.
 *   4. Never below three copies, whatever the cap says. A cap is a statement about how far back the safety net reaches, and an operator has to be able
 *      to see that it stopped at the floor rather than believe the policy ran.
 *
 * The numbers are settings, not constants: a clinic with a 20 GB disk and one with 2 TB should not need a different build.
 */

import fs from 'fs';
import path from 'path';

/** One dump on the target, as the target lists it. `path` is relative to the target root, in the form `<kind>/<stamp>.dump.age`. */
export interface ArtifactCopy {
  path: string;
  kind: 'hourly' | 'daily';
  /** The stamp in the file's name, as an ISO instant. */
  taken_at: string;
  bytes: number;
}

export interface RetentionPolicy {
  hourly: number;
  daily: number;
  minCopies: number;
  /** The share of the volume, as a percentage, that the pool may occupy. */
  sizeCapPercent: number;
}

/**
 * The product's defaults, and the answer for an installation that has never been given any. 24 hourly is a day of hourly recovery points, 30 daily is a
 * month of days; three copies is the floor because a single bad dump with two copies left is still a clinic with a way back.
 */
export const DEFAULT_RETENTION: RetentionPolicy = { hourly: 24, daily: 30, minCopies: 3, sizeCapPercent: 20 };

export type RetentionReason = 'count' | 'size';

export interface PlannedRemoval extends ArtifactCopy {
  reason: RetentionReason;
  removed_at: string;
}

export interface RetentionPlan {
  policy: RetentionPolicy;
  /** Newest first, as the pool is listed. */
  keep: ArtifactCopy[];
  remove: PlannedRemoval[];
  counts: { hourly: number; daily: number; total: number };
  /** The dates kept, newest first: what an operator reads to know how far back the net reaches. */
  keptDates: string[];
  size: {
    volumeBytes: number | null;
    capBytes: number | null;
    usedBytesBefore: number;
    usedBytesAfter: number;
    overCap: boolean;
    /** True when the cap wanted more removed than the floor allowed: the disk is still over it, and the record says so. */
    floorReached: boolean;
  };
  plannedAt: string;
}

const byNewest = (a: ArtifactCopy, b: ArtifactCopy): number => b.taken_at.localeCompare(a.taken_at);

/**
 * The policy an installation is running, from whatever its settings document carries.
 *
 * A partial document - a clinic that set the counts and never touched the cap - keeps the defaults for the fields it did not name, rather than zeroing
 * them: a missing number is not an instruction to keep nothing.
 */
export const effectiveRetention = (settings: Partial<RetentionPolicy> | null | undefined): RetentionPolicy => {
  const merged = { ...DEFAULT_RETENTION };
  if (!settings) return merged;
  for (const key of Object.keys(DEFAULT_RETENTION) as Array<keyof RetentionPolicy>) {
    const value = settings[key];
    if (typeof value === 'number' && Number.isFinite(value) && value >= 0) merged[key] = Math.floor(value);
  }
  // The floor is a floor: a document that says `minCopies: 0` is a document that would let the cap empty the disk, and no clinic asked for that.
  if (merged.minCopies < 1) merged.minCopies = DEFAULT_RETENTION.minCopies;
  return merged;
};

/**
 * What to keep and what to remove, decided and not yet done.
 *
 * Pure: the caller lists the copies and hands in the volume's size, and this answers a plan. That is what makes the rules testable without a disk, and it
 * is why `applyRetention` is a separate step that can be refused by the filesystem without changing what was decided.
 */
export const planRetention = (
  copies: ArtifactCopy[],
  policy: RetentionPolicy,
  size: { volumeBytes: number | null },
  now: string,
): RetentionPlan => {
  const pool = [...copies].sort(byNewest);
  const keep: ArtifactCopy[] = [];
  const remove: PlannedRemoval[] = [];

  // 1 and 2 - the counts, per kind, oldest first beyond the number the clinic keeps.
  for (const kind of ['hourly', 'daily'] as const) {
    const ofKind = pool.filter((entry) => entry.kind === kind);
    const limit = kind === 'hourly' ? policy.hourly : policy.daily;
    ofKind.forEach((entry, index) => {
      if (index < limit) keep.push(entry);
      else remove.push({ ...entry, reason: 'count', removed_at: now });
    });
  }
  keep.sort(byNewest);

  // 3 and 4 - the cap, oldest first, and never below the floor.
  const usedBytesBefore = keep.reduce((sum, entry) => sum + entry.bytes, 0);
  const capBytes = size.volumeBytes === null ? null : Math.floor((size.volumeBytes * policy.sizeCapPercent) / 100);
  let used = usedBytesBefore;
  let floorReached = false;
  if (capBytes !== null && used > capBytes) {
    const oldestFirst = [...keep].sort((a, b) => a.taken_at.localeCompare(b.taken_at));
    for (const entry of oldestFirst) {
      if (used <= capBytes) break;
      if (keep.length <= policy.minCopies) {
        floorReached = true;
        break;
      }
      keep.splice(keep.indexOf(entry), 1);
      remove.push({ ...entry, reason: 'size', removed_at: now });
      used -= entry.bytes;
    }
  }
  keep.sort(byNewest);
  remove.sort((a, b) => a.taken_at.localeCompare(b.taken_at));

  return {
    policy,
    keep,
    remove,
    counts: {
      hourly: keep.filter((entry) => entry.kind === 'hourly').length,
      daily: keep.filter((entry) => entry.kind === 'daily').length,
      total: keep.length,
    },
    keptDates: keep.map((entry) => entry.taken_at),
    size: {
      volumeBytes: size.volumeBytes,
      capBytes,
      usedBytesBefore,
      usedBytesAfter: used,
      overCap: capBytes !== null && usedBytesBefore > capBytes,
      floorReached,
    },
    plannedAt: now,
  };
};

/**
 * The policy an installation is running, from the two places a clinic can set it: the settings document the product writes (native), then the `.env` the
 * installer writes (both profiles), then the defaults. Later sources never override an earlier one, so a value chosen on the clinic's own screen is not
 * quietly replaced by a line in a file nobody edits after the install.
 */
export const policyFromSources = (input: {
  settings?: Partial<RetentionPolicy> | null;
  env?: Record<string, string | undefined>;
}): RetentionPolicy => {
  const fromEnv: Partial<RetentionPolicy> = {};
  const read = (key: string, field: keyof RetentionPolicy): void => {
    const raw = input.env?.[key];
    if (raw === undefined || raw.trim() === '') return;
    const value = Number.parseInt(raw.trim(), 10);
    if (Number.isFinite(value)) fromEnv[field] = value;
  };
  read('RECOVERY_KEEP_HOURLY', 'hourly');
  read('RECOVERY_KEEP_DAILY', 'daily');
  read('RECOVERY_MIN_COPIES', 'minCopies');
  read('RECOVERY_SIZE_CAP_PERCENT', 'sizeCapPercent');
  return effectiveRetention({ ...fromEnv, ...(input.settings ?? {}) });
};

/** The files that belong to a dump: its manifest and its index, written beside it by the same run. */
export const siblingsOf = (relativePath: string): string[] => {
  const stem = relativePath.replace(/\.dump\.age$/, '');
  return [`${stem}.manifest.json.age`, `${stem}.index.json`];
};

const STAMP_IN_NAME = /^(\d{8}T\d{6}Z)\.dump\.age$/;

const stampToIso = (stamp: string): string =>
  `${stamp.slice(0, 4)}-${stamp.slice(4, 6)}-${stamp.slice(6, 8)}T${stamp.slice(9, 11)}:${stamp.slice(11, 13)}:${stamp.slice(13, 15)}.000Z`;

/** The copies a target holds, with their sizes. An unreadable target is an empty pool, not an exception: a clinic with a detached disk still ticks. */
export const listCopiesOnTarget = (targetRoot: string): ArtifactCopy[] => {
  const copies: ArtifactCopy[] = [];
  for (const kind of ['hourly', 'daily'] as const) {
    const directory = path.join(targetRoot, kind);
    let names: string[];
    try {
      names = fs.readdirSync(directory);
    } catch {
      continue;
    }
    for (const name of names) {
      const match = STAMP_IN_NAME.exec(name);
      if (!match) continue;
      try {
        const bytes = fs.statSync(path.join(directory, name)).size;
        copies.push({ path: `${kind}/${name}`, kind, taken_at: stampToIso(match[1]), bytes });
      } catch {
        // A file that cannot be stat'd is not a copy this can keep or remove; leaving it alone is the only honest answer.
        continue;
      }
    }
  }
  return copies.sort((a, b) => b.taken_at.localeCompare(a.taken_at));
};

/** How big the volume under the target is, or null when it cannot be asked - and then the cap is not applied rather than applied to a guess. */
export const volumeBytesOf = (targetRoot: string): number | null => {
  try {
    const stats = fs.statfsSync(targetRoot);
    const total = Number(stats.bsize) * Number(stats.blocks);
    return Number.isFinite(total) && total > 0 ? total : null;
  } catch {
    return null;
  }
};

/**
 * Remove one dump and the files that belong to it, and answer whether it is gone. The manifest and the index go with it: a manifest for a dump that is
 * not there is a row a restore would offer and then refuse.
 */
export const removeCopyOnTarget = (targetRoot: string, copy: ArtifactCopy): boolean => {
  for (const relative of [copy.path, ...siblingsOf(copy.path)]) {
    try {
      fs.rmSync(path.join(targetRoot, relative), { force: true });
    } catch {
      return false;
    }
  }
  return !fs.existsSync(path.join(targetRoot, copy.path));
};

/**
 * The whole thing against a real target: list, decide, remove, and answer what happened.
 *
 * The same function serves the native service and the container's `backup.sh`, which calls it through the compiled CLI - one implementation, two callers,
 * because two implementations of "how many copies we keep" is how a clinic ends up with two answers.
 */
export const retainOnTarget = (
  targetRoot: string,
  policy: RetentionPolicy,
  now: () => Date = () => new Date(),
): RetentionOutcome =>
  applyRetention(
    {
      list: () => listCopiesOnTarget(targetRoot),
      volumeBytes: () => volumeBytesOf(targetRoot),
      remove: (copy) => removeCopyOnTarget(targetRoot, copy),
      now,
    },
    policy,
  );

/** What the target holds, and how big the disk under it is. Both are injected so a test needs neither a disk nor a volume. */
export interface RetentionDeps {
  list: () => ArtifactCopy[];
  volumeBytes: () => number | null;
  /** Remove one dump and the files that belong to it. Answers whether it went; a removal that fails is recorded as a failure, not as a removal. */
  remove: (copy: ArtifactCopy) => boolean;
  now: () => Date;
}

export interface RetentionOutcome {
  plan: RetentionPlan;
  /** The removals that actually happened. The plan is what was decided; this is what the disk did, and the status reports this one. */
  removed: PlannedRemoval[];
  failed: Array<PlannedRemoval & { error: string }>;
}

/**
 * Decide, then remove. A removal that fails does not stop the others and does not disappear: the status names it as failed, because a cap that silently
 * did not run is a clinic believing it has room it does not have.
 */
export const applyRetention = (deps: RetentionDeps, policy: RetentionPolicy): RetentionOutcome => {
  const now = deps.now().toISOString();
  const plan = planRetention(deps.list(), policy, { volumeBytes: deps.volumeBytes() }, now);
  const removed: PlannedRemoval[] = [];
  const failed: Array<PlannedRemoval & { error: string }> = [];
  for (const entry of plan.remove) {
    try {
      if (deps.remove(entry)) removed.push(entry);
      else failed.push({ ...entry, error: 'the file was still there after the removal' });
    } catch (error) {
      failed.push({ ...entry, error: (error as Error).message });
    }
  }
  return { plan, removed, failed };
};
