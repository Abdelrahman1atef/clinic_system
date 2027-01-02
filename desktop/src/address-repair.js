/**
 * T029 (079 WP-06): repairing a workstation whose clinic has moved.
 *
 * The record and the hosts line are copies of the host's address, and DHCP can move it. `desktop/installer/repair-address.ps1` is the repair - it asks
 * the network where the name answers now and refuses unless that place serves the root the record was accepted at. This file is the shell's half: the
 * elevated command that runs it, what its exit code means, and the one line the log gets afterwards.
 *
 * **Why the shell cannot do it itself.** The record lives in `%ProgramData%\Kelancare` with SYSTEM and Administrators as its writers and Users as its
 * only readers (#1244, #1245), and the hosts file is writable by administrators alone. That is deliberate - a record a standard user could rewrite is
 * a record that could point this machine at another clinic - so the repair runs elevated and re-does the verification itself rather than trusting
 * anything this process decided.
 *
 * **Why it is not automatic.** A repair rewrites a trust input, so it happens because a person asked for it, on a page that says what it will do. The
 * shell's job is to make asking one click, and to say afterwards what changed.
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

/** The script, staged beside `join-lib.ps1` in the installation's `resources` folder by the manifest in `package.json`. */
const SCRIPT = 'repair-address.ps1';

/**
 * What each exit code means, as a word rather than a number. 0 repaired, 2 refused - the name answers with a root this machine does not trust - 3
 * nothing to repair, which is not a failure (a clinic that has not moved and a machine that already points at it both land there), and 4 cannot be
 * repaired here, which is the address-named record and needs a re-join.
 */
function classify(code) {
  if (code === 0) return 'repaired';
  if (code === 2) return 'refused';
  if (code === 3) return 'nothing';
  // 4 is its own answer rather than "nothing to repair": the record names the clinic by address, so there is no name to ask the network about and
  // the machine needs a person to run the setup again. One of those means the machine is fine and the other means somebody has to do something.
  if (code === 4) return 'cannot';
  return 'failed';
}

/**
 * The command that runs the repair elevated, as a value - so the shape can be asserted on any platform.
 *
 * The argument rule is `ca.js`'s, for the same reason: a quote, a `$`, a backtick or a newline in a value would end the quoting and become code in a
 * process that runs as an administrator. Each argument carries its own double quotes so a path with a space stays one argument in the child.
 */
function elevatedRepairCommand(scriptPath, dataRoot, outputFile) {
  const forbidden = ["'", '"', '$', '`', '\n', '\r'];
  for (const value of [scriptPath, dataRoot, outputFile]) {
    if (typeof value !== 'string' || value === '') throw new Error('the repair needs a script path, a data root and a file to write its output to');
    const bad = forbidden.find((character) => value.includes(character));
    if (bad !== undefined) throw new Error(`a value contains a character this command cannot carry: ${bad}`);
  }
  const list = [
    `'-NoProfile'`,
    `'-ExecutionPolicy'`,
    `'Bypass'`,
    `'-File'`,
    `'"${scriptPath}"'`,
    `'-DataRoot'`,
    `'"${dataRoot}"'`,
  ].join(',');
  const script =
    `Start-Process -FilePath 'powershell' -ArgumentList ${list} -Verb RunAs -Wait -PassThru ` +
    `-RedirectStandardOutput '"${outputFile}"' -RedirectStandardError '"${outputFile}.err"' ` +
    `| Select-Object -ExpandProperty ExitCode`;
  return { program: 'powershell', args: ['-NoProfile', '-NonInteractive', '-Command', script] };
}

/**
 * Where the script is. Packaged, the manifest in `package.json` stages it in the installation's `resources` folder beside `join-lib.ps1`; from a
 * checkout it is read where the installer keeps it. The same two places `ca.js` reads its own script from.
 */
function scriptPath({ packaged, resourcesPath, here }) {
  return packaged ? path.join(resourcesPath, SCRIPT) : path.join(here, '..', 'installer', SCRIPT);
}

/**
 * The command that only asks what the repair would do, at this user's own privilege - `-Check` writes nothing, so it needs no elevation and raises
 * no prompt.
 *
 * It exists so the prompt is asked for the case that has something to repair. A clinic whose host is switched off answers nothing on the wire, and
 * the answer to that is "nothing to do", not a permission dialog on every workstation that noticed.
 */
function checkCommand(scriptPath, dataRoot) {
  const forbidden = ["'", '"', '$', '`', '\n', '\r'];
  for (const value of [scriptPath, dataRoot]) {
    if (typeof value !== 'string' || value === '') throw new Error('the check needs a script path and a data root');
    const bad = forbidden.find((character) => value.includes(character));
    if (bad !== undefined) throw new Error(`a value contains a character this command cannot carry: ${bad}`);
  }
  return {
    program: 'powershell',
    args: ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', scriptPath, '-DataRoot', dataRoot, '-Check'],
  };
}

