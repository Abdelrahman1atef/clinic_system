import fs from 'fs';
import path from 'path';

/**
 * 079: the session store runs on the bypass client, which ignores row-level security, on a table holding every clinic's sessions. The allow-list entry for the file
 * cites this test, so this test has to be worth citing: it asserts the **shape** of every statement's predicate, not the absence of a few banned strings.
 *
 * The first version of this file banned `LIKE` and `organization_id` and would have passed `WHERE key = 'x' OR TRUE` and `UNION ALL SELECT` - both of which read
 * every clinic's sessions. So the rule is now positive: a statement is narrowed by exactly one identity predicate - the primary key, or `kind` together with
 * `user_id` - and the only conjunct allowed beside it is the expiry check. Anything else is a rejection: an `OR`, a `UNION`, a `JOIN`, a subquery, a second
 * identity predicate.
 *
 * Two statements are named exceptions rather than pattern matches: the bounded sweep (which deletes what has expired and must carry `LIMIT`) and the lockout upsert
 * (whose `CASE` reads `expires_at` to decide whether a counter outlived its window - a value, not a filter).
 */
const SOURCE = path.resolve(__dirname, '../../src/modules/auth/session-store.pg.ts');

/** Every SQL template handed to `$queryRaw` or `$executeRaw`, whitespace-collapsed. */
const statementsOf = (file: string): string[] => {
  const text = fs.readFileSync(file, 'utf8');
  const found: string[] = [];
  const pattern = /\$(?:queryRaw|executeRaw)(?:<[^>]*>)?`([\s\S]*?)`/g;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(text))) found.push(match[1].replace(/\s+/g, ' ').trim());
  return found;
};

const EXPIRY = /^expires_at > now\(\)$/;
/** A parameter as Prisma's tagged template writes it: `${expr}`. The shape is what matters here, not the expression inside. */
const PARAM = '\\$\\{[^}]+\\}';

/**
 * Whether a statement is narrowed the way this file is allowed to be, and why. Exported shape so the positive controls below exercise the same function the module
 * is checked with: a guard that only exists inside a `filter` callback cannot be tested against the thing it is meant to reject.
 */
export const classify = (statement: string): { ok: boolean; reason: string } => {
  if (/^SELECT 1$/.test(statement)) return { ok: true, reason: 'liveness probe' };
  if (/\bUNION\b/i.test(statement)) return { ok: false, reason: 'UNION' };
  if (/\bJOIN\b/i.test(statement)) return { ok: false, reason: 'JOIN' };
  if (/\bOR\b/i.test(statement)) return { ok: false, reason: 'OR' };

  // Named exception, matched against the whole statement because its predicate contains a LIMIT of its own: the bounded sweep.
  if (new RegExp(`WHERE key IN \\( SELECT key FROM auth_session_store WHERE expires_at <= now\\(\\) LIMIT ${PARAM}\\s*\\)$`).test(statement)) {
    return { ok: true, reason: 'bounded sweep' };
  }

  const where = /WHERE ([\s\S]*?)(?:RETURNING|ORDER BY|LIMIT|$)/i.exec(statement);
  if (!where) {
    // An upsert with no WHERE is narrowed by its conflict target, which is the primary key.
    if (/ON CONFLICT \(key\) DO UPDATE/.test(statement)) return { ok: true, reason: 'primary key (upsert)' };
    return { ok: false, reason: 'no predicate' };
  }
  const clause = where[1].trim();
  // A subquery inside the predicate is a second read this file is not allowed to make, except in the bounded sweep.
  if (/\(\s*SELECT/i.test(clause) && !/LIMIT/.test(statement)) return { ok: false, reason: 'subquery' };

  const conjuncts = clause.split(/\s+AND\s+/).map((part) => part.trim());
  const identity: string[] = [];
  for (const conjunct of conjuncts) {
    if (EXPIRY.test(conjunct)) continue;
    if (new RegExp(`^key = ${PARAM}$`).test(conjunct)) identity.push('key');
    else if (new RegExp(`^key IN \\(${PARAM}(, ${PARAM})*\\)$`).test(conjunct)) identity.push('key IN');
    else if (/^kind = 'refresh'$/.test(conjunct)) identity.push('kind');
    else if (new RegExp(`^user_id = ${PARAM}$`).test(conjunct)) identity.push('user_id');
    else if (/^counter > 0$/.test(conjunct)) identity.push('counter > 0');
    else return { ok: false, reason: `unexpected predicate: ${conjunct}` };
  }

  const onlyKey = identity.length === 1 && (identity[0] === 'key' || identity[0] === 'key IN');
  const kindAndPerson = identity.length === 2 && identity.includes('kind') && identity.includes('user_id');
  const keyAndCounter = identity.length === 2 && identity.includes('key') && identity.includes('counter > 0');
  if (onlyKey || kindAndPerson || keyAndCounter) return { ok: true, reason: identity.join(' + ') };
  return { ok: false, reason: `predicate is ${identity.join(' + ') || 'nothing'}` };
};

describe('the session store cannot be used for anything broader than one key or one person', () => {
  it('reads the module it is about', () => {
    expect(statementsOf(SOURCE).length).toBeGreaterThan(15);
  });

  it('narrows every statement in the module to one key or one person', () => {
    const offenders = statementsOf(SOURCE)
      .map((statement) => ({ statement, verdict: classify(statement) }))
      .filter(({ verdict }) => !verdict.ok)
      .map(({ statement, verdict }) => `${verdict.reason}: ${statement}`);
    expect(offenders).toEqual([]);
  });

  it('keeps the sweep bounded, and the lockout CASE out of the filter', () => {
    const statements = statementsOf(SOURCE);
    const timed = statements.filter((statement) => /expires_at\s*<=/.test(statement));
    expect(timed).toHaveLength(2);
    const sweep = timed.filter((statement) => /LIMIT/.test(statement));
    expect(sweep).toHaveLength(1);
    const lockout = timed.filter((statement) => !/LIMIT/.test(statement));
    expect(lockout).toHaveLength(1);
    expect(lockout[0]).toMatch(/ON CONFLICT \(key\) DO UPDATE/);
    expect(lockout[0]).toMatch(/counter = CASE WHEN/);
  });

  /**
   * The positive control. These are the statements the previous version of this test passed, written the way a reviewer writes them: a predicate that reads every
   * clinic's sessions on a connection that ignores row-level security. If `classify` ever stops rejecting these, the allow-list comment that cites this test is a
   * lie, so they are asserted here rather than assumed.
   */
  it('rejects the statements a reviewer would write to read everything', () => {
    const hostile = [
      "SELECT value FROM auth_session_store WHERE key = 'x' OR TRUE",
      'SELECT value FROM auth_session_store UNION ALL SELECT value FROM auth_session_store',
      'SELECT s.value FROM auth_session_store s JOIN auth_session_store t ON true',
      'SELECT value FROM auth_session_store WHERE key IN (SELECT key FROM auth_session_store)',
      "SELECT value FROM auth_session_store WHERE kind = 'refresh'",
      'DELETE FROM auth_session_store',
      "SELECT value FROM auth_session_store WHERE user_id = $1 OR user_id = $2",
      "SELECT value FROM auth_session_store WHERE key = $1 AND kind = 'refresh'",
    ];
    for (const statement of hostile) {
      expect({ statement, ...classify(statement) }).toMatchObject({ ok: false });
    }
  });
});
