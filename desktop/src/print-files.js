/**
 * Owner 2026-12-22: the files the print path writes.
 *
 * A printed invoice carries a patient's name, their number and what they were charged, so a copy of it on disk is a copy of patient data that nobody
 * asked for. This module is the whole of what happens to those copies, in one place so it can be read and tested without a printer:
 *
 * - **where they land**: the operating system's temporary folder, named `kelancare-print-<when>-<name>` so a person looking at the folder can tell
 *   what they are;
 * - **when they are removed**: a day after they are written, swept on a clock while the app runs, at every start, and before every print - which is the
 *   path that covers a process that died between writing and printing, a document that was opened for the reader rather than printed, and (#1185) a
 *   silent print whose exit code was taken as proof: the copy is what a person can still reach when nothing appears at the printer;
 * - **what a failure looks like**: a removal that fails is not an error to the person printing - the document is already at the printer - so it is
 *   reported to the log and the sweep tries again next time.
 *
 * A day is the window on purpose: a document opened in the clinic's PDF reader must not vanish while it is on screen.
 *
 * The trigger is a clock, not a start. A reception machine is switched on and left on for weeks, so a sweep that only ran at start would mean "until
 * someone reboots", which is not a day - the exposure would be bounded by the uptime. So it runs on an hourly timer while the app is up, and once
 * before each print. The window is what decides what goes; the timer only decides how often anyone looks, so neither can remove a file under a reader.
 */
const fs = require('node:fs/promises');
const path = require('node:path');

const PREFIX = 'kelancare-print-';
const DAY_MS = 24 * 60 * 60 * 1000;

/** A file name that is safe on every platform and still says what the document is. */
function printFileName(filename, now) {
  const raw = String(filename === undefined || filename === null || filename === '' ? 'document.pdf' : filename);
  const safe = raw.replace(/[^\w.-]+/g, '-').replace(/^-+/, '');
  return `${PREFIX}${now}-${safe}`;
}

/** Write the document somewhere the operating system can print it, and answer the path. */
async function writePrintFile(dir, bytes, filename, now = Date.now()) {
  const file = path.join(dir, printFileName(filename, now));
  await fs.writeFile(file, bytes);
  return file;
}

/** Remove it, and say whether it is gone. A failure is logged by the caller, never thrown at the person printing. */
async function removePrintFile(file) {
  try {
    await fs.rm(file, { force: true });
    return true;
  } catch {
    return false;
  }
}

/**
 * Remove the print files a previous run left behind. Only files this module wrote - the prefix is the proof - and only ones older than the window, so
 * a document a person is reading right now stays where it is.
 *
 * `now` is a number, taken once per sweep. It was `Date.now` - the function itself - which made the age comparison `NaN` and removed every file it
 * found whatever its age, so the sweep at start-up would have taken a document a person had open. The cases call the sweep with no options, which is
 * what the shell does, so that cannot come back.
 */
async function sweepPrintFiles(dir, { olderThanMs = DAY_MS, now = Date.now() } = {}) {
  let names = [];
  try {
    names = await fs.readdir(dir);
  } catch {
    return [];
  }
  const removed = [];
  for (const name of names) {
    if (!name.startsWith(PREFIX)) continue;
    const file = path.join(dir, name);
    try {
      const info = await fs.stat(file);
      if (now - info.mtimeMs < olderThanMs) continue;
      await fs.rm(file, { force: true });
      removed.push(file);
    } catch {
      // A file that cannot be read or removed is left for the next start; nothing about printing depends on it.
    }
  }
  return removed;
}

/**
 * Run the sweep on a clock, and answer the function that stops it.
 *
 * Hourly by default: one `readdir` of the temporary folder, and a `stat` per file this module wrote. The window is the same day the start-of-run sweep
 * uses, so a document a person is reading is never taken; a tick that finds nothing does nothing. `unref` so a timer never keeps the process alive on
 * its own, and a stop function so a window that closes and reopens does not stack timers.
 */
function startSweeper(dir, { intervalMs = 60 * 60 * 1000, olderThanMs = DAY_MS, now = Date.now, onSwept = () => {} } = {}) {
  let running = false;
  const timer = setInterval(async () => {
    // A slow folder does not stack ticks behind itself.
    if (running) return;
    running = true;
    try {
      const swept = await sweepPrintFiles(dir, { olderThanMs, now: now() });
      if (swept.length > 0) onSwept(swept);
    } finally {
      running = false;
    }
  }, intervalMs);
  if (typeof timer.unref === 'function') timer.unref();
  return () => clearInterval(timer);
}

module.exports = { PREFIX, DAY_MS, printFileName, writePrintFile, removePrintFile, sweepPrintFiles, startSweeper };
