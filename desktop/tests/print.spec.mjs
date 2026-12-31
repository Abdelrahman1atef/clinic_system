import { _electron as electron, expect, test } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/**
 * Owner 2026-12-22: the print button did nothing in the desktop shell.
 *
 * Measured before the fix: the app builds a PDF and puts it in a hidden iframe, and `contentWindow.print()` in this shell returns, throws nothing and
 * prints nothing - Electron does not implement it for a PDF. A test that asserted the button exists, or that the iframe was created, would have passed
 * on the broken build. What is asserted here is the thing that was missing: the document's own bytes reach the window, and the window writes them
 * where the operating system can print them.
 */
const root = path.resolve(import.meta.dirname, '..');

function compile(address) {
  execFileSync(process.execPath, [path.join(root, 'scripts', 'embed-address.mjs')], {
    env: { ...process.env, CLINIC_ADDRESS: address },
    stdio: 'pipe',
  });
}

/** #681: a wait with a limit and a name of its own. The case once used up its two minutes and could not say on which of these. */
const within = (name, wait) => test.step(name, wait, { timeout: 25000 });

test('a document the app prints reaches the window as bytes, and the window writes them out', async () => {
  compile('https://clinic.local');
  const app = await within('the shell starts', () =>
    electron.launch({ args: [path.join(root, 'src', 'main.js')], env: { ...process.env, BROWSER: '/bin/true' } }));
  const page = await within('its window opens', () => app.firstWindow());
  await within('the page loads', () => page.waitForLoadState('domcontentloaded'));

  // A real PDF, built by the shell itself, so the bytes are a document and not a string that looks like one.
  const bytes = await within('the shell builds a PDF', () => app.evaluate(async ({ webContents }) => {
    const buffer = await webContents.getAllWebContents()[0].printToPDF({});
    return buffer.toString('base64');
  }));
  expect(bytes.length).toBeGreaterThan(1000);

  const answer = await within('the window writes the document', () => page.evaluate(async (data) => {
    const binary = Uint8Array.from(atob(data), (character) => character.charCodeAt(0));
    return window.shellMenu.print(binary.buffer, 'invoice.pdf');
  }, bytes));

  // The window says where it put it, and the file on disk is the document the page handed over - the whole of it, byte for byte.
  expect(answer.path).toContain('kelancare-print-');
  expect(answer.path.endsWith('invoice.pdf')).toBe(true);
  const written = fs.readFileSync(answer.path);
  // The whole document, byte for byte. A length and a header would both survive a corrupted middle, and a corrupted middle is exactly what a
  // document that went through the wrong buffer looks like.
  expect(written.equals(Buffer.from(bytes, 'base64'))).toBe(true);

  fs.rmSync(answer.path, { force: true });
  await within('the shell closes', () => app.close());
});

test('the page\'s own print route prints nothing in the shell - the reason the window takes the bytes', async () => {
  compile('https://clinic.local');
  const app = await electron.launch({ args: [path.join(root, 'src', 'main.js')], env: { ...process.env, BROWSER: '/bin/true' } });
  const page = await app.firstWindow();
  await page.waitForLoadState('domcontentloaded');

  // Count the print jobs the window is asked for, so the silence can be asserted rather than described in a comment.
  await app.evaluate(({ webContents }) => {
    globalThis.__prints = 0;
    const contents = webContents.getAllWebContents()[0];
    const print = contents.print.bind(contents);
    contents.print = (...args) => {
      globalThis.__prints += 1;
      return print(...args);
    };
  });

  // A real PDF in a hidden iframe, printed the way the page used to: `contentWindow.print()`.
  const bytes = await app.evaluate(async ({ webContents }) => (await webContents.getAllWebContents()[0].printToPDF({})).toString('base64'));
  const answer = await page.evaluate(async (data) => {
    const binary = Uint8Array.from(atob(data), (character) => character.charCodeAt(0));
    const url = URL.createObjectURL(new Blob([binary], { type: 'application/pdf' }));
    const frame = document.createElement('iframe');
    Object.assign(frame.style, { position: 'fixed', top: '-10000px', width: '0px', height: '0px', visibility: 'hidden' });
    frame.src = url;
    document.body.appendChild(frame);
    await new Promise((resolve) => { frame.onload = resolve; });
    try {
      frame.contentWindow.print();
      return { threw: null };
    } catch (error) {
      return { threw: String(error && error.message) };
    }
  }, bytes);
  await page.waitForTimeout(1500);

  // The call returns and throws nothing - and no print job exists. That is the defect, asserted: a button that looks like it worked.
  expect(answer.threw).toBeNull();
  expect(await app.evaluate(() => globalThis.__prints)).toBe(0);

  await app.close();
});

