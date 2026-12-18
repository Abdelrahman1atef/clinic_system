import fs from 'fs';
import path from 'path';

/**
 * 079: the session store runs on the bypass client, which ignores row-level security, on a table that holds every clinic's sessions. The allow-list entry for the
 * file says which statements are permitted; this is the test that keeps the file inside that list.
 *
 * It reads the module's own SQL, so a query added later is checked before review rather than after an incident: every statement must be narrowed by the primary
 * key or by `user_id`, and nothing may scan by a time range, a clinic, a pattern, or any other column. A sweep is the one statement allowed to look at `expires_at`
 * as a filter, and it must be bounded.
 */

const SOURCE = path.resolve(__dirname, '../../src/modules/auth/session-store.pg.ts');

/** Every SQL template handed to `$queryRaw` or `$executeRaw`, whitespace-collapsed. */
const statements = (): string[] => {
  const text = fs.readFileSync(SOURCE, 'utf8');
  const found: string[] = [];
  const pattern = /\$(?:queryRaw|executeRaw)(?:<[^>]*>)?`([\s\S]*?)`/g;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(text))) found.push(match[1].replace(/\s+/g, ' ').trim());
  return found;
};

/** The predicate that narrows a statement, or `null` when it is narrowed by nothing. */
const narrowing = (statement: string): string | null => {
  if (/^SELECT 1$/.test(statement)) return 'nothing (a liveness probe)';
  if (/WHERE key IN \(/.test(statement)) return 'key IN (...)';
  if (/WHERE key = /.test(statement)) return 'key = ...';
  if (/WHERE kind = 'refresh' AND user_id = /.test(statement)) return 'kind + user_id';
  if (/ON CONFLICT \(key\) DO UPDATE/.test(statement) && !/WHERE/.test(statement)) return 'primary key (upsert)';
  return null;
};

describe('the session store cannot be used for anything broader than one key or one person', () => {
  it('reads the module it is about', () => {
    expect(statements().length).toBeGreaterThan(15);
  });

  it('narrows every statement by the primary key or by user_id', () => {
    const offenders = statements().filter((statement) => narrowing(statement) === null);
    expect(offenders).toEqual([]);
  });

  it('never filters by a pattern, a clinic, or a column that would widen it', () => {
    const forbidden = [/LIKE/i, /organization_id/i, /OR 1\s*=\s*1/i, /;/];
    const offenders = statements().filter((statement) => forbidden.some((rule) => rule.test(statement)));
    expect(offenders).toEqual([]);
  });

  it('allows a time filter in exactly two places: the bounded sweep, and the lockout upsert that resets its window', () => {
    const timed = statements().filter((statement) => /expires_at\s*<=/.test(statement));
    expect(timed.length).toBe(2);
    // One deletes what has expired, and must be bounded.
    const sweep = timed.filter((statement) => /LIMIT/.test(statement));
    expect(sweep.length).toBe(1);
    // The other decides whether a failure counter has outlived its window: a value, not a filter, and it resets the count in the same statement.
    const lockout = timed.filter((statement) => !/LIMIT/.test(statement));
    expect(lockout.length).toBe(1);
    expect(lockout[0]).toMatch(/ON CONFLICT \(key\) DO UPDATE/);
    expect(lockout[0]).toMatch(/counter = CASE WHEN/);
  });
});
