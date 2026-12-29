import fs from 'fs';
import os from 'os';
import path from 'path';
import { APPLY_PHASES, applyPackage, completed, interruptedAt, journalPathFor, readJournal, writeJournal, type ApplyPhase, type Journal } from '../../src/cli/update/apply';

/**
 * 079 WP-06 slice 2: the apply, and above all the case where it stops halfway.
 *
 * What is proven: the phases run in order; **the journal is written before the step it names** (the runner reads it mid-phase and finds its own phase
 * `started`); a failed phase stops the apply and no later phase runs; a machine that died mid-phase refuses the next apply instead of resuming, and
 * names the phase; a journal that cannot be parsed is refused rather than treated as absent; and a package already applied is refused rather than
 * applied twice. What is not proven here: that any of the platform steps do their work - that is the driver's, and the driver is PowerShell on a
 * clinic machine.
 */
const directory = () => fs.mkdtempSync(path.join(os.tmpdir(), 'update-apply-'));
const journalAt = (dir: string) => path.join(dir, 'apply-journal.json');

it('runs every phase in order and ends with a journal that says so', () => {
  const file = journalAt(directory());
  const called: ApplyPhase[] = [];
  const outcome = applyPackage({ packageVersion: '0.2.0', journalFile: file, run: (phase) => (called.push(phase), 0) });
  expect(called).toEqual([...APPLY_PHASES]);
  expect(outcome.code).toBe(0);
  const journal = readJournal(file) as Journal;
  expect(journal.package_version).toBe('0.2.0');
  expect(journal.entries.map((entry) => `${entry.phase}:${entry.state}`)).toEqual(APPLY_PHASES.map((phase) => `${phase}:done`));
  expect(completed(journal)).not.toBeNull();
});

it('writes the journal before the step it names, so a machine that dies mid-phase can still say which phase', () => {
  const file = journalAt(directory());
  const seen: Array<{ phase: ApplyPhase; last: string }> = [];
  applyPackage({
    packageVersion: '0.2.0',
    journalFile: file,
    run: (phase) => {
      // Read from disk inside the phase: this is what a machine that loses power would find if it came back at this instant.
      const journal = readJournal(file) as Journal;
      const last = journal.entries[journal.entries.length - 1];
      seen.push({ phase, last: `${last.phase}:${last.state}` });
      return 0;
    },
  });
  expect(seen).toEqual(APPLY_PHASES.map((phase) => ({ phase, last: `${phase}:started` })));
});

it('a backup that fails stops the apply before anything is stopped or replaced', () => {
  const file = journalAt(directory());
  const called: ApplyPhase[] = [];
  // The driver's own exit code for a failed backup is 2; the apply does not interpret it, it stops.
  const outcome = applyPackage({ packageVersion: '0.2.0', journalFile: file, run: (phase) => (called.push(phase), phase === 'backing_up' ? 2 : 0) });
  expect(outcome.code).toBe(5);
  expect(called).toEqual(['backing_up']);
  expect(outcome.line).toContain('backing_up');
  const journal = readJournal(file) as Journal;
  expect(journal.entries).toEqual([
    expect.objectContaining({ phase: 'backing_up', state: 'failed', exit_code: 2 }),
  ]);
  expect(interruptedAt(journal)).toBeNull();
  expect(completed(journal)).toBeNull();
});

it('an apply that stopped mid-phase is refused on the next run, and the phase is named', () => {
  const dir = directory();
  const file = journalAt(dir);
  // The exact state a machine leaves when it loses power during `migrating`: the phase was entered and never answered.
  writeJournal(file, {
    package_version: '0.2.0',
    entries: [
      { phase: 'backing_up', state: 'done', at: '2026-12-28T20:00:00.000Z', exit_code: 0 },
      { phase: 'stopping', state: 'done', at: '2026-12-28T20:01:00.000Z', exit_code: 0 },
      { phase: 'replacing', state: 'done', at: '2026-12-28T20:02:00.000Z', exit_code: 0 },
      { phase: 'migrating', state: 'started', at: '2026-12-28T20:03:00.000Z' },
    ],
  });
  const called: ApplyPhase[] = [];
  const outcome = applyPackage({ packageVersion: '0.2.0', journalFile: file, run: (phase) => (called.push(phase), 0) });
  expect(outcome.code).toBe(5);
  expect(outcome.line).toContain('migrating');
  expect(outcome.line).toContain('restore');
  // Nothing ran: resuming would guess whether the migration applied, and guessing is what the journal exists to remove.
  expect(called).toEqual([]);
});

it('a journal that cannot be parsed is refused, not treated as absent', () => {
  const file = journalAt(directory());
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, '{"package_version":"0.2.0","entries":[{"phase":"stop', 'utf8');
  const called: ApplyPhase[] = [];
  const outcome = applyPackage({ packageVersion: '0.2.0', journalFile: file, run: (phase) => (called.push(phase), 0) });
  expect(outcome.code).toBe(5);
  expect(outcome.line).toContain('cannot be read');
  expect(called).toEqual([]);
});

