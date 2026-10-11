import fs from 'fs';
import os from 'os';
import path from 'path';
import { randomUUID } from 'crypto';
import { copyStorage, listStorageFiles, type StorageCopyTarget } from '../../src/cli/storage-copy';
import { sha256Hex } from '../../src/shared/storage';

/**
 * 026 (R19, FR-023, T043): `storage-copy` against an in-memory fake target (no real S3/MinIO needed to prove the
 * copy logic) — dry run lists what it would do without uploading, a real run copies and verifies by checksum, a
 * re-run skips what already matches, a corrupted upload is reported failed, and the source file is never removed.
 */
class FakeTarget implements StorageCopyTarget {
  readonly objects = new Map<string, { size: number; sha256: string }>();
  readonly putCalls: string[] = [];
  /** When set, `put` writes this corrupted metadata instead of the real checksum (simulates a bad upload). */
  corruptNextPut = false;

  async head(key: string) {
    return this.objects.get(key) ?? null;
  }

  async put(key: string, data: Buffer): Promise<void> {
    this.putCalls.push(key);
    if (this.corruptNextPut) {
      this.corruptNextPut = false;
      this.objects.set(key, { size: data.length, sha256: 'deadbeef' });
      return;
    }
    this.objects.set(key, { size: data.length, sha256: sha256Hex(data) });
  }
}

describe('storage-copy (R19, FR-023)', () => {
  let root: string;

  beforeEach(async () => {
    root = path.join(os.tmpdir(), `storage-copy-test-${randomUUID()}`);
    await fs.promises.mkdir(path.join(root, 'org-1', 'patient-1', '2026'), { recursive: true });
    await fs.promises.writeFile(path.join(root, 'org-1', 'patient-1', '2026', 'doc.pdf'), 'a document');
    await fs.promises.mkdir(path.join(root, 'images', 'org-1', 'logo'), { recursive: true });
    await fs.promises.writeFile(path.join(root, 'images', 'org-1', 'logo', 'owner-x.png'), 'a logo');
    // An in-progress LocalFileStorage write must never be listed or copied.
    await fs.promises.writeFile(path.join(root, 'org-1', 'patient-1', '2026', 'half-written.pdf.part'), 'partial');
  });

  afterEach(async () => {
    await fs.promises.rm(root, { recursive: true, force: true });
  });

  it('listStorageFiles finds every real file as a POSIX-style relative key, never a .part file', async () => {
    const keys = await listStorageFiles(root);
    expect(keys.sort()).toEqual(['images/org-1/logo/owner-x.png', 'org-1/patient-1/2026/doc.pdf']);
  });

  it('dry run lists what would be copied without uploading anything', async () => {
    const target = new FakeTarget();
    const result = await copyStorage({ uploadDir: root, target, dryRun: true });

    expect(result.total).toBe(2);
    expect(result.copied.sort()).toEqual(['images/org-1/logo/owner-x.png', 'org-1/patient-1/2026/doc.pdf']);
    expect(result.skipped).toEqual([]);
    expect(result.failed).toEqual([]);
    expect(target.putCalls).toEqual([]); // nothing actually uploaded
  });

  it('copies and verifies by checksum on a real run', async () => {
    const target = new FakeTarget();
    const result = await copyStorage({ uploadDir: root, target });

    expect(result.copied.sort()).toEqual(['images/org-1/logo/owner-x.png', 'org-1/patient-1/2026/doc.pdf']);
    expect(result.failed).toEqual([]);
    expect(target.putCalls.length).toBe(2);
  });

  it('a second run skips every file already copied (0 copied, 2 skipped)', async () => {
    const target = new FakeTarget();
    await copyStorage({ uploadDir: root, target });
    target.putCalls.length = 0;

    const second = await copyStorage({ uploadDir: root, target });
    expect(second.copied).toEqual([]);
    expect(second.skipped.sort()).toEqual(['images/org-1/logo/owner-x.png', 'org-1/patient-1/2026/doc.pdf']);
    expect(target.putCalls).toEqual([]);
  });

  it('a corrupted upload (checksum does not match after put) is reported failed, not copied', async () => {
    const target = new FakeTarget();
    target.corruptNextPut = true;
    const result = await copyStorage({ uploadDir: root, target });

    expect(result.failed).toContain('images/org-1/logo/owner-x.png');
    expect(result.copied).not.toContain('images/org-1/logo/owner-x.png');
  });

  it('never deletes or modifies the source file', async () => {
    const target = new FakeTarget();
    target.corruptNextPut = true; // even when a copy fails
    await copyStorage({ uploadDir: root, target });

    const docPath = path.join(root, 'org-1', 'patient-1', '2026', 'doc.pdf');
    const logoPath = path.join(root, 'images', 'org-1', 'logo', 'owner-x.png');
    expect(await fs.promises.readFile(docPath, 'utf8')).toBe('a document');
    expect(await fs.promises.readFile(logoPath, 'utf8')).toBe('a logo');
  });

  it('an empty upload directory copies nothing and reports zero totals', async () => {
    const emptyRoot = path.join(os.tmpdir(), `storage-copy-empty-${randomUUID()}`);
    const target = new FakeTarget();
    const result = await copyStorage({ uploadDir: emptyRoot, target });
    expect(result).toMatchObject({ total: 0, copied: [], skipped: [], failed: [] });
  });
});
