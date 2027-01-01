/**
 * T021 (079 WP-27) and T029 (079 WP-06, the machine that joins): the address this shell opens.
 *
 * Two sources, in one order, and no third:
 *
 *   1. **what the join recorded** - `%ProgramData%\KelanCare\clinic-address.json`, written by the installer's join when this machine joined a
 *      clinic that was built somewhere else, and by nothing else;
 *   2. **what the build compiled in** - `src/generated/address.json`, written by `scripts/embed-address.mjs`, which refuses a build without one.
 *
 * With neither, the shell refuses to open the clinic rather than guess.
 *
 * **Why a recorded address is allowed here, when this file used to say the address is not a setting.** `desktop/address.md` §1(c) is the reason
 * the address was compiled in: `ca.js` and `installer/trust-root.ps1` each make exactly one request with certificate verification off - the read of
 * the local authority's root over the connection that root is meant to make trustworthy - so an address anyone could write would let them point
 * that request at their own server and offer their own root.
 *
 * A joining machine changes that only in the one way that survives the argument: the pairing code carries the fingerprint of the root the host
 * will serve (`server/src/modules/device/device.service.ts`), the join fetches the root from the recorded address and **refuses** when it does not
 * match, and the record is written by the join into a directory only SYSTEM and Administrators can write - the same ACLs as the rest of
 * `Configuration` - and readable by `Users`, because the shell that opens it runs as the person using the machine and not as an administrator.
 * The fingerprint is the value a hijacked name cannot fake, which is why the record is safe to read and why nothing else may write it. The
 * decision and the two options are recorded on the multi-device issue (#492).
 *
 * **Why every refusal is an `AddressProblem`.** A record that exists and cannot be read is a state a clinic's machine can reach - an ACL from an
 * older join, a profile restored from another machine, a disk that answers oddly - and the first version of this file made it a thrown error at
 * module load, which Electron shows as an "Uncaught Exception" dialog with a stack trace and no window (#1244). `main.js` turns an
 * `AddressProblem` into a page that says, in Arabic and English, that this computer could not read which clinic it belongs to, and what to do
 * about it. The messages below are unchanged: they are what the page and the log quote.
 */
const fs = require('node:fs');
const path = require('node:path');
const { checkAddress } = require('./address-rules');

/** The record's file name, in the directory the installer already owns (`ca.js` keeps its marker beside it). */
const RECORD_FILE = 'clinic-address.json';

/**
 * A reason this machine has no address, as a value the shell can show rather than an exception it dies of.
 *
 * `code` is the stable name - the page and the tests quote it - and `detail` is what a person reads: the file and the code the filesystem gave.
 */
class AddressProblem extends Error {
  constructor(code, message, detail) {
    super(message);
    this.name = 'AddressProblem';
    this.code = code;
    this.detail = detail ?? null;
  }
}

/** Where the join writes, and the only place this reads. `ProgramData` is what the installer writes under; the literal is the Windows default. */
function recordedFile() {
  const programData = process.env.ProgramData ?? 'C:\\ProgramData';
  return path.join(programData, 'KelanCare', RECORD_FILE);
}

/**
 * The address the join recorded, or `null` when this machine was not joined to another clinic's host.
 *
 * A record that exists and cannot be read is a refusal, not a fallback: a file that is present and unreadable is a machine whose state is not what
 * it says, and starting on the compiled address instead would open the clinic's address on a workstation that was built for a different one.
 */
function readRecorded(file) {
  let text;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw new AddressProblem(
      'record-unreadable',
      `the recorded clinic address could not be read (${file}): ${error.code ?? error.message}`,
      { file, reason: error.code ?? error.message },
    );
  }
  let record;
  try {
    record = JSON.parse(text);
  } catch (error) {
    throw new AddressProblem('record-not-json', `the recorded clinic address is not JSON (${file}): ${error.message}`, { file });
  }
  // The same rule the build applies to the address it compiles: https, an origin, no path, no credentials. One definition, so a recorded address
  // cannot be a shape the build would have refused.
  const checked = checkAddress(record?.address);
  if (!checked.ok) {
    throw new AddressProblem('record-refused', `the recorded clinic address was refused (${checked.problem}): ${file}`, {
      file,
      problem: checked.problem,
    });
  }
  return checked.address;
}

/** What `scripts/embed-address.mjs` compiled in. A build with no address refuses to open the clinic, as it always has. */
function compiledAddress() {
  let compiled;
  try {
    compiled = require('./generated/address.json');
  } catch (error) {
    throw new AddressProblem(
      'build-has-no-address',
      `this build has no clinic address (${error.code ?? error.message}): run \`npm run address\` with CLINIC_ADDRESS set, then package`,
    );
  }
  if (typeof compiled.address !== 'string' || compiled.address === '') {
    throw new AddressProblem('build-has-no-address', 'this build has no clinic address: src/generated/address.json holds no address');
  }
  return compiled.address;
}

/**
 * The order, as a function so both branches are testable without a Windows installation: `recorded` first, `compiled` second, and a refusal when
 * neither exists. `undefined` means "read it from disk", which is what the shell does; a test passes the values it means.
 */
function resolveAddress({ recorded, compiled } = {}) {
  const fromRecord = recorded === undefined ? readRecorded(recordedFile()) : recorded;
  if (typeof fromRecord === 'string' && fromRecord !== '') return fromRecord;
  const fromBuild = compiled === undefined ? compiledAddress() : compiled;
  if (typeof fromBuild !== 'string' || fromBuild === '') {
    throw new AddressProblem('no-address', 'this machine has no clinic address: no join recorded one, and this build has none');
  }
  return fromBuild;
}

/**
 * The same resolution, as an answer instead of a throw: `{ ok: true, address }`, or `{ ok: false, problem: { code, message, detail } }`.
 *
 * This is what `main.js` calls before it opens a window. Only an `AddressProblem` becomes an answer - anything else is a fault in this file and is
 * thrown as it is, because a shell that quietly showed a page for a bug it does not understand would hide the next defect as well as this one.
 */
function resolveAddressOrProblem(options) {
  try {
    return { ok: true, address: resolveAddress(options), problem: null };
  } catch (error) {
    if (!(error instanceof AddressProblem)) throw error;
    return { ok: false, address: null, problem: { code: error.code, message: error.message, detail: error.detail } };
  }
}

// A getter rather than a value: a caller that destructures `ADDRESS` gets the refusal at that moment, while a test can require this file without
// an installation behind it and call `resolveAddress` with the two inputs it means. `main.js` no longer destructures it - it asks for the answer
// above, because a throw at module load is a dialog instead of a window.
module.exports = {
  get ADDRESS() { return resolveAddress(); },
  AddressProblem,
  RECORD_FILE,
  recordedFile,
  readRecorded,
  resolveAddress,
  resolveAddressOrProblem,
};
