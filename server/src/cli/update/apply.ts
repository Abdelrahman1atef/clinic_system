/**
 * 079 (WP-06 slice 2): `kelancare-update apply`, the step after the gate.
 *
 * The gate answers whether a package may be applied and touches nothing. This answers what happens next, and its whole subject is the case where the
 * machine stops halfway: a clinic whose update was interrupted at midnight has to be able to say what was in flight, on the next boot, without a
 * person reconstructing it from logs.
 *
 * The shape is two halves that can be tested apart. **This file owns the order and the journal**: which phases exist, that the journal is written
 * *before* the step it names, and that a phase which started and never finished refuses the next attempt. **The platform owns the effects** -
 * the pre-migration backup, the fence that stops the writers, replacing the files, the migrations, starting and readiness - through one driver
 * command per phase, so a Linux test can drive every order and every interruption with a fixture in place of PowerShell.
 *
 * What this deliberately does not do: it does not decide the platform's answers for it. A phase that exits non-zero stops the apply; it does not
 * inspect why. And it does not undo anything - rollback is slice 3, and until it exists the way back from a failed apply is the restore path, which
 * is named in the journal rather than implied.
 */
import fs from 'fs';
import path from 'path';

/**
 * The phases, in the order they run, and the reason each one is a separate line in the journal rather than a step inside the next.
 *
 * `backing_up` comes before `stopping` on purpose: a backup of a clinic that is still answering is a backup of a moving target, but a backup taken
 * after the writers stop has nowhere to go if the backup itself fails. The fence is what makes the window small, and the gate has already refused a
 * package that cannot be applied - so the order is: back up while it runs, stop it, replace it, migrate it, start it, prove it answers.
 */
export const APPLY_PHASES = ['backing_up', 'stopping', 'replacing', 'migrating', 'starting', 'ready'] as const;
export type ApplyPhase = (typeof APPLY_PHASES)[number];

/**
 * The phase after which the process that ran it must not run the next one (#1096).
 *
 * `replacing` runs the package's installer over the installation, and the apply's own process is terminated at the moment that installer's run ends -
 * measured three times, with the image name, the folder and the ancestor relationship each eliminated in turn. The program that replaces a program cannot
 * be trusted to survive the replacement, so the apply is two halves: this file runs `backing_up`, `stopping` and `replacing`, and the phases after it are
 * run by a process `replacing` starts outside its own tree. The journal is the handover: `replacing/done` written by the driver, then `migrating/started`
 * written by the successor. A journal that ends at the first of those and has no second is a handover that did not happen, which `handoverStalled` names.
 */
export const HANDOVER_AFTER: ApplyPhase = 'replacing';

/** The phases the successor runs. Derived from the order above, so the two cannot disagree about what is left. */
export const PHASES_AFTER_HANDOVER: readonly ApplyPhase[] = APPLY_PHASES.slice(APPLY_PHASES.indexOf(HANDOVER_AFTER) + 1);

export type PhaseState = 'started' | 'done' | 'failed';
export type JournalEntry = { phase: ApplyPhase; state: PhaseState; at: string; exit_code?: number; note?: string };
/**
 * 079 (licence): why a clinic whose paid period had ended was allowed to take this package.
 *
 * On the journal rather than in a log line, because the journal is the record that survives the update and is found by the next attempt: the question an
 * auditor - or a future us - asks is "why did this clinic get 1.4.2 after it stopped paying", and the answer has to be readable without the code that
 * wrote it. `applyPackage` rebuilds the journal object from the file on every run, so this field is carried as an input and written with every entry
 * rather than dropped by the first write.
 */
export type LicenceOverrideRecord = { kind: string; version: string; reason: string; recorded_at: string };

export type Journal = { package_version: string; entries: JournalEntry[]; licence_override?: LicenceOverrideRecord };

/** Runs one phase on the machine and answers its exit code. The only thing the platform supplies. */
export type PhaseRunner = (phase: ApplyPhase) => number;

export const JOURNAL_FILE = 'apply-journal.json';

/**
 * How hard the journal's rename is tried before it gives up, and how long it waits between attempts.
 *
 * Ten attempts, 50 ms apart and growing by the attempt number, is a little over two seconds in total - longer than any scanner or poller holds a file
 * of this size, and short enough that a genuinely locked journal fails the update in seconds rather than leaving the clinic waiting on a phase that is
 * not running. Both numbers are named here so the test that drives the retry can assert the same ones.
 */
