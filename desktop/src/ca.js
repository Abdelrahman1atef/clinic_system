/**
 * T029-01 (079 WP-06), step 2: the local certificate authority, on the machine that has to trust it.
 *
 * EDGE_MODE=local serves HTTPS from a certificate authority Caddy creates on the clinic's own machine (`deploy/modes/local.caddy`). Nothing
 * public signs it, so Windows refuses the server's certificate until that root is in the machine's trust store - and until then the shell's
 * window has nothing to show but the browser's own certificate error. This module stands between those two states.
 *
 * Where the install happens, and why: the root is added to the machine's store **during the install**, while the installer is already elevated
 * (`installer/trust-root.ps1`), so a clinic answers one Windows prompt for the whole product rather than one at first run. This module's
 * `install` is the fallback for the case that step could not run - the clinic's server was still starting, or the machine was installed by hand -
 * and it is the same two steps: write the certificate the server served, then `certutil -addstore` elevated, with Windows' own consent prompt as
 * the second gate.
 *
 * Four rules, unchanged from the Tauri shell this replaces, because they were never about the toolkit:
 *
 * 1. **Nothing is installed that has not been shown.** The root is read from the clinic's own server, fingerprinted, and the fingerprint is on
 *    screen before any install can be asked for. `install` takes the root that was displayed, not a fresh read, so the two cannot differ.
 * 2. **Nothing is installed without a click.** There is no first-run install and no repair at startup: the only caller of `install` is the
 *    command the page runs from its button.
 * 3. **It is reversible.** `remove` takes the same certificate out again by the thumbprint the install addressed it by, and the page prints that
 *    command before it is pressed. The installer's marker file is what lets an uninstall remove the root the install added - and only that one.
 * 4. **A record is a claim, not a state.** The marker the installer writes is never the answer to "is this machine trusting the clinic"; the
 *    store is (`stateOf`). A file that says "installed" while the store has nothing is reported as untrusted, with the disagreement named.
 */
const { execFile } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const https = require('node:https');
const path = require('node:path');
const { promisify } = require('node:util');

const run = promisify(execFile);

/**
 * Where the local edge serves the authority's root (`deploy/Caddyfile`, `@localCaRoot`).
 *
 * One constant because two files have to agree on it, and `tests/ca-route.test.mjs` fails when the Caddyfile stops serving this path.
 */
const CA_ROOT_PATH = '/local-ca.crt';

/** A server that is not up, or a name that does not resolve, must answer with a reason rather than leave the page loading forever. */
const FETCH_TIMEOUT_MS = 8000;

/** The file name the certificate is written under, which the page prints so a clinic can install it by hand if elevation is refused. */
const CERTIFICATE_FILE = 'clinic-local-ca.crt';

/**
 * The installer's record of what it added: `%ProgramData%\KelanCare\trusted-root.json`.
 *
 * Written by `installer/trust-root.ps1` while the installer is elevated, and by `install` below when that step could not run. Read by
 * `stateOf` as a claim, and by the uninstaller as the one thing it is allowed to remove.
 */
function markerFile() {
  const programData = process.env.ProgramData ?? 'C:\\ProgramData';
  return path.join(programData, 'KelanCare', 'trusted-root.json');
}

/** What the marker says, or `null` when there is none - which is not an error, and is the state of a machine installed by hand. */
function readMarker(file) {
  let text;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch {
    return null;
  }
  try {
    const parsed = JSON.parse(text.replace(/^\uFEFF/, ''));
    return typeof parsed === 'object' && parsed !== null ? parsed : null;
  } catch {
    // A marker that cannot be parsed is not a claim about anything: treated as absent rather than as an install this product can remove.
    return null;
  }
}

/**
 * Forget a record that names this certificate, after the app removed it again.
 *
 * Only when the marker names the thumbprint that was just removed: a marker for a different certificate is not this call's to delete.
 */