it('the same package is not applied twice', () => {
  const file = journalAt(directory());
  expect(applyPackage({ packageVersion: '0.2.0', journalFile: file, run: () => 0 }).code).toBe(0);
  const called: ApplyPhase[] = [];
  const second = applyPackage({ packageVersion: '0.2.0', journalFile: file, run: (phase) => (called.push(phase), 0) });
  expect(second.code).toBe(5);
  expect(second.line).toContain('already applied');
  expect(called).toEqual([]);
});

it('a phase that throws is a failed phase, with its message kept', () => {
  const file = journalAt(directory());
  const outcome = applyPackage({
    packageVersion: '0.2.0', journalFile: file,
    run: (phase) => { if (phase === 'starting') throw new Error('the service would not start'); return 0; },
  });
  expect(outcome.code).toBe(5);
  expect(outcome.line).toContain('starting');
  const journal = readJournal(file) as Journal;
  expect(journal.entries[journal.entries.length - 1]).toEqual(expect.objectContaining({ phase: 'starting', state: 'failed', note: 'the service would not start' }));
});

it('keeps one journal per installation, not one per package', () => {
  // Not inside the package (the replace overwrites it) and not per version: an attempt that stopped in 0.2.0 has to be findable by an attempt at 0.3.0.
  expect(journalPathFor(path.join('/var', 'lib', 'kelancare'))).toBe(path.join('/var', 'lib', 'kelancare', 'Kelancare', 'apply-journal.json'));
  // The same call twice is the same file, whatever package is being applied - the path takes no package.
  expect(journalPathFor('C:\\ProgramData')).toBe(journalPathFor('C:\\ProgramData'));
});

it('does not record a phase twice when the driver recorded its own done before it exited', () => {
  const file = journalAt(directory());
  // The driver's last step: it marks the phase it just ran as done, because the process that would have written the line after it may be the thing that
  // dies (#1096: `replacing` printed its success line and the CLI was gone before it could write `replacing/done`).
  const outcome = applyPackage({
    packageVersion: '0.2.0',
    journalFile: file,
    run: (phase) => {
      if (phase === 'replacing') {
        const journal = readJournal(file) as Journal;
        journal.entries[journal.entries.length - 1] = { phase, state: 'done', at: new Date().toISOString(), exit_code: 0 };
        writeJournal(file, journal);
      }
      return 0;
    },
  });
  expect(outcome.code).toBe(0);
  const journal = readJournal(file) as Journal;
  // One line per phase, not two: a journal with two `done` entries for one phase is a record nobody can read, and the lane asserts exactly six.
  expect(journal.entries.map((entry) => `${entry.phase}:${entry.state}`)).toEqual(APPLY_PHASES.map((phase) => `${phase}:done`));
});

it('a phase the driver finished and recorded is not an interruption, so the next attempt is not refused', () => {
  const file = journalAt(directory());
  // Exactly the state the driver leaves behind when the caller dies: the phase it ran is done, and the next phase never started.
  writeJournal(file, {
    package_version: '0.2.0',
    entries: [
      { phase: 'backing_up', state: 'done', at: '2026-01-01T00:00:00.000Z', exit_code: 0 },
      { phase: 'stopping', state: 'done', at: '2026-01-01T00:01:00.000Z', exit_code: 0 },
      { phase: 'replacing', state: 'done', at: '2026-01-01T00:02:00.000Z', exit_code: 0 },
    ],
  });
  // Refused only when a phase started and never finished. This one finished and the record says so, so the machine's state is known.
  expect(interruptedAt(readJournal(file))).toBeNull();
  const called: ApplyPhase[] = [];
  const outcome = applyPackage({ packageVersion: '0.2.0', journalFile: file, run: (phase) => (called.push(phase), 0) });
  expect(outcome.code).toBe(0);
  // And the retry is the whole apply, not the remainder: a phase recorded done is not skipped. That is the existing behaviour and it is asserted rather
  // than described, because "the record is accurate" and "the record lets the next attempt skip work" are different promises and only the first is made.
  expect(called).toEqual([...APPLY_PHASES]);
  // The journal is a log, not a set: the earlier attempt's three entries stay, and this attempt appends its six. That is why the lane clears the file
  // before the case that asserts exactly six entries, and why a reader asks for the last entry rather than for a count.
  const entries = (readJournal(file) as Journal).entries;
  expect(entries.map((entry) => `${entry.phase}:${entry.state}`)).toEqual([
    ...APPLY_PHASES.slice(0, 3).map((phase) => `${phase}:done`),
    ...APPLY_PHASES.map((phase) => `${phase}:done`),
  ]);
});
