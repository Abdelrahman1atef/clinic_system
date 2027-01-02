/**
 * T021 (079 WP-27): the shell. One window, one address compiled in at build time, no embedded server and no second client.
 *
 * The product is the clinic's own https address; this binary is a container for it. Electron rather than Tauri because Tauri renders with
 * Windows' WebView2, and the evergreen bootstrapper that installs WebView2 needs the internet - so a clinic machine that is offline, or locked
 * down, may not be able to install the product at all. Electron carries its own Chromium and opens on any Windows machine whatever its state.
 *
 * Four rules follow from #200's decisions, and the first three are enforced here rather than documented:
 *
 * 1. **The window never navigates off the customer's address, and anything that would is handed to the operating system.** A shell whose window
 *    can be sent to another origin is a browser with no address bar, and a link in a message is enough to send it there. Refusing the click
 *    outright would read as broken - a clinic clicks a lab's portal or a supplier's site - so the link opens in the system browser, where the
 *    address is visible, and the shell stays where it was built to stay. Only http and https are handed over: the opener performs no scope check
 *    of its own, so `file://`, `smb://` and custom schemes stop here.
 * 2. **There is no second connection path.** Reception and doctor machines still use a browser against the same server; the shell does not get
 *    its own API route, because a second path would mean a second set of guards.
 * 3. **A machine that does not trust the clinic's certificate yet is told so, and is never repaired silently.** `ca.js` reads the local
 *    authority's root, shows its fingerprint, and installs it only from a click - and the state it reports is the certificate store's answer,
 *    never a file's claim about it.
 * 4. **Nothing slow runs on the thread that draws the window.** Every command here is async, and the window is created before anything is read
 *    from the network: a shell whose purpose is the machine that cannot reach the server must not show nothing while it finds that out.
 *
 * 5. **A machine whose clinic cannot be read says so.** Which clinic this computer belongs to is resolved once, before a window exists, and a record
 *    that is missing or unreadable is a page in Arabic and English with one button on it - never an exception with a stack trace in it (#1244).
 */
const { app, BrowserWindow, Menu, clipboard, ipcMain, shell } = require('electron');
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs/promises');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');

const address = require('./address');
const addressRepair = require('./address-repair');
const ca = require('./ca');
const { shortcutFor } = require('./editing');
const { printDecision } = require('./print-decision');
const { startSweeper, sweepPrintFiles, writePrintFile } = require('./print-files');
const { BROWSER, KEEP, decide } = require('./navigation');

/** The root that was last read and shown. `ca:install` installs *this*, never a fresh read. */
let shown = null;

/** `execFile` as a promise. The repair wants an exit code and what the child printed, not a callback. */
const runFile = promisify(execFile);

/**
 * The clinic's address, and why this machine has none when it has none.
 *
 * **Not** a constant read at module load, and that is the fix for #1244. `require('./address')` used to be destructured up here, so a record this
 * machine could not read threw while Electron was still starting: what a clinic saw was an "Uncaught Exception" box with a stack trace in it and no
 * window at all, on a machine where the clinic was installed and working. A record that is missing or unreadable is a state a machine can reach
 * (an ACL from an older join, a profile restored from somewhere else), so it is a page that says what happened, not a crash.
 *
 * `null` until `resolveClinicAddress()` has run, and `null` again if it found nothing; every use below is either behind `openTheRightWindow()` or
 * behind the page that only exists when the address was resolved.
 */
let clinicAddress = null;

/**
 * What each window's page last reported about focus and selection: whether a field has it, and whether anything is selected. The editing keys need
 * this synchronously, inside the input event, and the page is the only thing that knows it. A window that has not reported yet has neither, which is
 * the same state a page with nothing focused is in.
 */
const editStates = new Map();

const log = (line) => process.stdout.write(`[shell] ${line}\n`);

/**
 * The only permissions this window grants, by Chromium's names: copying text and going fullscreen, the two a clinic's web app uses today.
 *
 * Everything else is refused in both handlers, so the page is never told it holds something it will not be given. A feature that needs another
 * permission adds it here, deliberately, with its reason.
 */
const PERMISSIONS = ['clipboard-sanitized-write', 'fullscreen'];

const reason = (error) => (error instanceof Error ? error.message : String(error));