function forgetInstall(file, sha1) {
  const marker = readMarker(file);
  if (marker === null || marker.thumbprint !== sha1) return false;
  try {
    fs.unlinkSync(file);
    return true;
  } catch {
    return false;
  }
}

/** Write the marker after an install this app performed. Best effort: `%ProgramData%` may not be writable by the user who is running the app. */
function recordInstall(file, entry) {
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, `${JSON.stringify({ ...entry, by: 'app', installedAt: new Date().toISOString() }, null, 2)}\n`);
    return true;
  } catch {
    return false;
  }
}

/**
 * The state of this machine's trust, and what the installer's record says about it.
 *
 * Pure, so all four answers are asserted in `tests/ca-route.test.mjs` rather than described here:
 *  - `unreachable` - no certificate could be read, so there is nothing to show and nothing to install;
 *  - `unknown` - the root was read, but this build cannot read the machine's store (a development build off Windows);
 *  - `trusted` / `untrusted` - the store was read, and the served root is or is not in it.
 *
 * `listed` is the store's listing already normalized by `storeListing`, or `null` when the store could not be read at all. The marker decides
 * nothing: it is reported next to the state, with the two facts that make it a claim rather than an answer - whether it names the certificate
 * that was just served, and whether the store actually holds it.
 */
function stateOf(served, listed, marker) {
  const record =
    marker === null
      ? null
      : {
          installedAt: typeof marker.installedAt === 'string' ? marker.installedAt : null,
          by: marker.by === 'installer' || marker.by === 'app' ? marker.by : null,
          thumbprint: typeof marker.thumbprint === 'string' ? marker.thumbprint : null,
          matchesServed: served !== null && marker.thumbprint === served.sha1,
          inStore: listed !== null && typeof marker.thumbprint === 'string' ? listed.includes(marker.thumbprint.toLowerCase()) : false,
        };
  if (served === null) return { state: 'unreachable', record };
  if (listed === null) return { state: 'unknown', record };
  return { state: listed.includes(served.sha1.toLowerCase()) ? 'trusted' : 'untrusted', record };
}

/**
 * Read the authority's root from the address this build opens.
 *
 * The single request in this build that skips certificate verification. It is a trust-on-first-use decision, taken deliberately: this computer
 * cannot verify a certificate it has not been told about yet, and the only alternative is showing the clinic a browser error page with no next
 * step in it. What comes back is not trusted on that basis - it is fingerprinted, the fingerprint is put on screen, and the SHA-256 shown is the
 * value `deploy/local/trust-root.sh` prints on the server, so a person compares the two before anything is installed. That comparison is the
 * actual check; the display is what makes it possible.
 *
 * The address is the one compiled into this build and the path is the one constant above, which is what bounds skipping verification here: one
 * request, one address, one file, no redirects followed, no URL from the page. `tests/ca-route.test.mjs` counts this flag in the whole tree and
 * names the file and the line it allows, so a second unverified request cannot appear quietly.
 */
async function fetchRoot(address) {
  const url = new URL(CA_ROOT_PATH, address);
  const body = await httpsGet(url);
  const pem = body.toString('utf8');
  const der = decodePem(pem);
  return { pem, der, sha256: fingerprint(der), sha1: thumbprint(der) };
}

/**
 * A network failure in words a person at a clinic can act on.
 *
 * The raw error is `getaddrinfo ENOTFOUND clinic.local`, which tells the person standing at the machine nothing. The page's Arabic already says
 * what to do; this is the line underneath it that whoever helps them reads.
 */
function describeNetworkError(error) {
  const code = error?.code;
  if (code === 'ENOTFOUND' || code === 'EAI_AGAIN') {
    return "this machine could not find the clinic's name: the clinic's server is not running, or this computer has no hosts entry for it";
  }
  if (code === 'ECONNREFUSED') return "the clinic's server refused the connection: it is not running on this machine";
  if (code === 'ECONNRESET') return "the clinic's server closed the connection before answering";
  if (code === 'CERT_HAS_EXPIRED') return "the clinic's certificate has expired";
  return error instanceof Error ? error.message : String(error);
}

