// A module, not a script: without an import or export TypeScript treats this file as a script and its top-level `const`s become globals,
// which collide with the same names in any other script-shaped test file - `load` here once resolved to another file's function.
export {};

/**
 * 079 (WP-02 T016-02): the queue namespace is decided by the installation, not by NODE_ENV.
 *
 * The three properties are the ones that make the change safe rather than merely different: an installation that sets no id keeps the queue names it
 * already has, a local installation cannot start without one, and an id that would break a queue name is refused at load instead of at the first job.
 * Each case loads `config/env.ts` and `shared/queue.ts` fresh, because the check runs when the module is imported - which is where a misconfiguration
 * has to fail, not at the first job that tries to enqueue.
 */
const NAMES = ['NODE_ENV', 'INSTALLATION_ID', 'DEPLOYMENT_PROFILE'];

const load = (vars: Partial<Record<(typeof NAMES)[number], string | undefined>>) => {
  const saved: Record<string, string | undefined> = {};
  for (const name of NAMES) {
    saved[name] = process.env[name];
    const next = vars[name];
    if (next === undefined) delete process.env[name];
    else process.env[name] = next;
  }
  try {
    let loaded: { installationId: string; queueName: (base: string) => string } | undefined;
    let error: Error | undefined;
    jest.isolateModules(() => {
      try {
        const env = require('../../src/config/env') as { installationId: string };
        const queue = require('../../src/shared/queue') as { queueName: (base: string) => string };
        loaded = { installationId: env.installationId, queueName: queue.queueName };
      } catch (caught) {
        error = caught as Error;
      }
    });
    return { loaded, error };
  } finally {
    for (const name of NAMES) {
      if (saved[name] === undefined) delete process.env[name];
      else process.env[name] = saved[name];
    }
  }
};

describe('installation identity (WP-02 T016-02)', () => {
  it('leaves an installation that sets no id on the queue names it already has', () => {
    // This is what makes the change rename nothing: a hosted deployment and every test run keep `${base}-${NODE_ENV}`.
    const test = load({ NODE_ENV: 'test', DEPLOYMENT_PROFILE: 'hosted', INSTALLATION_ID: undefined });
    expect(test.error).toBeUndefined();
    expect(test.loaded?.installationId).toBe('test');
    expect(test.loaded?.queueName('accounting')).toBe('accounting-test');

    const development = load({ NODE_ENV: 'development', DEPLOYMENT_PROFILE: 'hosted', INSTALLATION_ID: undefined });
    expect(development.loaded?.installationId).toBe('development');
    expect(development.loaded?.queueName('accounting')).toBe('accounting-development');
  });

  it('uses the id an installation declares, and every queue name carries it', () => {
    const { loaded, error } = load({ NODE_ENV: 'test', DEPLOYMENT_PROFILE: 'local', INSTALLATION_ID: 'clinic-4f2a9c1e' });
    expect(error).toBeUndefined();
    expect(loaded?.installationId).toBe('clinic-4f2a9c1e');
    expect(loaded?.queueName('accounting')).toBe('accounting-clinic-4f2a9c1e');
  });

  it('refuses a local installation with no id, because two of them would share one namespace', () => {
    const { error } = load({ NODE_ENV: 'test', DEPLOYMENT_PROFILE: 'local', INSTALLATION_ID: undefined });
    expect(error?.message).toMatch(/INSTALLATION_ID is required for a local installation/);
  });

  it('refuses an id that would not survive being part of a queue name', () => {
    for (const bad of ['Clinic-1', 'clinic_1', 'clinic:1', '-leading', 'x'.repeat(33)]) {
      const { error } = load({ NODE_ENV: 'test', DEPLOYMENT_PROFILE: 'local', INSTALLATION_ID: bad });
      expect(error?.message).toMatch(/INSTALLATION_ID must be lowercase letters, digits and dashes/);
    }
  });
});
