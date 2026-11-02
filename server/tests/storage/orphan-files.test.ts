import fs from 'fs';
import os from 'os';
import path from 'path';
import { LocalFileStorage } from '../../src/shared/storage';
import { findOrphans, type StoredFile } from '../../src/shared/orphan-files';

/** Finish plan D2 (the orphan-file sweep): files no record points to are found - old ones only, never a referenced one. */
const now = new Date('2026-11-02T12:00:00Z');
const daysAgo = (n: number) => new Date(now.getTime() - n * 24 * 60 * 60 * 1000);
async function* of(files: StoredFile[]) {
  yield* files;
}

describe('findOrphans', () => {
  const files: StoredFile[] = [
    { key: 'org/p/2026/kept.pdf', size: 10, modified: daysAgo(30) },
    { key: 'org/p/2026/lost.pdf', size: 20, modified: daysAgo(30) },
    { key: 'org/p/2026/fresh.pdf', size: 40, modified: daysAgo(1) },
    { key: 'images/org/logo/old.png', size: 5, modified: daysAgo(9) },
  ];

  it('reports only unreferenced files older than the grace period, with their total size', async () => {
    const report = await findOrphans(of(files), new Set(['org/p/2026/kept.pdf']), { now, olderThanDays: 7 });
    expect(report.scanned).toBe(4);
    expect(report.referenced).toBe(1);
    expect(report.orphans.map((f) => f.key).sort()).toEqual(['images/org/logo/old.png', 'org/p/2026/lost.pdf']);
    expect(report.orphanBytes).toBe(25);
  });

  it('a longer grace period spares more', async () => {
    const report = await findOrphans(of(files), new Set(), { now, olderThanDays: 20 });
    expect(report.orphans.map((f) => f.key)).toEqual(['org/p/2026/kept.pdf', 'org/p/2026/lost.pdf']);
  });
});

describe('LocalFileStorage.list', () => {
  it('lists every stored file with its size and modification time, in nested folders', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'orphans-'));
    try {
      const store = new LocalFileStorage(root);
      await store.put('org-1/p/2026/a.pdf', Buffer.from('aaa'), 'application/pdf');
      await store.put('images/org-1/logo/l.png', Buffer.from('bb'), 'image/png');
      const listed: { key: string; size: number; modified: Date }[] = [];
      for await (const f of store.list()) listed.push(f);
      expect(listed.map((f) => f.key).sort()).toEqual(['images/org-1/logo/l.png', 'org-1/p/2026/a.pdf']);
      expect(listed.find((f) => f.key === 'org-1/p/2026/a.pdf')).toMatchObject({ size: 3 });
      expect(typeof listed[0].modified.getTime()).toBe('number'); // not toBeInstanceOf: jest's realm differs from fs's
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
});