export const JOURNAL_RENAME_ATTEMPTS = 10;
export const JOURNAL_RENAME_BACKOFF_MS = 50;

/**
 * Where the journal lives: one path per installation, under the data root, never inside the package.
 *
 * Two things make this the only correct place. The package directory is a bundle that the `replacing` phase overwrites and that is removed once the update
 * is done, so a journal kept there would be destroyed by the step it is meant to survive. And the package directory is **per version**: an attempt at
 * 0.2.0 that stopped inside `migrating` would leave its record in `Updates\0.2.0`, where an attempt at 0.3.0 would never look - it would find nothing,
 * conclude nothing was in flight, and run every phase again over a half-migrated database. The gate would not stop it either, because the installation
 * still reports 0.2.0 and 0.3.0 reads as a valid upgrade. One journal per machine is what makes the interrupted state findable by the next attempt,
 * whatever package that attempt is for.
 */
export const journalPathFor = (programData: string): string => path.join(programData, 'Kelancare', JOURNAL_FILE);

/**
 * Write the journal so a reader either sees the previous file or the new one, never half of one: a truncated journal is worse than no journal,
 * because it reads as "no phase started" at the moment that matters most.
 *
 * The rename is retried, because on Windows renaming over a destination another process holds open without `FILE_SHARE_DELETE` fails with `EPERM` -
 * and the processes that read this file are the ones a clinic has: a status poller, a virus scanner, a backup agent. None of them is the update's
 * fault, and none of them holds the handle for more than a few milliseconds, so a bounded retry is the whole repair. When the retry runs out the error
 * says which file is held and what to do about it: the exit code this used to leave reached the clinic as "the update gate could not finish checking
 * this package", which sends whoever reads it to the package, where nothing is wrong.
 */
export const writeJournal = (file: string, journal: Journal): void => {
  const temporary = `${file}.tmp`;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(temporary, `${JSON.stringify(journal, null, 2)}\n`, 'utf8');
  for (let attempt = 1; ; attempt++) {
    try {
      fs.renameSync(temporary, file);
      return;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code ?? '';
      // `EPERM` is a destination opened without delete-sharing, `EBUSY` a mapped file, `EACCES` a file a policy has locked. All three are somebody
      // else's handle rather than a broken journal, and all three are transient in practice.
      const retryable = code === 'EPERM' || code === 'EBUSY' || code === 'EACCES';
      if (!retryable || attempt >= JOURNAL_RENAME_ATTEMPTS) {
        // The temporary file goes, so the next attempt cannot read a half-written journal left beside the real one.
        try {
          fs.rmSync(temporary, { force: true });
        } catch {
          // Nothing to add: the journal is what the caller needs to hear about, and this file is not it.
        }
        if (!retryable) throw error;
        throw new Error(
          `the update journal could not be written: ${file} is held open by another process (${code} after ${attempt} attempts of ${JOURNAL_RENAME_ATTEMPTS}). ` +
            'Close whatever is reading it - a status window, a virus scanner, a backup agent - and run the update again. The clinic and its data are untouched by this.',
        );
      }
      // A synchronous sleep, because the callers are synchronous and a retry is not worth threading a promise through every phase for. `Atomics.wait`
      // is the one way to sleep without spinning in Node on the main thread.
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, JOURNAL_RENAME_BACKOFF_MS * attempt);
    }
  }
};

/** True when the journal file is there but cannot be read as one - a state this refuses to guess at. */
export const journalUnreadable = (file: string): boolean => fs.existsSync(file) && readJournal(file) === null;

export const readJournal = (file: string): Journal | null => {
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8')) as Journal;
    if (!parsed || !Array.isArray(parsed.entries)) return null;
    return parsed;
  } catch {
    return null;
  }
};

/**
 * The phase an earlier run stopped in, or null when the journal ends cleanly.
 *
 * A `started` with no entry after it is the interrupted case: the machine died, or was powered off, between the journal write and the phase's own
 * answer. That is exactly the state a person needs named on the next boot, so it is reported rather than resumed - resuming would guess whether the
 * step ran, and guessing is what this journal exists to remove.
 */
export const interruptedAt = (journal: Journal | null): ApplyPhase | null => {
  if (!journal || journal.entries.length === 0) return null;
  const last = journal.entries[journal.entries.length - 1];
  return last.state === 'started' ? last.phase : null;
};

