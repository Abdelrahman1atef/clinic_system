import fs from 'fs';
import os from 'os';
import path from 'path';
import { parseRedisUrl } from '../../src/config/redis-url';
import { checkEvictionPolicy } from '../../src/shared/redis-options';

/** D3 P2 (Redis anywhere, folds in OPS-10): one connection builder for the client and the queues, REDIS_URL, TLS with an optional CA, the eviction check. */
describe('parseRedisUrl', () => {
  it('reads host, port, ACL user, password and database; rediss turns TLS on', () => {
    expect(parseRedisUrl('redis://app:p%40ss@cache.internal:6380/2')).toEqual({ host: 'cache.internal', port: 6380, username: 'app', password: 'p@ss', db: 2, tls: false });
    expect(parseRedisUrl('rediss://:secret@managed.example.com')).toEqual({ host: 'managed.example.com', port: 6379, password: 'secret', tls: true });
    expect(parseRedisUrl('redis://localhost')).toEqual({ host: 'localhost', port: 6379, tls: false });
  });

  it('is null when empty, and refuses another scheme or a bad database', () => {
    expect(parseRedisUrl(undefined)).toBeNull();
    expect(parseRedisUrl('  ')).toBeNull();
    expect(() => parseRedisUrl('http://cache:6379')).toThrow(/redis:\/\/ or rediss:\/\//);
    expect(() => parseRedisUrl('not a url')).toThrow(/not a valid address/);
    expect(() => parseRedisUrl('redis://cache/abc')).toThrow(/database must be a whole number/);
  });
});

describe('redisConnectionOptions', () => {
  const NAMES = ['REDIS_URL', 'REDIS_HOST', 'REDIS_PORT', 'REDIS_PASSWORD', 'REDIS_USERNAME', 'REDIS_DB', 'REDIS_TLS', 'REDIS_TLS_CA_FILE'];
  const load = (vars: Record<string, string | undefined>) => {
    const saved: Record<string, string | undefined> = {};
    for (const name of NAMES) {
      saved[name] = process.env[name];
      delete process.env[name];
    }
    for (const [name, value] of Object.entries(vars)) if (value !== undefined) process.env[name] = value;
    try {
      let options: unknown;
      jest.isolateModules(() => {
        options = (require('../../src/shared/redis-options') as typeof import('../../src/shared/redis-options')).redisConnectionOptions();
      });
      return options as Record<string, unknown>;
    } finally {
      for (const name of NAMES) {
        if (saved[name] === undefined) delete process.env[name];
        else process.env[name] = saved[name];
      }
    }
  };

  it('uses the individual variables, and adds nothing TLS-related by default', () => {
    const o = load({ REDIS_HOST: 'redis.local', REDIS_PORT: '6390', REDIS_PASSWORD: 'pw', REDIS_DB: '3' });
    expect(o).toMatchObject({ host: 'redis.local', port: 6390, password: 'pw', db: 3 });
    expect(o).not.toHaveProperty('tls');
    expect(o).not.toHaveProperty('username');
  });

  it('REDIS_URL wins over the individual variables, and rediss:// turns TLS on with the host for the certificate check', () => {
    const o = load({ REDIS_URL: 'rediss://clinic:s3cret@managed.example.com:6380/1', REDIS_HOST: 'ignored', REDIS_PASSWORD: 'ignored' });
    expect(o).toMatchObject({ host: 'managed.example.com', port: 6380, username: 'clinic', password: 's3cret', db: 1, tls: { servername: 'managed.example.com' } });
  });

  it('REDIS_TLS=true with an ACL user, and a CA file for a private authority', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'redis-ca-'));
    try {
      const ca = path.join(dir, 'ca.pem');
      fs.writeFileSync(ca, 'PEM-BYTES');
      const o = load({ REDIS_HOST: 'redis.example.com', REDIS_TLS: 'true', REDIS_USERNAME: 'clinic', REDIS_TLS_CA_FILE: ca });
      expect(o).toMatchObject({ username: 'clinic' });
      expect((o.tls as { servername: string; ca: Buffer }).servername).toBe('redis.example.com');
      expect((o.tls as { ca: Buffer }).ca.toString()).toBe('PEM-BYTES');
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('checkEvictionPolicy', () => {
  const logs = () => ({ warn: jest.fn(), info: jest.fn() });

  it('says nothing when the policy is noeviction', async () => {
    const log = logs();
    expect(await checkEvictionPolicy({ config: async () => ['maxmemory-policy', 'noeviction'] }, log)).toBe('ok');
    expect(log.warn).not.toHaveBeenCalled();
  });

  it('warns for an evicting policy and names it', async () => {
    const log = logs();
    expect(await checkEvictionPolicy({ config: async () => ['maxmemory-policy', 'allkeys-lru'] }, log)).toBe('evicting');
    expect(log.warn).toHaveBeenCalledWith(expect.stringContaining('allkeys-lru'), { redis_maxmemory_policy: 'allkeys-lru' });
  });

  it('a service that forbids CONFIG is mentioned at info level and never throws', async () => {
    const log = logs();
    expect(await checkEvictionPolicy({ config: async () => { throw new Error('ERR unknown command CONFIG'); } }, log)).toBe('unknown');
    expect(log.warn).not.toHaveBeenCalled();
    expect(log.info).toHaveBeenCalled();
  });
});
