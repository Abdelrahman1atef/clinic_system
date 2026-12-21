import fs from 'fs';
import path from 'path';

/**
 * 079 (#272): the local profile is four switches, and every place that claims to run it has to set all four.
 *
 * `SESSION_STORE`, `LIMITER_STORE`, `QUEUE_DRIVER` = `postgres` and `CACHE_STORE` = `none` is what `deploy/env.local.example` ships. The `queue-driver` CI job
 * claims to run it, and before this test it ran a mix - sessions on Redis, the limiter on Postgres - which is a combination no installation has. A missing
 * switch is not a failure anywhere; it is a different profile, so nothing but this catches it.
 *
 * **The e2e stack was the other half of this and is no longer asserted here.** Setting the four switches in `e2e/global-setup.ts` made that job run the local
 * profile for the first time, and the suite does not finish inside its budget there: it exceeded thirty minutes against about thirteen on the hosted profile,
 * with the api healthy and its queue processing jobs throughout. That is a measurement to make deliberately - the performance of the profile a clinic actually
 * runs - so the switches came back out and the work moved to its own issue, where this case goes back with them.
 */
const ROOT = path.resolve(__dirname, '../../..');
const CI = fs.readFileSync(path.join(ROOT, '.github/workflows/ci.yml'), 'utf8');

const LOCAL_PROFILE = { SESSION_STORE: 'postgres', LIMITER_STORE: 'postgres', CHALLENGE_STORE: 'postgres', QUEUE_DRIVER: 'postgres', CACHE_STORE: 'none' };

/** The `queue-driver` job's own block: from its key to the next top-level job. */
const queueDriverJob = (): string => {
  const start = CI.indexOf('\n  queue-driver:');
  expect(start).toBeGreaterThan(-1);
  const rest = CI.slice(start + 1);
  const next = rest.slice(1).search(/\n {2}[a-z][a-z-]*:/);
  return next === -1 ? rest : rest.slice(0, next + 1);
};

describe('the job that runs the local profile sets all four switches (#272)', () => {
  it('the queue-driver job sets them, so it runs the profile rather than a mix', () => {
    const job = queueDriverJob();
    const missing = Object.entries(LOCAL_PROFILE)
      // The key may be written quoted or bare: `SESSION_STORE: postgres` and `'SESSION_STORE': postgres` are the same switch, and a case that only saw the
      // first would pass on a job that set the second.
      .filter(([name, value]) => !new RegExp(`^\\s*['"]?${name}['"]?:\\s*${value}\\s*$`, 'm').test(job))
      .map(([name]) => name);
    expect(missing).toEqual([]);
  });

  it('the e2e stack is back on the hosted profile, which is what its own budget was measured on', () => {
    // Not a wish: the reason the switches are absent, written as an assertion so putting them back is a decision with a test to change rather than a line to
    // slip in. When the local-profile run is measured and made to fit, this case and the switches go back together. Quoted or bare, as above: `'SESSION_STORE':
    // 'postgres'` in that env file would be the same switch and must fail here too.
    const e2e = fs.readFileSync(path.join(ROOT, 'e2e/global-setup.ts'), 'utf8');
    for (const name of Object.keys(LOCAL_PROFILE)) expect(e2e).not.toMatch(new RegExp(`^\\s*['"]?${name}['"]?:`, 'm'));
  });
});