/**
 * The address, or the reason there is none - logged either way, because the log is what a person supporting a clinic reads first.
 *
 * Called before a window is created and again by the address page's one button, so a machine whose record was repaired is one click from the
 * clinic rather than a restart.
 */
function resolveClinicAddress() {
  const answer = address.resolveAddressOrProblem();
  if (answer.ok) {
    clinicAddress = answer.address;
    log(`the clinic's address is ${clinicAddress}`);
  } else {
    clinicAddress = null;
    log(`this machine has no clinic address (${answer.problem.code}): ${answer.problem.message}`);
  }
  return answer;
}

/** The repair script: the installation's `resources` folder when packaged, the checkout's `installer` folder otherwise. */
const repairScriptPath = () => addressRepair.scriptPath({ packaged: app.isPackaged, resourcesPath: process.resourcesPath, here: __dirname });

/**
 * A clinic that has moved, repaired from the shell - T029 (079 WP-06), the owner's decision on 2027-01-02.
 *
 * The record and the hosts line are copies of the host's address, and DHCP moves it. When nothing answers at the recorded address and the clinic's
 * name answers somewhere else with the root this machine was joined to, the copy is rewritten and the machine reopens on the clinic. Anything else
 * is left alone, and a name that answers with another root is refused and said out loud in the log.
 *
 * **Two runs, in this order.** `-Check` first, at this user's privilege: it reads the record, asks the network where the name answers, fetches the
 * root there and decides, writing nothing. Only when it answers `would` does the shell ask Windows for elevation - so a clinic whose host is simply
 * switched off, which is the ordinary reason nothing answers, raises no permission prompt on a machine whose record is fine.
 *
 * **What the person is told.** The log always gets a line, old address and new. The screen gets one too, but only the first time this computer is
 * repaired: a notice on every launch is a notice people learn to click past, and the first time is when somebody needs to know an address changed
 * under them.
 *
 * `null` when there was nothing to do, which includes every machine that is not Windows and every clinic that has not moved.
 */
async function repairTheAddress() {
  if (process.platform !== 'win32') return null;
  const scriptPath = repairScriptPath();
  const dataRoot = path.dirname(address.recordedFile());
  const check = await addressRepair.repair({ scriptPath, dataRoot, run: runFile, check: true });
  if (check.outcome !== 'would') {
    // A refusal is the case worth a log line: the name answered with a root this machine does not trust, and nothing was written.
    if (check.outcome === 'refused') log(addressRepair.describe(check));
    // And a record that names the clinic by address cannot be repaired here at all - there is no name in it to ask the network about - so the page
    // says a person has to join the machine again, every launch, because it stays true until somebody does.
    if (check.outcome === 'cannot') {
      log(addressRepair.describe(check));
      return { outcome: 'cannot', firstTime: false, from: null, to: null };
    }
    return null;
  }
  log(`the clinic moved and this computer can be repaired: ${check.output || 'the repair would write a new address'}`);
  const done = await addressRepair.repair({ scriptPath, dataRoot, run: runFile });
  log(addressRepair.describe(done));
  if (done.outcome !== 'repaired') return { outcome: done.outcome, firstTime: false, from: null, to: null };
  // Read, not written: the marker is written when the page says it drew the line (`shell:repair-notice-shown`), because a render that fails after a
  // repair must not leave the line marked as shown. The safe direction is the other one - shown twice rather than never.
  const firstTime = !addressRepair.noticeShown(addressRepair.noticeFile(app.getPath('userData')));
  const moved = addressRepair.addressesFrom(done.output);
  return { outcome: done.outcome, firstTime, from: moved === null ? null : moved.from, to: moved === null ? null : moved.to };
}

