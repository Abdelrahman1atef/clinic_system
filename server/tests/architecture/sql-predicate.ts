/**
 * 079 (rule 30 in `docs/engineering-rules.md`): one predicate classifier, shared by every test that guards SQL running on the bypass client.
 *
 * The first two versions of these tests lived in separate files and each re-derived the guard, and both were defeatable the same way: a statement that merely
 * *contains* a permitted predicate passed, so `WHERE key = 'x' OR TRUE` and `UNION ALL SELECT` read every row on a connection that ignores row-level security.
 * The lesson is not "ban one more string" - it is that a guard copied into a second file is a guard that will drift, so this is the only copy.
 *
 * A statement is accepted when its predicate is **exactly** one of the identity shapes the caller permits, with the expiry check as the only conjunct allowed
 * beside it. `OR`, `UNION`, `JOIN`, a subquery and a second identity predicate are rejected by name.
 */
export interface PredicateRules {
  /** The table the statements are allowed to touch. Anything else is a rejection, not a review question. */
  table: string;
  /** Permitted identity predicates, each a set of conjunct names that must all be present and nothing else. */
  shapes: string[][];
  /** Whole-statement exceptions, matched exactly - a bounded sweep, for instance. */
  exceptions?: RegExp[];
}

export interface Verdict {
  ok: boolean;
  reason: string;
}

/** A parameter as Prisma's tagged template writes it: `${expr}`. The shape is what matters, not the expression inside. */
const PARAM = '\\$\\{[^}]+\\}';

const identityOf = (conjunct: string): string | null => {
  if (new RegExp(`^key = ${PARAM}$`).test(conjunct)) return 'key';
  if (new RegExp(`^key IN \\(${PARAM}(, ${PARAM})*\\)$`).test(conjunct)) return 'key IN';
  if (/^kind = 'refresh'$/.test(conjunct)) return 'kind';
  if (new RegExp(`^user_id = ${PARAM}$`).test(conjunct)) return 'user_id';
  if (/^counter > 0$/.test(conjunct)) return 'counter > 0';
  // The limiter's counter column is `count`; the session store's is `counter`. Both mean "only while there is something to give back".
  if (/^count > 0$/.test(conjunct)) return 'count > 0';
  return null;
};

export const classify = (statement: string, rules: PredicateRules): Verdict => {
  if (/^SELECT 1$/.test(statement)) return { ok: true, reason: 'liveness probe' };
  if (new RegExp(`\\b${rules.table}\\b`).test(statement) === false) return { ok: false, reason: `does not name ${rules.table}` };
  if (/\bUNION\b/i.test(statement)) return { ok: false, reason: 'UNION' };
  if (/\bJOIN\b/i.test(statement)) return { ok: false, reason: 'JOIN' };
  if (/\bOR\b/i.test(statement)) return { ok: false, reason: 'OR' };

  for (const exception of rules.exceptions ?? []) {
    if (exception.test(statement)) return { ok: true, reason: 'named exception' };
  }

  const where = /WHERE ([\s\S]*?)(?:RETURNING|ORDER BY|LIMIT|$)/i.exec(statement);
  if (!where) {
    // An upsert with no WHERE is narrowed by its conflict target, which is the primary key.
    if (/ON CONFLICT \(key\) DO UPDATE/.test(statement)) return { ok: true, reason: 'primary key (upsert)' };
    return { ok: false, reason: 'no predicate' };
  }
  const clause = where[1].trim();
  if (/\(\s*SELECT/i.test(clause)) return { ok: false, reason: 'subquery' };

  const identity: string[] = [];
  for (const conjunct of clause.split(/\s+AND\s+/).map((part) => part.trim())) {
    if (/^expires_at > now\(\)$/.test(conjunct)) continue;
    const name = identityOf(conjunct);
    if (!name) return { ok: false, reason: `unexpected predicate: ${conjunct}` };
    identity.push(name);
  }

  const matches = rules.shapes.some(
    (shape) => shape.length === identity.length && shape.every((name) => identity.includes(name)),
  );
  if (matches) return { ok: true, reason: identity.join(' + ') };
  return { ok: false, reason: `predicate is ${identity.join(' + ') || 'nothing'}` };
};

/** The statements a reviewer writes to read everything, asserted as rejected by every caller of `classify`. */
export const HOSTILE: string[] = [
  "SELECT value FROM {table} WHERE key = 'x' OR TRUE",
  'SELECT value FROM {table} UNION ALL SELECT value FROM {table}',
  'SELECT s.value FROM {table} s JOIN {table} t ON true',
  'SELECT value FROM {table} WHERE key IN (SELECT key FROM {table})',
  "SELECT value FROM {table} WHERE kind = 'refresh'",
  'DELETE FROM {table}',
  'SELECT value FROM {table} WHERE user_id = $1 OR user_id = $2',
  "SELECT value FROM {table} WHERE key = $1 AND kind = 'refresh'",
];
