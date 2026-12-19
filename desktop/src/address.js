/**
 * T021 (079 WP-27): the address this build opens, read from the value `scripts/embed-address.mjs` compiled in.
 *
 * There is no fallback, no environment variable and no configuration file. A build with no address refuses to start, and the file it reads is
 * written before the app is packaged - so the one unverified request in `ca.js` is pointed at a value only a rebuild can change. That is the
 * whole reason the address is not a setting; see `README.md`.
 */
let compiled;
try {
  compiled = require('./generated/address.json');
} catch (error) {
  throw new Error(
    `this build has no clinic address (${error.code ?? error.message}): run \`npm run address\` with CLINIC_ADDRESS set, then package`,
  );
}
if (typeof compiled.address !== 'string' || compiled.address === '') {
  throw new Error('this build has no clinic address: src/generated/address.json holds no address');
}

module.exports = { ADDRESS: compiled.address };