function httpsGet(url) {
  return new Promise((resolve, reject) => {
    let settled = false;
    let timer = null;
    const finish = (error, value) => {
      if (settled) return;
      settled = true;
      if (timer !== null) clearTimeout(timer);
      if (error) reject(error);
      else resolve(value);
    };
    const request = https.request(
      url,
      {
        method: 'GET',
        // The one unverified request in this build: the root, from the clinic's own server, at the address compiled in. See `fetchRoot`.
        rejectUnauthorized: false,
        headers: { accept: '*/*', 'accept-encoding': 'identity' },
      },
      (response) => {
        if (response.statusCode !== 200) {
          response.resume();
          finish(new Error(`the clinic's server answered ${response.statusCode} for ${CA_ROOT_PATH}`));
          return;
        }
        const chunks = [];
        response.on('data', (chunk) => chunks.push(chunk));
        response.on('end', () => finish(null, Buffer.concat(chunks)));
        response.on('error', (error) => finish(error));
      },
    );
    timer = setTimeout(() => {
      request.destroy();
      finish(new Error(`the server did not answer within ${FETCH_TIMEOUT_MS}ms`));
    }, FETCH_TIMEOUT_MS);
    request.on('error', (error) => finish(new Error(describeNetworkError(error))));
    request.end();
  });
}

/**
 * This machine's certificate store, as one lowercased string with the whitespace removed, or `null` when it cannot be read.
 *
 * Asked of the store the browser engine itself reads, by the thumbprint that store addresses a certificate by - not by re-implementing
 * certificate verification here, which would answer a different question and could disagree with the window in either direction. A listing that
 * does not contain the thumbprint answers "not trusted", which is the safe direction to be wrong in.
 *
 * `null` means this build cannot ask: the shell ships for Windows, and the store question is Windows'.
 */
async function storeListing() {
  if (process.platform !== 'win32') return null;
  try {
    const { stdout } = await run('certutil', ['-store', 'Root'], { maxBuffer: 16 * 1024 * 1024, windowsHide: true });
    return stdout.toLowerCase().replace(/\s+/g, '');
  } catch {
    return null;
  }
}

/** Whether this machine's trust store already holds this root, by the SHA-1 thumbprint the store addresses it by. */
async function isTrusted(sha1) {
  const listed = await storeListing();
  return listed === null ? null : listed.includes(sha1.toLowerCase());
}

/** The DER inside a PEM certificate, refusing anything that is not one. */
function decodePem(pem) {
  const begin = '-----BEGIN CERTIFICATE-----';
  const end = '-----END CERTIFICATE-----';
  const start = pem.indexOf(begin);
  if (start === -1) throw new Error("the server's answer is not a certificate: it has no BEGIN line");
  const from = start + begin.length;
  const stop = pem.indexOf(end, from);
  if (stop === -1) throw new Error("the server's answer is not a certificate: it has no END line");
  const body = pem.slice(from, stop).replace(/\s+/g, '');
  if (body === '') throw new Error('the certificate has no body');
  const der = Buffer.from(body, 'base64');
  if (der.length === 0) throw new Error('the certificate body is not base64');
  if (der[0] !== 0x30) throw new Error('the certificate body is not DER: it does not start with a SEQUENCE');
  return der;
}

/** SHA-256, uppercase hex with colons: the form on screen, and the form `trust-root.sh` prints on the server. */
function fingerprint(der) {
  return crypto.createHash('sha256').update(der).digest('hex').toUpperCase().match(/../g).join(':');
}

/** SHA-1, uppercase hex: the thumbprint the store addresses an entry by. */
function thumbprint(der) {
  return crypto.createHash('sha1').update(der).digest('hex').toUpperCase();
}

