import fs from 'fs';
import path from 'path';

/**
 * 079 (#272): the local profile is four switches, and every place that claims to run it has to set all four.
 *
 * `SESSION_STORE`, `LIMITER_STORE`, `QUEUE_DRIVER` = `postgres` and `CACHE_STORE` = `none` is what `deploy/env.local.example` ships. Two other places say they run
 * the same thing: the e2e stack, which runs the real images, and the `queue-driver` CI job. Before this test, e2e was silently the hosted profile (Redis for all
 * four) and the queue-driver job ran a mix - sessions on Redis, the limiter on Postgres - which is a combination no installation has. A missing switch is not a
 * failure anywhere; it is a different profile, so nothing but this catches it.
 */
const ROOT = path.resolve(__dirname, '../../..');
const E2E = fs.readFileSync(path.join(ROOT, 'e2e/global-setup.ts'), 'utf8');
const CI = fs.readFileSync(path.join(ROOT, '.github/workflows/ci.yml'), 'utf8');

const LOCAL_PROFILE = { SESSION_STORE: 'postgres', LIMITER_STORE: 'postgres', QUEUE_DRIVER: 'postgres', CACHE_STORE: 'none' };

/** The `queue-driver` job's own block: from its key to the next top-level job. */
const queueDriverJob = (): string => {
  const start = CI.indexOf('\n  queue-driver:');
  expect(start).toBeGreaterThan(-1);
  const rest = CI.slice(start + 1);
  const next = rest.slice(1).search(/\n {2}[a-z][a-z-]*:/);
  return next === -1 ? rest : rest.slice(0, next + 1);
};

describe('the places that run the local profile set all four switches (#272)', () => {
  it('the e2e stack sets them in the env it writes for the containers', () => {
    const missing = Object.entries(LOCAL_PROFILE)
      .filter(([name, value]) => !new RegExp(`^\\s*${name}:\\s*'${value}',?$`, 'm').test(E2E))
      .map(([name]) => name);
    expect(missing).toEqual([]);
  });

  it('the queue-driver job sets them, so it runs the profile rather than a mix', () => {
    const job = queueDriverJob();
    const missing = Object.entries(LOCAL_PROFILE)
      .filter(([name, value]) => !new RegExp(`^\\s*${name}:\\s*${value}\\s*$`, 'm').test(job))
      .map(([name]) => name);
    expect(missing).toEqual([]);
  });
});