/** What the certificate page shows, and the whole of what it is given. The page decides nothing; it renders this. */
async function currentReport(problem) {
  let served = null;
  let repair = null;
  if (problem === undefined) {
    try {
      served = await ca.fetchRoot(clinicAddress);
    } catch (error) {
      problem = reason(error);
    }
  }
  // Nothing answered where the record points. That is the shape a moved clinic has - and it is also the shape of a clinic that is switched off, so
  // the repair decides which one this is before anything is written, and `null` means it was the second.
  if (served === null && problem !== undefined) {
    repair = await repairTheAddress();
    if (repair !== null && repair.outcome === 'repaired') {
      // The record now names the address the clinic answers at, so the address this shell holds is re-read rather than assumed: a repair that wrote
      // something the shell cannot read is a repair that did not work, and the page shows that instead of a clinic that will not open.
      const answer = resolveClinicAddress();
      if (answer.ok) {
        try {
          served = await ca.fetchRoot(clinicAddress);
          problem = undefined;
        } catch (error) {
          problem = reason(error);
        }
      }
    }
  }
  const listed = await ca.storeListing();
  const marker = ca.readMarker(ca.markerFile());
  const { state, record } = ca.stateOf(served, listed, marker);
  shown = served;
  return {
    address: clinicAddress,
    state,
    fingerprint: served === null ? null : served.sha256,
    // The store entry this app addresses for this clinic - the installed one when the store still holds it. The page prints the command that
    // undoes an install from this value, so it must be the certificate the remove button would take out, not merely the one just served.
    thumbprint: ca.removalThumbprint(served, record),
    problem: state === 'unreachable' ? (problem ?? 'no certificate could be read from the clinic\'s server') : null,
    record,
    // What the repair did, when it did something. `null` is the ordinary answer, and the page shows nothing for it.
    repair,
  };
}

/**
 * The one path out of the window: a link that is not the clinic's address.
 *
 * Written as a positive branch - the hand-off lives *inside* `action === BROWSER` - so that "only http and https reach the opener" is a property of
 * the shape rather than of a statement order. `tests/ca-route.test.mjs` asserts that the single call sits inside this block, which fails for a call
 * above it, after it, or in the dropped path; the refusal-first shape it replaced was one `if` away from handing over exactly what it refused.
 */
function leave(url, action) {
  if (action === BROWSER) {
    log(`handed ${url} to the system browser`);
    // The opener performs no scope check of its own, which is why only http and https reach it. A machine with no browser association answers
    // with an error, and there is nothing useful to do about it in the window.
    shell.openExternal(url).catch((error) => log(`the system browser did not open ${url}: ${reason(error)}`));
    return;
  }
  log(`dropped ${url}: not http or https, so it was not handed to the system browser either`);
}

/**
 * The permissions every window this app creates grants, in one place: the certificate page and the address page ask for the same thing, and a page
 * that is never told it holds a capability cannot use one.
 *
 * The request handler is the gate; the check handler answers `navigator.permissions.query`, and it defaults to granting, so without it a page could
 * be told it already has a camera the request handler will refuse. No capability flows through a check, so this is the same list.
 */
function refuseEveryPermissionButThese(contents) {
  contents.session.setPermissionRequestHandler((_webContents, permission, callback) => {
    if (!PERMISSIONS.includes(permission)) log(`refused the ${permission} permission`);
    callback(PERMISSIONS.includes(permission));
  });
  contents.session.setPermissionCheckHandler((_webContents, permission) => PERMISSIONS.includes(permission));
}

/**
 * The window this machine gets when the shell cannot tell which clinic it belongs to (#1244).
 *
 * It is a page and not a dialog on purpose: a dialog says what went wrong and offers OK, and the person in front of a clinic's reception machine is
 * not the person who can fix an ACL. The page says what happened, what to do about it in the two languages the product is written in, and what to
 * give whoever supports them - and it has one button, which reads the record again rather than making them restart the app.
 *
 * The page is the app's own file and the only thing this window may show: there is no clinic address to compare a link against yet, so the rule here
 * is that nothing leaves at all - which is why a successful retry replaces this window rather than loading the clinic's page into it (see
 * `shell:address-retry`).
 */
function createProblemWindow(problem) {
  const window = new BrowserWindow({
    width: 900,
    height: 820,
    minWidth: 720,
    minHeight: 600,
    title: 'KelanCare',
    backgroundColor: '#fbfcfd',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
    },
  });

  const contents = window.webContents;
  contents.on('will-navigate', (event) => {
    event.preventDefault();
    log('a link tried to move the address page, and was refused');
  });
  contents.setWindowOpenHandler(() => ({ action: 'deny' }));
  refuseEveryPermissionButThese(contents);

  // The technical half travels as the query, so the page shows the file and the code the filesystem gave without a second command to ask for them.
  window.loadFile(path.join(__dirname, '..', 'ui', 'address-problem.html'), {
    query: { code: problem.code, detail: problem.message },
  });
  return window;
}

