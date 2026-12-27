/**
 * 079 (WP-06): the recovery service's state, and the heartbeat it writes for `/health/ready`.
 *
 * Two properties are what this file is for. The state is written temp-then-rename, because a machine that loses power mid-write must come back with the
 * previous state rather than half a JSON document; and the heartbeat this service writes must be the file `shared/backup-heartbeat.ts` already reads,
 * so the assertion is a round trip through that reader rather than a string comparison against a shape somebody remembered.
 */

import fs from 'fs';
import os from 'os';
import path from 'path';

import { heartbeatFrom, writeHeartbeat } from '../../src/recovery/heartbeat';
import { BLOCKED_AFTER_FAILURES, emptyState, readState, verdictOf, writeState, type Attempt, type RecoveryState, mergeState } from '../../src/recovery/state';
import { backupFreshness, setBackupFreshnessCacheMs } from '../../src/shared/backup-heartbeat';

const NOW = new Date('2026-12-19T17:05:00Z');

const attempt = (over: Partial<Attempt> = {}): Attempt => ({
  attempt_id: 'attempt-1',
  scope: 'database_and_documents',
  target: 'D:/clinic-backup',
  started_at: '2026-12-19T17:00:00.000Z',
  finished_at: '2026-12-19T17:04:00.000Z',
  outcome: 'success',
  reason: null,
  detail: null,
  documents: 3,
  exit_code: 0,
  daily: false,
  duration_seconds: 240,
  ...over,
});

let dir = '';

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'recovery-state-'));
  setBackupFreshnessCacheMs(0);
});

afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

describe('the recovery service state file', () => {
  it('is written temp-then-rename, so a reader never sees half a document', () => {
    const file = path.join(dir, 'state.json');
    const state = emptyState();
    state.last_attempt = attempt();
    writeState(file, state);
    writeState(file, { ...state, consecutive_failures: 1 });

    expect(JSON.parse(fs.readFileSync(file, 'utf8')).consecutive_failures).toBe(1);
    // Nothing is left behind beside it: a leftover temporary is what a later reader mistakes for the state, and it is how a full disk is found.
    expect(fs.readdirSync(dir)).toEqual(['state.json']);
  });

  it('is the previous state after a half-written temporary, not the temporary', () => {
    const file = path.join(dir, 'state.json');
    const state = emptyState();
    state.last_attempt = attempt();
    writeState(file, state);
    // The shape a power cut leaves: the temporary is there and the real file is the one from before.
    fs.writeFileSync(`${file}.tmp-999`, '{"version":1,"last_attempt":');

    const read = readState(file);
    expect(read.readable).toBe(true);
    expect(read.state?.last_attempt?.documents).toBe(3);
  });

  it('says it cannot read a corrupt file rather than reporting a healthy empty one', () => {
    const file = path.join(dir, 'state.json');
    fs.writeFileSync(file, '{"version":1,');
    const read = readState(file);
    expect(read.readable).toBe(false);
    expect(read.error).toMatch(/state\.json/);
    expect(verdictOf({ state: null, readable: false, missing: false, now: NOW, intervalMinutes: 60, targetConfigured: true }).verdict).toBe('unreadable');
  });

  it('is never-run when the service has not written one yet', () => {
    const read = readState(path.join(dir, 'missing.json'));
    expect(read.state).toBeNull();
    expect(read.readable).toBe(false);
    expect(verdictOf({ state: null, readable: false, missing: true, now: NOW, intervalMinutes: 60, targetConfigured: true }).verdict).toBe('never-run');
  });
});

