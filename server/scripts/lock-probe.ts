import { claimOnce, tryLock, unlock } from '../src/shared/lock';

/**
 * 079 (#270): one process racing for one key, for the tests that need a second **process** rather than a second connection.
 *
 * Prints one JSON line (`{ pid, took }`) the moment it has tried, then holds the key for `--hold-ms` and releases it. The line
 * is printed before the hold on purpose: a test can start a holder and a racer and know the holder is inside before the racer
 * runs, without guessing at timings.
 *
 *   tsx scripts/lock-probe.ts --key lock:test:race --hold-ms 1500
 *   tsx scripts/lock-probe.ts --key notice:test --claim      # a claim is taken and kept: it is never taken over, only deleted
 */
const arg = (name: string): string | undefined => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
};

const main = async () => {
  const key = arg('key');
  if (!key) throw new Error('--key is required');
  const holdMs = Number(arg('hold-ms') ?? 0);
  const claim = process.argv.includes('--claim');
  // 079 (#298): a claim is a different object from a lock, and the difference is the point - a lock's expired lease is taken over, a claim's is not, and
  // only a delete ends it. So `--claim` takes it and keeps it; the probe exits without releasing, and the test asserts the second process gets nothing.
  const token = claim ? await claimOnce(key, 60_000) : await tryLock(key, 30_000);
  process.stdout.write(`${JSON.stringify({ pid: process.pid, took: token !== null })}\n`);
  if (!claim && token && holdMs > 0) await new Promise((resolve) => setTimeout(resolve, holdMs));
  if (!claim && token) await unlock(key, token);
  process.exit(0);
};

void main().catch((err) => {
  process.stderr.write(`${err instanceof Error ? err.message : String(err)}\n`);
  process.exit(1);
});
