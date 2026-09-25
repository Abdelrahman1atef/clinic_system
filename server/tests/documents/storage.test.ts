import fs from 'fs';
import os from 'os';
import path from 'path';
import { randomUUID } from 'crypto';
import { LocalFileStorage, documentKey } from '../../src/shared/storage';

describe('documentKey', () => {
  it('builds the org/patient/year/id.ext layout using the UTC year', () => {
    const key = documentKey({
      organizationId: 'org-1',
      patientId: 'pat-1',
      documentId: 'doc-1',
      ext: '.jpg',
      date: new Date('2026-01-01T00:30:00Z'),
    });
    expect(key).toBe('org-1/pat-1/2026/doc-1.jpg');
  });

  it('uses the UTC year at the boundary (Dec 31 local ≠ UTC)', () => {
    // 2025-12-31T23:30 UTC stays in 2025 regardless of local timezone.
    const key = documentKey({
      organizationId: 'o',
      patientId: 'p',
      documentId: 'd',
      ext: '.pdf',
      date: new Date('2025-12-31T23:30:00Z'),
    });
    expect(key).toBe('o/p/2025/d.pdf');
  });
});

describe('LocalFileStorage', () => {
  let root: string;
  let store: LocalFileStorage;

  beforeEach(async () => {
    root = path.join(os.tmpdir(), `storage-test-${randomUUID()}`);
    await fs.promises.mkdir(root, { recursive: true });
    store = new LocalFileStorage(root);
  });

  afterEach(async () => {
    await fs.promises.rm(root, { recursive: true, force: true });
  });

  it('round-trips identical bytes and size, leaving no .part file', async () => {
    const key = 'a/b/2026/doc.jpg';
    const data = Buffer.from('hello world');
    await store.put(key, data, 'image/jpeg');

    const result = await store.open(key);
    expect(result).not.toBeNull();
    const chunks: Buffer[] = [];
    for await (const chunk of result!.stream) chunks.push(chunk as Buffer);
    expect(Buffer.concat(chunks).equals(data)).toBe(true);
    expect(result!.size).toBe(data.length);

    const partPath = path.join(root, `${key}.part`);
    expect(fs.existsSync(partPath)).toBe(false);
  });

  it('open of a missing key returns null', async () => {
    const result = await store.open('missing/key.jpg');
    expect(result).toBeNull();
  });

  it('rejects a key containing ..', async () => {
    await expect(store.put('../escape.jpg', Buffer.from('x'), 'image/jpeg')).rejects.toThrow();
  });

  it('remove of a missing key resolves without throwing', async () => {
    await expect(store.remove('missing/key.jpg')).resolves.toBeUndefined();
  });

  it('a failed write leaves no .part file and no final file', async () => {
    const key = 'fail/case.jpg';
    const spy = jest.spyOn(fs.promises, 'writeFile').mockRejectedValueOnce(new Error('disk full'));
    await expect(store.put(key, Buffer.from('x'), 'image/jpeg')).rejects.toThrow('disk full');
    spy.mockRestore();

    expect(fs.existsSync(path.join(root, key))).toBe(false);
    expect(fs.existsSync(path.join(root, `${key}.part`))).toBe(false);
  });
});