/**
 * #448: the preview. A PDF can only be previewed inside the window if the window can render one, and Chromium's viewer is a plugin. So the question
 * this case answers is not "is the flag set" but "did a page appear": the same region is photographed with the document in it and with the frame
 * removed, and the document's photograph has to be materially larger than an empty one. A flat region compresses to a couple of kilobytes; a page
 * with text on it does not.
 *
 * The `navigator.pdfViewerEnabled` line is printed, not asserted as the proof: it is the platform's own answer to "can this process show a PDF", and
 * it is useful in the log whichever way the screenshot goes.
 */
test('a PDF renders inside the window, in a frame the page owns', async () => {
  compile('https://clinic.local');
  const app = await electron.launch({ args: [path.join(root, 'src', 'main.js')], env: { ...process.env, BROWSER: '/bin/true' } });
  const page = await app.firstWindow();
  await page.waitForLoadState('domcontentloaded');

  const bytes = await app.evaluate(async ({ webContents }) => {
    const buffer = await webContents.getAllWebContents()[0].printToPDF({});
    return buffer.toString('base64');
  });

  const viewerEnabled = await page.evaluate(() => navigator.pdfViewerEnabled);
  console.log('navigator.pdfViewerEnabled =', viewerEnabled);

  // The window is 1366x768 and a runner's virtual screen is not - `xvfb-run` defaults to 1280x1024 and CI has run this on less. A capture of a page
  // whose window is wider than the screen fails with "Unable to capture screenshot", which says nothing about the document, and that is what this
  // case did on its first real run. So the window is fitted to the screen this machine has, and the probe is fitted inside the window, before
  // anything is photographed.
  const area = await app.evaluate(({ BrowserWindow, screen }) => {
    const win = BrowserWindow.getAllWindows()[0];
    const work = screen.getPrimaryDisplay().workAreaSize;
    win.setContentSize(Math.min(1200, work.width), Math.min(760, work.height));
    return { width: Math.min(1200, work.width), height: Math.min(760, work.height) };
  });
  await page.waitForTimeout(500);
  const probe = { width: Math.min(600, area.width - 40), height: Math.min(700, area.height - 40) };
  console.log('window', JSON.stringify(area), 'probe', JSON.stringify(probe));

  // A flat white box of the probe's size first: that is what "nothing rendered" looks like, and it is the baseline the document has to beat. The
  // app's own page underneath is not flat, so comparing against it would prove nothing.
  await page.evaluate((size) => {
    const blank = document.createElement('div');
    blank.id = 'preview-probe';
    Object.assign(blank.style, { position: 'fixed', top: '0px', left: '0px', width: size.width + 'px', height: size.height + 'px', background: '#ffffff', zIndex: '2147483647' });
    document.body.appendChild(blank);
  }, probe);
  const clip = { x: 0, y: 0, width: probe.width, height: probe.height };
  const blank = await page.screenshot({ clip, path: '/tmp/preview-blank.png' });

  await page.evaluate(async (data) => {
    const binary = Uint8Array.from(atob(data.bytes), (character) => character.charCodeAt(0));
    const url = URL.createObjectURL(new Blob([binary], { type: 'application/pdf' }));
    const holder = document.getElementById('preview-probe');
    const frame = document.createElement('iframe');
    Object.assign(frame.style, { width: data.size.width + 'px', height: data.size.height + 'px', border: '0' });
    frame.src = url;
    holder.appendChild(frame);
    await new Promise((resolve) => { frame.onload = resolve; });
  }, { bytes, size: probe });
  await page.waitForTimeout(2500);

  const withDocument = await page.screenshot({ clip, path: '/tmp/preview-document.png' });
  console.log('screenshot bytes: blank', blank.length, 'with the document', withDocument.length);

  expect(Buffer.compare(withDocument, blank)).not.toBe(0);
  // A flat box compresses to almost nothing. A rendered page carries text, a toolbar and a page shadow, and does not.
  expect(withDocument.length).toBeGreaterThan(blank.length * 2);

  await app.close();
});