/**
 * The store entry this app addresses for this clinic: the certificate the install recorded, when the store still holds it, and the served root's
 * thumbprint otherwise.
 *
 * `remove` and the command the page prints both use this, so the button and the command always address the same certificate. That matters in the
 * case the two differ: a clinic's root re-created after the install leaves the served thumbprint naming nothing, and removing that would delete
 * nothing while the root the install added stayed trusted.
 */
function removalThumbprint(served, record) {
  if (record !== null && record.inStore && typeof record.thumbprint === 'string') return record.thumbprint;
  return served === null ? null : served.sha1;
}

/** The file `certutil` is given, and the file a person can install by hand if elevation is refused. */
async function writeCertificate(root, directory) {
  await fs.promises.mkdir(directory, { recursive: true });
  const file = path.join(directory, CERTIFICATE_FILE);
  await fs.promises.writeFile(file, root.pem, 'utf8');
  return file;
}

/** Install the root that was shown, from the certificate written next to the app. */
async function install(root, directory) {
  const file = await writeCertificate(root, directory);
  await runElevated(['-addstore', '-f', 'Root', file]);
  return file;
}

/** Take the same certificate out again, by the thumbprint the install addressed it by. */
async function remove(sha1) {
  await runElevated(['-delstore', 'Root', sha1]);
}

/**
 * The elevated command, as (program, arguments). Pure, so the arguments are asserted on a machine with no Windows on it; what this sandbox
 * cannot check is the elevation itself, not the command line.
 *
 * Elevation is the operating system's, through `Start-Process -Verb RunAs`: the prompt a clinic sees is Windows', not a box this app draws and
 * then ignores. `-Wait -PassThru` is what makes the exit code reachable, so a refusal is reported as a refusal instead of a success.
 */
function elevatedCertutil(args) {
  // Quotes and newlines because they end the quoting; `$` and the backtick because they are what PowerShell expands. Today each argument is
  // wrapped in a single-quoted literal, where `$` and a backtick are inert - the guard is what keeps that true if the wrapping ever changes, and
  // refusing them costs nothing a Windows profile name needs.
  const forbidden = ["'", '"', '$', '`', '\n', '\r'];
  const bad = args.find((arg) => forbidden.some((character) => arg.includes(character)));
  if (bad !== undefined) throw new Error(`an argument contains a character this command cannot carry: ${bad}`);
  // Each element carries its own double quotes, so `Start-Process` joins them into a command line in which a path with a space is still one
  // argument. Without them the array element is one string here and two arguments in the child, which is what a data folder under a profile name
  // with a space in it looks like.
  const list = args.map((arg) => `'"${arg}"'`).join(',');
  const script = `Start-Process -FilePath 'certutil.exe' -ArgumentList ${list} -Verb RunAs -Wait -PassThru | Select-Object -ExpandProperty ExitCode`;
  return { program: 'powershell', args: ['-NoProfile', '-NonInteractive', '-Command', script] };
}

async function runElevated(args) {
  // Built and then refused: the command line is the part that can be wrong on any platform, so it is constructed here too rather than only on
  // the one platform that runs it.
  const { program, args: argv } = elevatedCertutil(args);
  if (process.platform !== 'win32') {
    throw new Error("installing a certificate into this machine's trust store is a Windows step, and this build is not running on Windows");
  }
  const { stdout } = await run(program, argv, { windowsHide: true });
  const code = String(stdout).trim();
  if (code !== '0') throw new Error(`certutil did not complete (exit code ${code || 'unknown'}): the certificate is unchanged`);
  return code;
}

module.exports = {
  CA_ROOT_PATH,
  CERTIFICATE_FILE,
  decodePem,
  elevatedCertutil,
  fetchRoot,
  fingerprint,
  forgetInstall,
  install,
  isTrusted,
  markerFile,
  readMarker,
  recordInstall,
  removalThumbprint,
  remove,
  stateOf,
  storeListing,
  thumbprint,
  writeCertificate,
};
