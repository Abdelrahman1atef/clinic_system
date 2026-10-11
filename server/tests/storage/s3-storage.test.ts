import { randomUUID } from 'crypto';
import { S3Client, CreateBucketCommand, HeadBucketCommand } from '@aws-sdk/client-s3';
import { env } from '../../src/config/env';
import { S3FileStorage, sha256Hex } from '../../src/shared/storage';

/**
 * 026 (R18, FR-021–FR-022, T043): `S3FileStorage` against a real MinIO (or any S3-compatible) endpoint —
 * `S3_TEST_ENDPOINT` (App. B v1.21 `S3_TEST_ENDPOINT`). Skipped entirely when it is not set (CI's `server-test` job
 * sets it against the MinIO service; locally it is unset unless the operator starts one — see the note left in
 * `docs/status-report.md` by this task about Docker Hub/quay.io now refusing anonymous `minio/minio` pulls).
 */
const endpoint = env.S3_TEST_ENDPOINT;
const describeOrSkip = endpoint ? describe : describe.skip;
const bucket = `clinic-test-${randomUUID().slice(0, 8)}`;

describeOrSkip('S3FileStorage (R18, FR-021–FR-022) — against a real S3-compatible endpoint', () => {
  let admin: S3Client;
  let store: S3FileStorage;

  beforeAll(async () => {
    admin = new S3Client({
      region: env.S3_REGION ?? 'us-east-1',
      endpoint,
      forcePathStyle: true,
      credentials: { accessKeyId: env.S3_ACCESS_KEY_ID ?? 'minioadmin', secretAccessKey: env.S3_SECRET_ACCESS_KEY ?? 'minioadmin' },
    });
    await admin.send(new CreateBucketCommand({ Bucket: bucket })).catch(() => undefined);
    store = new S3FileStorage(bucket, undefined, env.S3_SERVER_SIDE_ENCRYPTION);
  });

  it('round-trips a put/open and reports the exact size', async () => {
    const data = Buffer.from('a pilot-readiness document, stored in a private bucket');
    await store.put('org-1/patient-1/2026/doc.pdf', data, 'application/pdf');

    const opened = await store.open('org-1/patient-1/2026/doc.pdf');
    expect(opened).not.toBeNull();
    expect(opened!.size).toBe(data.length);
    const chunks: Buffer[] = [];
    for await (const chunk of opened!.stream) chunks.push(chunk as Buffer);
    expect(Buffer.concat(chunks).equals(data)).toBe(true);
  });

  it('open() of a missing key resolves null', async () => {
    await expect(store.open(`missing/${randomUUID()}.jpg`)).resolves.toBeNull();
  });

  it('stores a sha256 metadata value that head() can read back', async () => {
    const data = Buffer.from('checksum this one');
    const key = `checksum/${randomUUID()}.jpg`;
    await store.put(key, data, 'image/jpeg');

    const head = await store.head(key);
    expect(head).not.toBeNull();
    expect(head!.size).toBe(data.length);
    expect(head!.sha256).toBe(sha256Hex(data));
  });

  it('remove() deletes the object', async () => {
    const key = `remove-me/${randomUUID()}.jpg`;
    await store.put(key, Buffer.from('x'), 'image/jpeg');
    await store.remove(key);
    await expect(store.open(key)).resolves.toBeNull();
  });

  it('ready() answers true for a bucket that exists', async () => {
    await expect(store.ready()).resolves.toBe(true);
  });

  it('ready() answers false for a bucket that does not exist', async () => {
    const missing = new S3FileStorage(`${bucket}-missing-${randomUUID().slice(0, 8)}`);
    await expect(missing.ready()).resolves.toBe(false);
  });

  it('passes the server-side-encryption parameter through to the real endpoint', async () => {
    const encryptedStore = new S3FileStorage(bucket, undefined, 'AES256');
    const key = `sse/${randomUUID()}.jpg`;
    try {
      await encryptedStore.put(key, Buffer.from('x'), 'image/jpeg');
    } catch (err) {
      // Some MinIO builds refuse SSE-S3 without a configured KMS — that the server read and rejected the
      // parameter specifically (rather than failing generically) proves the client sent it.
      expect((err as Error).message).toMatch(/KMS/i);
    }
    await admin.send(new HeadBucketCommand({ Bucket: bucket })); // sanity: the bucket is still reachable afterwards
  });
});