/**
 * #448: a preview is a look, not a print.
 *
 * This is the case the feature exists to keep honest. The dialog shows the document in a frame the page owns and prints only when *Print* is pressed, so
 * the thing to prove in the real shell is the negative: a document shown and then closed, with nothing pressed, reaches no printer and writes no file.
 * The last part of the case prints the same bytes through the window's own path, because a counter that never moved would make the zero above prove
 * nothing.
 */
test('showing a document and closing it prints nothing, and the print path still prints when it is asked', async () => {
  compile('https://clinic.local');
  const app = await electron.launch({ args: [path.join(root, 'src', 'main.js')], env: { ...process.env, BROWSER: '/bin/true' } });
  const page = await app.firstWindow();
  await page.waitForLoadState('domcontentloaded');

  await app.evaluate(({ webContents }) => {
    globalThis.__prints = 0;
    const contents = webContents.getAllWebContents()[0];
    const print = contents.print.bind(contents);
    contents.print = (...args) => {
      globalThis.__prints += 1;
      return print(...args);
    };
  });

  const bytes = await app.evaluate(async ({ webContents }) => (await webContents.getAllWebContents()[0].printToPDF({})).toString('base64'));
  const before = fs.readdirSync(os.tmpdir()).filter((name) => name.startsWith('kelancare-print-')).length;

  // Exactly what the dialog does: a URL made from the document, a visible frame, a look at it, and closed again with nothing pressed.
  await page.evaluate(async (data) => {
    const binary = Uint8Array.from(atob(data), (character) => character.charCodeAt(0));
    const url = URL.createObjectURL(new Blob([binary], { type: 'application/pdf' }));
    const frame = document.createElement('iframe');
    Object.assign(frame.style, { position: 'fixed', top: '0px', left: '0px', width: '600px', height: '800px', border: '0' });
    frame.src = url;
    document.body.appendChild(frame);
    await new Promise((resolve) => { frame.onload = resolve; });
    await new Promise((resolve) => setTimeout(resolve, 1500));
    frame.remove();
    URL.revokeObjectURL(url);
  }, bytes);

  expect(await app.evaluate(() => globalThis.__prints)).toBe(0);
  const after = fs.readdirSync(os.tmpdir()).filter((name) => name.startsWith('kelancare-print-')).length;
  expect(after).toBe(before);

  // And the same document through the window's own print path does write the file the operating system is given, so the two checks above can fail.
  const answer = await page.evaluate(async (data) => {
    const binary = Uint8Array.from(atob(data), (character) => character.charCodeAt(0));
    return window.shellMenu.print(binary.buffer, 'invoice.pdf');
  }, bytes);
  expect(answer.path).toContain('kelancare-print-');
  fs.rmSync(answer.path, { force: true });

  await app.close();
});

/**
 * #1185 (owner 2026-12-31): "the print did nothing", and the window said it had printed.
 *
 * The handler answered `printed: true` whenever `Start-Process -Verb Print` exited 0, deleted the only copy of the document and told the page a printer
 * had it. An exit code says a process started, not that paper came out: on a machine with no default printer the person got nothing on paper, nothing
 * on screen and nothing to act on. What is asserted here is the answer itself - on a machine with no printer the window says it did not print, says
 * the document was opened instead, and leaves the file where the person is looking at it.
 *
 * Skipped where the machine does have a printer: then the silent path is the right answer and the case would be asserting the runner's hardware.
 */
test('a machine with no printer is answered honestly, and the document is kept for the person', async () => {
  test.skip(process.platform === 'win32', "the default printer is this machine's own answer");
  compile('https://clinic.local');
  const app = await electron.launch({ args: [path.join(root, 'src', 'main.js')], env: { ...process.env, BROWSER: '/bin/true' } });
  const page = await app.firstWindow();
  await page.waitForLoadState('domcontentloaded');

  const bytes = await app.evaluate(async ({ webContents }) => (await webContents.getAllWebContents()[0].printToPDF({})).toString('base64'));
  const answer = await page.evaluate(async (data) => {
    const binary = Uint8Array.from(atob(data), (character) => character.charCodeAt(0));
    return window.shellMenu.print(binary.buffer, 'ticket.pdf');
  }, bytes);

  expect(answer.printed).toBe(false);
  expect(answer.opened).toBe(true);
  expect(answer.reason).toBe('no_default_printer');
  // Not printed means not deleted: the copy on disk is the document the person now has open.
  expect(fs.existsSync(answer.path)).toBe(true);

  fs.rmSync(answer.path, { force: true });
  await app.close();
});
