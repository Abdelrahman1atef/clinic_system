import path from 'node:path';

/** T021 (079 WP-27): the Windows proof's own runner. One test, one worker, and no web server - the fixture is started by the script. */
export default {
  testDir: path.join(import.meta.dirname),
  testMatch: '*.spec.mjs',
  timeout: 180000,
  expect: { timeout: 30000 },
  workers: 1,
  reporter: [['list']],
};
