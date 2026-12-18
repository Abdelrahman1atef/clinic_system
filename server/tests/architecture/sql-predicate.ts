/**
 * 079 (rule 30 in `docs/engineering-rules.md`): one predicate classifier, shared by every test that guards SQL running on the bypass client.
 *
 * It is standing behind a security claim - "this file cannot read across tenants on a connection that ignores row-level security" - so it **fails closed**: a shape
 * it does not recognise is rejected, not allowed.
 *
 * Four holes found in review, all fixed here rather than in one caller. The first three shared one cause - the guard classified a **prefix** of the statement - and the
 * fourth (a correlated subquery in the select list, which reads another table before the `WHERE` is ever reached) is closed by the rule that subsumes all of them:
 *
 *     SELECT may appear only at position 0, outside the named exceptions.
 *
 * That one rule rejects `INSERT ... SELECT`, a subquery in `RETURNING`, and a subquery in the select list of a `SELECT`, `UPDATE` or `DELETE` alike. The separate
 * checks for the first two are gone: a rule that needs three exceptions is not a rule.
 *
 * The earlier three:
 *
 * 1. **`INSERT ... SELECT`** - the upsert path accepted any `INSERT` with no `WHERE`, so a statement could copy every row of the table into it. Only
 *    `INSERT ... VALUES` is allowed now, and it must be an upsert on the primary key.
 * 2. **`RETURNING`** - the clause was cut off before classification, so a subquery in `RETURNING` read the whole table and was never looked at.
 * 3. **A CTE body** - a `WITH ... SELECT` was never seen at all, because classification started at the first `WHERE`.
 *
 * The general rule that closes all three: the table may be named **exactly once** in the statement, the whole statement is classified, and anything that is not one
 * of the permitted shapes is a rejection.
 */
export interface PredicateRules {
  /** The table the statements are allowed to touch. Anything else is a rejection, not a review question. */
  table: string;
  /** Permitted identity predicates, each a set of conjunct names that must all be present and nothing else. */
  shapes: string[][];
  /** Whole-statement exceptions, matched exactly - a bounded sweep, for instance. Matched before any other rule. */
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
  const text = statement.trim();
  if (/^SELECT 1$/.test(text)) return { ok: true, reason: 'liveness probe' };

  // Exceptions are exact shapes, matched against the whole statement before anything else - the bounded sweep names its table twice on purpose.
  for (const exception of rules.exceptions ?? []) {
    if (exception.test(text)) return { ok: true, reason: 'named exception' };
  }

  for (const forbidden of ['WITH', 'UNION', 'JOIN', 'OR']) {
    if (new RegExp(`\\b${forbidden}\\b`, 'i').test(text)) return { ok: false, reason: forbidden };
  }

  // **The rule.** `SELECT` is allowed only where the statement itself is a SELECT: one occurrence, at position 0. Anything else is a second read of something, and a
  // correlated subquery reads a table the predicate below never sees.
  const selects = text.match(/\bSELECT\b/gi)?.length ?? 0;
  const opensWithSelect = /^SELECT\b/i.test(text);
  if (opensWithSelect ? selects !== 1 : selects !== 0) {
    return { ok: false, reason: `SELECT appears ${selects} time(s) in a ${opensWithSelect ? 'SELECT' : 'non-SELECT'} statement` };
  }

  // The table may be named once. Twice means a second read of it - a self-insert, a subquery, a correlated reference - and this file is not allowed one.
  const named = text.match(new RegExp(`\\b${rules.table}\\b`, 'g'))?.length ?? 0;
  if (named !== 1) return { ok: false, reason: `${rules.table} named ${named} times` };

  if (/^INSERT\b/i.test(text)) {
    // Only the upsert that writes one row and reads nothing.
    if (!new RegExp(`^INSERT INTO ${rules.table} (AS \\w+ )?\\([^)]*\\)\\s+VALUES\\s*\\(`, 'i').test(text)) {
      return { ok: false, reason: 'INSERT that is not VALUES' };
    }
    if (!/ON CONFLICT \(key\) DO UPDATE/i.test(text)) return { ok: false, reason: 'upsert not on the primary key' };
    return { ok: true, reason: 'primary key (upsert)' };
  }

  if (!/^(SELECT|UPDATE|DELETE)\b/i.test(text)) return { ok: false, reason: 'unrecognised statement' };

  const where = /WHERE ([\s\S]*?)(RETURNING|$)/i.exec(text);
  if (!where) return { ok: false, reason: 'no predicate' };
  const clause = where[1].trim();
  const tail = (where[2] ?? '').trim();
  // `RETURNING` is part of the statement, and the SELECT rule above has already rejected a subquery in it.
  void tail;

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

/**
 * The statements a reviewer writes to read everything, asserted as rejected by every caller of `classify`. `{table}` is replaced with the caller's table, so both
 * files run the same list against their own rules.
 */
export const HOSTILE: string[] = [
  "SELECT value FROM {table} WHERE key = 'x' OR TRUE",
  'SELECT value FROM {table} UNION ALL SELECT value FROM {table}',
  'SELECT s.value FROM {table} s JOIN {table} t ON true',
  'SELECT value FROM {table} WHERE key IN (SELECT key FROM {table})',
  "SELECT value FROM {table} WHERE kind = 'refresh'",
  'DELETE FROM {table}',
  'SELECT value FROM {table} WHERE user_id = $1 OR user_id = $2',
  "SELECT value FROM {table} WHERE key = $1 AND kind = 'refresh'",
  // A correlated subquery in the select list: it reads another table before the WHERE is reached, and the "named once" rule alone does not see it.
  "SELECT (SELECT string_agg(key, ',') FROM {table}) AS every_session FROM {table} WHERE key = 'clinic-a:sess'",
  "SELECT (SELECT 1) FROM {table} WHERE key = 'clinic-a:sess'",
  "UPDATE {table} SET count = (SELECT count(*) FROM {table}) WHERE key = 'clinic-a:sess'",
  // The three the second review added: an upsert that copies every row, a subquery in RETURNING, and a CTE body.
  'INSERT INTO {table} (key, count, expires_at) SELECT key, count, expires_at FROM {table} ON CONFLICT (key) DO UPDATE SET count = EXCLUDED.count RETURNING key, count',
  "DELETE FROM {table} WHERE key = 'clinic-a:sess' RETURNING (SELECT string_agg(key, ',') FROM {table})",
  'WITH everything AS (SELECT key FROM {table}) SELECT key FROM everything',
];
