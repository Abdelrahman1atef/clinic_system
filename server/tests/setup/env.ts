import path from 'path';
import os from 'os';
import dotenv from 'dotenv';
import Redis from 'ioredis';
import { RedisConnection } from 'bullmq';

/**
 * Loaded by Jest `setupFiles` before every test file (and imported by the
 * global setup). Requires an explicit, loopback-only worktree test database;
 * development DATABASE_URL is never accepted as a fallback.
 *
 * A test process sets `TEST_DATABASE_URL` and `TEST_DB_ROLE_PASSWORD` explicitly.
 * They must survive `.env.test`'s `override: true`, so they are saved first
 * and restored after loading the file.
 * `DATABASE_URL` alone is intentionally ignored. This module must be the
 * first thing imported wherever it matters (global-setup.ts imports it before `@prisma/client`, which auto-loads
 * `server/.env` on its own first import and would otherwise be mistaken for a CI-set value).
 */
const preset = {
  TEST_DATABASE_URL: process.env.TEST_DATABASE_URL,
  TEST_DB_ROLE_PASSWORD: process.env.TEST_DB_ROLE_PASSWORD,
  REDIS_DB: process.env.REDIS_DB,
};
dotenv.config({ path: path.resolve(__dirname, '../../.env.test'), override: true });
if (preset.TEST_DATABASE_URL !== undefined) process.env.TEST_DATABASE_URL = preset.TEST_DATABASE_URL;
if (preset.TEST_DB_ROLE_PASSWORD !== undefined) process.env.TEST_DB_ROLE_PASSWORD = preset.TEST_DB_ROLE_PASSWORD;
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

export const TEST_DATABASE_PREFIX = 'clinic_078_accounting_';
export const TEST_DATABASE_PORT = 5434;

export const assertTestDatabase = (url: string | undefined): string => {
  if (!url) throw new Error('TEST_DATABASE_URL is required; refusing to fall back to DATABASE_URL.');
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error('TEST_DATABASE_URL is invalid; refusing to start the test harness.');
  }
  const database = decodeURIComponent(parsed.pathname.slice(1).split('/')[0] ?? '').split('?')[0];
  if (!['postgres:', 'postgresql:'].includes(parsed.protocol) || !['localhost', '127.0.0.1', '::1'].includes(parsed.hostname)) {
    throw new Error('TEST_DATABASE_URL must use PostgreSQL on loopback; refusing remote database access.');
  }
  if (Number(parsed.port) !== TEST_DATABASE_PORT) {
    throw new Error(`TEST_DATABASE_URL must use the isolated worktree PostgreSQL port ${TEST_DATABASE_PORT}.`);
  }
  if (!new RegExp(`^${TEST_DATABASE_PREFIX}[a-z0-9_]+_test$`).test(database)) {
    throw new Error(`TEST_DATABASE_URL must name a ${TEST_DATABASE_PREFIX}<name>_test database.`);
  }
  return url;
};

export const TEST_DATABASE_URL = assertTestDatabase(process.env.TEST_DATABASE_URL);
export const TEST_DATABASE_NAME = new URL(TEST_DATABASE_URL).pathname.slice(1).split('/')[0];

export const assertTestDbRolePassword = (password: string | undefined): string => {
  if (!password) throw new Error('TEST_DB_ROLE_PASSWORD is required; refusing to create test roles with a fallback password.');
  return password;
};

/** Verify the connected PostgreSQL session before migrations, reset, or seed operations. */
export const assertTestDatabaseIdentity = async (client: {
  $queryRaw<T = unknown>(query: TemplateStringsArray, ...values: unknown[]): Promise<T>;
}, expectedDatabase = TEST_DATABASE_NAME): Promise<void> => {
  const rows = await client.$queryRaw<{ database_name: string }[]>`SELECT current_database() AS database_name`;
  if (rows[0]?.database_name !== expectedDatabase) {
    throw new Error('Connected PostgreSQL database identity does not match the approved test database.');
  }
};

/**
 * 028 (research R1): the suite runs as the application role (`clinic_app`, no bypass) so row-level security applies to
 * every query; the audited bypass client connects as `clinic_bypass`; migrations and the fixtures client
 * (tests/setup/db.ts — truncation, fixtures) stay on the owner connection above.
 */
export const TEST_DB_ROLE_PASSWORD = assertTestDbRolePassword(process.env.TEST_DB_ROLE_PASSWORD);
const asRole = (role: string): string => {
  const url = new URL(TEST_DATABASE_URL);
  url.username = role;
  url.password = TEST_DB_ROLE_PASSWORD;
  return url.toString();
};
export const TEST_APP_DATABASE_URL = asRole('clinic_app');
export const TEST_BYPASS_DATABASE_URL = asRole('clinic_bypass');
/** 079: the role the session and rate-limit stores connect as - two tables, nothing else. */
export const TEST_STORE_DATABASE_URL = asRole('app_session_store');
/** 079 (#279): the queue role - DML on `pgboss` and nothing in `public`, proven by connecting as it. */
export const TEST_QUEUE_DATABASE_URL = asRole('app_queue');
process.env.TEST_DATABASE_URL = TEST_DATABASE_URL;
process.env.DATABASE_URL = TEST_DATABASE_URL;
process.env.DATABASE_URL = TEST_APP_DATABASE_URL;
process.env.DATABASE_BYPASS_URL = TEST_BYPASS_DATABASE_URL;
process.env.DATABASE_MIGRATION_URL = TEST_DATABASE_URL;
// 079: the session and rate-limit stores connect as `app_session_store` and refuse to run without it (no fallback to the bypass client). The suite sets it so the
// store tests prove the store **as the role**; a deployment that forgets it is reported not-ready rather than served on a wider connection.
process.env.DATABASE_SESSION_STORE_URL = TEST_STORE_DATABASE_URL;

// BullMQ's lazy CommonJS require can be unavailable inside Jest's module VM.
// Supply the same ioredis adapter it would load itself, using our direct dependency.
type BullMqRedisClient = ReturnType<NonNullable<typeof RedisConnection.clientFactory>>;
const { createIORedisClient } = require('bullmq/dist/cjs/classes/ioredis-client') as {
  createIORedisClient: (client: Redis) => BullMqRedisClient;
};
RedisConnection.clientFactory = (options) => createIORedisClient(new Redis(options));
