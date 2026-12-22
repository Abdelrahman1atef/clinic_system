import fs from 'fs';
import path from 'path';

/**
 * #371, #370: **no raw Redis call on a path a clinic's own machine can reach.**
 *
 * A clinic's installation has no Redis at all (`CACHE_STORE=none`), and every test we own runs where there is one. So the class is invisible here and obvious
 * there: four callers reached the Owner's machine in one evening, and the worst of them lived inside `errorResponse`, which turned every 4xx into a 500 with a
 * reference number. `countServerError` was on nobody's list, which is the whole argument for a list that CI reads.
 *
 * The rule this keeps: a file that calls the Redis client must appear below **with the reason it is safe on the local profile** - not with its name alone, which
 * is how these lists rot. The reason is checked: it has to say something, and it has to say something other than the file's own path.
 *
 * The `debt` list is the honest half. Those files are reachable on a clinic's machine and are not yet proved safe; each names #370, the issue that tracks the
 * sweep. An entry there is a promise, not a permission: it is how this guard stays green while the debt is visible in the diff instead of arriving as a bug
 * report from a clinic.
 */
const CLI = /^cli\/[^/]+\.ts$/;

type Entry = { file: string; reason: string };

/** Safe on the local profile: profile-gated, or the failure is caught and the caller carries on. */
const SAFE: Entry[] = [
  { file: 'server.ts', reason: 'shutdown only: `redisClient.quit()` on the signal handler, after every request has stopped' },
  { file: 'shared/cache.ts', reason: 'the cache seam itself: every call is wrapped, and a failure returns the loader result rather than the error' },
  { file: 'shared/health.ts', reason: 'the readiness probe: it reports the store it cannot reach instead of failing the request that asked' },
  { file: 'shared/platform-errors.ts', reason: 'the counters: `redisConfigured()` first, and both the call and its rejection are caught (#371)' },
  { file: 'shared/challenge.redis.ts', reason: 'the Redis implementation of the challenge store, chosen only when CHALLENGE_STORE=redis; a clinic sets postgres (#363)' },
  { file: 'modules/auth/session-store.redis.ts', reason: 'the Redis implementation of the session store - its Lua runs through a client it requires lazily - chosen only when SESSION_STORE=redis, and a clinic sets postgres' },
  { file: 'shared/rate-limit.redis.ts', reason: 'the Redis limiter, same shape: Lua through a lazily required client, chosen only when the installation runs the Redis session store' },
  { file: 'modules/platform-auth/session-store.redis.ts', reason: 'the platform console store, and the console is not served on a local profile (`capabilities.console` is false)' },
  { file: 'modules/dev/dev.clock.ts', reason: 'the shifted clock, refused outside development (DEV_TIME_TRAVEL), so never on an installation' },
  { file: 'shared/payments/sandbox.ts', reason: 'the sandbox payment gateway, which a clinic sets to none (PAYMENT_GATEWAY=none)' },
  { file: 'modules/signup/signup.service.ts', reason: 'public self-signup, and the public site is not served on a local profile (`capabilities.publicSite` is false)' },
  // #370: the rest of the sweep. Each of these was in the debt list, and each is now in this one because something ran it on the profile with no Redis
  // (`tests/config/no-redis-callers.test.ts`), or because the profile chooses a different store before the client is reached at all.
  { file: 'shared/tenant-status.ts', reason: 'the status cache: `bustStatus` clears a key and catches the refusal, so a lifecycle change still lands (#370)' },
  { file: 'modules/announcement/announcement.service.ts', reason: 'the version bump and the read-through are both caught or behind `cacheConfigured()`, so an announcement still publishes (#370)' },
  { file: 'modules/entitlement/entitlement.service.ts', reason: 'behind `cacheConfigured()` since #361, and the miss is the database read it was caching (#370)' },
  { file: 'modules/message/message.fairness.ts', reason: 'the in-flight count: all three calls catch, and a count that cannot be read is zero, so the message still sends (#370)' },
  { file: 'modules/limit/limit.service.ts', reason: 'the monthly notice claim catches and sends nothing; the limit itself is counted from the database and still applies (#370)' },
  { file: 'modules/trial/trial.service.ts', reason: 'the trial notice claim catches; a local installation has no trial to end (#376), and the sweep logs and moves on (#370)' },
  { file: 'shared/pow.ts', reason: 'refused before the call when there is no store (`redisConfigured()`), and the public site is not served on a local profile (#370)' },
  { file: 'shared/idempotency.ts', reason: 'takes the database path when there is no Redis at all, not only when `SESSION_STORE=postgres` names it (#370)' },
  { file: 'shared/installation-state/installation-state.repository.ts', reason: 'the session purge returns before the walk when there is no Redis; the session epoch is the fence there (#370)' },
  { file: 'modules/support-session/support-session.service.ts', reason: 'the handoff code refuses with a 503 and a message that says why; the per-request check and the cache clear both catch (#370)' },
];

