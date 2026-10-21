import fs from 'fs';
import os from 'os';
import path from 'path';
import type { Readable } from 'stream';
import { PutObjectCommand } from '@aws-sdk/client-s3';
import { LocalFileStorage, S3FileStorage, exportKey, putFileInto, type FileStorage, type S3LikeClient } from '../../src/shared/storage';

/** 034 (T004; research R1): an export archive is stored from disk without being read into memory. */
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'put-file-'));
const source = path.join(tmp, 'archive.tar.gz');
fs.writeFileSync(source, Buffer.alloc(200_000, 9));

const readAll = async (stream: Readable): Promise<Buffer> => {
  const chunks: Buffer[] = [];
  for await (const chunk of stream) chunks.push(Buffer.from(chunk as Buffer));
  return Buffer.concat(chunks);
};

afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }));

describe('putFile', () => {
  it('names export archives under the organisation', () => {
    expect(exportKey('org-1', 'exp-1')).toBe('exports/org-1/exp-1.tar.gz');
  });

  it('copies a local file into the local driver atomically', async () => {
    const root = path.join(tmp, 'store');
    const local = new LocalFileStorage(root);
    await putFileInto(local, 'exports/org-1/exp-1.tar.gz', source, 'application/gzip');
    const opened = await local.open('exports/org-1/exp-1.tar.gz');
    expect(opened?.size).toBe(200_000);
    expect((await readAll(opened!.stream)).equals(fs.readFileSync(source))).toBe(true);
    expect(fs.existsSync(path.join(root, 'exports/org-1/exp-1.tar.gz.part'))).toBe(false);
  });

  it('streams to S3 with the known length', async () => {
    const sent: PutObjectCommand[] = [];
    const client: S3LikeClient = { send: async (command) => { sent.push(command as PutObjectCommand); return {}; } };
    await new S3FileStorage('bucket', client).putFile('exports/o/e.tar.gz', source, 'application/gzip');
    expect(sent[0].input).toMatchObject({ Bucket: 'bucket', Key: 'exports/o/e.tar.gz', ContentLength: 200_000, ContentType: 'application/gzip' });
    expect(typeof (sent[0].input.Body as Readable).pipe).toBe('function');
  });

  it('falls back to put() for drivers without putFile', async () => {
    const stored = new Map<string, Buffer>();
    const memory: FileStorage = {
      put: async (key, data) => { stored.set(key, data); },
      open: async () => null,
      remove: async () => undefined,
      ready: async () => true,
    };
    await putFileInto(memory, 'k', source, 'application/gzip');
    expect(stored.get('k')?.length).toBe(200_000);
  });
});
