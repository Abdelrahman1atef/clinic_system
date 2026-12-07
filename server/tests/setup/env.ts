import path from 'path';
import os from 'os';
import dotenv from 'dotenv';
import Redis from 'ioredis';
import { RedisConnection } from 'bullmq';

/**
 * Loaded by Jest `setupFiles` before every test file (and imported by the
 * global setup). Forces the test environment and refuses to run against
 * anything but a *_test database (FR-024).
 *
 * 026 (CI shards, R23): a shard sets its own `DATABASE_URL` and `REDIS_DB` before Jest starts (one database and one
 * Redis index per shard) — those two must survive `.env.test`'s `override: true`, so they are saved first and
 * restored after loading the file when they were already present in the environment. This module must be the
 * first thing imported wherever it matters (global-setup.ts imports it before `@prisma/client`, which auto-loads
 * `server/.env` on its own first import and would otherwise be mistaken for a CI-set value).
 */
const preset = {
  // 028: once derived, TEST_DATABASE_URL (the owner / superuser connection) survives into the Jest workers, whose own
  // DATABASE_URL has by then been pointed at the application role.
  DATABASE_URL: process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL,
  REDIS_DB: process.env.REDIS_DB,
};
dotenv.config({ path: path.resolve(__dirname, '../../.env.test'), override: true });
if (preset.DATABASE_URL !== undefined) process.env.DATABASE_URL = preset.DATABASE_URL;
if (preset.REDIS_DB !== undefined) process.env.REDIS_DB = preset.REDIS_DB;
process.env.NODE_ENV = 'test';
// D3 P1: roles are cluster-wide and this server holds several test databases (other sessions' branches are not all migrated to the bypass
// policies yet) - the global setup must not take BYPASSRLS away from clinic_bypass. The policy-only route is proven with a role that never
// had the attribute (tests/rls/bypass-policies.test.ts) and on a throwaway cluster owned by a non-superuser (tests/rls/managed-owner).
process.env.DB_KEEP_BYPASSRLS = 'true';
// 028 (rule 22): the owner / admin second-factor requirement is exercised by tests/mfa; every other test signs in with a password only.
process.env.MFA_ENFORCE_PRIVILEGED = 'false';
// 031 (G15): public writes need a solved proof-of-work challenge — keep the work tiny in tests.
process.env.POW_MAX_NUMBER = '50';

// 012-documents: keep test uploads out of the development UPLOAD_DIR. Always overridden: the global setup imports
// Prisma first, which loads server/.env (UPLOAD_DIR=./uploads), and the global setup empties this folder on every run.
// TEST_UPLOAD_DIR picks another throw-away folder.
export const TEST_UPLOAD_DIR =
  process.env.TEST_UPLOAD_DIR ?? path.join(os.tmpdir(), 'clinic-system-test-uploads');
process.env.UPLOAD_DIR = TEST_UPLOAD_DIR;

export const assertTestDatabase = (url: string | undefined): string => {
  if (!url) {
    throw new Error('DATABASE_URL is not set; tests need server/.env.test');
  }
  const dbName = url.replace(/\?.*$/, '').split('/').pop() ?? '';
  if (!/_test$/.test(dbName)) {
    throw new Error(
      `Refusing to run tests: DATABASE_URL must point to a *_test database (got "${dbName}").`
    );
  }
  return url;
};

export const TEST_DATABASE_URL = assertTestDatabase(process.env.DATABASE_URL);

/**
 * 028 (research R1): the suite runs as the application role (`clinic_app`, no bypass) so row-level security applies to
 * every query; the audited bypass client connects as `clinic_bypass`; migrations and the fixtures client
 * (tests/setup/db.ts — truncation, fixtures) stay on the owner connection above.
 */
export const TEST_DB_ROLE_PASSWORD = process.env.TEST_DB_ROLE_PASSWORD ?? 'clinic_test';
const asRole = (role: string): string => {
  const url = new URL(TEST_DATABASE_URL);
  url.username = role;
  url.password = TEST_DB_ROLE_PASSWORD;
  return url.toString();
};
export const TEST_APP_DATABASE_URL = asRole('clinic_app');
export const TEST_BYPASS_DATABASE_URL = asRole('clinic_bypass');
process.env.TEST_DATABASE_URL = TEST_DATABASE_URL;
process.env.DATABASE_URL = TEST_APP_DATABASE_URL;
process.env.DATABASE_BYPASS_URL = TEST_BYPASS_DATABASE_URL;
process.env.DATABASE_MIGRATION_URL = TEST_DATABASE_URL;

// BullMQ's lazy CommonJS require can be unavailable inside Jest's module VM.
// Supply the same ioredis adapter it would load itself, using our direct dependency.
type BullMqRedisClient = ReturnType<NonNullable<typeof RedisConnection.clientFactory>>;
const { createIORedisClient } = require('bullmq/dist/cjs/classes/ioredis-client') as {
  createIORedisClient: (client: Redis) => BullMqRedisClient;
};
RedisConnection.clientFactory = (options) => createIORedisClient(new Redis(options));
