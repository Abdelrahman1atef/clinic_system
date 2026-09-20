import path from 'path';
import dotenv from 'dotenv';

/**
 * Loaded by Jest `setupFiles` before every test file (and imported by the
 * global setup). Forces the test environment and refuses to run against
 * anything but a *_test database (FR-024).
 */
dotenv.config({ path: path.resolve(__dirname, '../../.env.test'), override: true });
process.env.NODE_ENV = 'test';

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
