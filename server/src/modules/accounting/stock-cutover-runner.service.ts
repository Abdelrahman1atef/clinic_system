import type { Prisma } from '@prisma/client';
import { conflict, notFound } from '../../shared/errors';
import { activateAccountingBook } from './opening.service';
import { buildCutoverOpening, type OpeningBlocker } from './stock-cutover-opening.service';
import { buildStockOpening, stockOpeningFromEvent } from './stock-opening.service';

/**
 * 079 WP-15 T122-04 (G70 FR-061, INV-09, INV-12): the cutover itself - the run that turns the evidence into the book's opening.
 *
 * T122-01 wrote what the book holds, T122-02 stated the opening that evidence asks for. This is the piece that acts on it, and the plan's rules are all
 * about not doing half a thing:
 *
 *  - **Once per organisation.** The execution row is unique on `organization_id`. A second call answers with the run that already happened, whatever
 *    instant it names: a cutover is a state the organisation is in, not a job anyone repeats.
 *  - **Refuses rather than half-applies.** The gate is `buildCutoverOpening`. Blockers mean nothing is posted and the refusal is recorded with them - the
 *    row is the evidence of a cutover that did not happen, and a later attempt may move it back to running once the blockers are gone.
 *  - **Nothing partial survives, so a retry is a first attempt.** The posting, the step record and the completion are written in the caller's one
 *    transaction. A process that dies mid-run takes all of them with it, and the next call starts from the state it finds: a completed run, a recorded
 *    refusal, or nothing. That is what makes the run resumable in the only sense this design can offer - there is no half-applied cutover to resume, and the
 *    opening's own source event (`activateAccountingBook` captures one per book and replays it) is what makes a retry safe rather than a second journal.
 *
 * The posting path is `activateAccountingBook` - the same one the setup screen and the accounting route use. There is one way an opening reaches the
 * ledger, and this is not a second one.
 *
 * **The ceiling.** The run goes through `withRequestOrganization`, which is `prisma.$transaction(fn)` with no options, so Prisma's interactive defaults
 * apply: five seconds for the whole callback and two seconds to get a connection. Measured on a seeded book, the run takes 258 ms for 4 000 balances, so the
 * five-second line sits near 60-80 thousand balances - past any plausible clinic's book. If a book ever crosses it, the retry meets the same wall, and the
 * answer is batching across transactions with an idempotent event per branch (issue #725), not a longer timeout.
 *
 * The comparison is written when the run completes: the value each branch's opening asked for beside the value the journal carries, read back from the
 * journal's own lines. Both sides come from the same source the posting path used - the balances on a first activation, the stored opening event on a
 * replay - so a disagreement is never "the stock moved since"; it means the posting wrote something other than what it was given.
 */

export type CutoverStatus = 'running' | 'completed' | 'refused';

export interface CutoverBranchComparison {
  branchId: string;
  /** What the opening asked for in this branch, from the source the posting path read. */
  beforeValueMinor: string;
  /** What the opening's journal carries for this branch, read back from its lines. */
  afterValueMinor: string;
  agree: boolean;
}

export interface CutoverComparison {
  branches: CutoverBranchComparison[];
  beforeTotalMinor: string;
  afterTotalMinor: string;
  agree: boolean;
  journalId: string | null;
  /** True when this call posted the opening, false when it found one already posted. */
  posted: boolean;
}

export interface CutoverRun {
  executionId: string;
  status: CutoverStatus;
  mappingRunId: string | null;
  attempts: number;
  blockers: OpeningBlocker[];
  comparison: CutoverComparison | null;
  /** The branches this run recorded as carried. */
  carried: string[];
}

export interface CutoverRunInput {
  organizationId: string;
  actorId: string;
  /** The instant the cutover is asked for. Recorded with the first attempt; a later call keeps it. */
  instant: Date;
}

const stepRef = (branchId: string) => `opening:${branchId}`;

const stepsOf = async (tx: Prisma.TransactionClient, executionId: string): Promise<string[]> => {
  const steps = await tx.accountingStockCutoverStep.findMany({
    where: { execution_id: executionId },
    select: { source_ref: true },
    orderBy: { source_ref: 'asc' },
  });
  return steps.map((step) => step.source_ref.replace(/^opening:/, ''));
};

/**
 * The run, in the caller's tenant transaction. Returns the state it reached; `requireStockCutover` is the same call for a caller that wants a refusal to be
 * an error rather than an answer.
 */
