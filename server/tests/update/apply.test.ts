import fs from 'fs';
import os from 'os';
import path from 'path';
import {
  APPLY_PHASES, applyPackage, completed, HANDOVER_AFTER, HANDOVER_NOTE_PREFIX, handoverPending, handoverRecorded, handoverStalled, interruptedAt, journalPathFor,
  PHASES_AFTER_HANDOVER, readJournal, refusalFor, resumeAt, successorAction, writeJournal, type ApplyPhase, type Journal,
} from '../../src/cli/update/apply';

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

it('clears the previous continuation on a resume at ready, and prepares one on every other Windows run', () => {
  // One writer per transition. A resume prepares no successor - there is nothing left to hand over - and a machine that died inside `ready` can still have
  // the previous attempt's continuation registered, so that run removes it before the phase starts. The decision is here rather than inside the platform
  // call so a case can read it; the `schtasks` invocation itself is the lane's.
  const insideReady: Journal = { package_version: '0.2.0', entries: [{ phase: 'ready', state: 'started', at: '2026-01-01T00:00:00.000Z' }] };
  expect(successorAction('win32', insideReady)).toBe('clear');
  expect(successorAction('win32', null)).toBe('prepare');
  expect(successorAction('linux', insideReady)).toBe('none');
  expect(successorAction('linux', null)).toBe('none');
  // A journal interrupted anywhere else is refused before this decision is reached, and its answer is still the ordinary one.
  const insideMigrating: Journal = { package_version: '0.2.0', entries: [{ phase: 'migrating', state: 'started', at: '2026-01-01T00:00:00.000Z' }] };
  expect(successorAction('win32', insideMigrating)).toBe('prepare');
});