function createWindow() {
  const window = new BrowserWindow({
    width: 1280,
    height: 860,
    minWidth: 1024,
    minHeight: 700,
    title: 'KelanCare',
    backgroundColor: '#fbfcfd',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
    },
  });

  const contents = window.webContents;

  // The one rule, applied to both ways a page can leave this window: navigation inside it (including a server's redirect), and a request for a
  // new one. `will-navigate` does not fire for `loadURL` from this file, which is what lets `ca:open` move the window to the clinic on purpose.
  const guard = (event, url) => {
    const action = decide(clinicAddress, url);
    if (action === KEEP) return;
    event.preventDefault();
    leave(url, action);
  };
  contents.on('will-navigate', guard);
  contents.on('will-redirect', guard);

  // `window.open` and `target="_blank"` do not go through `will-navigate`: they ask for a new window, and the default is a second window at the
  // page's chosen origin, outside the rule above and with no address bar. A web app opening a lab's portal is the common path rather than the
  // edge one, so every new window is denied, and http/https goes to the system browser like any other link.
  contents.setWindowOpenHandler(({ url }) => {
    leave(url, decide(clinicAddress, url));
    return { action: 'deny' };
  });

  // Chromium grants a permission request when nothing answers it, so the window would hand out a camera, a microphone or a location to whatever
  // it happens to be showing. The shell's job is to show the clinic's own page and nothing else, so the answer is no unless a feature needs it:
  // copying text and going fullscreen are the two a clinic's web app uses, and anything else is added here deliberately, with its reason.
  refuseEveryPermissionButThese(contents);

  // Focus and selection, as the page reports them. Kept per window: a second window would have its own page and its own answer.
  ipcMain.on('shell:edit-state', (event, state) => {
    editStates.set(event.sender.id, { editable: state.editable === true, hasSelection: state.hasSelection === true });
  });

  // The editing keys. `Menu.setApplicationMenu(null)` is what makes this necessary: in Electron those accelerators belong to the application menu's
  // roles, so a shell with no menu bar has no Ctrl+C, Ctrl+V, Ctrl+X or Ctrl+A anywhere the page does not implement them itself - which is why they
  // worked in some fields and not others. `preventDefault` stops the keystroke going on to the page as well, which would type the letter.
  contents.on('before-input-event', (event, input) => {
    const command = shortcutFor(input, editStates.get(contents.id));
    if (command === null) return;
    event.preventDefault();
    if (command === 'copy') contents.copy();
    else if (command === 'cut') contents.cut();
    else if (command === 'paste') contents.paste();
    else if (command === 'selectAll') contents.selectAll();
  });

  // The window always opens on the certificate page, and the page asks the first question itself. Nothing is read from the network before there
  // is a window: on a machine whose server is not up, that read is the slow case, and a shell that shows nothing while it finds out looks broken.
  window.loadFile(path.join(__dirname, '..', 'ui', 'index.html'));

  return window;
}

/**
 * The two commands the page's menu cannot perform itself, at module scope.
 *
 * `ipcMain.handle` throws on a second registration of the same channel, and `createWindow` runs again on the `activate` path (a window closed on a Mac
 * and reopened), so a handler registered inside it works until the first reopen and then kills the window. These belong to the app, not to a window:
 * `event.sender` is the window that asked, so one registration serves all of them.
 *
 * Cut, copy and paste act on the focused field through the window - a page cannot read the clipboard without a permission this shell does not grant -
 * and writing text to it is a plain `clipboard.writeText`, which is also what puts a table cell or a row on the clipboard without a selection in sight.
 */
ipcMain.handle('shell:edit', (event, command) => {
  const contents = event.sender;
  if (command === 'cut') contents.cut();
  else if (command === 'copy') contents.copy();
  else if (command === 'paste') contents.paste();
  else if (command === 'selectAll') contents.selectAll();
  else throw new Error(`the menu asked for ${command}, which the shell does not know how to do`);
  return true;
});

ipcMain.handle('shell:clipboard', (_event, text) => {
  clipboard.writeText(String(text));
  return String(text);
});

