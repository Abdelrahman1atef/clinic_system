import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { DAY_MS, PREFIX, printFileName, removePrintFile, startSweeper, sweepPrintFiles, writePrintFile } from '../src/print-files.js';

/**
 * Owner 2026-12-22: a printed invoice is patient data, so what happens to the copy on disk is part of the feature and not an implementation detail.
 *
 * These cases hold the three answers a person reviewing it will ask for: where it lands, when it goes, and what a run that died leaves behind.
 */

const temporary = () => fs.mkdtemp(path.join(os.tmpdir(), 'print-files-test-'));

test('a print file lands in the given folder, named so a person can tell what it is', async () => {
  const dir = await temporary();
  const file = await writePrintFile(dir, Buffer.from('%PDF-1.4'), 'invoice 12/2026.pdf', 1_700_000_000_000);
  assert.equal(path.dirname(file), dir);
  assert.equal(path.basename(file), `${PREFIX}1700000000000-invoice-12-2026.pdf`, 'the name is safe on every platform and still readable');
  assert.equal(await fs.readFile(file, 'utf8'), '%PDF-1.4');
  // And the fallback name when the page names nothing.
  assert.equal(printFileName(undefined, 1), `${PREFIX}1-document.pdf`);
  assert.equal(printFileName('', 1), `${PREFIX}1-document.pdf`);
  await fs.rm(dir, { recursive: true, force: true });
});

test('a file is removed once the printer has it, and a removal that fails is reported rather than thrown', async () => {
  const dir = await temporary();
  const file = await writePrintFile(dir, Buffer.from('x'), 'invoice.pdf', 1);
  assert.equal(await removePrintFile(file), true);
  await assert.rejects(fs.stat(file), 'the document is gone');
  // Removing it twice is not an error: the sweep and the print path can both reach the same file.
  assert.equal(await removePrintFile(file), true);
  await fs.rm(dir, { recursive: true, force: true });
});

test('a start sweeps what a dead run left, and leaves anything a person might be reading', async () => {
  const dir = await temporary();
  const now = 1_800_000_000_000;
  const old = await writePrintFile(dir, Buffer.from('old'), 'old.pdf', now - DAY_MS - 1000);
  const fresh = await writePrintFile(dir, Buffer.from('fresh'), 'fresh.pdf', now - 60_000);
  // The sweep reads the file's own modification time, not the timestamp in its name, so the test sets it: a machine whose clock moved, or a file
  // copied with its name intact, must not be judged by what the name says.
  await fs.utimes(old, new Date(now - DAY_MS - 1000), new Date(now - DAY_MS - 1000));
  await fs.utimes(fresh, new Date(now - 60_000), new Date(now - 60_000));
  // Something that is not ours is never touched, however old.
  const stranger = path.join(dir, 'important.docx');
  await fs.writeFile(stranger, 'keep me');

  const removed = await sweepPrintFiles(dir, { now });
  assert.deepEqual(removed, [old], 'only the stale print file is removed');
  await assert.rejects(fs.stat(old));
  assert.equal(await fs.readFile(fresh, 'utf8'), 'fresh', 'a document opened a minute ago is still there');
  assert.equal(await fs.readFile(stranger, 'utf8'), 'keep me', 'a file this module did not write is never removed');
  await fs.rm(dir, { recursive: true, force: true });
});

test('a folder that cannot be read is not an error at start-up', async () => {
  assert.deepEqual(await sweepPrintFiles(path.join(os.tmpdir(), 'no-such-folder-for-print-files')), []);
});

test('the sweep runs on a clock, not only at start, because a clinic machine is not restarted', async () => {
  const dir = await temporary();
  const now = 1_800_000_000_000;
  const old = await writePrintFile(dir, Buffer.from('old'), 'old.pdf', now - DAY_MS - 1000);
  const fresh = await writePrintFile(dir, Buffer.from('fresh'), 'fresh.pdf', now - 60_000);
  await fs.utimes(old, new Date(now - DAY_MS - 1000), new Date(now - DAY_MS - 1000));
  await fs.utimes(fresh, new Date(now - 60_000), new Date(now - 60_000));

  // A reception machine is switched on and left on for weeks: a sweep that only ran at start would mean "until someone reboots", which is not a day.
  // The interval is short here and an hour in the shell; what is asserted is that a tick removes the stale file and keeps the fresh one.
  const swept = [];
  const stop = startSweeper(dir, { intervalMs: 20, now: () => now, onSwept: (files) => swept.push(...files) });
  await new Promise((resolve) => setTimeout(resolve, 200));
  stop();

  assert.deepEqual(swept, [old], 'the timer removed the stale file and reported it once');
  await assert.rejects(fs.stat(old));
  assert.equal(await fs.readFile(fresh, 'utf8'), 'fresh', 'and the document a person may be reading is untouched');

  // Stopped means stopped: a file that becomes stale after the stop stays, so a second window cannot stack timers behind the first.
  const late = await writePrintFile(dir, Buffer.from('late'), 'late.pdf', now - DAY_MS - 1000);
  await fs.utimes(late, new Date(now - DAY_MS - 1000), new Date(now - DAY_MS - 1000));
  await new Promise((resolve) => setTimeout(resolve, 100));
  assert.equal(await fs.readFile(late, 'utf8'), 'late', 'no tick after stop()');
  await fs.rm(dir, { recursive: true, force: true });
});

test('the sweep the shell actually calls - no options - keeps a document written a minute ago', async () => {
  const dir = await temporary();
  const realNow = Date.now();
  const old = await writePrintFile(dir, Buffer.from('old'), 'old.pdf', realNow - DAY_MS - 1000);
  const fresh = await writePrintFile(dir, Buffer.from('fresh'), 'fresh.pdf', realNow - 60_000);
  await fs.utimes(old, new Date(realNow - DAY_MS - 1000), new Date(realNow - DAY_MS - 1000));
  await fs.utimes(fresh, new Date(realNow - 60_000), new Date(realNow - 60_000));

  // `now` used to default to the function `Date.now` rather than a number, which made the age comparison NaN and removed everything the sweep found -
  // including a document a person had open. Every caller in the shell passes no options, so the default is the path that has to be right.
  const removed = await sweepPrintFiles(dir);
  assert.deepEqual(removed, [old]);
  assert.equal(await fs.readFile(fresh, 'utf8'), 'fresh');
  await fs.rm(dir, { recursive: true, force: true });
});
