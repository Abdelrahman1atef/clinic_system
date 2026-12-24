import fs from 'fs';
import os from 'os';
import path from 'path';
import { backupFreshness, setBackupFreshnessCacheMs, CLOCK_SKEW_TOLERANCE_SECONDS, STALE_AFTER_SECONDS } from '../../src/shared/backup-heartbeat';

/**
 * T036-02 (079 WP-05): the freshness detail beside readiness. Four cases, and the distinction that matters: a missing file is "not configured",
 * not "stale" - a hosted installation pings a URL and has no file, and calling that stale would cry wolf on every hosted clinic.
 */
let dir: string;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'heartbeat-'));
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

const write = (body: string): string => {
  const p = path.join(dir, 'last-success');
  fs.writeFileSync(p, body);
  return p;
};

const now = new Date('2026-12-18T00:00:00Z');

describe('the local backup heartbeat', () => {
  it('is not-configured when no path is set, which is the hosted profile', () => {
    expect(backupFreshness(now, undefined).state).toBe('not-configured');
    expect(backupFreshness(now, '   ').state).toBe('not-configured');
  });

  // #547: a fresh installation has the path and the directory, and no file until its first backup. That is not a fault, and it must not read as one.
  it('is never-run when the directory is there and no backup has written the file yet', () => {
    expect(backupFreshness(now, path.join(dir, 'missing'))).toEqual({
      state: 'never-run', at: null, age_seconds: null, outcome: null, reason: null, clock_skew: false,
    });
  });

  // The other half: a path that leads nowhere is a wrong setting, and calling it "never run" would hide it for as long as the installation lives.
  it('is unreadable, and says the directory is missing, when the path leads nowhere', () => {
    expect(backupFreshness(now, path.join(dir, 'no-such-directory', 'last-success'))).toMatchObject({ state: 'unreadable', reason: 'directory-missing' });
  });

  it('is unreadable when the file is not the JSON backup.sh writes', () => {
    expect(backupFreshness(now, write('not json')).state).toBe('unreadable');
    expect(backupFreshness(now, write('{"finished_at":"nonsense"}')).state).toBe('unreadable');
  });

  it('names which kind of unreadable it is, in every branch', () => {
    // A directory in the file's place is the one refusal to open that every platform and every account gives.
    expect(backupFreshness(now, dir)).toMatchObject({ state: 'unreadable', reason: 'open-failed:EISDIR' });
    expect(backupFreshness(now, write('not json'))).toMatchObject({ state: 'unreadable', reason: 'not-json' });
    for (const body of ['{"finished_at":"nonsense"}', '{"outcome":"success"}', '{"finished_at":5}', 'null', '[]']) {
      expect(backupFreshness(now, write(body))).toMatchObject({ state: 'unreadable', reason: 'no-finished-at' });
    }
  });

  it('is fresh, with the run it describes', () => {
    const at = new Date(now.getTime() - 600_000).toISOString();
    const freshness = backupFreshness(now, write(JSON.stringify({ outcome: 'success', finished_at: at, reason: '' })));
    expect(freshness).toMatchObject({ state: 'fresh', age_seconds: 600, outcome: 'success', reason: null });
  });

  it('is stale past twice the hourly interval, and still says what the run did', () => {
    const at = new Date(now.getTime() - (STALE_AFTER_SECONDS + 60) * 1000).toISOString();
    const freshness = backupFreshness(now, write(JSON.stringify({ outcome: 'failed', finished_at: at, reason: 'target-full' })));
    expect(freshness.state).toBe('stale');
    expect(freshness.outcome).toBe('failed');
    expect(freshness.reason).toBe('target-full');
  });

  it('is fresh exactly at the threshold, so one boundary is not two', () => {
    const at = new Date(now.getTime() - STALE_AFTER_SECONDS * 1000).toISOString();
    expect(backupFreshness(now, write(JSON.stringify({ outcome: 'success', finished_at: at }))).state).toBe('fresh');
  });

  it('refuses to call a heartbeat dated in the future fresh', () => {
    // The answer this refuses one file over for the RPO: clamping the age to zero would make a wrong clock look like a perfect backup, and this is
    // the endpoint a hosting monitor polls.
    const ahead = new Date(now.getTime() + (CLOCK_SKEW_TOLERANCE_SECONDS + 3600) * 1000).toISOString();
    const freshness = backupFreshness(now, write(JSON.stringify({ outcome: 'success', finished_at: ahead })));
    expect(freshness.state).toBe('unreadable');
    expect(freshness.clock_skew).toBe(true);
    expect(freshness.reason).toBe('clock-skew');
    expect(freshness.age_seconds).toBeNull();
  });

  it('tolerates a timestamp a few seconds ahead, because that is a clock being a clock', () => {
    const soon = new Date(now.getTime() + 30_000).toISOString();
    const freshness = backupFreshness(now, write(JSON.stringify({ outcome: 'success', finished_at: soon })));
    expect(freshness.state).toBe('fresh');
    expect(freshness.clock_skew).toBe(false);
  });

  it('is answered from the short cache when one is set, and not otherwise', () => {
    const path = write(JSON.stringify({ outcome: 'success', finished_at: new Date(now.getTime() - 600_000).toISOString() }));
    setBackupFreshnessCacheMs(3000);
    expect(backupFreshness(now, path).state).toBe('fresh');
    // Rewrite the file as stale inside the window: the cached answer stands, which is what a public probe needs.
    fs.writeFileSync(path, JSON.stringify({ outcome: 'failed', finished_at: new Date(now.getTime() - 10 * 3600 * 1000).toISOString() }));
    expect(backupFreshness(now, path).state).toBe('fresh');
    setBackupFreshnessCacheMs(0);
    expect(backupFreshness(now, path).state).toBe('stale');
  });

  it('keeps two files apart inside the cache window', () => {
    // A cache keyed only by time answers a call about one file with another file's answer, which is the kind of bug that makes a test stop testing.
    const fresh = write(JSON.stringify({ outcome: 'success', finished_at: new Date(now.getTime() - 600_000).toISOString() }));
    const stalePath = path.join(dir, 'other');
    fs.writeFileSync(stalePath, JSON.stringify({ outcome: 'success', finished_at: new Date(now.getTime() - 10 * 3600 * 1000).toISOString() }));
    setBackupFreshnessCacheMs(3000);
    expect(backupFreshness(now, fresh).state).toBe('fresh');
    expect(backupFreshness(now, stalePath).state).toBe('stale');
    setBackupFreshnessCacheMs(0);
  });
});
