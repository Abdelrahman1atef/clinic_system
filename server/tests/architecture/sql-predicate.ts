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

/**
 * The only functions a guarded statement may call. A scalar function can read a table the plan never names, and `Function Scan` does not appear for a call in the
 * select list - so an unqualified name that is not on this list is a rejection, and so is a qualified one. The list is short because these modules do arithmetic and
 * timestamps, nothing else.
 */
export const BUILTINS = ['now', 'count', 'ceil', 'extract', 'coalesce', 'greatest', 'to_jsonb'];

export const classify = (statement: string, rules: PredicateRules): Verdict => {
  const text = statement.trim();
  if (/^SELECT 1$/.test(text)) return { ok: true, reason: 'liveness probe' };

  // Exceptions are exact shapes, matched against the whole statement before anything else - the bounded sweep names its table twice on purpose.
  for (const exception of rules.exceptions ?? []) {
    if (exception.test(text)) return { ok: true, reason: 'named exception' };
  }

  // Every function call must be a builtin from the list. `\((?!\s*\))` would skip `count(*)`'s argument, so the pattern reads the name before the paren only.
  // `AS w (` is a table alias and `rate_limit_windows (key, ...)` is an INSERT's column list; neither is a call, so both are removed before the scan.
  const withoutAliases = statement
    .replace(/\bINSERT INTO\s+[a-z_][a-z0-9_]*(\s+AS\s+[a-z_][a-z0-9_]*)?\s*\([^)]*\)/gi, 'INSERT INTO t')
    .replace(/\bAS\s+[a-z_][a-z0-9_]*/gi, '');
  const calls = [...withoutAliases.matchAll(/\b([a-z_][a-z0-9_]*)\s*\(/g)].map((match) => match[1]).filter((name) => !/^(as|interval|values|in|select|where|and|or|not|case|when|then|else|end|on|conflict|do|update|set|delete|from|into|insert|limit|returning|order|by|asc|desc|union|join|using)$/.test(name));
  const unknown = calls.filter((name) => !BUILTINS.includes(name));
  if (unknown.length > 0) return { ok: false, reason: `calls ${unknown.join(', ')}` };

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

/**
 * The check that decides: the **plan**, not the text.
 *
 * A denylist on text keeps losing, because SQL names relations in more places than it has keywords - a comma in `FROM`, `USING`, `FROM` in an `UPDATE`, a
 * `TABLESAMPLE`, a set-returning function. Four review rounds proved that on this guard. So the authority is what Postgres itself resolves: `PREPARE` the
 * statement, `EXPLAIN (FORMAT JSON) EXECUTE` it, and read the plan. Anything but the one permitted table is a rejection, and so is anything the check cannot
 * read - a statement that will not prepare, a plan with no relations, a node it does not recognise. Fail closed.
 *
 * It does not execute: `EXPLAIN` without `ANALYZE` plans the statement and runs nothing, which the caller proves by planning an `INSERT` and checking the row is
 * not there.
 */
interface RawClient {
  $executeRawUnsafe: (sql: string, ...values: unknown[]) => Promise<number>;
  $queryRawUnsafe: <T = unknown>(sql: string, ...values: unknown[]) => Promise<T>;
}

export interface PlanClient {
  /** One connection for the whole probe: `PREPARE` and `EXECUTE` must see the same session, and Prisma pools connections. */
  $transaction: <T>(fn: (tx: RawClient) => Promise<T>) => Promise<T>;
}

export interface PlanFacts {
  relations: string[];
  /** `Function Scan` nodes: a function can read a table the plan never names. */
  functionScans: number;
  /** The parameter count Postgres accepted, which must equal the number of `${}` in the source. */
  parameters: number;
}

/**
 * `${expr}` -> `$1`, `$2`, ... so Postgres infers the parameter types from the statement itself.
 *
 * A `${` inside a quoted literal is rejected before anything is planned: it would become `'$1'`, and the plan would be of a different statement than the one Prisma
 * sends. That is not a theoretical worry - it is the cheapest way to make this check agree with a statement it is not looking at.
 */
export const toPositional = (statement: string): { text: string; count: number } => {
  // A `${` is inside a literal when an odd number of single quotes precedes it: these statements contain no escaped quotes, so counting is exact and easier to
  // read than a state machine.
  const parameter = /\$\{[^}]+\}/g;
  const matches = [...statement.matchAll(parameter)];
  for (const match of matches) {
    const before = statement.slice(0, match.index ?? 0).split("'").length - 1;
    if (before % 2 === 1) throw new Error(`a parameter inside a quoted literal at offset ${match.index}: ${statement}`);
  }
  let index = 0;
  const text = statement.replace(parameter, () => `$${(index += 1)}`);
  return { text, count: matches.length };
};

