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

export type PhaseState = 'started' | 'done' | 'failed';
export type JournalEntry = { phase: ApplyPhase; state: PhaseState; at: string; exit_code?: number; note?: string };
export type Journal = { package_version: string; entries: JournalEntry[] };

/** Runs one phase on the machine and answers its exit code. The only thing the platform supplies. */
export type PhaseRunner = (phase: ApplyPhase) => number;

export const JOURNAL_FILE = 'apply-journal.json';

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
 */
export const writeJournal = (file: string, journal: Journal): void => {
  const temporary = `${file}.tmp`;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(temporary, `${JSON.stringify(journal, null, 2)}\n`, 'utf8');
  fs.renameSync(temporary, file);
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

/** The last phase that finished, which is what a person is told when an apply stopped. */
export const lastDone = (journal: Journal | null): ApplyPhase | null => {
  if (!journal) return null;
  const done = journal.entries.filter((entry) => entry.state === 'done');
  return done.length === 0 ? null : done[done.length - 1].phase;
};

/** When an apply reached `ready`, the timestamp of that entry; null otherwise. */
export const completed = (journal: Journal | null): string | null => {
  if (!journal) return null;
  const ready = [...journal.entries].reverse().find((entry) => entry.phase === 'ready' && entry.state === 'done');
  return ready ? ready.at : null;
};

export type ApplyOutcome = {
  /** 0 applied, 5 stopped (a phase failed or an earlier apply was interrupted). 3 and 4 are the gate's and never reach here. */
  code: 0 | 5;
  line: string;
  journal: Journal;
};

/**
 * Run the phases. Every journal write happens before the step it names, and a phase that fails stops the apply with the phase named - the journal
 * is then the only thing that says how far the machine got.
 */
export const applyPackage = (input: {
  packageVersion: string; journalFile: string; run: PhaseRunner; now?: () => Date; startedAt?: string;
}): ApplyOutcome => {
  const now = input.now ?? (() => new Date());
  const stamp = () => now().toISOString();

  if (journalUnreadable(input.journalFile)) {
    // Present and unparseable is not the same as absent: a machine that wrote half a journal and died is exactly the case this file exists for.
    return { code: 5, line: `STOPPED  the journal at ${input.journalFile} cannot be read, so this machine's state is unknown: recover it with the restore path`, journal: { package_version: input.packageVersion, entries: [] } };
  }
  const existing = readJournal(input.journalFile);
  const finished = completed(existing);
  if (finished !== null && existing !== null && existing.package_version === input.packageVersion) {
    return { code: 5, line: `STOPPED  ${input.packageVersion} was already applied on this machine at ${finished}; nothing was touched`, journal: existing };
  }
  const interrupted = interruptedAt(existing);
  if (interrupted !== null) {
    // Refused, not resumed, and refused before any phase runs: the machine's state is unknown, and the next step is a restore rather than a guess.
    return {
      code: 5,
      line: `STOPPED  the previous apply stopped in ${interrupted}, so this machine's state is unknown: recover it with the restore path, then apply again`,
      journal: existing as Journal,
    };
  }

  const journal: Journal = { package_version: input.packageVersion, entries: existing?.entries.slice() ?? [] };

  for (const phase of APPLY_PHASES) {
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
  }

  return { code: 0, line: `APPLIED  ${input.packageVersion} is installed and the clinic answered`, journal };
};
