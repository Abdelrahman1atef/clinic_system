// A module, not a script: without an import or export TypeScript treats this file as a script and its top-level `const`s become globals,
// which collide with the same names in any other script-shaped test file - `load` here once resolved to another file's function.
export {};

/**
 * 026 (D7, FR-020): `shared/error-tracking.ts` imports `@sentry/node` lazily — only when `ERROR_TRACKING_DSN` is
 * configured — and scrubs request data and personal fields from everything it forwards (`beforeSend`).
 */
interface FakeSentry {
  init: jest.Mock;
  withScope: jest.Mock;
  captureException: jest.Mock;
}

type ErrorTrackingModule = typeof import('../../src/shared/error-tracking');

const loadWithDsn = (dsn: string | undefined): { mod: ErrorTrackingModule; sentry: FakeSentry } => {
  let mod!: ErrorTrackingModule;
  let sentry!: FakeSentry;
  jest.isolateModules(() => {
    jest.doMock('../../src/config/env', () => ({ env: { ERROR_TRACKING_DSN: dsn, APP_ENV: 'production' } }));
    sentry = {
      init: jest.fn(),
      withScope: jest.fn((fn: (scope: Record<string, jest.Mock>) => void) =>
        fn({ setTag: jest.fn(), setUser: jest.fn(), setExtras: jest.fn() })
      ),
      captureException: jest.fn(),
    };
    jest.doMock('@sentry/node', () => sentry);
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    mod = require('../../src/shared/error-tracking');
  });
  return { mod, sentry };
};

describe('error tracking (D7, FR-020)', () => {
  afterEach(() => {
    jest.dontMock('@sentry/node');
    jest.dontMock('../../src/config/env');
    // The dynamic `import('@sentry/node')` inside `reportError` resolves *after* `jest.isolateModules`'s callback
    // has already returned, so without this, a module cached by one test's mock would leak into the next test's
    // dynamic import (the isolated registry only covers the synchronous `require` inside the callback).
    jest.resetModules();
  });

  it('never imports or initialises the SDK when no destination is configured', async () => {
    const { mod, sentry } = loadWithDsn(undefined);
    await mod.reportError(new Error('boom'));
    expect(sentry.init).not.toHaveBeenCalled();
    expect(sentry.captureException).not.toHaveBeenCalled();
  });

  it('warms the SDK up once at start when a destination is configured, so the first report does not initialise it', async () => {
    const { mod, sentry } = loadWithDsn('https://key@example.com/1');
    await mod.warmErrorTracking();
    expect(sentry.init).toHaveBeenCalledTimes(1);
    await mod.reportError(new Error('boom'), { reference: '7F3KQ92M' });
    expect(sentry.init).toHaveBeenCalledTimes(1);
    expect(sentry.captureException).toHaveBeenCalledTimes(1);
  });

  it('warms nothing up, and never imports the SDK, when no destination is configured', async () => {
    const { mod, sentry } = loadWithDsn(undefined);
    await mod.warmErrorTracking();
    expect(sentry.init).not.toHaveBeenCalled();
  });

  it('loads and initialises the SDK once, tagging the reference, once a destination is configured', async () => {
    const { mod, sentry } = loadWithDsn('https://key@example.com/1');
    await mod.reportError(new Error('boom'), { reference: '7F3KQ92M', route: '/patients/123' });
    await mod.reportError(new Error('boom again'), { reference: 'ABCD1234' });
    expect(sentry.init).toHaveBeenCalledTimes(1); // the SDK is initialised once, not per report
    expect(sentry.captureException).toHaveBeenCalledTimes(2);
    expect(sentry.withScope).toHaveBeenCalledTimes(2);
  });

  it('configures beforeSend to scrub request data and personal fields', async () => {
    const { mod, sentry } = loadWithDsn('https://key@example.com/1');
    await mod.reportError(new Error('boom'));
    const config = sentry.init.mock.calls[0][0] as { beforeSend: (event: unknown) => unknown };
    expect(typeof config.beforeSend).toBe('function');
    const scrubbed = config.beforeSend({
      request: {
        headers: { authorization: 'Bearer secret-token', cookie: 'clinic_rt=abc' },
        data: { password: 'hunter2', phone: '+966500000000', email: 'patient@example.com' },
      },
      message: 'boom',
    });
    const serialized = JSON.stringify(scrubbed);
    expect(serialized).not.toContain('secret-token');
    expect(serialized).not.toContain('hunter2');
    expect(serialized).not.toContain('+966500000000');
    expect(serialized).not.toContain('patient@example.com');
    expect(serialized).toContain('[redacted]');
  });

  it('never throws when the SDK itself fails to load', async () => {
    let mod!: ErrorTrackingModule;
    jest.isolateModules(() => {
      jest.doMock('../../src/config/env', () => ({ env: { ERROR_TRACKING_DSN: 'https://key@example.com/1', APP_ENV: 'production' } }));
      jest.doMock('@sentry/node', () => {
        throw new Error('module not found');
      });
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      mod = require('../../src/shared/error-tracking');
    });
    await expect(mod.reportError(new Error('boom'))).resolves.toBeUndefined();
  });
});
