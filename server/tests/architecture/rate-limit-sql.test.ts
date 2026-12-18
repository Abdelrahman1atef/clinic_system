import fs from 'fs';
import path from 'path';
import { prisma } from '../setup/db';
import { classify, planFacts, planIsNarrow, type PredicateRules } from './sql-predicate';

/**
 * 079: the rate limiter's Postgres store runs on its own connection, `app_session_store`, granted this table and nothing else - the grant is the enforcement and
 * this file is a smoke alarm behind it. What it keeps honest is the shape a counter needs anyway: every statement narrowed by its key, checked by the shared
 * classifier in `sql-predicate.ts` (rule 30).
 */
const SOURCE = path.resolve(__dirname, '../../src/shared/rate-limit.pg.ts');

const RULES: PredicateRules = {
  table: 'rate_limit_windows',
  shapes: [['key'], ['key IN'], ['key', 'count > 0']],
  // The sweep deletes what has expired and is bounded by LIMIT; it is the only statement allowed to look at `expires_at` as a filter.
  exceptions: [new RegExp(`WHERE key IN \\( SELECT key FROM rate_limit_windows WHERE expires_at <= now\\(\\) LIMIT \\$\\{[^}]+\\}\\s*\\)$`)],
};

const statements = (): string[] => {
  const text = fs.readFileSync(SOURCE, 'utf8');
  const found: string[] = [];
  const pattern = /\$(?:queryRaw|executeRaw)(?:<[^>]*>)?`([\s\S]*?)`/g;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(text))) found.push(match[1].replace(/\s+/g, ' ').trim());
  return found;
};

describe('the rate limiter cannot be used for anything broader than one key', () => {
  it('reads the module it is about', () => {
    expect(statements().length).toBeGreaterThan(2);
  });

  it('plans every statement against its own table and nothing else', async () => {
    const offenders: string[] = [];
    for (const statement of statements()) {
      const verdict = planIsNarrow(await planFacts(prisma, statement), RULES.table);
      if (!verdict.ok) offenders.push(`${verdict.reason}: ${statement}`);
    }
    expect(offenders).toEqual([]);
  });

  it('rejects the shapes that name a second relation, by plan', async () => {
    const controls = [
      'SELECT w.key FROM rate_limit_windows w, patients p WHERE w.key = p.id',
      'UPDATE rate_limit_windows w SET count = 1 FROM patients p WHERE w.key = p.id',
      'DELETE FROM rate_limit_windows w USING patients p WHERE w.key = p.id',
      'SELECT w.key FROM rate_limit_windows w CROSS JOIN patients p',
    ];
    for (const statement of controls) {
      // A statement that will not plan at all is a rejection too.
      let ok: boolean;
      try {
        ok = planIsNarrow(await planFacts(prisma, statement), RULES.table).ok;
      } catch {
        ok = false;
      }
      expect({ statement, ok }).toMatchObject({ ok: false });
    }
  });

  it('narrows every statement to its key', () => {
    const offenders = statements()
      .map((statement) => ({ statement, verdict: classify(statement, RULES) }))
      .filter(({ verdict }) => !verdict.ok)
      .map(({ statement, verdict }) => `${verdict.reason}: ${statement}`);
    expect(offenders).toEqual([]);
  });

  it('touches expires_at in exactly two places: the upsert that reopens an expired window, and the bounded sweep', () => {
    const timed = statements().filter((statement) => /expires_at\s*<=/.test(statement));
    expect(timed).toHaveLength(2);
    // The upsert reads it to decide whether the window it is hitting is still open - a value, not a filter - and keeps the window fixed when it is.
    const upsert = timed.filter((statement) => /ON CONFLICT \(key\) DO UPDATE/.test(statement));
    expect(upsert).toHaveLength(1);
    expect(upsert[0]).toMatch(/CASE WHEN w\.expires_at <= now\(\)/);
    // The sweep deletes what has expired, and must be bounded.
    const sweep = timed.filter((statement) => !/ON CONFLICT/.test(statement));
    expect(sweep).toHaveLength(1);
    expect(sweep[0]).toMatch(/LIMIT/);
  });

  /** The same controls the session store's test carries, run against this file's rules. */
  it('rejects the statements a reviewer would write to read everything', () => {
    const hostile = [
      "SELECT count FROM rate_limit_windows WHERE key = 'x' OR TRUE",
      'SELECT count FROM rate_limit_windows UNION ALL SELECT count FROM rate_limit_windows',
      'SELECT s.count FROM rate_limit_windows s JOIN rate_limit_windows t ON true',
      'SELECT count FROM rate_limit_windows WHERE key IN (SELECT key FROM rate_limit_windows)',
      'DELETE FROM rate_limit_windows',
      "SELECT (SELECT string_agg(key, ',') FROM rate_limit_windows) AS every_row FROM rate_limit_windows WHERE key = 'x'",
      'WITH everything AS (SELECT key FROM rate_limit_windows) SELECT key FROM everything',
      "SELECT every_row() FROM rate_limit_windows WHERE key = 'x'",
      "SELECT pg_catalog.pg_read_all() FROM rate_limit_windows WHERE key = 'x'",
    ];
    for (const statement of hostile) {
      expect({ statement, ...classify(statement, RULES) }).toMatchObject({ ok: false });
    }
  });
});
