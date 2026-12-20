import path from 'node:path';

/** T021 (079 WP-27): the Windows proof's own runner. One worker, no web server - the fixture is started by the script. The step that calls it names
 * one spec, so what runs is that file's tests and nothing else. */
export default {
  testDir: path.join(import.meta.dirname),
  testMatch: '*.spec.mjs',
  timeout: 180000,
  expect: { timeout: 30000 },
  workers: 1,
  reporter: [['list']],
};