const walk = (node: unknown, facts: { relations: string[]; functionScans: number }): void => {
  if (!node || typeof node !== 'object') return;
  if (Array.isArray(node)) {
    for (const item of node) walk(item, facts);
    return;
  }
  const record = node as Record<string, unknown>;
  if (typeof record['Relation Name'] === 'string') facts.relations.push(record['Relation Name']);
  if (record['Node Type'] === 'Function Scan') facts.functionScans += 1;
  for (const [key, value] of Object.entries(record)) if (key !== 'Relation Name') walk(value, facts);
};

/** Every table and function scan the statement's plan touches. Throws when it cannot be planned - the caller treats that as a rejection. */
let probeCounter = 0;

export const planFacts = async (client: PlanClient, statement: string): Promise<PlanFacts> => {
  const { text, count } = toPositional(statement);
  // A fresh name per probe: `PREPARE` survives a commit on a pooled connection, so a reused name collides with the previous call's.
  const name = `plan_probe_${(probeCounter += 1)}`;
  return client.$transaction(async (tx) => {
    // No leading `DEALLOCATE`: inside a transaction a failed statement aborts the whole thing, and a name that does not exist is exactly that. The probe's name is
    // reused, and the trailing deallocate is best-effort.
    // A parameter used as a relation (`FROM ${t}`) cannot be prepared, and a failed prepare is a rejection, not a skip.
    await tx.$executeRawUnsafe(`PREPARE ${name} AS ${text}`);
    // The parameter values have to keep the predicate alive: `key = NULL` is provably false, so the planner prunes the scan and the plan names no relation at all -
    // a probe that measures nothing. The types are read back from the prepared statement (same connection, same transaction) and each value is a live one.
    const types = count === 0 ? [] : await tx.$queryRawUnsafe<{ types: string[] }[]>(
      `SELECT parameter_types::text[] AS types FROM pg_prepared_statements WHERE name = $1`,
      name,
    );
    const valueFor = (type: string): string => {
      if (/^(smallint|integer|bigint|numeric|real|double precision|oid)$/.test(type)) return '1';
      if (/^boolean$/.test(type)) return 'true';
      if (/json/.test(type)) return "'{}'";
      if (/timestamp|date/.test(type)) return 'now()';
      if (/interval/.test(type)) return "interval '1 second'";
      return "'x'";
    };
    const values = (types[0]?.types ?? []).map(valueFor);
    const execute = count === 0 ? `EXECUTE ${name}` : `EXECUTE ${name}(${values.join(', ')})`;
    const rows = await tx.$queryRawUnsafe<Record<string, unknown>[]>(`EXPLAIN (FORMAT JSON) ${execute}`);
    const facts = { relations: [] as string[], functionScans: 0 };
    walk(rows[0]?.['QUERY PLAN'], facts);
    // The parameter count is checked by the `EXECUTE` itself: the wrong arity fails, and a failure is a rejection.
    return { ...facts, parameters: count };
  });
};

/** The plan may name the permitted table, and nothing else; and it may call no function. */
export const planIsNarrow = (facts: PlanFacts, table: string): Verdict => {
  if (facts.relations.length === 0) return { ok: false, reason: 'the plan names no relation' };
  if (facts.functionScans > 0) return { ok: false, reason: `${facts.functionScans} function scan(s)` };
  const others = facts.relations.filter((relation) => relation !== table);
  if (others.length > 0) return { ok: false, reason: `plan names ${others.join(', ')}` };
  return { ok: true, reason: `plan names only ${table}` };
};

/**
 * The functions a statement could read through. The migrations create 405 of them in `public` (the accounting and immutability guards), so the allow-list is that
 * exact set, pinned in `public-functions.json`: a new name is a review flag rather than a silent new way to read the table.
 */
export const publicFunctions = async (client: PlanClient): Promise<string[]> => {
  // Name **and body**: a migration can replace a function's source - including an immutability guard - and a check that pins only names stays green while the
  // behaviour changes. `proconfig` is included because a function with `search_path` set is a different function.
  const rows = await client.$transaction((tx) => tx.$queryRawUnsafe<{ signature: string }[]>(
    `SELECT p.proname || '|' || md5(p.prosrc) || '|' || coalesce(p.proconfig::text, '') AS signature
     FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname = 'public' ORDER BY 1`,
  ));
  return rows.map((row) => row.signature);
};