/**
 * #370: empty, and that is the state to keep it in. Every file that reaches the client now does it through a seam that was chosen for the profile, or catches the
 * refusal - so a new entry here is a new defect, not a backlog item. An entry needs the issue that tracks it, because a promise without one is a permission slip.
 */
/**
 * #370: empty, and that is the state to keep it in. Every file that reaches the client now does it through a seam chosen for the profile, or catches the
 * refusal, or is not reachable on a clinic's machine at all - so a new entry here is a new defect, not a backlog item. An entry needs the issue that tracks it,
 * because a promise without one is a permission slip.
 */
const DEBT: Entry[] = [];

const srcDir = path.resolve(__dirname, '../../src');
const rel = (file: string) => path.relative(srcDir, file).split(path.sep).join('/');

const walk = (dir: string): string[] =>
  fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    return entry.isDirectory() ? walk(full) : entry.name.endsWith('.ts') ? [full] : [];
  });

/** A call, not a mention: `redis.set(`, `redisClient.quit(`, and the chained `redis\n  .multi(` form the console store uses. */
const CALL = /\bredis(?:Client)?\s*\.\s*[A-Za-z_]+\s*\(/;
const importsClient = (code: string) =>
  /from\s+['"][^'"]*config\/redis['"]/.test(code) || /require\(\s*['"][^'"]*config\/redis['"]\s*\)/.test(code);

const callers = (): string[] =>
  walk(srcDir)
    .filter((file) => {
      // Comments are stripped first: several of these files name the client in prose to say why they do not use it, and a guard that reads prose is the mistake
      // `no-raw-unsafe.test.ts` already learned once.
      const code = fs.readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
      // A `*.redis.ts` layer runs Lua through a client it requires lazily, so the call is inside a script string and the name is not `redis` - the file name is
      // what says it is a store implementation, and it is listed with its reason like the rest.
      return importsClient(code) && (CALL.test(code) || /\.redis\.ts$/.test(file));
    })
    .map(rel)
    // The client and its options are not callers of it; they are it.
    .filter((file) => file !== 'config/redis.ts' && file !== 'shared/redis-options.ts');

describe('the Redis client is only called from places that have said why they are safe', () => {
  it('finds every caller, and no caller is missing from the two lists', () => {
    const listed = new Set([...SAFE, ...DEBT].map((entry) => entry.file));
    const unlisted = callers().filter((file) => !listed.has(file) && !CLI.test(file));
    expect(unlisted).toEqual([]);
  });

  it('keeps no entry for a file that no longer calls the client', () => {
    // The other direction: a list that keeps a file that has been fixed is a list nobody can trust to mean anything.
    const files = new Set(callers());
    const stale = [...SAFE, ...DEBT].map((entry) => entry.file).filter((file) => !files.has(file));
    expect(stale).toEqual([]);
  });

  it('requires a reason, and a reason that says something other than the file name', () => {
    for (const entry of [...SAFE, ...DEBT]) {
      expect(entry.reason.length).toBeGreaterThan(30);
      expect(entry.reason).not.toBe(entry.file);
      expect(entry.reason).not.toBe(path.basename(entry.file));
    }
    // A debt entry names the issue that tracks it, or it is a permission slip.
    for (const entry of DEBT) expect(entry.reason).toContain('#370');
  });

  it('lists every CLI entry point once, under one reason, and never as a request path', () => {
    const cli = callers().filter((file) => CLI.test(file));
    expect(cli.length).toBeGreaterThan(0);
    // They appear nowhere else: a CLI file that also served a request would need its own entry.
    const alsoListed = cli.filter((file) => [...SAFE, ...DEBT].some((entry) => entry.file === file));
    expect(alsoListed).toEqual([]);
  });

  it('keeps the three that reached the Owner\'s machine off the client for good', () => {
    // #371: these were fixed rather than allow-listed - the fix is the challenge-store seam, which is Redis where there is one and the database where there is
    // not. If one of them calls the client again, this fails here rather than becoming an entry somebody adds on a bad day.
    const files = new Set(callers());
    for (const file of ['modules/user/user.invitation.ts', 'modules/auth/auth.choose.ts', 'modules/auth/auth.handoff.ts']) {
      expect(files.has(file)).toBe(false);
    }
  });
});
