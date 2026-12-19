/**
 * 079 (WP-06, WP-05 T040): the rehearsal's own pieces, and the recorder it hands its rows to.
 *
 * The rows are asserted against the real `deploy/backup/rehearsal-record.sh` rather than against a string this file happens to produce, because the
 * record is the artefact a clinic keeps: a rehearsal whose output the recorder refuses (or silently renders as NOT MEASURED) has not recorded
 * anything, and that is a property only running the recorder can show.
 */

import fs from 'fs';
import os from 'os';
import path from 'path';

import { spawnChild } from '../../src/recovery/exec';
import { buildObjectives, newestDump, rehearsalDue } from '../../src/recovery/rehearsal';
import { emptyState, type Rehearsal } from '../../src/recovery/state';

const RECORDER = path.resolve(__dirname, '../../../deploy/backup/rehearsal-record.sh');
const BASH = process.env.SHELL && fs.existsSync(process.env.SHELL) ? process.env.SHELL : 'bash';

const rehearsal = (over: Partial<Rehearsal> = {}): Rehearsal => ({
  started_at: '2026-12-01T02:00:00.000Z',
  finished_at: '2026-12-01T02:02:00.000Z',
  outcome: 'passed',
  reason: null,
  restore_seconds: 61,
  rpo_seconds: 3600,
  record_path: null,
  ...over,
});

describe('when the rehearsal is due', () => {
  it('is due on a machine that has never run one', () => {
    expect(rehearsalDue(emptyState(), new Date('2026-12-19T02:00:00Z'), 30)).toBe(true);
  });

  it('is not due within the window, and is due once the window has passed', () => {
    const state = emptyState();
    state.rehearsal = rehearsal();
    expect(rehearsalDue(state, new Date('2026-12-19T02:00:00Z'), 30)).toBe(false);
    // Thirty days to the minute from 02:02 on the 1st is 02:02 on the 31st; a day later it is due.
    expect(rehearsalDue(state, new Date('2027-01-01T02:00:00Z'), 30)).toBe(true);
  });

  it('treats a record it cannot date as due, rather than as recently done', () => {
    const state = emptyState();
    state.rehearsal = rehearsal({ finished_at: 'not a date' });
    expect(rehearsalDue(state, new Date('2026-12-19T02:00:00Z'), 30)).toBe(true);
  });
});

describe('the newest backup on the clinic\'s disk', () => {
  let dir = '';
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'recovery-target-'));
  });
  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('is chosen by the timestamp in its name, not by directory order', () => {
    fs.mkdirSync(path.join(dir, 'hourly'));
    for (const name of ['20261219T040000Z.dump.age', '20261219T170000Z.dump.age', '20261219T090000Z.dump.age']) {
      fs.writeFileSync(path.join(dir, 'hourly', name), 'ciphertext');
    }
    // The manifest is in the same directory and is not a dump.
    fs.writeFileSync(path.join(dir, 'hourly', '20261219T180000Z.manifest.json.age'), '{}');
    const newest = newestDump(dir);
    expect(newest?.name).toBe('20261219T170000Z.dump.age');
    expect(newest?.finishedAt.toISOString()).toBe('2026-12-19T17:00:00.000Z');
  });

  it('is nothing when the disk is not there, which is a state rather than an exception', () => {
    expect(newestDump(path.join(dir, 'no-such-disk'))).toBeNull();
    fs.mkdirSync(path.join(dir, 'hourly'));
    expect(newestDump(dir)).toBeNull();
  });
});

describe('the rows the record is made of', () => {
  it('measures what this rehearsal can measure, and judges each row itself', () => {
    const rows = buildObjectives({ rpoSeconds: 1800, restoreSeconds: 61, verified: true, dumpName: '20261219T170000Z.dump.age' });
    const lines = rows.split('\n');
    expect(lines).toHaveLength(4);
    for (const line of lines) expect(line.split('|')).toHaveLength(5);
    expect(lines[0]).toContain('Local healthy RPO|1 hour or less|1800s|PASS');
    expect(lines[1]).toContain('Reference recovery time|4 hours or less|61s|PASS');
  });

  it('fails the rows that failed, and never leaves a verdict empty', () => {
    const rows = buildObjectives({ rpoSeconds: 7200, restoreSeconds: 5 * 3600, verified: false, dumpName: 'x.dump.age' });
    for (const line of rows.split('\n')) expect(line.split('|')[3]).toBe('FAIL');
  });

  it('renders a passing record through the real recorder', async () => {
    const rows = buildObjectives({ rpoSeconds: 1800, restoreSeconds: 61, verified: true, dumpName: '20261219T170000Z.dump.age' });
    const result = await spawnChild({ file: BASH, args: [RECORDER], env: process.env, timeoutMs: 20_000, stdin: `${rows}\n` });
    expect(result.code).toBe(0);
    expect(result.stdout).toContain('**Result: PASSED**');
    expect(result.stdout).toContain('Local healthy RPO');
    expect(result.stdout).toContain('Reference recovery time');
    expect(result.stdout).toContain('Missing referenced files');
  });

  it('renders a failing record, and exits non-zero so the service cannot call it passed', async () => {
    const rows = buildObjectives({ rpoSeconds: 7200, restoreSeconds: 61, verified: false, dumpName: '20261219T170000Z.dump.age' });
    const result = await spawnChild({ file: BASH, args: [RECORDER], env: process.env, timeoutMs: 20_000, stdin: `${rows}\n` });
    expect(result.code).toBe(1);
    expect(result.stdout).toContain('**Result: FAILED**');
  });
});
