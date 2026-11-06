import { Readable } from 'stream';
import {
  PutObjectCommand,
  GetObjectCommand,
  DeleteObjectCommand,
  HeadBucketCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
} from '@aws-sdk/client-s3';
import { S3FileStorage, sha256Hex, type S3LikeClient } from '../../src/shared/storage';
import { captureLogs } from '../setup/log-capture';

/**
 * 026 (R18, FR-021–FR-022, T043): `S3FileStorage` against an in-memory fake of the AWS SDK client — no network, no
 * MinIO. Covers the mapping every real call makes: put/open/remove/ready, a missing key answering `null`, the size
 * reported back, the `sha256` metadata `put` writes, the server-side-encryption parameter, and that an error the
 * fake does not recognise as "not found" is not swallowed.
 */
class FakeS3Client implements S3LikeClient {
  readonly objects = new Map<string, { body: Buffer; contentType?: string; metadata?: Record<string, string>; sse?: string }>();
  bucketExists = true;
  nextGetError: Error | null = null;
  /** D3 (SSE check): a store that refuses the encryption header - the bundled MinIO without a KMS key. */
  refuseSse = false;
  /** How many PutObject calls the fake has taken (the readiness probe's memo is counted through it). */
  puts = 0;

  private key(bucket: string, k: string) {
    return `${bucket}/${k}`;
  }

  async send(
    command: PutObjectCommand | GetObjectCommand | DeleteObjectCommand | HeadBucketCommand | HeadObjectCommand | ListObjectsV2Command
  ): Promise<unknown> {
    if (command instanceof ListObjectsV2Command) {
      const keys = [...this.objects.keys()].filter((k) => k.startsWith(`${command.input.Bucket!}/`)).sort();
      const start = command.input.ContinuationToken ? Number(command.input.ContinuationToken) : 0;
      const page = keys.slice(start, start + 2); // two per page, to exercise the continuation
      return {
        Contents: page.map((k) => ({ Key: k.slice(command.input.Bucket!.length + 1), Size: this.objects.get(k)!.body.length, LastModified: new Date('2026-01-01T00:00:00Z') })),
        IsTruncated: start + 2 < keys.length,
        NextContinuationToken: String(start + 2),
      };
    }
    if (command instanceof PutObjectCommand) {
      const { Bucket, Key, Body, ContentType, Metadata, ServerSideEncryption } = command.input;
      this.puts += 1;
      if (this.refuseSse && ServerSideEncryption) {
        throw Object.assign(new Error('Server side encryption specified but KMS is not configured'), { name: 'S3ServiceException' });
      }
      this.objects.set(this.key(Bucket!, Key!), {
        body: Buffer.isBuffer(Body) ? Body : Buffer.from(Body as Uint8Array),
        contentType: ContentType,
        metadata: Metadata,
        sse: ServerSideEncryption,
      });
      return {};
    }
    if (command instanceof GetObjectCommand) {
      if (this.nextGetError) {
        const err = this.nextGetError;
        this.nextGetError = null;
        throw err;
      }
      const obj = this.objects.get(this.key(command.input.Bucket!, command.input.Key!));
      if (!obj) {
        const err = Object.assign(new Error('NoSuchKey'), { name: 'NoSuchKey' });
        throw err;
      }
      return { Body: Readable.from(obj.body), ContentLength: obj.body.length };
    }
    if (command instanceof HeadObjectCommand) {
      const obj = this.objects.get(this.key(command.input.Bucket!, command.input.Key!));
      if (!obj) {
        const err = Object.assign(new Error('NotFound'), { name: 'NotFound', $metadata: { httpStatusCode: 404 } });
        throw err;
      }
      return { ContentLength: obj.body.length, Metadata: obj.metadata };
    }
    if (command instanceof DeleteObjectCommand) {
      this.objects.delete(this.key(command.input.Bucket!, command.input.Key!));
      return {};
    }
    if (command instanceof HeadBucketCommand) {
      if (!this.bucketExists) throw Object.assign(new Error('NotFound'), { name: 'NotFound' });
      return {};
    }
    throw new Error('unexpected command');
  }
}

const readAll = async (stream: Readable): Promise<Buffer> => {
  const chunks: Buffer[] = [];
  for await (const chunk of stream) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks);
};

