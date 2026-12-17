import fs from 'fs';
import os from 'os';
import path from 'path';
import { backupFreshness, STALE_AFTER_SECONDS } from '../../src/shared/backup-heartbeat';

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

  it('is unreadable when the path is set and the file is not there', () => {
    expect(backupFreshness(now, path.join(dir, 'missing')).state).toBe('unreadable');
  });

  it('is unreadable when the file is not the JSON backup.sh writes', () => {
    expect(backupFreshness(now, write('not json')).state).toBe('unreadable');
    expect(backupFreshness(now, write('{"finished_at":"nonsense"}')).state).toBe('unreadable');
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
});
