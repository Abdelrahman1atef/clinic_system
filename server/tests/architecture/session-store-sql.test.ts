import fs from 'fs';
import path from 'path';
import { classify, HOSTILE, type PredicateRules } from './sql-predicate';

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

/** One identity predicate, or `kind` with `user_id` for the per-person queries. The classifier is shared with the rate limiter's test (rule 30). */
const RULES: PredicateRules = {
  table: 'auth_session_store',
  shapes: [['key'], ['key IN'], ['kind', 'user_id'], ['key', 'counter > 0']],
  // The bounded sweep, matched as a whole statement because its predicate carries a LIMIT of its own.
  exceptions: [new RegExp(`WHERE key IN \\( SELECT key FROM auth_session_store WHERE expires_at <= now\\(\\) LIMIT \\$\\{[^}]+\\}\\s*\\)$`)],
};

/** Every SQL template handed to `$queryRaw` or `$executeRaw`, whitespace-collapsed. */
const statementsOf = (file: string): string[] => {
  const text = fs.readFileSync(file, 'utf8');
  const found: string[] = [];
  const pattern = /\$(?:queryRaw|executeRaw)(?:<[^>]*>)?`([\s\S]*?)`/g;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(text))) found.push(match[1].replace(/\s+/g, ' ').trim());
  return found;
};

describe('the session store cannot be used for anything broader than one key or one person', () => {
  it('reads the module it is about', () => {
    expect(statementsOf(SOURCE).length).toBeGreaterThan(15);
  });

  it('narrows every statement in the module to one key or one person', () => {
    const offenders = statementsOf(SOURCE)
      .map((statement) => ({ statement, verdict: classify(statement, RULES) }))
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
    for (const template of HOSTILE) {
      const statement = template.replace(/\{table\}/g, RULES.table);
      expect({ statement, ...classify(statement, RULES) }).toMatchObject({ ok: false });
    }
  });
});