describe('S3FileStorage (R18, FR-021–FR-022) — unit, in-memory fake client', () => {
  let client: FakeS3Client;
  let store: S3FileStorage;

  beforeEach(() => {
    client = new FakeS3Client();
    store = new S3FileStorage('clinic-bucket', client);
  });

  it('round-trips identical bytes and the correct size', async () => {
    const data = Buffer.from('hello from s3');
    await store.put('org-1/patient-1/2026/doc.pdf', data, 'application/pdf');

    const opened = await store.open('org-1/patient-1/2026/doc.pdf');
    expect(opened).not.toBeNull();
    expect(opened!.size).toBe(data.length);
    expect((await readAll(opened!.stream)).equals(data)).toBe(true);
  });

  it('stores the sha256 of the bytes as object metadata (readable back through head())', async () => {
    const data = Buffer.from('checksum me');
    await store.put('a/b.jpg', data, 'image/jpeg');

    const head = await store.head('a/b.jpg');
    expect(head).not.toBeNull();
    expect(head!.size).toBe(data.length);
    expect(head!.sha256).toBe(sha256Hex(data));
  });

  it('open() of a missing key resolves null (does not throw)', async () => {
    await expect(store.open('missing/key.jpg')).resolves.toBeNull();
  });

  it('head() of a missing key resolves null', async () => {
    await expect(store.head('missing/key.jpg')).resolves.toBeNull();
  });

  it('remove() deletes the object so a later open() answers null', async () => {
    await store.put('gone.jpg', Buffer.from('x'), 'image/jpeg');
    await store.remove('gone.jpg');
    await expect(store.open('gone.jpg')).resolves.toBeNull();
  });

  it('ready() is true when the bucket answers HeadBucket, false when it does not', async () => {
    await expect(store.ready()).resolves.toBe(true);
    client.bucketExists = false;
    await expect(store.ready()).resolves.toBe(false);
  });

  describe('ready() also proves an upload works the way uploads are sent (D3 SSE check)', () => {
    it('writes a tiny probe object with the configured encryption and deletes it again', async () => {
      const probeClient = new FakeS3Client();
      const encrypted = new S3FileStorage('clinic-bucket', probeClient, 'AES256');
      await expect(encrypted.ready()).resolves.toBe(true);
      expect(probeClient.puts).toBe(1);
      expect([...probeClient.objects.keys()]).toEqual([]); // the probe object is gone
    });

    it('is not ready when the store refuses the encryption header, though the bucket answers HeadBucket', async () => {
      const refusing = new FakeS3Client();
      refusing.refuseSse = true;
      const encrypted = new S3FileStorage('clinic-bucket', refusing, 'AES256');
      await expect(encrypted.ready()).resolves.toBe(false);
    });

    it('is ready with the encryption left empty on the same store (the bundled MinIO case)', async () => {
      const refusing = new FakeS3Client();
      refusing.refuseSse = true;
      const plain = new S3FileStorage('clinic-bucket', refusing, '');
      await expect(plain.ready()).resolves.toBe(true);
    });

    it('repeats a failed probe at the next check, and holds a successful one for five minutes', async () => {
      const probeClient = new FakeS3Client();
      probeClient.refuseSse = true;
      const encrypted = new S3FileStorage('clinic-bucket', probeClient, 'AES256');
      const clock = jest.spyOn(Date, 'now');
      try {
        clock.mockReturnValue(1_000_000);
        await expect(encrypted.ready()).resolves.toBe(false);
        await expect(encrypted.ready()).resolves.toBe(false);
        expect(probeClient.puts).toBe(2); // a failure is probed again every time

        probeClient.refuseSse = false;
        await expect(encrypted.ready()).resolves.toBe(true);
        expect(probeClient.puts).toBe(3);

        clock.mockReturnValue(1_000_000 + 4 * 60 * 1000);
        await expect(encrypted.ready()).resolves.toBe(true);
        expect(probeClient.puts).toBe(3); // inside the five minutes: no new write

        clock.mockReturnValue(1_000_000 + 5 * 60 * 1000 + 1);
        await expect(encrypted.ready()).resolves.toBe(true);
        expect(probeClient.puts).toBe(4);
      } finally {
        clock.mockRestore();
      }
    });

    it('is not ready when the bucket itself is missing, without writing anything', async () => {
      const missing = new FakeS3Client();
      missing.bucketExists = false;
      const encrypted = new S3FileStorage('clinic-bucket', missing, 'AES256');
      await expect(encrypted.ready()).resolves.toBe(false);
      expect(missing.puts).toBe(0);
    });
  });

  it('passes the ServerSideEncryption parameter through to PutObject when configured', async () => {
    const freshClient = new FakeS3Client();
    const encryptedStore = new S3FileStorage('bucket', freshClient, 'AES256');
    await encryptedStore.put('key.jpg', Buffer.from('x'), 'image/jpeg');
    expect(freshClient.objects.get('bucket/key.jpg')!.sse).toBe('AES256');
  });

  it('does not store a ServerSideEncryption parameter when none is configured', async () => {
    await store.put('plain.jpg', Buffer.from('x'), 'image/jpeg');
    expect(client.objects.get('clinic-bucket/plain.jpg')!.sse).toBeUndefined();
  });

  it('an error that is not "not found" propagates from open() instead of being swallowed', async () => {
    client.nextGetError = Object.assign(new Error('AccessDenied'), { name: 'AccessDenied' });
    await expect(store.open('whatever.jpg')).rejects.toThrow('AccessDenied');
  });

  // Finish plan D2: a missing key is an answer, not an outbound failure - the call is logged as ok (it must not page obs-dependency-failing).
  it('list() walks every page and yields key, size and modified time', async () => {
    for (const k of ['a/1.jpg', 'a/2.jpg', 'b/3.jpg', 'b/4.jpg', 'c/5.jpg']) await store.put(k, Buffer.from(k), 'image/jpeg');
    const listed: { key: string; size: number; modified: Date }[] = [];
    for await (const f of store.list()) listed.push(f);
    expect(listed.map((f) => f.key)).toEqual(['a/1.jpg', 'a/2.jpg', 'b/3.jpg', 'b/4.jpg', 'c/5.jpg']);
    expect(listed[0]).toMatchObject({ size: 'a/1.jpg'.length });
    expect(typeof listed[0].modified.getTime()).toBe('number');
  });

  it('a missing key is logged as an ok call, not an error (open and head)', async () => {
    const capture = captureLogs();
    try {
      await expect(store.open('missing/key.jpg')).resolves.toBeNull();
      await expect(store.head('missing/key.jpg')).resolves.toBeNull();
      const calls = capture.events('outbound.call').filter((l) => l.target === 's3');
      expect(calls.length).toBeGreaterThanOrEqual(2);
      expect(calls.map((l) => l.outcome)).toEqual(expect.not.arrayContaining(['error', 'timeout']));
    } finally {
      capture.restore();
    }
  });

  it('a real storage error is still logged as an error and thrown', async () => {
    const capture = captureLogs();
    try {
      client.nextGetError = new Error('connection reset');
      await expect(store.open('some/key.jpg')).rejects.toThrow('connection reset');
      expect(capture.events('outbound.call').some((l) => l.target === 's3' && l.outcome === 'error')).toBe(true);
    } finally {
      capture.restore();
    }
  });
});