/**
 * The phase a new run may resume at, or null when it must start from the beginning.
 *
 * `ready` is the one interruption whose earlier phases are proved finished by the journal itself: the phase is written before it runs and each phase
 * records `done` as it finishes, so `ready/started` can only be the last entry when every writing phase - the install, the replacement, the migrations,
 * the starts - has already said it finished. What `ready` then does is read the installation record, run the trust step and poll: the poll is a GET, and
 * the trust step adds what the store lacks and writes the record it would write anyway, so running it twice is running it once.
 *
 * Refusing here instead sends an operator to the restore path - a destructive step - for a machine that is, by everything on disk, correctly installed
 * and answering. So the refusal stays for `stopping`, `replacing` and `migrating`, where the journal genuinely cannot prove a write finished, and
 * `ready` re-runs (#1096 review).
 */
export const resumeAt = (journal: Journal | null): ApplyPhase | null => (interruptedAt(journal) === 'ready' ? 'ready' : null);

/**
 * What a fresh attempt does about the successor task, decided apart from the platform call so it can be read in a case.
 *
 * `prepare` is the ordinary run: the successor is created before anything is stopped and started by `replacing`. `clear` is the resume at `ready`: there is
 * nothing left to hand over, and the previous attempt's continuation may still be registered - so it is removed before the phase runs, and one writer per
 * transition holds there too. `none` is every other machine: the phases exist only on Windows, and a developer's Linux box has no task to create or remove.
 */
export type SuccessorAction = 'prepare' | 'clear' | 'none';

export const successorAction = (platform: string, journal: Journal | null): SuccessorAction => {
  if (platform !== 'win32') return 'none';
  return resumeAt(journal) === null ? 'prepare' : 'clear';
};

/** The last phase that finished, which is what a person is told when an apply stopped. */
export const lastDone = (journal: Journal | null): ApplyPhase | null => {
  if (!journal) return null;
  const done = journal.entries.filter((entry) => entry.state === 'done');
  return done.length === 0 ? null : done[done.length - 1].phase;
};

/**
 * Why this journal refuses a new run, or null when it does not.
 *
 * One function because there are two moments that ask: the CLI, before it prepares the successor (a machine whose journal already refuses must not have a
 * scheduled task created and deleted on the way to being told so), and `applyPackage`, before it runs a phase. Two copies of this rule would be two chances
 * to refuse in different words about the same machine.
 */
export const refusalFor = (journal: Journal | null, packageVersion: string): string | null => {
  const finished = completed(journal);
  if (finished !== null && journal !== null && journal.package_version === packageVersion) {
    return `${packageVersion} was already applied on this machine at ${finished}; nothing was touched`;
  }
  const interrupted = interruptedAt(journal);
  if (interrupted !== null && interrupted !== 'ready') {
    // Refused, not resumed, and refused before any phase runs: the machine's state is unknown, and the next step is a restore rather than a guess.
    return `the previous apply stopped in ${interrupted}, so this machine's state is unknown: recover it with the restore path, then apply again`;
  }
  // A `ready` that started and never finished does not refuse: every writing phase before it recorded `done`, and the phase itself is read-only plus an
  // idempotent trust step. `resumeAt` says where the next run starts.
  return null;
};

/** When an apply reached `ready`, the timestamp of that entry; null otherwise. */
export const completed = (journal: Journal | null): string | null => {
  if (!journal) return null;
  const ready = [...journal.entries].reverse().find((entry) => entry.phase === 'ready' && entry.state === 'done');
  return ready ? ready.at : null;
};

export type ApplyOutcome = {
  /**
   * 0 applied, 5 stopped (a phase failed or an earlier apply was interrupted), 6 handed over - the program is replaced and the phases after it are run by
   * the successor `replacing` started, so this process has no verdict about them. 3 and 4 are the gate's and never reach here.
   */
  code: 0 | 5 | 6;
  line: string;
  journal: Journal;
};

/**
 * True when the journal says the program was replaced and nothing after it has run: the state a handover leaves behind when the successor never started.
 *
 * This is not the interrupted case (`interruptedAt`): there the phase that was running is named `started`, and resuming would guess whether it ran. Here the
 * phase that finished is recorded as finished and the next one was never entered, so nothing has to be guessed - what is missing is the successor, and the
 * recovery is to start it (`apply --continue`) or to restore. A journal whose last entry is `ready/done` is a finished apply, not this state.
 */
export const handoverStalled = (journal: Journal | null): boolean => {
  if (!journal || journal.entries.length === 0) return false;
  const last = journal.entries[journal.entries.length - 1];
  return last.phase === HANDOVER_AFTER && last.state === 'done';
};

