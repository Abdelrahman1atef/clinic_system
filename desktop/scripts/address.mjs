/**
 * T021 (079 WP-27): the one address a customer's shell opens, and the rules it must satisfy before a build starts.
 *
 * The address is baked into the build (`scripts/embed-address.mjs` reads it from the environment and writes it into the app), so it is checked
 * here, at the moment a build is configured, rather than at run time on a machine nobody is watching. A wrong address in a shipped build is a
 * clinic whose product does not open, and it is not something the customer can fix.
 *
 * The rules are the ones the product already lives by, not new ones:
 * - `https`, because the API's guards refuse a non-https client address and `COOKIE_SECURE=false` - T029-01's trusted local certificate exists
 *   precisely so a local installation can satisfy that;
 * - no trailing slash and no path, because the shell opens the app root and a path would silently become the app's base;
 * - a host the clinic can reach, which is either its own local name or the hosted address - the shell does not get a second connection path.
 */
import path from 'node:path';
import rules from '../src/address-rules.js';

// The rules themselves live in `src/address-rules.js`, because the shell has to apply the same ones at run time and `build.files` ships
// `src/**` and not `scripts/**`. One implementation, imported rather than copied: a copy is a second definition of what a valid address is, and
// the two would drift the first time one of them changed.
export const checkAddress = rules.checkAddress;

/**
 * CLI mode, which is the point: the build step runs this file and uses its output, so the rules that are tested here are the rules a shipped binary
 * obeys. Printing the normalized address is deliberate - the compiled value is what this program decided, not the raw string a person typed.
 *
 *   node scripts/address.mjs https://clinic.local   -> prints https://clinic.local, exit 0
 *   node scripts/address.mjs http://clinic.local    -> prints not-https on stderr, exit 1
 */
// The exact file name, not a suffix: `embed-address.mjs` also ends with `address.mjs`, and a suffix test made the build step's own run fall
// through to this CLI with no argument and print `missing` instead of the address it had just checked.
const invokedDirectly = process.argv[1] && path.basename(process.argv[1]) === 'address.mjs';
if (invokedDirectly) {
  const result = checkAddress(process.argv[2]);
  if (result.ok) {
    process.stdout.write(result.address);
  } else {
    process.stderr.write(`${result.problem}\n`);
    process.exitCode = 1;
  }
}