/**
 * The address page's one button: read the record again, and go on to the clinic when it can be read now.
 *
 * The page asks for nothing but this. It cannot name a channel, it cannot read a file, and it cannot open an address.
 *
 * **On success the shell opens the window a clean start would have opened, and closes this one** - it does not load the certificate page into the
 * window that was showing the reason. That window refuses every navigation for the life of its `webContents` (there is no clinic address to compare
 * a link against yet), and a page loaded into it would keep that rule: the clinic's app would run in a window where a click on the clinic's own link
 * does nothing, so a machine that recovered by pressing the button would get a clinic that does not answer. `createWindow()` installs the rule the
 * clinic needs, and it runs before the old window is destroyed so the app never reaches `window-all-closed` and quits on the way.
 *
 * A refusal comes back as the same two fields the page already shows, so a second attempt that fails says why rather than appearing to do nothing.
 */
ipcMain.handle('shell:address-retry', (event) => {
  const answer = resolveClinicAddress();
  if (!answer.ok) return { ok: false, code: answer.problem.code, message: answer.problem.message };
  const problem = BrowserWindow.fromWebContents(event.sender);
  if (problem === null) throw new Error('the window that asked to read the address again is gone');
  createWindow();
  problem.destroy();
  return { ok: true, code: null, message: '' };
});

/**
 * The certificate page saying it drew the line about a repair.
 *
 * The marker that keeps the line to the first time is written here rather than when the repair ran, because the two are not the same moment: a page
 * that failed to render would otherwise leave the notice marked as shown and never show it. The page calls this after the text is on screen, and a
 * page that never gets that far leaves the marker absent, so the line is shown again next launch.
 */
ipcMain.handle('shell:repair-notice-shown', () => {
  addressRepair.markNotice(addressRepair.noticeFile(app.getPath('userData')));
  return true;
});

/**
 * Printing a document the app built.
 *
 * The page builds a PDF and puts it in a hidden iframe, and `contentWindow.print()` in this shell returns, throws nothing and prints nothing - Electron
 * does not implement it for a PDF, and there is no error to see. Measured in this window before this handler existed: `{"returned":"returned","error":null}`
 * from the page and `main print calls: 0` from the main process. So the window takes the document instead: the bytes, because a `blob:` URL belongs to
 * the renderer and cannot be read from here.
 *
 * Windows gets the silent path first - `-Verb Print` sends the file to the default printer with no dialog. When that cannot happen, the file is opened
 * instead, so the person sees the document and can print it themselves, and the answer says which of the two happened (#1185: it used to say
 * `printed: true` for an exit code, which is not the same thing).
 */
ipcMain.handle('shell:print', async (_event, payload) => {
  // Before the write, so the folder never holds more than a day of documents plus the one being printed. Cheap enough to do every time: one readdir.
  await sweepPrintFiles(os.tmpdir());
  const file = await writePrintFile(os.tmpdir(), Buffer.from(payload.bytes), payload.filename);
  // #1185: a silent print needs a printer to be silent to. Without one the verb below starts nothing that prints, so the document is opened
  // instead of being handed to a printer that is not there.
  const hasDefaultPrinter = process.platform === 'win32' && (await defaultPrinterName()) !== '';
  const verbFailed = hasDefaultPrinter
    ? !(await new Promise((resolve) => {
        execFile('powershell', ['-NoProfile', '-NonInteractive', '-Command', `Start-Process -FilePath '${file}' -Verb Print`], { windowsHide: true }, (error) => resolve(error === null));
      }))
    : true;
  const decision = printDecision({ hasDefaultPrinter, verbFailed });
  if (decision.printed) {
    // #1185: the copy stays until the sweep takes it. The exit code says the document reached the print verb, not that paper came out, so deleting the
    // only copy here would be deleting the one thing a person can still reach when nothing appears at the printer. A day is the sweep's window.
    log(`printed ${file} to the default printer; the copy stays until the sweep takes it`);
    return { path: file, printed: true, opened: false, removed: false, reason: null };
  }
  log(`not printed (${decision.reason}): ${file} is being opened instead`);
  // Opened, not printed: the document stays where it is so the reader can print it, and the next start removes anything a day old. A file that
  // vanishes under a reader is worse than a file that is cleaned up tomorrow.
  const problem = await shell.openPath(file);
  if (problem !== '') throw new Error(`the document was written to ${file} and could not be opened: ${problem}`);
  return { path: file, printed: false, opened: true, removed: false, reason: decision.reason };
});

