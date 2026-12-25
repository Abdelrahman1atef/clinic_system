// `Prisma` is a value here as well as a type: `Prisma.DbNull` is what a nullable json column is cleared with.
import { Prisma } from '@prisma/client';
import { conflict, notFound } from '../../shared/errors';
import { activateAccountingBook } from './opening.service';
import { buildCutoverOpening, type OpeningBlocker } from './stock-cutover-opening.service';
import { buildStockOpening } from './stock-opening.service';

/**
 * 079 WP-15 T122-04 (G70 FR-061, INV-09, INV-12): the cutover itself - the run that turns the evidence into the book's opening.
 *
 * T122-01 wrote what the book holds, T122-02 stated the opening that evidence asks for. This is the piece that acts on it, and the plan's three rules are
 * all about not doing half a thing:
 *
 *  - **Once per organisation.** The execution row is unique on `organization_id`. A second call answers with the run that already happened, whatever
 *    instant it names: a cutover is a state the organisation is in, not a job anyone repeats.
 *  - **Refuses rather than half-applies.** The gate is `buildCutoverOpening`. Blockers mean nothing is posted and the refusal is recorded with them - the
 *    row is the evidence of a cutover that did not happen, and a later attempt may move it back to running once the blockers are gone.
 *  - **Resumes without duplicating.** Each branch the run carries is recorded as a step, and a later call skips the steps already there. What stops a
 *    repeat from posting twice is not the step record but the source event: `activateAccountingBook` captures one opening event per book and replays it,
 *    so a run interrupted after the posting and before its own bookkeeping finishes again rather than posting a second journal.
 *
 * The posting path is `activateAccountingBook` - the same one the setup screen and the accounting route use. There is one way an opening reaches the
 * ledger, and this is not a second one.
 *
 * The comparison is the before and the after, written when the run completes: what the stock held per branch before the cutover, and what the journal
 * actually carries per branch afterwards. It is read back out of the journal rather than assumed from the lines that were handed to it, so a posting that
 * quietly wrote a different number is caught here - and the run refuses with the whole transaction rolled back, because an opening that disagrees with the
 * stock is exactly what this child exists to prevent.
 */

export type CutoverStatus = 'running' | 'completed' | 'refused';

export interface CutoverBranchComparison {
  branchId: string;
  /** What the stock held in this branch before the cutover, from the balances the posting path reads. */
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
  /** True when this call posted the opening, false when it found one already posted - a resumed run reports which it was. */
  posted: boolean;
}

export interface CutoverRun {
  executionId: string;
  status: CutoverStatus;
  mappingRunId: string | null;
  attempts: number;
  blockers: OpeningBlocker[];
  comparison: CutoverComparison | null;
  /** The branches this call carried. */
  carried: string[];
  /** The branches an earlier call had already recorded, which this call skipped. */
  resumed: string[];
}

export interface CutoverRunInput {
  organizationId: string;
  actorId: string;
  /** The instant the cutover is asked for. Recorded with the first attempt; a resumed call keeps it. */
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
    select: { id: true },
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
      carried: [],
      resumed: await stepsOf(tx, existing.id),
    };
  }

  const opening = await buildCutoverOpening(tx, { organizationId: input.organizationId, bookId: book.id });
  const posting = await buildStockOpening(tx, { organizationId: input.organizationId, bookId: book.id });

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
        blockers: blockers.length > 0 ? (blockers as unknown as Prisma.InputJsonValue) : Prisma.DbNull,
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
        blockers: blockers.length > 0 ? (blockers as unknown as Prisma.InputJsonValue) : Prisma.DbNull,
        started_by: input.actorId,
      },
      select: { id: true, attempts: true },
    });

  if (blockers.length > 0) {
    // Nothing was posted and nothing was recorded as carried: a refusal writes the refusal and stops.
    return {
      executionId: execution.id, status: 'refused', mappingRunId: opening.mappingRunId, attempts: execution.attempts,
      blockers, comparison: null, carried: [], resumed: [],
    };
  }

  const already = new Set(await stepsOf(tx, execution.id));
  const carried: string[] = [];
  const resumed: string[] = [];
  for (const branch of opening.branches) {
    if (already.has(branch.branchId)) {
      resumed.push(branch.branchId);
      continue;
    }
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
  // An internal invariant, not a refusal: the posting path wrote something other than the stock it was handed, which means the code is wrong rather than the
  // clinic doing something the product has to explain. No row reaches it today - both sides read the same balances through the same call - and it is kept
  // because a posting that silently wrote a different number is the failure this child exists to prevent. A plain Error, not an `AppError`: a message key in
  // the catalogues would be a sentence no user can ever be shown. The mutation that breaks the comparison fails the completed-run case, which is what makes
  // this assertion load-bearing rather than decorative.
  if (disagreeing.length > 0) {
    throw new Error(`runStockCutover: the opening posted a different value than the stock it was given, for branch ${disagreeing[0].branchId}`);
  }

  const comparison: CutoverComparison = {
    branches: comparisons,
    beforeTotalMinor: comparisons.reduce((sum, row) => sum + BigInt(row.beforeValueMinor), 0n).toString(),
    afterTotalMinor: comparisons.reduce((sum, row) => sum + BigInt(row.afterValueMinor), 0n).toString(),
    agree: true,
    journalId: posted.journalId,
    posted: !posted.replayed,
  };

  await tx.accountingStockCutoverExecution.update({
    where: { organization_id: input.organizationId },
    data: { status: 'completed', finished_at: new Date(), comparison: comparison as unknown as Prisma.InputJsonValue },
  });

  return {
    executionId: execution.id, status: 'completed', mappingRunId: opening.mappingRunId, attempts: execution.attempts,
    blockers: [], comparison, carried, resumed,
  };
};

/** The run, with a refusal raised as the error it is for a caller that cannot proceed. */
export const requireStockCutover = async (tx: Prisma.TransactionClient, input: CutoverRunInput): Promise<CutoverRun> => {
  const run = await runStockCutover(tx, input);
  if (run.status === 'refused') throw conflict('accounting.cutover_refused');
  return run;
};