export const runStockCutover = async (tx: Prisma.TransactionClient, input: CutoverRunInput): Promise<CutoverRun> => {
  // Keyed on the organisation, not the request: two callers asking for the same cutover are one cutover, and the second waits rather than reading a
  // half-written execution.
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`stock-cutover:${input.organizationId}`}, 0))`;

  const book = await tx.accountingBook.findFirst({
    where: { organization_id: input.organizationId },
    select: { id: true, activated_at: true },
  });
  if (!book) throw notFound('accounting.book_not_activated');

  const existing = await tx.accountingStockCutoverExecution.findUnique({
    where: { organization_id: input.organizationId },
    select: { id: true, status: true, attempts: true, mapping_run_id: true, comparison: true },
  });
  if (existing?.status === 'completed') {
    // Once per organisation: the run happened, and a second call answers with it rather than repeating it.
    return {
      executionId: existing.id,
      status: 'completed',
      mappingRunId: existing.mapping_run_id,
      attempts: existing.attempts,
      blockers: [],
      comparison: existing.comparison as CutoverComparison | null,
      carried: await stepsOf(tx, existing.id),
    };
  }

  const opening = await buildCutoverOpening(tx, { organizationId: input.organizationId, bookId: book.id });
  // The same source the posting path is about to read: the balances on a first activation, the stored opening event on a replay. Reading the balances
  // here on a replay would compare today's stock with an opening posted weeks ago and call the difference a fault.
  const posting = book.activated_at
    ? await stockOpeningFromEvent(tx, { organizationId: input.organizationId, bookId: book.id })
    : await buildStockOpening(tx, { organizationId: input.organizationId, bookId: book.id });

  const blockers: OpeningBlocker[] = [...opening.blockers];
  const before = new Map<string, bigint>();
  for (const line of posting.lines) {
    // The opening's inventory debit is the branch's holding; the equity credit is the other half of the same pair.
    if (line.debitMinor > 0n) before.set(line.branchId, (before.get(line.branchId) ?? 0n) + line.debitMinor);
  }

  const execution = existing
    ? await tx.accountingStockCutoverExecution.update({
      where: { organization_id: input.organizationId },
      data: {
        attempts: { increment: 1 },
        status: blockers.length > 0 ? 'refused' : 'running',
        blockers: blockers as unknown as Prisma.InputJsonValue,
      },
      select: { id: true, attempts: true },
    })
    : await tx.accountingStockCutoverExecution.create({
      data: {
        organization_id: input.organizationId,
        book_id: book.id,
        mapping_run_id: opening.mappingRunId,
        instant: input.instant,
        status: blockers.length > 0 ? 'refused' : 'running',
        attempts: 1,
        blockers: blockers as unknown as Prisma.InputJsonValue,
        started_by: input.actorId,
      },
      select: { id: true, attempts: true },
    });

  if (blockers.length > 0) {
    // Nothing was posted and nothing was recorded as carried: a refusal writes the refusal and stops.
    return {
      executionId: execution.id, status: 'refused', mappingRunId: opening.mappingRunId, attempts: execution.attempts,
      blockers, comparison: null, carried: [],
    };
  }

  const posted = await activateAccountingBook(tx, {
    organizationId: input.organizationId, bookId: book.id, actorId: input.actorId, lines: [], items: [],
  });

  // The after: read back from the journal, not from the lines that were handed over.
  const after = new Map<string, bigint>();
  if (posted.journalId) {
    const lines = await tx.accountingJournalLine.groupBy({
      by: ['branch_id'],
      where: { organization_id: input.organizationId, book_id: book.id, journal_id: posted.journalId },
      _sum: { debit_minor: true },
    });
    for (const line of lines) after.set(line.branch_id, line._sum.debit_minor ?? 0n);
  }

  const branches = [...new Set([...before.keys(), ...after.keys()])].sort();
  const comparisons: CutoverBranchComparison[] = branches.map((branchId) => {
    const beforeValue = before.get(branchId) ?? 0n;
    const afterValue = after.get(branchId) ?? 0n;
    return { branchId, beforeValueMinor: beforeValue.toString(), afterValueMinor: afterValue.toString(), agree: beforeValue === afterValue };
  });
  const disagreeing = comparisons.filter((row) => !row.agree);
  // An internal invariant rather than a refusal: the posting path wrote something other than the opening it was handed, which means the code is wrong and not
  // that the clinic did something the product has to explain. A plain `Error`, not an `AppError` - a message key in the catalogues would be a sentence no user
  // could ever be shown. Both sides read the same source, so no clinic state reaches this; breaking the posting path does (write one minor unit more in
  // `stock-opening.service.ts`'s `linesFor` and every case in the suite fails here), which is what makes it an assertion rather than decoration.
  if (disagreeing.length > 0) {
    throw new Error(`runStockCutover: the opening posted a different value than it was given, for branch ${disagreeing[0].branchId}`);
  }

  const comparison: CutoverComparison = {
    branches: comparisons,
    beforeTotalMinor: comparisons.reduce((sum, row) => sum + BigInt(row.beforeValueMinor), 0n).toString(),
    afterTotalMinor: comparisons.reduce((sum, row) => sum + BigInt(row.afterValueMinor), 0n).toString(),
    agree: true,
    journalId: posted.journalId,
    posted: !posted.replayed,
  };

  // Written after the posting, in the same transaction: this is the record of what the run carried, not a cursor a later call resumes from - a step written
  // before its posting would be a branch reported as carried that never reached the ledger.
  const carried: string[] = [];
  for (const branch of opening.branches) {
    await tx.accountingStockCutoverStep.create({
      data: {
        organization_id: input.organizationId,
        execution_id: execution.id,
        branch_id: branch.branchId,
        source_ref: stepRef(branch.branchId),
      },
    });
    carried.push(branch.branchId);
  }

  await tx.accountingStockCutoverExecution.update({
    where: { organization_id: input.organizationId },
    data: { status: 'completed', finished_at: new Date(), comparison: comparison as unknown as Prisma.InputJsonValue },
  });

  return {
    executionId: execution.id, status: 'completed', mappingRunId: opening.mappingRunId, attempts: execution.attempts,
    blockers: [], comparison, carried,
  };
};

/** The run, with a refusal raised as the error it is for a caller that cannot proceed. */
export const requireStockCutover = async (tx: Prisma.TransactionClient, input: CutoverRunInput): Promise<CutoverRun> => {
  const run = await runStockCutover(tx, input);
  if (run.status === 'refused') throw conflict('accounting.cutover_refused');
  return run;
};
