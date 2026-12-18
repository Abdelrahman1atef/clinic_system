/**
 * The rows the system treats as permanent, in one place, for every path that deletes without a person naming what it deletes (#218).
 *
 * The rule is the second half of the owner's answer to #108, and it is deliberately not "these tables can never be deleted from": the clinic's own
 * deletion removes an e-invoice document through the audited client, the demo reset clears the care histories in the test database, and both are
 * deliberate. What the rule forbids is a delete path touching one of these **by accident** - the sweep that clears "every content row", the script
 * that clears "the patient's records", a new tool written next year by someone who never read this list.
 *
 * So a path declares what it means to touch, and anything it did not declare is refused with the table named. A declaration is a sentence in the
 * caller, next to the guard, saying why that table is being deleted - which is the thing a reviewer can check.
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

/** The refusal, or null when every permanent table the path would touch was declared. Pure, so the negative cases are tested without a database. */
export const permanentTableRefusal = (targets: readonly string[], declared: readonly string[] = []): string | null => {
  const allowed = new Set(declared.map(tableOf));
  const hit = [...new Set(targets.map(tableOf))]
    .filter((table) => (PERMANENT_TABLES as readonly string[]).includes(table) && !allowed.has(table))
    .sort();
  if (hit.length === 0) return null;
  return (
    `refused: ${hit.join(', ')} ${hit.length === 1 ? 'holds permanent records' : 'hold permanent records'} and this path did not declare it. ` +
    'A delete path that means to touch one names it beside this check and says why (#218).'
  );
};

/** The refusal as an exception, for a script that should stop rather than continue. */
export const assertNoPermanentTables = (targets: readonly string[], declared: readonly string[] = []): void => {
  const refusal = permanentTableRefusal(targets, declared);
  if (refusal) throw new Error(refusal);
};
