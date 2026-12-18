/**
 * 079: a clinic install runs `SESSION_STORE=postgres` and has no Redis. Importing `config/redis` must therefore not open a connection by itself - otherwise the
 * process holds a socket and retries against a server that is not there, and "one service" is defeated by an import rather than by a decision. The client still
 * connects on the first command, so every caller behaves as before.
 */
describe('the Redis client', () => {
  it('does not connect when the module is imported', () => {
    jest.isolateModules(() => {
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      const redis = require('../../src/config/redis').default;
      expect(redis.status).toBe('wait');
      redis.disconnect();
    });
  });
});
