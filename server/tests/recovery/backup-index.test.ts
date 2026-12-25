/**
 * T092 (#600): what the product may be told about the backups on the clinic's disk.
 *
 * The two facts a person is asked to trust before a restore are the point in time and what the backup covered, and the second one cannot come from the
 * manifest (it is encrypted). These cases pin the honest answer for both: the stamp from the file name, the coverage from the sidecar, and `unknown`
 * where neither says - never a promotion to the wider scope.
 */

import fs from 'fs';
import os from 'os';
import path from 'path';

import { buildBackupIndex, listArtifacts, readBackupIndex, readSidecar, restoreBlockers, writeBackupIndex } from '../../src/recovery/backup-index';

let root = '';
let target = '';

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'recovery-index-'));
  target = path.join(root, 'clinic-backup');
  fs.mkdirSync(path.join(target, 'hourly'), { recursive: true });
  fs.mkdirSync(path.join(target, 'daily'), { recursive: true });
});

afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

const dump = (kind: 'hourly' | 'daily', stamp: string, options: { manifest?: boolean; index?: object; bytes?: number } = {}): void => {
  fs.writeFileSync(path.join(target, kind, `${stamp}Z.dump.age`), 'x'.repeat(options.bytes ?? 8));
  if (options.manifest !== false) fs.writeFileSync(path.join(target, kind, `${stamp}Z.manifest.json.age`), 'm');
  if (options.index) fs.writeFileSync(path.join(target, kind, `${stamp}Z.index.json`), JSON.stringify(options.index));
};

describe('the artifacts on the disk', () => {
  it('lists the newest first and reads its point in time from the name', () => {
    dump('hourly', '20261223T090000');
    dump('hourly', '20261223T100000');
    const { artifacts } = listArtifacts(target);
    expect(artifacts.map((a) => a.taken_at)).toEqual(['2026-12-23T10:00:00.000Z', '2026-12-23T09:00:00.000Z']);
    expect(artifacts[0].artifact).toBe('hourly/20261223T100000Z.dump.age');
    expect(artifacts[0].bytes).toBe(8);
  });

  it('takes what the backup covered from the sidecar, and says unknown when there is none', () => {
    dump('hourly', '20261223T100000', { index: { attempt_id: 'attempt-1', scope: 'database_and_documents', documents: 12, tables: 128 } });
    dump('hourly', '20261223T090000');
    const { artifacts } = listArtifacts(target);
    expect(artifacts[0]).toMatchObject({ attempt_id: 'attempt-1', scope: 'database_and_documents', documents: 12, tables: 128 });
    expect(artifacts[1]).toMatchObject({ attempt_id: null, scope: 'unknown', documents: null });
  });

  it('never promotes a scope it cannot read', () => {
    expect(readSidecar(path.join(target, 'hourly', 'nope.index.json')).scope).toBe('unknown');
    dump('hourly', '20261223T100000', { index: { scope: 'everything' } });
    expect(listArtifacts(target).artifacts[0].scope).toBe('unknown');
  });

  it('shows one row per recovery point, not one per copy of it', () => {
    dump('hourly', '20261223T100000');
    dump('daily', '20261223T100000');
    const { artifacts } = listArtifacts(target);
    expect(artifacts).toHaveLength(1);
    expect(artifacts[0].kind).toBe('hourly');
  });

  it('marks an artifact without a manifest, because it cannot be proved', () => {
    dump('hourly', '20261223T100000', { manifest: false });
    expect(listArtifacts(target).artifacts[0].manifest).toBe(false);
  });

  it('reports truncation rather than silently shortening the list', () => {
    for (const hour of ['01', '02', '03']) dump('hourly', `20261223T${hour}0000`);
    const { artifacts, truncated } = listArtifacts(target, 2);
    expect(artifacts).toHaveLength(2);
    expect(truncated).toBe(true);
  });

  it('lists nothing for an installation with no backup disk', () => {
    expect(listArtifacts(null)).toEqual({ artifacts: [], truncated: false });
  });
});

describe('what would stop a restore', () => {
  it('names the key media before the person is offered the button', () => {
    dump('hourly', '20261223T100000');
    const { blockers } = restoreBlockers({ targetWindowsPath: target, keyFile: path.join(root, 'absent.key'), ownerUrl: 'postgresql://x/y', artifacts: listArtifacts(target).artifacts });
    expect(blockers).toEqual(['key-absent']);
  });

  it('names a backup that cannot be verified', () => {
    dump('hourly', '20261223T100000', { manifest: false });
    const { blockers } = restoreBlockers({ targetWindowsPath: target, keyFile: __filename, ownerUrl: 'postgresql://x/y', artifacts: listArtifacts(target).artifacts });
    expect(blockers).toEqual(['no-verifiable-backup']);
  });

  it('says nothing when a restore could start now', () => {
    dump('hourly', '20261223T100000');
    const index = buildBackupIndex({ targetWindowsPath: target, keyFile: __filename, ownerUrl: 'postgresql://x/y', now: new Date('2026-12-25T21:00:00Z') });
    expect(index.restore.blockers).toEqual([]);
    expect(index.artifacts).toHaveLength(1);
    expect(index.written_at).toBe('2026-12-25T21:00:00.000Z');
  });
});

describe('the published index', () => {
  it('round-trips, and a missing file is its own answer', () => {
    const file = path.join(root, 'published', 'backups.json');
    expect(readBackupIndex(file).missing).toBe(true);
    const index = buildBackupIndex({ targetWindowsPath: target, keyFile: null, ownerUrl: '', now: new Date('2026-12-25T21:00:00Z') });
    writeBackupIndex(file, index);
    const read = readBackupIndex(file);
    expect(read.readable).toBe(true);
    expect(read.index?.restore.blockers).toEqual(['key-absent', 'no-owner-url', 'no-backups']);
  });
});
