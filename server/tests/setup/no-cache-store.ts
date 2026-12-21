/**
 * #360: the profile a clinic install runs - one service, its database, and no Redis at all.
 *
 * Set from a module imported *first*, not from a statement at the top of a test file: ts-jest compiles the imports to `require` calls above every other
 * statement, so `process.env.CACHE_STORE = 'none'` written in the test file itself would run after `src/config/env` had already read the default. A file listed
 * before the app's own imports runs before them.
 */
process.env.CACHE_STORE = 'none';