describe('the verdict an operator is given', () => {
  const verdict = (state: RecoveryState, now = NOW) =>
    verdictOf({ state, readable: true, missing: false, now, intervalMinutes: 60, targetConfigured: true });

  it('is ok when the last attempt succeeded and it is recent', () => {
    const state = emptyState();
    state.last_tick_at = '2026-12-19T17:04:00.000Z';
    state.last_attempt = attempt();
    state.last_success = attempt();
    expect(verdict(state).verdict).toBe('ok');
  });

  it('is late when the last success is older than two intervals, and the service is still ticking', () => {
    const state = emptyState();
    state.last_tick_at = '2026-12-19T17:04:00.000Z';
    state.last_success = attempt({ finished_at: '2026-12-19T13:00:00.000Z' });
    state.last_attempt = attempt({ finished_at: '2026-12-19T13:00:00.000Z' });
    expect(verdict(state).verdict).toBe('late');
  });

  it('is failing as soon as a failure is newer than the last success', () => {
    const state = emptyState();
    state.last_tick_at = '2026-12-19T17:04:00.000Z';
    state.last_success = attempt({ finished_at: '2026-12-19T16:00:00.000Z' });
    state.last_failure = attempt({ outcome: 'failed', reason: 'backup-target', exit_code: 1, finished_at: '2026-12-19T17:04:00.000Z' });
    state.last_attempt = state.last_failure;
    state.consecutive_failures = 1;
    const result = verdict(state);
    expect(result.verdict).toBe('failing');
    expect(result.reasons.join(' ')).toMatch(/backup-target/);
  });

  it('is blocked after two failures in a row, so the message names the thing to fix', () => {
    const state = emptyState();
    state.last_tick_at = '2026-12-19T18:04:00.000Z';
    state.last_failure = attempt({ outcome: 'failed', reason: 'backup-target', finished_at: '2026-12-19T18:04:00.000Z' });
    state.last_attempt = state.last_failure;
    state.consecutive_failures = BLOCKED_AFTER_FAILURES;
    expect(BLOCKED_AFTER_FAILURES).toBe(2);
    expect(verdict(state, new Date('2026-12-19T18:05:00Z')).verdict).toBe('blocked');
  });

  it('is stalled when nothing has ticked for longer than two intervals plus the grace', () => {
    // The failure the Docker installation cannot see at all: the thing that runs backups is not running. One run got through at 17:04 and then the
    // service died, so the heartbeat file is there and looks recent while nothing is scheduling anything.
    const state = emptyState();
    state.last_tick_at = '2026-12-19T17:04:00.000Z';
    state.last_attempt = attempt();
    state.last_success = attempt();
    expect(verdict(state, new Date('2026-12-19T19:00:00Z')).verdict).toBe('ok');
    expect(verdict(state, new Date('2026-12-19T19:15:00Z')).verdict).toBe('stalled');
  });

  it('is not-configured on an installation that makes no backups, which is not the same as a broken one', () => {
    const state = emptyState();
    const result = verdictOf({ state, readable: true, missing: false, now: NOW, intervalMinutes: 60, targetConfigured: false });
    expect(result.verdict).toBe('not-configured');
    expect(result.reasons.join(' ')).toMatch(/demo/i);
  });
});

