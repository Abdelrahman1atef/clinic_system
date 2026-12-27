/**
 * #960: what the backup disk keeps, and what it says it removed.
 *
 * The product pruned by age alone (`rclone delete --min-age 48h hourly/`, `--min-age 35d daily/`), which is a rule about time and not about the thing
 * the clinic is short of: a disk. Two facts from the measurement of 2026-12-27 decide the shape tested here - a small clinic's dump is about 90% schema
 * that never changes, so the count can be generous; and documents are stored once in a shared mirror and are not multiplied by the copy count, so the
 * copies are what the disk is actually spent on.
 *
 * Every case below is a rule the operator was given, not an implementation detail: 24 hourly, 30 daily, oldest first, never below three copies, and a
 * cap at 20% of the volume with the reason for each removal written down.
 */

import fs from 'fs';
import os from 'os';
import path from 'path';

import {
  DEFAULT_RETENTION,
  applyRetention,
  effectiveRetention,
  listCopiesOnTarget,
  planRetention,
  policyFromSources,
  removeCopyOnTarget,
  retainOnTarget,
  type ArtifactCopy,
} from '../../src/recovery/retention';
import { buildProductStatus } from '../../src/recovery/statusfile';
import { emptyState } from '../../src/recovery/state';

const GB = 1_000_000_000;

/** A copy as the target lists it: one file, its stamp, and its size. */
const copy = (kind: ArtifactCopy['kind'], stamp: string, bytes = 2_000_000): ArtifactCopy => ({
  path: `${kind}/${stamp}.dump.age`,
  kind,
  taken_at: `${stamp.slice(0, 4)}-${stamp.slice(4, 6)}-${stamp.slice(6, 8)}T${stamp.slice(9, 11)}:${stamp.slice(11, 13)}:${stamp.slice(13, 15)}.000Z`,
  bytes,
});

/** `n` hourly copies, newest last, one hour apart ending at 2026-12-27T12:00Z. */
const hourlyCopies = (n: number, bytes = 2_000_000): ArtifactCopy[] => {
  const out: ArtifactCopy[] = [];
  const end = Date.UTC(2026, 11, 27, 12, 0, 0);
  for (let i = n - 1; i >= 0; i -= 1) {
    const at = new Date(end - i * 3600_000);
    const stamp = at.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
    out.push(copy('hourly', stamp, bytes));
  }
  return out;
};

const dailyCopies = (n: number, bytes = 2_000_000): ArtifactCopy[] => {
  const out: ArtifactCopy[] = [];
  const end = Date.UTC(2026, 11, 27, 2, 0, 0);
  for (let i = n - 1; i >= 0; i -= 1) {
    const at = new Date(end - i * 86_400_000);
    const stamp = at.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
    out.push(copy('daily', stamp, bytes));
  }
  return out;
};

const NOW = '2026-12-27T12:05:00.000Z';

