/**
 * D3 P2 (Redis anywhere): `REDIS_URL` (`redis://` or `rediss://`, with an optional ACL user, password and database number) is split
 * into the same parts the individual REDIS_* variables give. Pure - `config/env.ts` applies it, so every consumer keeps reading
 * `env.REDIS_HOST` and friends.
 */
export interface RedisUrlParts {
  host: string;
  port: number;
  username?: string;
  password?: string;
  db?: number;
  tls: boolean;
}

export const parseRedisUrl = (raw: string | undefined): RedisUrlParts | null => {
  const value = raw?.trim();
  if (!value) return null;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error('REDIS_URL is not a valid address (expected redis://[user:password@]host[:port][/db] or rediss://...)');
  }
  if (url.protocol !== 'redis:' && url.protocol !== 'rediss:') throw new Error('REDIS_URL must start with redis:// or rediss://');
  if (!url.hostname) throw new Error('REDIS_URL has no host');
  const dbText = url.pathname.replace(/^\//, '');
  const db = dbText === '' ? undefined : Number(dbText);
  if (db !== undefined && (!Number.isInteger(db) || db < 0)) throw new Error('REDIS_URL database must be a whole number, for example /0');
  return {
    host: url.hostname.replace(/^\[|\]$/g, ''),
    port: url.port ? Number(url.port) : 6379,
    ...(url.username ? { username: decodeURIComponent(url.username) } : {}),
    ...(url.password ? { password: decodeURIComponent(url.password) } : {}),
    ...(db !== undefined ? { db } : {}),
    tls: url.protocol === 'rediss:',
  };
};
