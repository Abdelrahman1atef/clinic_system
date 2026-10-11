/**
 * 026 (R19, FR-023, contracts/operations.md `storage-copy`): a one-off copy of every file under `UPLOAD_DIR` into
 * the configured S3-compatible bucket (`STORAGE_DRIVER=s3`) — verifies each by checksum, skips files already
 * copied, reports what it did, supports `--dry-run`, and never deletes the local file.
 *
 *   node dist/cli/storage-copy.js [--dry-run]
 */
import fs from 'fs';
import path from 'path';
import { env } from '../config/env';
import { S3FileStorage, sha256Hex } from '../shared/storage';

export interface StorageCopyResult {
  total: number;
  copied: string[];
  skipped: string[];
  failed: string[];
  dryRun: boolean;
}

/** What `copyStorage` needs of the target — `S3FileStorage` satisfies it; tests inject an in-memory fake. */
export interface StorageCopyTarget {
  head(key: string): Promise<{ size: number; sha256?: string } | null>;
  put(key: string, data: Buffer, contentType?: string): Promise<void>;
}

/** Every regular file under `root`, as POSIX-style keys relative to it — in-progress `LocalFileStorage` `.part` writes are skipped. */
export const listStorageFiles = async (root: string): Promise<string[]> => {
  const files: string[] = [];
  const walk = async (dir: string): Promise<void> => {
    let entries: fs.Dirent[];
    try {
      entries = await fs.promises.readdir(dir, { withFileTypes: true });
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return;
      throw err;
    }
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) await walk(full);
      else if (entry.isFile() && !entry.name.endsWith('.part')) files.push(full);
    }
  };
  await walk(root);
  return files.map((full) => path.relative(root, full).split(path.sep).join('/'));
};

/**
 * For each file: hash it, `head` the target. Same size and `sha256` ⇒ `skipped`. Otherwise (dry run: list it as
 * what would be copied; real run: `put` then re-`head` and compare) ⇒ `copied` / `failed`. Never removes the
 * source file.
 */
export const copyStorage = async (params: { uploadDir: string; target: StorageCopyTarget; dryRun?: boolean }): Promise<StorageCopyResult> => {
  const keys = await listStorageFiles(params.uploadDir);
  const copied: string[] = [];
  const skipped: string[] = [];
  const failed: string[] = [];

  for (const key of keys) {
    try {
      const filePath = path.join(params.uploadDir, ...key.split('/'));
      const data = await fs.promises.readFile(filePath);
      const sha256 = sha256Hex(data);

      const existing = await params.target.head(key);
      if (existing && existing.size === data.length && existing.sha256 === sha256) {
        skipped.push(key);
        continue;
      }

      if (params.dryRun) {
        copied.push(key); // "would be copied"
        continue;
      }

      await params.target.put(key, data, undefined);
      const verify = await params.target.head(key);
      if (verify && verify.size === data.length && verify.sha256 === sha256) {
        copied.push(key);
      } else {
        failed.push(key);
      }
    } catch {
      failed.push(key);
    }
  }

  return { total: keys.length, copied, skipped, failed, dryRun: Boolean(params.dryRun) };
};

export const runStorageCopy = async (dryRun: boolean): Promise<StorageCopyResult> => {
  if (env.STORAGE_DRIVER !== 's3') {
    throw new Error('storage-copy requires STORAGE_DRIVER=s3 (it copies the local disk into the configured bucket)');
  }
  const target = new S3FileStorage(env.S3_BUCKET ?? '', undefined, env.S3_SERVER_SIDE_ENCRYPTION);
  return copyStorage({ uploadDir: env.UPLOAD_DIR, target, dryRun });
};

/* istanbul ignore next -- CLI entry point, exercised by the operator, not by unit tests */
if (require.main === module) {
  const dryRun = process.argv.includes('--dry-run');
  runStorageCopy(dryRun)
    .then((result) => {
      const verb = dryRun ? 'would copy' : 'copied';
      console.log(`storage-copy: ${result.total} file(s) found — ${result.copied.length} ${verb}, ${result.skipped.length} skipped (already copied), ${result.failed.length} failed`);
      if (result.failed.length) {
        console.error('failed:', result.failed.join(', '));
        process.exit(1);
      }
    })
    .catch((err) => {
      console.error('storage-copy failed:', (err as Error).message);
      process.exit(1);
    });
}