describe('what the backup disk keeps (#960)', () => {
  it('keeps 24 hourly and 30 daily, and removes the oldest beyond that by count', () => {
    const copies = [...hourlyCopies(30), ...dailyCopies(34)];
    const plan = planRetention(copies, DEFAULT_RETENTION, { volumeBytes: 500 * GB }, NOW);

    expect(plan.keep.filter((entry) => entry.kind === 'hourly')).toHaveLength(24);
    expect(plan.keep.filter((entry) => entry.kind === 'daily')).toHaveLength(30);
    expect(plan.remove).toHaveLength(10);
    expect(plan.remove.every((entry) => entry.reason === 'count')).toBe(true);
    // Oldest first: the ten that go are the six oldest hourly and the four oldest daily, not an arbitrary ten.
    const removedHourly = plan.remove.filter((entry) => entry.kind === 'hourly').map((entry) => entry.taken_at);
    expect(removedHourly).toEqual(hourlyCopies(30).slice(0, 6).map((entry) => entry.taken_at));
    const removedDaily = plan.remove.filter((entry) => entry.kind === 'daily').map((entry) => entry.taken_at);
    expect(removedDaily).toEqual(dailyCopies(34).slice(0, 4).map((entry) => entry.taken_at));
  });

  it('puts a pre-restore copy in the same pool, so it is removed by age and not protected by its name', () => {
    // The pool is the target's own listing: a pre-restore copy is an ordinary `hourly/<stamp>.dump.age` taken by the restore, and a copy a failed restore
    // left is the same file. Neither gets its own quota - the clinic's decision of 26 December - so the oldest of the pool goes first whatever wrote it.
    const copies = hourlyCopies(26);
    const plan = planRetention(copies, { ...DEFAULT_RETENTION, hourly: 24 }, { volumeBytes: 500 * GB }, NOW);
    expect(plan.remove).toHaveLength(2);
    expect(plan.remove.map((entry) => entry.path)).toEqual([copies[0].path, copies[1].path]);
  });

  it('removes by size when the pool passes the cap, oldest first, and says which removal was which', () => {
    // 40 copies of 200 MB is 8 GB on a 20 GB volume: 40% of it, twice the cap. The cap is about the disk, not about the number, which is why it is
    // checked after the counts and why a removal names its reason.
    const copies = [...hourlyCopies(24, 200_000_000), ...dailyCopies(16, 200_000_000)];
    const plan = planRetention(copies, DEFAULT_RETENTION, { volumeBytes: 20 * GB }, NOW);

    expect(plan.size.overCap).toBe(true);
    expect(plan.size.capBytes).toBe(4 * GB);
    // `capBytes` is null on an installation whose volume cannot be asked, which is why the type is nullable; here it was asked, so it is a number and the
    // assertion says so rather than letting a null pass as "under the cap".
    expect(plan.size.capBytes).not.toBeNull();
    expect(plan.size.usedBytesAfter).toBeLessThanOrEqual(plan.size.capBytes ?? 0);
    expect(plan.remove.every((entry) => entry.reason === 'size')).toBe(true);
    // Oldest first across the whole pool: the daily copies are the oldest, so they go before the hourly ones of the same day.
    expect(plan.remove[0].taken_at < plan.remove[plan.remove.length - 1].taken_at).toBe(true);
  });

  it('never takes the pool below three copies, whatever the cap says', () => {
    const copies = [...hourlyCopies(3, 5 * GB)];
    const plan = planRetention(copies, DEFAULT_RETENTION, { volumeBytes: 20 * GB }, NOW);
    expect(plan.size.overCap).toBe(true);
    expect(plan.remove).toHaveLength(0);
    expect(plan.keep).toHaveLength(3);
    // And it says so rather than looking like a policy that worked.
    expect(plan.size.floorReached).toBe(true);
  });

  it('reports the count, the dates kept and each removal with its reason', () => {
    const plan = planRetention([...hourlyCopies(26), ...dailyCopies(2)], DEFAULT_RETENTION, { volumeBytes: 500 * GB }, NOW);
    expect(plan.counts).toEqual({ hourly: 24, daily: 2, total: 26 });
    expect(plan.keptDates).toHaveLength(26);
    expect(plan.plannedAt).toBe(NOW);
    expect(plan.remove).toEqual([
      expect.objectContaining({ reason: 'count', kind: 'hourly' }),
      expect.objectContaining({ reason: 'count', kind: 'hourly' }),
    ]);
    for (const removal of plan.remove) {
      expect(removal.removed_at).toBe(NOW);
      expect(removal.reason).toBe('count');
    }
  });

  it('takes the numbers from the settings, so two clinics do not need two builds', () => {
    const plan = planRetention(hourlyCopies(10), effectiveRetention({ hourly: 4, daily: 7, minCopies: 2, sizeCapPercent: 35 }), { volumeBytes: 100 * GB }, NOW);
    expect(plan.policy).toEqual({ hourly: 4, daily: 7, minCopies: 2, sizeCapPercent: 35 });
    expect(plan.remove).toHaveLength(6);
    // An installation that has never been given any gets the product's defaults rather than nothing.
    expect(effectiveRetention(null)).toEqual(DEFAULT_RETENTION);
    expect(DEFAULT_RETENTION).toEqual({ hourly: 24, daily: 30, minCopies: 3, sizeCapPercent: 20 });
  });
});

