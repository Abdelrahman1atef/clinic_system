/**
 * 079 (WP-21, T042/T043): the rows those two tasks are qualified by, and the rule that decides what a row may say.
 *
 * T042 qualifies messaging, consent and webhook reconciliation; T043 qualifies e-invoice continuity and reporting (`master-plan-r3.md:2526-2527`, G16
 * and G31, suite OPS-08). Both are evidence rows rather than features: the code is on master, and what is owed is a record of it having been exercised
 * against one build.
 *
 * OPS-08's sentence is the shape of every row: an external timeout, a late callback, a consent expiry or a regulatory refusal reconciles with **no
 * duplicate effects**. So a row here asserts the absence as explicitly as the presence - one effect, one document, one charge, one queue entry - because
 * "the right thing happened" is true of a run that also did it twice.
 */

export type RowState = 'passed' | 'failed' | 'blocked';

export type TaskId = 'T042' | 'T043';

export interface Row {
  /** Stable across runs, because a record is compared with the last one. */
  id: string;
  task: TaskId;
  /** What the row qualifies, in the words of the task it belongs to. */
  qualifies: string;
  state: RowState;
  /** What was run, or `nothing` when it could not run. */
  ran: string;
  /** What it saw. For a blocked row this is the reason, and it starts with `needs`. */
  saw: string;
  /** What a blocked row needs before it can be a run - a provider, a credential, a second machine. */
  needs: string | null;
}

export interface RowInput {
  id: string;
  task: TaskId;
  qualifies: string;
  state: RowState;
  ran: string;
  saw: string;
  needs?: string | null;
}

const STATES: readonly RowState[] = ['passed', 'failed', 'blocked'];

/**
 * The only way to build a row, and the place the rules live rather than in the writer: a row that cannot be built cannot reach a record.
 *
 * - a state that is not one of the three is refused, because a fourth state would be read later as one of them;
 * - a pass rests on what was seen, never on what is still needed, so `passed` beside a sentence beginning `needs` is refused;
 * - a blocked row must say what it needs, and a row that ran must not - otherwise the record cannot be turned into work.
 */
export const row = (input: RowInput): Row => {
  if (!STATES.includes(input.state)) throw new Error(`a qualification row has three states - passed, failed and blocked - and ${input.id} is ${input.state}`);
  const needs = input.needs ?? null;
  if (input.state === 'passed' && input.saw.trimStart().startsWith('needs')) {
    throw new Error(`the row ${input.id} says passed, and what it saw is a statement of need: ${input.saw}`);
  }
  if (input.state === 'blocked' && (needs === null || needs.trim() === '')) {
    throw new Error(`the row ${input.id} is blocked and does not say what it needs, so nobody can turn it into a run`);
  }
  if (input.state !== 'blocked' && needs !== null) {
    throw new Error(`the row ${input.id} ran and still carries a need (${needs}): a row that ran has no unmet requirement`);
  }
  return { id: input.id, task: input.task, qualifies: input.qualifies, state: input.state, ran: input.ran, saw: input.saw, needs };
};

/**
 * The rows both tasks are made of, before any of them has run. The state a row starts in is `blocked` with the reason it has not run yet, so a suite that
 * dies half way still produces a record that says what is outstanding instead of one that silently omits it.
 */
export const rowsToRun = (): Row[] => [
  row({
    id: 'T042-W1', task: 'T042', state: 'blocked', needs: 'the suite that drives it',
    qualifies: 'a webhook delivered twice reconciles once: one operation, one event, no second effect',
    ran: 'nothing', saw: 'needs the reconciliation suite to drive it',
  }),
  row({
    id: 'T042-W2', task: 'T042', state: 'blocked', needs: 'the suite that drives it',
    qualifies: 'a callback that arrives after the operation was abandoned does not resurrect it, and produces no effect',
    ran: 'nothing', saw: 'needs the reconciliation suite to drive it',
  }),
  row({
    id: 'T042-W3', task: 'T042', state: 'blocked', needs: 'the suite that drives it',
    qualifies: 'a provider timeout leaves the operation uncertain, and the next poll resolves it without a second send',
    ran: 'nothing', saw: 'needs the reconciliation suite to drive it',
  }),
  row({
    id: 'T042-C1', task: 'T042', state: 'blocked', needs: 'the suite that drives it',
    qualifies: 'a consent that expires between queueing and sending refuses the send and leaves nothing queued',
    ran: 'nothing', saw: 'needs the reconciliation suite to drive it',
  }),
  row({
    id: 'T042-C2', task: 'T042', state: 'blocked', needs: 'the suite that drives it',
    qualifies: 'an opt-out recorded from an inbound message stops the next send, and the queue holds no message for that patient',
    ran: 'nothing', saw: 'needs the reconciliation suite to drive it',
  }),
  row({
    id: 'T042-P1', task: 'T042', state: 'blocked', needs: "Meta's WhatsApp Cloud API and a number registered for it",
    qualifies: 'a message the provider accepts is delivered once, and a provider timeout followed by a late delivery report does not send it again',
    ran: 'nothing', saw: "needs Meta's WhatsApp Cloud API and a number registered for it: the fixture provider answers, but the evidence OPS-08 asks for is a real callback",
  }),
  row({
    id: 'T043-E1', task: 'T043', state: 'blocked', needs: 'the suite that drives it',
    qualifies: 'a regulatory refusal produces no document and one notice, and the refusal is counted once',
    ran: 'nothing', saw: 'needs the reconciliation suite to drive it',
  }),
  row({
    id: 'T043-E2', task: 'T043', state: 'blocked', needs: 'the suite that drives it',
    qualifies: 'a retry after a refusal does not issue a second document',
    ran: 'nothing', saw: 'needs the reconciliation suite to drive it',
  }),
  row({
    id: 'T043-E3', task: 'T043', state: 'blocked', needs: 'the suite that drives it',
    qualifies: 'a late acceptance after an uncertain submission produces exactly one document and one submission record',
    ran: 'nothing', saw: 'needs the reconciliation suite to drive it',
  }),
  row({
    id: 'T043-R1', task: 'T043', state: 'blocked', needs: 'the suite that drives it',
    qualifies: 'the reporting view counts one refusal as one refusal, and does not count the retry as a second',
    ran: 'nothing', saw: 'needs the reconciliation suite to drive it',
  }),
  row({
    id: 'T043-P1', task: 'T043', state: 'blocked', needs: "ZATCA's sandbox with the owner's taxpayer credentials",
    qualifies: 'a submission to the real authority is accepted once, and a resubmission after a timeout does not issue a second invoice',
    ran: 'nothing', saw: "needs ZATCA's sandbox with the owner's taxpayer credentials: the fixture authority answers, but continuity against the real one is the row",
  }),
];
