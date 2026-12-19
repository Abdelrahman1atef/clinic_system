import path from 'node:path';

/**
 * T021 (079 WP-27): the window test. One worker, because each test compiles an address in and launches the app - two at once would be two builds
 * of the same file.
 */
export default {
  testDir: path.join(import.meta.dirname, 'tests'),
  testMatch: '**/*.spec.mjs',
  timeout: 120000,
  expect: { timeout: 20000 },
  workers: 1,
  reporter: [['list']],
};