/**
 * True when the journal says `replacing` started and nothing after it: the successor exists, was started before the installer ran, and is waiting for the
 * installation to report the package's version (#1096).
 *
 * This is the state a gated handover leaves behind while it waits, and it is not the interrupted case even though it looks like it: nothing ran after the
 * `started` line because nothing was allowed to. The wait decides it - the version the installer landed, or the bound - and the successor records the answer
 * as `replacing/done` or `replacing/failed`. A second attempt is refused while it waits, because a machine in the middle of a replacement is not a machine
 * to start another one on.
 */
export const handoverPending = (journal: Journal | null): boolean => {
  if (!journal || journal.entries.length === 0) return false;
  const last = journal.entries[journal.entries.length - 1];
  return last.phase === HANDOVER_AFTER && last.state === 'started';
};

/**
 * The words a successful handover is recorded with, in the `note` of the `replacing/done` entry the driver writes.
 *
 * One string, because the two sides are two processes: the successor writes the note (#1096 - it is the writer of `replacing/done` now, since the driver
 * that would have written it is the process the installer ends) and this file reads it, and a note that does not start this way is a handover that did not
 * happen. A driver that predates the handover records `replacing/done` with no note at all, which reads as "no handover" and keeps the old behaviour.
 */
export const HANDOVER_NOTE_PREFIX = 'continued by task ';

/** True when the entry is the driver's record of a handover it started - not a promise, its own note about what it started. */
export const handoverRecorded = (entry: JournalEntry | undefined): boolean =>
  entry !== undefined && entry.phase === HANDOVER_AFTER && entry.state === 'done'
  && typeof entry.note === 'string' && entry.note.startsWith(HANDOVER_NOTE_PREFIX);

/**
 * Run the phases. Every journal write happens before the step it names, and a phase that fails stops the apply with the phase named - the journal
 * is then the only thing that says how far the machine got.
 */
