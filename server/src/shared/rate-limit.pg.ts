import { Prisma, PrismaClient } from '@prisma/client';
import bypassDb from '../config/db-bypass';
import type { RateLimitResult, WindowResult } from './rate-limit-types';

/**
 * The local profile's rate limiter: the same fixed-window contract as the Redis one, in the database the clinic already has.
 *
 * The window is **fixed**, not sliding: `expires_at` is set when a window opens and a hit inside a live window leaves it alone, exactly as `EXPIRE ... NX` did. A
 * plain `EXPIRE` on every hit (or an upsert that moves `expires_at` each time) would give a caller a fresh allowance for as long as it kept trying, which is the
 * failure mode that makes a limit decorative.
 *
 * One statement per hit, so two workers hitting the same key at the same instant serialise on the row and get 1 and 2 - not 1 and 1.
 *
 * It runs on the bypass client because the limiter answers before any clinic is known (the sign-in and public routes are exactly where it matters), the same
 * reason the session store does.
 */
const SECONDS = (seconds: number) => Prisma.sql`(${seconds} * interval '1 second')`;

export interface LimiterStore {
  hit(key: string, limit: number, windowSeconds: number): Promise<RateLimitResult>;
  hitWindow(key: string, limit: number, windowSeconds: number): Promise<WindowResult>;
  peekWindow(key: string, limit: number): Promise<WindowResult>;
  releaseWindow(key: string): Promise<void>;
  sweepExpired(limit: number): Promise<number>;
  readonly kind: 'redis' | 'postgres';
}

/**
 * `client` exists for one reason: a test has to be able to hit the limiter from a **second connection**, which is what a second process is from the database's point
 * of view. Production passes nothing and gets the bypass client.
 */
export const postgresLimiter = (client: PrismaClient = bypassDb): LimiterStore => ({
  kind: 'postgres',

  async hitWindow(key, limit, windowSeconds) {
    const rows = await client.$queryRaw<{ count: number; reset_seconds: number }[]>`
      INSERT INTO rate_limit_windows AS w (key, count, expires_at)
      VALUES (${key}, 1, now() + ${SECONDS(windowSeconds)})
      ON CONFLICT (key) DO UPDATE SET
        count = CASE WHEN w.expires_at <= now() THEN 1 ELSE w.count + 1 END,
        expires_at = CASE WHEN w.expires_at <= now() THEN now() + ${SECONDS(windowSeconds)} ELSE w.expires_at END
      RETURNING count, ceil(extract(epoch FROM (expires_at - now())))::int AS reset_seconds`;
    const row = rows[0];
    return {
      allowed: row.count <= limit,
      remaining: Math.max(0, limit - row.count),
      resetSeconds: row.reset_seconds > 0 ? row.reset_seconds : windowSeconds,
    };
  },

  async hit(key, limit, windowSeconds) {
    const { allowed, remaining } = await this.hitWindow(key, limit, windowSeconds);
    return { allowed, remaining };
  },

  async peekWindow(key, limit) {
    const rows = await client.$queryRaw<{ count: number; reset_seconds: number }[]>`
      SELECT count, ceil(extract(epoch FROM (expires_at - now())))::int AS reset_seconds
      FROM rate_limit_windows WHERE key = ${key} AND expires_at > now()`;
    if (rows.length === 0) return { allowed: true, remaining: limit, resetSeconds: 0 };
    const row = rows[0];
    return { allowed: row.count < limit, remaining: Math.max(0, limit - row.count), resetSeconds: row.reset_seconds > 0 ? row.reset_seconds : 0 };
  },

  async releaseWindow(key) {
    await client.$executeRaw`
      UPDATE rate_limit_windows SET count = GREATEST(count - 1, 0)
      WHERE key = ${key} AND expires_at > now() AND count > 0`;
  },

  async sweepExpired(limit) {
    return client.$executeRaw`
      DELETE FROM rate_limit_windows WHERE key IN (
        SELECT key FROM rate_limit_windows WHERE expires_at <= now() LIMIT ${limit})`;
  },
});
