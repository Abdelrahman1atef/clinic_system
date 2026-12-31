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
 */
const { app, BrowserWindow, Menu, clipboard, ipcMain, shell } = require('electron');
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs/promises');
const { execFile } = require('node:child_process');

const { ADDRESS } = require('./address');
const ca = require('./ca');
const { shortcutFor } = require('./editing');
const { printDecision } = require('./print-decision');
const { startSweeper, sweepPrintFiles, writePrintFile } = require('./print-files');
const { BROWSER, KEEP, decide } = require('./navigation');

/** The root that was last read and shown. `ca:install` installs *this*, never a fresh read. */
let shown = null;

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

/** What the certificate page shows, and the whole of what it is given. The page decides nothing; it renders this. */
async function currentReport(problem) {
  let served = null;
  if (problem === undefined) {
    try {
      served = await ca.fetchRoot(ADDRESS);
    } catch (error) {
      problem = reason(error);
    }
  }
  const listed = await ca.storeListing();
  const marker = ca.readMarker(ca.markerFile());
  const { state, record } = ca.stateOf(served, listed, marker);
  shown = served;
  return {
    address: ADDRESS,
    state,
    fingerprint: served === null ? null : served.sha256,
    // The store entry this app addresses for this clinic - the installed one when the store still holds it. The page prints the command that
    // undoes an install from this value, so it must be the certificate the remove button would take out, not merely the one just served.
    thumbprint: ca.removalThumbprint(served, record),
    problem: state === 'unreachable' ? (problem ?? 'no certificate could be read from the clinic\'s server') : null,
    record,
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
    const action = decide(ADDRESS, url);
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
    leave(url, decide(ADDRESS, url));
    return { action: 'deny' };
  });

  // Chromium grants a permission request when nothing answers it, so the window would hand out a camera, a microphone or a location to whatever
  // it happens to be showing. The shell's job is to show the clinic's own page and nothing else, so the answer is no unless a feature needs it:
  // copying text and going fullscreen are the two a clinic's web app uses, and anything else is added here deliberately, with its reason.
  contents.session.setPermissionRequestHandler((_webContents, permission, callback) => {
    if (!PERMISSIONS.includes(permission)) log(`refused the ${permission} permission`);
    callback(PERMISSIONS.includes(permission));
  });
  // The check handler answers `navigator.permissions.query`, and it defaults to granting: without it the page could be told it already has a
  // camera the request handler will refuse. No capability flows through a check - the request is still the gate - so this is the same list.
  contents.session.setPermissionCheckHandler((_webContents, permission) => PERMISSIONS.includes(permission));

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
  ca.recordInstall(ca.markerFile(), { thumbprint: shown.sha1, sha256: shown.sha256, address: ADDRESS });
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
  await window.loadURL(ADDRESS);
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
  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

// A webview is a second browser inside the shell, with its own rules. There are none.
app.on('web-contents-created', (_event, contents) => {
  contents.on('will-attach-webview', (event) => event.preventDefault());
});

app.on('window-all-closed', () => app.quit());