it('resumes at ready when the interruption is there, and still refuses the phases whose writes it cannot prove', () => {
  // The state an interruption inside `ready` leaves: every writing phase recorded `done`, and `ready` started and never finished. The journal is what
  // proves the install, the replacement and the migrations finished - which is why this one interruption may be resumed rather than refused (#1096 review).
  const finished = (phase: ApplyPhase): { phase: ApplyPhase; state: 'done'; at: string; exit_code: number } => ({ phase, state: 'done', at: '2026-01-01T00:00:00.000Z', exit_code: 0 });
  const insideReady: Journal = {
    package_version: '0.2.0',
    entries: [
      finished('backing_up'), finished('stopping'),
      // The handover's own two lines: the successor records that it took `replacing` over, then that it finished.
      { phase: 'replacing', state: 'started', at: '2026-01-01T00:00:00.000Z' }, finished('replacing'),
      finished('migrating'), finished('starting'),
      { phase: 'ready', state: 'started', at: '2026-01-01T00:00:00.000Z' },
    ],
  };
  const file = journalAt(directory());
  writeJournal(file, insideReady);

  expect(interruptedAt(readJournal(file))).toBe('ready');
  expect(resumeAt(readJournal(file))).toBe('ready');
  // No refusal: the destructive answer - restore the machine - is wrong for a machine that finished every phase before this one.
  expect(refusalFor(readJournal(file), '0.2.0')).toBeNull();

  const called: ApplyPhase[] = [];
  const outcome = applyPackage({ packageVersion: '0.2.0', journalFile: file, run: (phase) => (called.push(phase), 0) });
  expect(outcome.code).toBe(0);
  // `ready` and nothing else: re-running the installer or the migrations to reach a read-only check would be the answer this rule exists to avoid.
  expect(called).toEqual(['ready']);
  const entries = (readJournal(file) as Journal).entries;
  expect(entries[entries.length - 1]).toMatchObject({ phase: 'ready', state: 'done' });
  // The interruption stays in the record - the `started` line the first attempt wrote is not erased - and the attempt that resumed appended its own
  // `ready/done` after it. A journal that quietly rewrote the interruption away would be a record that cannot say the machine was ever interrupted.
  expect(entries.filter((entry) => entry.phase === 'ready' && entry.state === 'started')).toHaveLength(1);
  expect(entries.slice(-2).map((entry) => `${entry.phase}:${entry.state}`)).toEqual(['ready:started', 'ready:done']);

  // And the phases whose writes cannot be proved still refuse, before anything runs.
  const insideMigrating: Journal = { package_version: '0.2.0', entries: [finished('backing_up'), finished('stopping'), finished('replacing'), { phase: 'migrating', state: 'started', at: '2026-01-01T00:00:00.000Z' }] };
  const other = journalAt(directory());
  writeJournal(other, insideMigrating);
  expect(resumeAt(readJournal(other))).toBeNull();
  const refused: ApplyPhase[] = [];
  const stopped = applyPackage({ packageVersion: '0.2.0', journalFile: other, run: (phase) => (refused.push(phase), 0) });
  expect(stopped.code).toBe(5);
  expect(stopped.line).toMatch(/stopped in migrating, so this machine's state is unknown/);
  expect(refused).toEqual([]);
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

/**
 * #1096: the handover. The apply's own process is terminated at the moment the installer's run ends, so the phases after `replacing` are run by a process
 * `replacing` starts, and this is the half of it that lives here: where the first half stops, what it says, and how the second half knows it is one.
 */

/** A driver that finishes `replacing` the way the real one does: it records the phase, with a note about what it started. */
const recordHandover = (file: string, note: string) => (phase: ApplyPhase): number => {
  if (phase !== HANDOVER_AFTER) return 0;
  const journal = readJournal(file) as Journal;
  journal.entries[journal.entries.length - 1] = { phase, state: 'done', at: '2026-12-29T20:00:00.000Z', exit_code: 0, note };
  writeJournal(file, journal);
  return 0;
};

it('stops after replacing when the driver recorded a handover, and says so with the driver\'s own note', () => {
  const file = journalAt(directory());
  const called: ApplyPhase[] = [];
  const note = `${HANDOVER_NOTE_PREFIX}KelancareApplyContinue, which recorded migrating/started 2.4s after it was started`;
  const outcome = applyPackage({
    packageVersion: '0.2.0',
    journalFile: file,
    handOver: handoverRecorded,
    run: (phase) => { called.push(phase); return recordHandover(file, note)(phase); },
  });
  // The phases after the handover are not this process's to run: it was just replaced.
  expect(called).toEqual(['backing_up', 'stopping', HANDOVER_AFTER]);
  expect(outcome.code).toBe(6);
  expect(outcome.line).toContain('HANDED OVER');
  expect(outcome.line).toContain(note);
  // The journal is what the successor and the next reader work from: three entries, the last of them the handover.
  const journal = readJournal(file) as Journal;
  expect(journal.entries.map((entry) => `${entry.phase}/${entry.state}`)).toEqual(['backing_up/done', 'stopping/done', 'replacing/done']);
  expect(handoverStalled(journal)).toBe(true);
  expect(handoverRecorded(journal.entries[journal.entries.length - 1])).toBe(true);
  // And not finished: a journal that ends at the handover is a machine that is replaced and not migrated, which is a state a reader has to be able to see.
  expect(completed(journal)).toBeNull();
});

it('carries on in its own process when the driver recorded no handover', () => {
  // The driver that runs `replacing` is the installed program's, so a machine updating from a version that predates the handover runs a driver that knows
  // nothing about it. That driver records `replacing/done` with no note, and the apply must then behave exactly as it did before: all six phases, in this
  // process. Stopping here would leave the machine replaced with nobody to migrate it - the defect the handover exists to remove, made worse.
  const file = journalAt(directory());
  const called: ApplyPhase[] = [];
  const outcome = applyPackage({ packageVersion: '0.2.0', journalFile: file, handOver: handoverRecorded, run: (phase) => (called.push(phase), 0) });
  expect(called).toEqual([...APPLY_PHASES]);
  expect(outcome.code).toBe(0);
  expect(handoverStalled(readJournal(file))).toBe(false);
});

it('a handover that could not be started is a stopped apply, and the phase that finished stays finished', () => {
  const file = journalAt(directory());
  const note = 'the continuation task KelancareApplyContinue could not be started, so the phases after replacing have not run: run "kelancare-update apply --continue"';
  const outcome = applyPackage({
    packageVersion: '0.2.0',
    journalFile: file,
    handOver: handoverRecorded,
    run: (phase) => {
      if (phase !== HANDOVER_AFTER) return 0;
      recordHandover(file, note)(phase);
      // The driver's own code for "the phase is done and what follows it is not".
      return 7;
    },
  });
  expect(outcome.code).toBe(5);
  expect(outcome.line).toContain('could not be started');
  expect(outcome.line).toContain('--continue');
  // `replacing` did its work, and a journal that called it failed would say the replacement did not land when it did.
  const journal = readJournal(file) as Journal;
  expect(journal.entries[journal.entries.length - 1]).toEqual(expect.objectContaining({ phase: 'replacing', state: 'done', note }));
  expect(handoverStalled(journal)).toBe(true);
});

it('the second half runs only the phases after the handover, over the journal the first half left', () => {
  const file = journalAt(directory());
  writeJournal(file, {
    package_version: '0.2.0',
    entries: [
      { phase: 'backing_up', state: 'done', at: '2026-12-29T20:00:00.000Z', exit_code: 0 },
      { phase: 'stopping', state: 'done', at: '2026-12-29T20:01:00.000Z', exit_code: 0 },
      { phase: 'replacing', state: 'done', at: '2026-12-29T20:08:00.000Z', exit_code: 0, note: `${HANDOVER_NOTE_PREFIX}KelancareApplyContinue` },
    ],
  });
  expect(handoverStalled(readJournal(file))).toBe(true);
  const called: ApplyPhase[] = [];
  const outcome = applyPackage({ packageVersion: '0.2.0', journalFile: file, phases: PHASES_AFTER_HANDOVER, run: (phase) => (called.push(phase), 0) });
  expect(called).toEqual(['migrating', 'starting', 'ready']);
  expect(outcome.code).toBe(0);
  // One journal, six phases: the second half adds to the first half's record rather than starting a new one.
  expect((readJournal(file) as Journal).entries.map((entry) => `${entry.phase}/${entry.state}`)).toEqual(APPLY_PHASES.map((phase) => `${phase}/done`));
  expect(completed(readJournal(file))).not.toBeNull();
});

it('names a journal that ends at the handover, so the state is visible and recoverable', () => {
  const journal: Journal = {
    package_version: '0.2.0',
    entries: [
      { phase: 'backing_up', state: 'done', at: '2026-12-29T20:00:00.000Z', exit_code: 0 },
      { phase: 'stopping', state: 'done', at: '2026-12-29T20:01:00.000Z', exit_code: 0 },
      { phase: 'replacing', state: 'done', at: '2026-12-29T20:08:00.000Z', exit_code: 0, note: `${HANDOVER_NOTE_PREFIX}KelancareApplyContinue` },
    ],
  };
  // Not an interruption: nothing has to be guessed, and the next attempt is not refused as a half-run phase.
  expect(interruptedAt(journal)).toBeNull();
  expect(refusalFor(journal, '0.2.0')).toBeNull();
  expect(handoverStalled(journal)).toBe(true);
  // A journal that reached `ready` is a finished apply, not a stalled handover, and one that is inside a phase is the interrupted case.
  expect(handoverStalled({ ...journal, entries: [...journal.entries, { phase: 'ready', state: 'done', at: '2026-12-29T20:20:00.000Z', exit_code: 0 }] })).toBe(false);
  expect(handoverStalled({ ...journal, entries: [...journal.entries, { phase: 'migrating', state: 'started', at: '2026-12-29T20:09:00.000Z' }] })).toBe(false);
  expect(handoverStalled(null)).toBe(false);
});

it('tells a handover that is still waiting from one that stalled, and from one that was interrupted', () => {
  // The gated handover (#1096) leaves `replacing/started` behind while the successor waits for the version the installer lands. That looks exactly like the
  // interrupted case and is not: nothing ran after the `started` line because nothing was allowed to. The difference is what the successor may do with it -
  // `apply --continue` may turn `started` into `done` (or `failed`), and may not turn a `migrating/started` into anything, because that phase's work is
  // unknown. A case per state, because the two are one `if` apart and getting them the wrong way round either refuses every good update or resumes a
  // half-migrated database.
  const waiting: Journal = { package_version: '0.1.1', entries: [
    { phase: 'backing_up', state: 'done', at: '2026-12-30T00:00:00.000Z', exit_code: 0 },
    { phase: 'stopping', state: 'done', at: '2026-12-30T00:00:02.000Z', exit_code: 0 },
    { phase: 'replacing', state: 'started', at: '2026-12-30T00:00:02.500Z' },
  ] };
  expect(handoverPending(waiting)).toBe(true);
  expect(handoverStalled(waiting)).toBe(false);
  expect(interruptedAt(waiting)).toBe('replacing');
  // The state the successor leaves when it has recorded the phase and not yet run the next one.
  const recorded: Journal = { package_version: '0.1.1', entries: [
    ...waiting.entries.slice(0, 2),
    { phase: 'replacing', state: 'done', at: '2026-12-30T00:07:30.000Z', exit_code: 0, note: HANDOVER_NOTE_PREFIX + 'KelancareApplyContinue' },
  ] };
  expect(handoverPending(recorded)).toBe(false);
  expect(handoverStalled(recorded)).toBe(true);
  expect(handoverRecorded(recorded.entries[2])).toBe(true);
  // And the state after the successor started migrating, which no continuation may resume.
  const migrating: Journal = { package_version: '0.1.1', entries: [...recorded.entries, { phase: 'migrating', state: 'started', at: '2026-12-30T00:07:31.000Z' }] };
  expect(handoverPending(migrating)).toBe(false);
  expect(handoverStalled(migrating)).toBe(false);
  expect(interruptedAt(migrating)).toBe('migrating');
  // The failure the gate records when the installer never landed the version: not pending, not stalled, and not something to continue.
  const failed: Journal = { package_version: '0.1.1', entries: [
    ...waiting.entries.slice(0, 2),
    { phase: 'replacing', state: 'failed', at: '2026-12-30T00:15:00.000Z', note: 'the installation reports 0.1.0 and the package is 0.1.1' },
  ] };
  expect(handoverPending(failed)).toBe(false);
  expect(handoverStalled(failed)).toBe(false);
  expect(interruptedAt(failed)).toBe(null);
});

/**
 * The journal is written by rename, and on Windows a rename over a destination another process holds open without `FILE_SHARE_DELETE` fails with
 * `EPERM`. The reader is not the update's business - a status poller, a virus scanner, a backup agent - and the lane met it as the apply exiting 4 with
 * "the update gate could not finish checking this package", which sends whoever reads it to the package, where nothing is wrong.
 *
 * Driven by making the rename refuse, because the alternative is a Windows-only fixture: the retry is the behaviour, and it is the same behaviour on
 * every platform. The cast is what keeps the stub assignable to `renameSync`'s overloads under the type checker; jest's globals are the suite's own.
 */
const refuseRename = (times: number, code = 'EPERM'): { attempts: () => number } => {
  const real = fs.renameSync;
  let attempts = 0;
  jest.spyOn(fs, 'renameSync').mockImplementation(((...args: Parameters<typeof fs.renameSync>) => {
    attempts += 1;
    if (attempts <= times) {
      const error = new Error(`${code}: operation not permitted, rename`);
      (error as NodeJS.ErrnoException).code = code;
      throw error;
    }
    return (real as (...inner: Parameters<typeof fs.renameSync>) => void)(...args);
  }) as unknown as typeof fs.renameSync);
  return { attempts: () => attempts };
};

describe('writing the journal while another process holds it', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('retries the rename and succeeds once the holder lets go', () => {
    const file = journalAt(directory());
    const stub = refuseRename(2);
    writeJournal(file, { package_version: '0.3.0', entries: [{ phase: 'backing_up', state: 'started', at: '2026-12-31T10:00:00.000Z' }] });
    expect(stub.attempts()).toBe(3);
    expect((readJournal(file) as Journal).package_version).toBe('0.3.0');
  });

  it('names the file that is holding it when the retries run out, and leaves no temporary behind', () => {
    const file = journalAt(directory());
    refuseRename(Number.MAX_SAFE_INTEGER);
    expect(() => writeJournal(file, { package_version: '0.3.0', entries: [] })).toThrow(/is held open by another process \(EPERM after \d+ attempts/);
    expect(fs.existsSync(`${file}.tmp`)).toBe(false);
    expect(fs.existsSync(file)).toBe(false);
  });

  it('does not retry a failure that is not another process holding the file', () => {
    const file = journalAt(directory());
    const stub = refuseRename(Number.MAX_SAFE_INTEGER, 'ENOSPC');
    expect(() => writeJournal(file, { package_version: '0.3.0', entries: [] })).toThrow(/ENOSPC/);
    expect(stub.attempts()).toBe(1);
  });
});
