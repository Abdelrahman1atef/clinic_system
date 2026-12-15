/** @type {import('jest').Config} */
module.exports = {
  testEnvironment: 'node',
  roots: ['<rootDir>/tests'],
  testMatch: ['**/*.test.ts'],
  // Transpile only: ts-jest's default type-checks every file it transforms, which was a ~11.7 s per-file floor on every
  // one of the 710 test files (median 18.3 s, and only a 0.17 correlation between a file's duration and how many cases it
  // holds - the time was setup, not assertions; #50). That check duplicates the `lint-types` job, which runs
  // `tsc --noEmit -p tsconfig.json && tsc --noEmit -p tsconfig.test.json` over `src/**` and `tests/**` in ~2.5 minutes.
  // Nothing escapes it: every file jest runs is under `tests/`, `tsconfig.test.json` includes `src/**` and `tests/**`
  // with no `exclude`, the transform only matches `.ts` (no `.js` under tests/), and the code has no `const enum`,
  // `namespace` or `export =` that would need type information at emit time.
  transform: {
    '^.+\\.ts$': ['ts-jest', { tsconfig: '<rootDir>/tsconfig.test.json', isolatedModules: true }],
  },
  setupFiles: ['<rootDir>/tests/setup/env.ts'],
  globalSetup: '<rootDir>/tests/setup/global-setup.ts',
  testTimeout: 20000,
  clearMocks: true,
};