describe('applying it to a disk (#960)', () => {
  it('removes the dump and the two files that belong to it, and leaves the rest', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'retention-'));
    try {
      const stamp = '20261227T120000Z';
      fs.mkdirSync(path.join(root, 'hourly'), { recursive: true });
      fs.mkdirSync(path.join(root, 'daily'), { recursive: true });
      fs.writeFileSync(path.join(root, 'hourly', `${stamp}.dump.age`), 'x'.repeat(1000));
      fs.writeFileSync(path.join(root, 'hourly', `${stamp}.manifest.json.age`), 'm');
      fs.writeFileSync(path.join(root, 'hourly', `${stamp}.index.json`), 'i');
      fs.writeFileSync(path.join(root, 'daily', '20261226T020000Z.dump.age'), 'y'.repeat(1000));

      const listed = listCopiesOnTarget(root);
      expect(listed).toHaveLength(2);
      const hourly = listed.find((entry) => entry.kind === 'hourly');
      expect(hourly?.bytes).toBe(1000);
      expect(hourly?.taken_at).toBe('2026-12-27T12:00:00.000Z');

      expect(removeCopyOnTarget(root, hourly!)).toBe(true);
      expect(fs.existsSync(path.join(root, 'hourly', `${stamp}.dump.age`))).toBe(false);
      // The manifest and the index go with it: a row a restore would offer and then refuse is worse than no row.
      expect(fs.existsSync(path.join(root, 'hourly', `${stamp}.manifest.json.age`))).toBe(false);
      expect(fs.existsSync(path.join(root, 'hourly', `${stamp}.index.json`))).toBe(false);
      // And nothing else is touched.
      expect(fs.existsSync(path.join(root, 'daily', '20261226T020000Z.dump.age'))).toBe(true);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it('records a removal that failed instead of pretending the cap ran', () => {
    const copies = hourlyCopies(3);
    const outcome = applyRetention(
      {
        list: () => copies,
        volumeBytes: () => null,
        remove: (copy) => copy.path !== copies[0].path,
        now: () => new Date('2026-12-27T12:05:00Z'),
      },
      { ...DEFAULT_RETENTION, hourly: 1 },
    );
    expect(outcome.plan.remove).toHaveLength(2);
    expect(outcome.removed).toHaveLength(1);
    expect(outcome.failed).toHaveLength(1);
    expect(outcome.failed[0].path).toBe(copies[0].path);
    expect(outcome.failed[0].error).toContain('still there');
  });

  it('reads the numbers from the settings first, then the .env, then the defaults', () => {
    expect(policyFromSources({})).toEqual(DEFAULT_RETENTION);
    expect(policyFromSources({ env: { RECOVERY_KEEP_HOURLY: '12', RECOVERY_SIZE_CAP_PERCENT: '15' } })).toEqual({
      ...DEFAULT_RETENTION,
      hourly: 12,
      sizeCapPercent: 15,
    });
    // The document wins over the .env: a value chosen on the clinic's own screen is not replaced by a line nobody edits after the install.
    expect(policyFromSources({ settings: { hourly: 8 }, env: { RECOVERY_KEEP_HOURLY: '12' } }).hourly).toBe(8);
    // A number that cannot be read is not an instruction to keep nothing.
    expect(policyFromSources({ env: { RECOVERY_KEEP_HOURLY: 'lots' } }).hourly).toBe(DEFAULT_RETENTION.hourly);
    expect(policyFromSources({ env: { RECOVERY_MIN_COPIES: '0' } }).minCopies).toBe(DEFAULT_RETENTION.minCopies);
  });
});

describe('what the product publishes about it (#960)', () => {
  it('puts the count, the dates kept and each removal with its reason into the status the screen reads', () => {
    // The rule the operator was given: a cap is a statement about how far back the safety net reaches, so it is published before anyone needs it.
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'retention-status-'));
    try {
      fs.mkdirSync(path.join(root, 'hourly'), { recursive: true });
      for (const stamp of ['20261227T080000Z', '20261227T090000Z', '20261227T100000Z', '20261227T110000Z']) {
        fs.writeFileSync(path.join(root, 'hourly', `${stamp}.dump.age`), 'x'.repeat(1000));
      }
      const outcome = retainOnTarget(root, { ...DEFAULT_RETENTION, hourly: 3 }, () => new Date('2026-12-27T12:05:00Z'));
      expect(outcome.removed).toHaveLength(1);
      expect(outcome.removed[0].reason).toBe('count');
      expect(outcome.removed[0].path).toBe('hourly/20261227T080000Z.dump.age');

      const state = { ...emptyState(), retention: {
        at: outcome.plan.plannedAt,
        policy: outcome.plan.policy,
        counts: outcome.plan.counts,
        kept: outcome.plan.keptDates,
        removed: outcome.removed.map((entry) => ({ path: entry.path, kind: entry.kind, taken_at: entry.taken_at, removed_at: entry.removed_at, reason: entry.reason })),
        failed: [],
        size: { volumeBytes: outcome.plan.size.volumeBytes, capBytes: outcome.plan.size.capBytes, usedBytes: outcome.plan.size.usedBytesAfter, overCap: outcome.plan.size.overCap, floorReached: outcome.plan.size.floorReached },
      } };
      const status = buildProductStatus({ state, verdict: 'ok', reasons: [], account: null, now: new Date('2026-12-27T12:05:00Z'), restore: null });

      expect(status.retention?.counts).toEqual({ hourly: 3, daily: 0, total: 3 });
      expect(status.retention?.kept).toEqual(['2026-12-27T11:00:00.000Z', '2026-12-27T10:00:00.000Z', '2026-12-27T09:00:00.000Z']);
      expect(status.retention?.removed).toEqual([
        { path: 'hourly/20261227T080000Z.dump.age', kind: 'hourly', taken_at: '2026-12-27T08:00:00.000Z', removed_at: '2026-12-27T12:05:00.000Z', reason: 'count' },
      ]);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it('is the same code in the shell: backup.sh calls the compiled CLI instead of deleting by age', () => {
    const script = fs.readFileSync(path.join(__dirname, '../../../deploy/backup/backup.sh'), 'utf8');
    expect(script).toContain('recovery-prune.js --target');
    // The age rule is gone: it could not say what it removed, and 48 hours of hourly copies is not what a clinic decided to keep.
    expect(script).not.toContain('rclone delete --min-age 48h');
    expect(script).not.toContain('rclone delete --min-age 35d');
  });
});