/** The default printer's name, or '' when the machine has none - the question a silent print has to ask first (#1185). */
function defaultPrinterName() {
  return new Promise((resolve) => {
    execFile(
      'powershell',
      ['-NoProfile', '-NonInteractive', '-Command', "(Get-CimInstance Win32_Printer -Filter 'Default=TRUE').Name"],
      { windowsHide: true },
      (error, stdout) => resolve(error === null ? String(stdout).trim() : ''),
    );
  });
}

/** Read the root again and say what this machine thinks of it. The page's "check again", and what it loads with. */
ipcMain.handle('ca:report', () => currentReport());

/** Install the certificate that is on screen. The only path to an install, and it takes what was shown. */
ipcMain.handle('ca:install', async () => {
  if (shown === null) throw new Error('there is no certificate on screen, so there is nothing to install');
  await ca.install(shown, app.getPath('userData'));
  // The installer writes the same record when it can. Writing it here too is what lets an uninstall remove a root this app added: the marker is
  // the only thing that says this product put it there. Best effort - a per-user profile may not be able to write under %ProgramData%.
  ca.recordInstall(ca.markerFile(), { thumbprint: shown.sha1, sha256: shown.sha256, address: clinicAddress });
  return currentReport();
});

/**
 * Take it out again, by the thumbprint the install addressed it by - which is the recorded one when the store still holds it, not necessarily the
 * certificate the server is serving right now.
 */
ipcMain.handle('ca:remove', async () => {
  if (shown === null) throw new Error('there is no certificate on screen, so there is nothing to remove');
  // The same function the report uses, against the store as it is now - not the record on its own. A record naming a certificate the store no
  // longer holds must not send the button after it while the page prints a command for a different one: that is a removal that fails and leaves
  // the certificate on screen trusted.
  const { record } = ca.stateOf(shown, await ca.storeListing(), ca.readMarker(ca.markerFile()));
  const thumbprint = ca.removalThumbprint(shown, record);
  if (thumbprint === null) throw new Error('there is no certificate on screen, so there is nothing to remove');
  await ca.remove(thumbprint);
  ca.forgetInstall(ca.markerFile(), thumbprint);
  return currentReport();
});

/** Leave the certificate page for the clinic's address - only once this machine actually trusts the certificate. */
ipcMain.handle('ca:open', async (event) => {
  if (shown === null) throw new Error('there is no certificate on screen, so there is nothing to open');
  const answer = await currentReport();
  if (answer.state !== 'trusted') return answer;
  const window = BrowserWindow.fromWebContents(event.sender);
  if (window === null) throw new Error('the window that asked to open the clinic is gone');
  await window.loadURL(clinicAddress);
  return answer;
});

app.whenReady().then(async () => {
  // No menu bar: the shell is one window with one page, and a menu of developer tools is a second surface nobody asked for.
  Menu.setApplicationMenu(null);
  // A printed document is patient data. Whatever a previous run left in the temporary folder - a process killed between writing and printing, a
  // document opened rather than printed - is removed once it is a day old, before this window shows anything.
  const swept = await sweepPrintFiles(os.tmpdir());
  if (swept.length > 0) log(`removed ${swept.length} print file(s) left by an earlier run`);
  // And on a clock, because a clinic's reception machine is switched on and left on for weeks: a sweep that only ran at start would mean "until someone
  // reboots", which is not a day. Hourly, with the same one-day window, so nothing is ever removed under a reader.
  startSweeper(os.tmpdir(), { onSwept: (files) => log(`removed ${files.length} print file(s) older than a day`) });
  openTheRightWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) openTheRightWindow();
  });
});

/**
 * The window this machine gets, decided once: the certificate page when the shell knows which clinic it belongs to, and the page that says it cannot
 * tell when it does not. A machine with no address gets a window either way - a shell that opens nothing at all is indistinguishable from a shell that
 * is not installed.
 */
function openTheRightWindow() {
  const answer = resolveClinicAddress();
  if (answer.ok) return createWindow();
  return createProblemWindow(answer.problem);
}

// A webview is a second browser inside the shell, with its own rules. There are none.
app.on('web-contents-created', (_event, contents) => {
  contents.on('will-attach-webview', (event) => event.preventDefault());
});

app.on('window-all-closed', () => app.quit());
