import { isQuickLoginEnabled } from '../../src/modules/dev/dev.constants';

/**
 * Development-only quick sign-in: the single gate that decides whether `/api/v1/dev/*` exists. It must hold for
 * `DEV_QUICK_LOGIN=true` with an explicit `NODE_ENV=development` and for nothing else — test and production never
 * mount it, even with the flag on.
 */
describe('dev quick login — mount guard', () => {
  it.each([
    ['production', true],
    ['test', true],
    [undefined, true],
    ['', true],
    ['staging', true],
    ['Development', true],
    ['development ', true],
    ['production', false],
    ['test', false],
    ['development', false],
  ] as const)('NODE_ENV=%p with DEV_QUICK_LOGIN=%p never mounts', (NODE_ENV, DEV_QUICK_LOGIN) => {
    expect(isQuickLoginEnabled({ NODE_ENV, DEV_QUICK_LOGIN })).toBe(false);
  });

  it('mounts only for NODE_ENV=development with DEV_QUICK_LOGIN=true', () => {
    expect(isQuickLoginEnabled({ NODE_ENV: 'development', DEV_QUICK_LOGIN: true })).toBe(true);
  });
});

describe('dev quick login — DEV_QUICK_LOGIN is a validated, off-by-default flag', () => {
  const original = process.env.DEV_QUICK_LOGIN;

  afterEach(() => {
    if (original === undefined) delete process.env.DEV_QUICK_LOGIN;
    else process.env.DEV_QUICK_LOGIN = original;
  });

  /** env.ts with only process.env as input (server/.env must not leak into the case). */
  const loadEnv = () => {
    let loaded: typeof import('../../src/config/env') | undefined;
    jest.isolateModules(() => {
      jest.doMock('dotenv', () => ({ config: () => ({}) }));
      loaded = require('../../src/config/env');
    });
    return loaded!;
  };

  it('defaults to false when unset or empty', () => {
    delete process.env.DEV_QUICK_LOGIN;
    expect(loadEnv().env.DEV_QUICK_LOGIN).toBe(false);
    process.env.DEV_QUICK_LOGIN = '';
    expect(loadEnv().env.DEV_QUICK_LOGIN).toBe(false);
  });

  it.each([
    ['true', true],
    ['TRUE', true],
    ['1', true],
    ['false', false],
    ['0', false],
  ])('reads %p as %p', (raw, expected) => {
    process.env.DEV_QUICK_LOGIN = raw;
    expect(loadEnv().env.DEV_QUICK_LOGIN).toBe(expected);
  });

  it('refuses to start on anything that is not a boolean', () => {
    process.env.DEV_QUICK_LOGIN = 'yes';
    expect(() => loadEnv()).toThrow('DEV_QUICK_LOGIN must be true or false');
  });

  it('under Jest the flag never mounts, whatever server/.env says (NODE_ENV is forced to test)', () => {
    process.env.DEV_QUICK_LOGIN = 'true';
    const { env } = loadEnv();
    expect(env.DEV_QUICK_LOGIN).toBe(true);
    expect(isQuickLoginEnabled({ NODE_ENV: process.env.NODE_ENV, DEV_QUICK_LOGIN: env.DEV_QUICK_LOGIN })).toBe(false);
  });
});