/**
 * The marker that says this computer has already been told its clinic moved: one file in the app's own per-user folder, which is the only place a
 * standard user can write. It exists because the screen line is for the first time - a person needs to know the address changed under them once, and
 * a notice on every launch afterwards is a notice people learn to click past.
 */
function noticeFile(userDataPath) {
  return path.join(userDataPath, 'address-repair-notice.json');
}

function noticeShown(file) {
  try {
    return fs.statSync(file).isFile();
  } catch {
    return false;
  }
}

function markNotice(file) {
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify({ at: new Date().toISOString() }) + '\n', 'utf8');
  } catch {
    // A notice that cannot be recorded is shown again next time, which is the safe direction: a person sees the line twice rather than never.
  }
}

/**
 * The two addresses the repair wrote, read back out of its own last line - `old -> new`.
 *
 * The screen says what changed and needs the two values, and the script prints them once, in a line written for a person. Reading them back rather
 * than making the script speak a second language keeps the script's output the one place a repair describes itself; when the line is not there (an
 * older script, a run that stopped early) the answer is null and the page says the record changed without naming addresses, which is still true.
 */
function addressesFrom(output) {
  const match = /repair:\s*(\S+)\s*->\s*(\S+?);/.exec(String(output ?? ''));
  if (match === null) return null;
  return { from: match[1], to: match[2] };
}

/** What the repair printed, trimmed, or an empty string when it printed nothing readable. */
function readOutput(outputFile) {
  try {
    return String(fs.readFileSync(outputFile, 'utf8')).trim();
  } catch {
    return '';
  }
}

/**
 * Run the repair and say what happened, in one line, for the log.
 *
 * `run` is `child_process.run` in the app and a stand-in in the tests; `now` is there so the temp file's name is predictable in a case.
 */
async function repair({ scriptPath, dataRoot, run, check = false, now = Date.now }) {
  // The check writes nothing, so it runs at this user's privilege and reports what it found. `would` is the word for "there is something to
  // repair": the caller asks Windows for elevation only after reading it.
  if (check) {
    const { program, args } = checkCommand(scriptPath, dataRoot);
    try {
      const result = await run(program, args, { windowsHide: true });
      return { outcome: 'would', code: 0, output: String(result.stdout ?? '').trim(), detail: '' };
    } catch (error) {
      const code = typeof error.code === 'number' ? error.code : -1;
      return { outcome: classify(code), code, output: String(error.stdout ?? '').trim(), detail: '' };
    }
  }
  const outputFile = path.join(os.tmpdir(), `kelancare-repair-${now()}.txt`);
  const { program, args } = elevatedRepairCommand(scriptPath, dataRoot, outputFile);
  let stdout = '';
  try {
    const result = await run(program, args, { windowsHide: true });
    stdout = String(result.stdout ?? '').trim();
  } catch (error) {
    // A refused elevation lands here: `Start-Process -Verb RunAs` answers with an error when the person says no, and that is a person's choice
    // rather than a fault, so it is reported as one.
    return { outcome: 'declined', code: null, output: '', detail: error instanceof Error ? error.message : String(error) };
  }
  const code = Number.parseInt(stdout, 10);
  const output = readOutput(outputFile);
  for (const file of [outputFile, `${outputFile}.err`]) {
    try {
      fs.unlinkSync(file);
    } catch {
      // Nothing to remove: the child never wrote it, which is itself information the output already carries.
    }
  }
  return { outcome: classify(Number.isFinite(code) ? code : -1), code: Number.isFinite(code) ? code : null, output, detail: '' };
}

/** The line the log gets. Old and new, because a repair nobody can explain three weeks later is a support call. */
function describe(result) {
  if (result.outcome === 'repaired') return `the clinic moved and this computer was repaired: ${result.output || 'the record was rewritten'}`;
  if (result.outcome === 'refused') return `the clinic's name answered with a root this computer does not trust, so nothing was changed: ${result.output || 'no detail was recorded'}`;
  if (result.outcome === 'would') return `the clinic moved and this computer can be repaired: ${result.output || 'the repair would write a new address'}`;
  if (result.outcome === 'nothing') return `no repair was needed: ${result.output || 'nothing to repair'}`;
  if (result.outcome === 'cannot') return `this computer cannot be repaired from here: ${result.output || 'the record names the clinic by address, so there is no name to ask the network about'}`;
  if (result.outcome === 'declined') return `the repair was not run: ${result.detail || 'elevation was refused'}`;
  return `the repair did not complete: ${result.output || result.detail || 'no detail was recorded'}`;
}

module.exports = { SCRIPT, addressesFrom, checkCommand, classify, describe, elevatedRepairCommand, markNotice, noticeFile, noticeShown, repair, scriptPath };
