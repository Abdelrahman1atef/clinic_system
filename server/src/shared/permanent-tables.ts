/**
 * The rows the system treats as permanent, in one place, for every path that deletes without a person naming what it deletes (#218).
 *
 * The rule is the second half of the owner's answer to #108, and the owner strengthened it on 2026-12-18: the refusal lives in the operator tools
 * themselves, so it stops the person typing the command and not only a test. What it forbids is any unreviewed delete path touching one of these - the
 * sweep that clears "every content row", the script that clears "the patient's records", a new tool written next year by someone who never read this
 * list.
 *
 * How the two fit together, because it is easy to read one as a contradiction of the other: the cleanup's list (`scripts/clear-scope.ts`) deliberately
 * contains none of these tables, so the guard does not fire for it - it clears the patient records and leaves the signed e-invoice documents in place,
 * nulling their invoice link rather than deleting them. The guard fires the day someone adds a permanent table back to that list, which is the change
 * that should be loud. A clinic that ends its agreement retires its data through the audited tenant erasure, which is the path that keeps the record of
 * what it deleted.
 *
 * So a path that would touch one is refused, in the tool itself and not only in a test, with the table named and the list named. There is no flag and
 * no per-caller declaration: the only way past this is a reviewed change to the list in this file.
 */

/** Tables whose rows are records: an audit trail, a history, a signed tax document. */
export const PERMANENT_TABLES = [
  'audit_logs',
  'platform_audit_logs',
  'care_episode_assignment_history',
  'einvoice_documents',
] as const;

export type PermanentTable = (typeof PERMANENT_TABLES)[number];

/**
 * Prisma model name to table name, for the callers that work in models. A model missing here is not a hole: the refusal compares table names, so a
 * model that is not in this map is compared by its own name and simply never matches - which is why the list is asserted against the schema in
 * `tests/architecture/permanent-tables.test.ts`.
 */
export const PERMANENT_MODEL_TABLES: Readonly<Record<string, PermanentTable>> = {
  AuditLog: 'audit_logs',
  PlatformAuditLog: 'platform_audit_logs',
  CareEpisodeAssignmentHistory: 'care_episode_assignment_history',
  EInvoiceDocument: 'einvoice_documents',
};

const tableOf = (name: string): string => PERMANENT_MODEL_TABLES[name] ?? name;

/**
 * The refusal, or null when the path touches none of them. Pure, so the cases are tested without a database.
 *
 * There is no "declared" argument, and that is the decision (#218, 2026-12-18): an override - a flag, or a list a caller passes - restores exactly the
 * "protected until someone needs it" reading this guard exists to reject, and the person who reaches for it at 2am is the person it is for. A path
 * that genuinely must delete one of these rows is a reviewed change to `PERMANENT_TABLES` in this file, with the reasoning in the pull request.
 */
export const permanentTableRefusal = (targets: readonly string[]): string | null => {
  const hit = [...new Set(targets.map(tableOf))]
    .filter((table) => (PERMANENT_TABLES as readonly string[]).includes(table))
    .sort();
  if (hit.length === 0) return null;
  const which = hit.length === 1 ? 'holds' : 'hold';
  return (
    `refused: ${hit.join(', ')} ${which} permanent records, and no delete path may touch ${hit.length === 1 ? 'one' : 'them'}. ` +
    `The list that declares ${hit.length === 1 ? 'it' : 'them'} permanent is PERMANENT_TABLES in server/src/shared/permanent-tables.ts (#218). ` +
    'There is no flag: a path that must delete these rows is a reviewed change to that list, and a clinic ending its agreement retires its data through ' +
    'the audited tenant erasure (server/src/modules/tenant-deletion/tenant-deletion.service.ts), which keeps the record of what it deleted.'
  );
};

/** The refusal as an exception, for a script that should stop rather than continue. */
export const assertNoPermanentTables = (targets: readonly string[]): void => {
  const refusal = permanentTableRefusal(targets);
  if (refusal) throw new Error(refusal);
};