describe('the heartbeat the service writes for /health/ready', () => {
  it('is the file backup-heartbeat.ts already reads, for a success', () => {
    const file = path.join(dir, 'backup-last-success');
    const state = emptyState();
    state.last_attempt = attempt({ documents: 7 });
    expect(writeHeartbeat(file, state)).toBe(true);

    const freshness = backupFreshness(new Date('2026-12-19T17:10:00Z'), file);
    expect(freshness.state).toBe('fresh');
    expect(freshness.outcome).toBe('success');
    expect(freshness.reason).toBeNull();
    expect(freshness.age_seconds).toBe(360);
  });

  it('carries the reason of a failed run, so readiness can say what is wrong', () => {
    const file = path.join(dir, 'backup-last-success');
    const state = emptyState();
    state.last_attempt = attempt({ outcome: 'failed', reason: 'backup-target', exit_code: 1, detail: 'the target directory does not exist' });
    writeHeartbeat(file, state);

    const freshness = backupFreshness(new Date('2026-12-19T17:10:00Z'), file);
    expect(freshness.state).toBe('fresh');
    expect(freshness.outcome).toBe('failed');
    expect(freshness.reason).toBe('backup-target');
    // #953: the sentence is in the file, for whoever opens it when the database is what is broken. `/health/ready` is public and prints this record
    // whole, and a detail can name a document or a folder, so the reader leaves it where it is.
    expect(JSON.parse(fs.readFileSync(file, 'utf8')).detail).toBe('the target directory does not exist');
    expect(JSON.stringify(freshness)).not.toContain('does not exist');
  });

  it('goes stale when the service stops ticking, which is the whole point of the service owning it', () => {
    const file = path.join(dir, 'backup-last-success');
    const state = emptyState();
    state.last_attempt = attempt();
    writeHeartbeat(file, state);
    // A week later, with nothing running, the same file is stale rather than "fresh as of its own last success".
    expect(backupFreshness(new Date('2026-12-26T17:00:00Z'), file).state).toBe('stale');
  });

  it('is not written when no attempt has happened, rather than claiming a backup', () => {
    const file = path.join(dir, 'backup-last-success');
    expect(heartbeatFrom(emptyState())).toBeNull();
    expect(writeHeartbeat(file, emptyState())).toBe(false);
    expect(fs.existsSync(file)).toBe(false);
    // #547: the service is installed and its first run is still ahead of it, which is not a record that cannot be read.
    expect(backupFreshness(NOW, file).state).toBe('never-run');
  });

  it('records a timed-out run as a failure, never as a success with no reason', () => {
    const state = emptyState();
    state.last_attempt = attempt({ outcome: 'timed-out', reason: 'timeout', exit_code: null });
    const heartbeat = heartbeatFrom(state);
    expect(heartbeat?.outcome).toBe('failed');
    expect(heartbeat?.reason).toBe('timeout');
  });
});
// #351: two writers, one state file. These are the rules the fold follows, on their own.
describe('folding another writer\'s state in (#351)', () => {
  const attempt = (at: string, outcome: 'failed' | 'success' = 'failed') => ({
    attempt_id: `attempt-${at}`,
    scope: 'database_and_documents' as const,
    target: 'D:/clinic-backup',
    started_at: at, finished_at: at, outcome, reason: 'backup-target', detail: null, documents: 0, exit_code: 1, daily: false, duration_seconds: 1,
  });

  it('never loses a failure the other writer counted', () => {
    const mine = { ...emptyState(), consecutive_failures: 1 };
    const theirs = { ...emptyState(), consecutive_failures: 2, last_attempt: attempt('2026-12-19T18:00:00.000Z') };
    expect(mergeState(mine, theirs).consecutive_failures).toBe(2);
    // and it does not invent one either
    expect(mergeState(theirs, mine).consecutive_failures).toBe(2);
  });

  it('keeps the newer attempt, whichever copy it came from', () => {
    const older = { ...emptyState(), last_attempt: attempt('2026-12-19T17:00:00.000Z'), last_failure: attempt('2026-12-19T17:00:00.000Z') };
    const newer = { ...emptyState(), last_attempt: attempt('2026-12-19T18:00:00.000Z'), last_failure: attempt('2026-12-19T18:00:00.000Z') };
    expect(mergeState(older, newer).last_attempt?.finished_at).toBe('2026-12-19T18:00:00.000Z');
    expect(mergeState(newer, older).last_attempt?.finished_at).toBe('2026-12-19T18:00:00.000Z');
  });

  it('takes the counter with the attempt when the newer one is a success', () => {
    // A `once` run that succeeded resets the count, and the file it wrote says so. Keeping this process's stale 3 would make the next scheduled failure read
    // as 4 - the one that blocks - one failure after a backup that worked.
    const mine = {
      ...emptyState(),
      consecutive_failures: 3,
      last_attempt: attempt('2026-12-19T17:04:00.000Z'),
      last_failure: attempt('2026-12-19T17:04:00.000Z'),
    };
    const theirs = {
      ...emptyState(),
      consecutive_failures: 0,
      last_attempt: attempt('2026-12-19T18:00:00.000Z', 'success'),
      last_success: attempt('2026-12-19T18:00:00.000Z', 'success'),
    };
    expect(mergeState(mine, theirs).consecutive_failures).toBe(0);
    // The same holds when the newer copy is this process's: the success is newer, so its zero is the answer from either side.
    expect(mergeState(theirs, mine).consecutive_failures).toBe(0);
  });

  it('changes nothing when the file could not be read', () => {
    const mine = { ...emptyState(), consecutive_failures: 3 };
    expect(mergeState(mine, null)).toEqual(mine);
  });
});
