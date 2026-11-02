/** Finish plan D1 (audit OPS-10, C7-20): a managed Redis can need an ACL user and TLS; nothing is added by default. */
describe('redisSecurityOptions', () => {
  const load = (vars: Record<string, string | undefined>) => {
    const saved: Record<string, string | undefined> = {};
    for (const name of ['REDIS_TLS', 'REDIS_USERNAME', 'REDIS_HOST']) saved[name] = process.env[name];
    for (const [name, value] of Object.entries(vars)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
    try {
      let options: unknown;
      jest.isolateModules(() => {
        options = (require('../../src/shared/redis-options') as typeof import('../../src/shared/redis-options')).redisSecurityOptions();
      });
      return options;
    } finally {
      for (const [name, value] of Object.entries(saved)) {
        if (value === undefined) delete process.env[name];
        else process.env[name] = value;
      }
    }
  };

  it('adds nothing by default (the bundled Redis on the private network)', () => {
    expect(load({ REDIS_TLS: undefined, REDIS_USERNAME: undefined })).toEqual({});
  });

  it('adds the ACL user and TLS (with the host name for the certificate check) when asked', () => {
    expect(load({ REDIS_TLS: 'true', REDIS_USERNAME: 'clinic', REDIS_HOST: 'redis.example.com' })).toEqual({ username: 'clinic', tls: { servername: 'redis.example.com' } });
  });
});