export const applyPackage = (input: {
  packageVersion: string; journalFile: string; run: PhaseRunner; now?: () => Date; startedAt?: string;
  /**
   * Which phases this run is for. The whole list for a first half; `PHASES_AFTER_HANDOVER` for the successor, which must not repeat the phases whose work is
   * already recorded. Passed in rather than derived from the journal so that a run cannot quietly decide for itself which half it is.
   */
  phases?: readonly ApplyPhase[];
  /**
   * Whether the phase that just finished handed the rest to another process, asked with the entry that phase recorded.
   *
   * It is asked rather than declared, and that is the difference between an update that stops with nobody to continue it and one that keeps going: the
   * driver that runs `replacing` is the *installed* program's, so a machine updating from a version that predates this handover runs a driver that knows
   * nothing about it. That driver records `replacing/done` with no note, this answers false, and the apply carries on in this process exactly as it did
   * before. When the driver did hand over, this answers true and this process stops, because a process that was just replaced is not one to trust with the
   * rest.
   */
  handOver?: (entry: JournalEntry) => boolean;
  /** 079 (licence): set when the gate let this package through a lapsed paid period because it is a security fix. */
  licenceOverride?: { kind: string; version: string; reason: string };
}): ApplyOutcome => {
  const phases = input.phases ?? APPLY_PHASES;
  const now = input.now ?? (() => new Date());
  const stamp = () => now().toISOString();

  if (journalUnreadable(input.journalFile)) {
    // Present and unparseable is not the same as absent: a machine that wrote half a journal and died is exactly the case this file exists for.
    return { code: 5, line: `STOPPED  the journal at ${input.journalFile} cannot be read, so this machine's state is unknown: recover it with the restore path`, journal: { package_version: input.packageVersion, entries: [] } };
  }
  const existing = readJournal(input.journalFile);
  const refusal = refusalFor(existing, input.packageVersion);
  if (refusal !== null) {
    return { code: 5, line: `STOPPED  ${refusal}`, journal: existing as Journal };
  }

  const journal: Journal = {
    package_version: input.packageVersion,
    entries: existing?.entries.slice() ?? [],
    ...(input.licenceOverride === undefined
      ? {}
      : { licence_override: { ...input.licenceOverride, recorded_at: stamp() } }),
  };

  // 079 (licence): the override is written before anything is stopped, and a record that cannot be written stops the update. A clinic waiting a day for a
  // fix is a smaller harm than a fix applied with no record of why it was allowed - and this is the one line an auditor would ask about.
  if (input.licenceOverride !== undefined) {
    try {
      writeJournal(input.journalFile, journal);
    } catch (error) {
      return {
        code: 5,
        line: `STOPPED  this clinic can take ${input.packageVersion} as a security fix, but the record of taking it could not be written to ${input.journalFile} (${(error as Error).message}), so nothing was stopped and nothing was replaced: the fix can be applied once the data folder is writable`,
        journal,
      };
    }
  }

  // A run resumed at `ready` runs `ready` and nothing before it: those phases recorded `done`, and re-running the installer or the migrations to reach a
  // read-only check would be the destructive answer this rule exists to avoid.
  const resume = resumeAt(existing);
  const first = resume === null ? 0 : phases.indexOf(resume);
  if (resume !== null && first < 0) {
    return { code: 5, line: `STOPPED  the previous apply stopped in ${resume}, which is not a phase this run has: the journal at ${input.journalFile} is from another version`, journal };
  }

  for (const phase of phases.slice(first)) {
    // Before the step, never after: a machine that loses power during the phase must still be able to say which one it was in.
    journal.entries.push({ phase, state: 'started', at: stamp() });
    writeJournal(input.journalFile, journal);

    let exitCode: number;
    try {
      exitCode = input.run(phase);
    } catch (error) {
      // A runner that throws is a phase that failed: the journal keeps the started line, and the apply stops here.
      journal.entries[journal.entries.length - 1] = { phase, state: 'failed', at: stamp(), note: (error as Error).message };
      writeJournal(input.journalFile, journal);
      return { code: 5, line: `STOPPED  ${phase} could not run: ${(error as Error).message}`, journal };
    }

    if (exitCode !== 0) {
      // A non-zero answer from a driver that already recorded this phase `done` is not a failed phase: the phase did its work and what follows it did not.
      // That is the handover's own failure (#1096) - the program is replaced and the successor never started - and recording it as `replacing/failed` would
      // be a journal that says the replacement did not land when it did.
      const answered = readJournal(input.journalFile);
      const answeredLast = answered === null ? undefined : answered.entries[answered.entries.length - 1];
      if (answered !== null && answeredLast !== undefined && answeredLast.phase === phase && answeredLast.state === 'done') {
        return {
          code: 5,
          line: `STOPPED  ${phase} finished and the handover after it did not: ${answeredLast.note ?? `the driver exited ${exitCode}`}`,
          journal: { ...answered, entries: answered.entries },
        };
      }
      journal.entries[journal.entries.length - 1] = { phase, state: 'failed', at: stamp(), exit_code: exitCode };
      writeJournal(input.journalFile, journal);
      return {
        code: 5,
        line: `STOPPED  ${phase} failed with exit code ${exitCode}, so the apply stopped there: the journal at ${input.journalFile} says how far this machine got`,
        journal,
      };
    }

    // The driver records its own phase as done before it exits, so a phase that finished cannot be lost when this process dies before the line below.
    // That is not a second rule about the journal: the driver writes one entry, for the phase it just ran, and this reconciles rather than writes again -
    // a journal with two `done` lines for one phase would be a record nobody can read, and the six-entry assertion in the lane would fail on a good run.
    const afterRun = readJournal(input.journalFile);
    const lastWritten = afterRun === null ? undefined : afterRun.entries[afterRun.entries.length - 1];
    if (afterRun !== null && lastWritten !== undefined && lastWritten.phase === phase && lastWritten.state === 'done') {
      journal.entries = afterRun.entries;
    } else {
      journal.entries[journal.entries.length - 1] = { phase, state: 'done', at: stamp(), exit_code: 0 };
      writeJournal(input.journalFile, journal);
    }

    if (input.handOver !== undefined && input.handOver(journal.entries[journal.entries.length - 1])) {
      // The handover. Said as the driver recorded it rather than as this process hopes: the note is written by the process that ran the phase, and it names
      // what it started. This process may be gone a second from now, so the sentence it prints is a courtesy - the journal is the record.
      const recorded = journal.entries[journal.entries.length - 1].note;
      return {
        code: 6,
        line: `HANDED OVER  ${input.packageVersion} is replaced and ${recorded}, so the phases after ${phase} are not this process's to run: the journal at ${input.journalFile} is the record`,
        journal,
      };
    }
  }

  return { code: 0, line: `APPLIED  ${input.packageVersion} is installed and the clinic answered`, journal };
};