describe('storage() driver selection (R18)', () => {
  afterEach(() => {
    jest.dontMock('../../src/config/env');
    jest.resetModules();
  });

  it('selects LocalFileStorage when STORAGE_DRIVER=local (today\'s default)', async () => {
    const { storage, setStorage, LocalFileStorage } = await import('../../src/shared/storage');
    setStorage(null);
    expect(storage()).toBeInstanceOf(LocalFileStorage);
    setStorage(null);
  });

  it('selects S3FileStorage when STORAGE_DRIVER=s3', async () => {
    jest.resetModules();
    jest.doMock('../../src/config/env', () => ({
      env: {
        ...jest.requireActual('../../src/config/env').env,
        STORAGE_DRIVER: 's3',
        S3_BUCKET: 'pilot-bucket',
        S3_ENDPOINT: 'http://localhost:9000',
        S3_REGION: 'us-east-1',
        S3_ACCESS_KEY_ID: 'test',
        S3_SECRET_ACCESS_KEY: 'test',
        S3_FORCE_PATH_STYLE: true,
      },
    }));
    const { storage, setStorage, S3FileStorage: ReloadedS3FileStorage } = await import('../../src/shared/storage');
    setStorage(null);
    expect(storage()).toBeInstanceOf(ReloadedS3FileStorage);
    setStorage(null);
  });

});
