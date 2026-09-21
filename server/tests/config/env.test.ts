/**
 * FR: the server refuses to start without JWT_SECRET (constitution VII — no fallback secrets).
 */
describe('environment validation (R7)', () => {
  const original = process.env.JWT_SECRET;

  afterEach(() => {
    process.env.JWT_SECRET = original;
  });

  it('throws when JWT_SECRET is missing', () => {
    delete process.env.JWT_SECRET;
    jest.isolateModules(() => {
      // dotenv.config() inside env.ts must not resurrect the value from .env
      jest.doMock('dotenv', () => ({ config: () => ({}) }));
      expect(() => require('../../src/config/env')).toThrow('JWT_SECRET is required');
    });
  });

  it('exposes typed defaults when the variables are present', () => {
    process.env.JWT_SECRET = 'x'.repeat(16);
    jest.isolateModules(() => {
      jest.doMock('dotenv', () => ({ config: () => ({}) }));
      const { env, isTest } = require('../../src/config/env');
      expect(env.JWT_SECRET).toBe('x'.repeat(16));
      expect(typeof env.PORT).toBe('number');
      expect(isTest).toBe(true);
    });
  });
});
