import { allowedWhileRecovered, epochRefuses, isWrite, ownerOnlyRefusal, recoveryRefusal, LIVE, type InstallationState } from '../../src/shared/installation-state/installation-state.rules';

/**
 * T039-01 (079 WP-05, spec §19.5 steps 9, 11 and 12): a recovered installation serves reads and refuses writes, and a restore invalidates the
 * sessions that were minted before it.
 *
 * The rules are pure functions, so the negative cases are tested without a database - the shape `rls-expectations.ts` uses, and the only
 * honest way to test a fence whose whole job is to refuse.
 */
const recovered = (over: Partial<InstallationState> = {}): InstallationState => ({
  ...LIVE,
  mode: 'recovered',
  armed_at: new Date('2026-12-17T12:00:00.000Z'),
  session_epoch: new Date('2026-12-17T12:00:00.000Z'),
  operator: 'Dr. Sami',
  reason: 'disk failure, replacement machine',
  ...over,
});

describe('recoveryRefusal: a recovered installation refuses writes, not reads', () => {
  it('refuses every writing method with 503 and the message that says what to do', () => {
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE', 'post', 'delete']) {
      expect(recoveryRefusal(recovered(), method)).toEqual({ status: 503, message: 'errors.recovery_mode' });
    }
  });

  it('serves reads', () => {
    for (const method of ['GET', 'HEAD', 'OPTIONS', 'get']) expect(recoveryRefusal(recovered(), method)).toBeNull();
  });

  it('treats an unknown verb as a write, so a method nobody listed cannot mutate a recovered copy', () => {
    expect(isWrite('PROPFIND')).toBe(true);
    expect(recoveryRefusal(recovered(), 'PROPFIND')).not.toBeNull();
  });

  it('lets a live installation write', () => {
    expect(recoveryRefusal(LIVE, 'POST')).toBeNull();
  });

  it('refuses writes when it cannot read the state, and still serves reads', () => {
    // #206: a guard that cannot see its subject must not report that writing is fine. A write cannot succeed without the database anyway, so
    // refusing costs nothing that was not already lost; reads are still served, because a clinic that can read is worth more than one that
    // cannot.
    const unknown = { ...LIVE, mode: 'unknown' as const };
    expect(recoveryRefusal(unknown, 'POST')).toEqual({ status: 503, message: 'errors.recovery_state_unreadable' });
    expect(recoveryRefusal(unknown, 'DELETE')).not.toBeNull();
    expect(recoveryRefusal(unknown, 'GET')).toBeNull();
  });
});

describe('allowedWhileRecovered: the three writes a frozen installation still answers', () => {
  it('allows sign-in, refresh and sign-out, so an operator can read the recovered copy', () => {
    for (const path of ['/api/v1/auth/login', '/api/v1/auth/refresh', '/api/v1/auth/logout']) {
      expect(allowedWhileRecovered('POST', path)).toBe(true);
    }
  });

  it('allows nothing else, including the surfaces that never reach a signed-in route', () => {
    // A public signup or a provider webhook landing in a frozen copy is the finding this closes.
    for (const [method, path] of [
      ['POST', '/api/public/signup'],
      ['POST', '/api/v1/webhooks/whatsapp'],
      ['POST', '/api/v1/platform/admins'],
      ['PATCH', '/api/v1/patients/1'],
      ['POST', '/api/v1/auth/login/extra'],
    ] as const) {
      expect(allowedWhileRecovered(method, path)).toBe(false);
    }
  });
});

describe('epochRefuses: a token minted before the restore is over', () => {
  const epoch = new Date('2026-12-17T12:00:00.000Z');
  const at = (iso: string) => new Date(iso).getTime();

  it('refuses a token issued before the epoch, and one issued in the same millisecond', () => {
    expect(epochRefuses(at('2026-12-17T11:59:59.999Z'), epoch)).toBe(true);
    expect(epochRefuses(epoch.getTime(), epoch)).toBe(false);
  });

  it('accepts a token issued after it', () => {
    expect(epochRefuses(at('2026-12-17T12:00:00.001Z'), epoch)).toBe(false);
  });

  it('refuses a token that cannot be dated, because it cannot be shown to be newer', () => {
    expect(epochRefuses(undefined, epoch)).toBe(true);
    expect(epochRefuses(Number.NaN, epoch)).toBe(true);
  });

  it('refuses nothing when no restore has ever set an epoch', () => {
    expect(epochRefuses(at('2020-01-01T00:00:00.000Z'), null)).toBe(false);
    expect(epochRefuses(undefined, null)).toBe(false);
  });
});

// The repository module opens the database and Redis clients on import; this test is about what it exports, not what it connects to.
jest.mock('../../src/config/db', () => ({ __esModule: true, default: { $queryRaw: jest.fn(), $executeRaw: jest.fn() } }));
jest.mock('../../src/config/redis', () => ({ __esModule: true,
    // #370: the real module's other exports, so a caller that starts importing one is not undefined here.
    redisConfigured: () => true,
    RedisNotInProfileError: class extends Error {},
    default: { scan: jest.fn(), del: jest.fn() } }));

describe('the module the middleware imports from really exports what it uses', () => {
  it('re-exports every rule the global freeze and the auth middleware import', async () => {
    // ts-jest runs with isolatedModules, so a named import that does not exist is `undefined` at runtime rather than a compile error - and the
    // first time that showed up was TS2305 in CI, with the feature missing from the build. This asks the module the middleware imports from.
    const repo = await import('../../src/shared/installation-state/installation-state.repository');
    for (const name of ['allowedWhileRecovered', 'ALLOWED_WHILE_RECOVERED', 'recoveryRefusal', 'epochRefuses', 'readState'] as const) {
      expect(typeof (repo as Record<string, unknown>)[name]).not.toBe('undefined');
    }
  });
});

describe('ownerOnlyRefusal: the recovery CLIs refuse an application connection', () => {
  it('refuses both application roles and names the connection to use', () => {
    for (const role of ['clinic_app', 'clinic_bypass']) {
      const refusal = ownerOnlyRefusal(role, 'recovery-activate');
      expect(refusal).toContain('recovery-activate');
      expect(refusal).toContain(role);
      expect(refusal).toContain('DATABASE_MIGRATION_URL');
    }
  });

  it('lets the owner through, and anything that is not an application role', () => {
    for (const role of ['clinic', 'postgres', 'owner']) expect(ownerOnlyRefusal(role, 'recovery-arm')).toBeNull();
  });
});
