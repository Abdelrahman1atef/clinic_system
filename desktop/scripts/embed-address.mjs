/**
 * T021 (079 WP-27): the customer's address is compiled into the build here, at the moment a build is configured, and never read at run time.
 *
 * The rules live in `scripts/address.mjs`, which this file calls - it does not re-implement them, so the rules that are tested are the rules a
 * shipped build obeys, and the value compiled in is the normalized one this program printed rather than the string a person typed.
 *
 * Two outputs, one value:
 *  - `src/generated/address.json`, which `src/address.js` reads and nothing else writes;
 *  - `installer/generated/trust-root.ps1`, the one script the installer runs while it is already elevated, with the same address in it.
 *
 * Both are generated rather than read from a configuration file at run time, for one reason: `src/ca.js` makes exactly one request with
 * certificate verification off, to the address compiled in. An address someone can edit is an address someone can point at their own server.
 *
 *   CLINIC_ADDRESS=https://clinic.local npm run address
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkAddress } from './address.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const raw = process.env.CLINIC_ADDRESS ?? '';
const result = checkAddress(raw);

if (!result.ok) {
  process.stderr.write(
    `CLINIC_ADDRESS was refused (${result.problem}): ${raw.trim() || '(not set)'}\n` +
      "It is required: the https address this customer's shell opens, for example https://clinic.local.\n" +
      'Set it for this build only - the address is compiled in, so a different customer is a different build.\n',
  );
  process.exit(1);
}

const app = path.join(root, 'src', 'generated');
fs.mkdirSync(app, { recursive: true });
fs.writeFileSync(path.join(app, 'address.json'), `${JSON.stringify({ address: result.address }, null, 2)}\n`);

const template = fs.readFileSync(path.join(root, 'installer', 'trust-root.ps1.in'), 'utf8');
const installer = path.join(root, 'installer', 'generated');
fs.mkdirSync(installer, { recursive: true });
fs.writeFileSync(path.join(installer, 'trust-root.ps1'), template.replaceAll('@@CLINIC_ADDRESS@@', result.address));

process.stdout.write(`${result.address}\n`);
