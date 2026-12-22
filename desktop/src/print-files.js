/**
 * Owner 2026-12-22: the files the print path writes.
 *
 * A printed invoice carries a patient's name, their number and what they were charged, so a copy of it on disk is a copy of patient data that nobody
 * asked for. This module is the whole of what happens to those copies, in one place so it can be read and tested without a printer:
 *
 * - **where they land**: the operating system's temporary folder, named `kelancare-print-<when>-<name>` so a person looking at the folder can tell
 *   what they are;
 * - **when they are removed**: immediately when the silent print succeeds, because the printer has the document and nothing else needs the file; and
 *   on the next start for anything older than a day, which is the path that covers a process that died between writing and printing, or a document
 *   that was opened for the reader rather than printed;
 * - **what a failure looks like**: a removal that fails is not an error to the person printing - the document is already at the printer - so it is
 *   reported to the log and the sweep tries again next time.
 *
 * A day is the window on purpose: a document opened in the clinic's PDF reader must not vanish while it is on screen, and a machine that is restarted
 * every morning cleans up after itself within one.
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

module.exports = { PREFIX, DAY_MS, printFileName, writePrintFile, removePrintFile, sweepPrintFiles };
