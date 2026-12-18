import fs from 'fs';
import path from 'path';
import { classify, HOSTILE, type PredicateRules } from './sql-predicate';

/**
 * 079: the rate limiter's Postgres store runs on the bypass client, which ignores row-level security. This keeps the file inside the one shape that is safe for a
 * counter - every statement narrowed by its key - using the shared classifier in `sql-predicate.ts`, which is also what guards the session store. One guard, kept
 * honest once (rule 30).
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

  /** The same control the session store's test carries, run against this file's rules: if `classify` stops rejecting these, the bypass comment is a lie. */
  it('rejects the statements a reviewer would write to read everything', () => {
    for (const template of HOSTILE) {
      const statement = template.replace(/\{table\}/g, RULES.table);
      expect({ statement, ...classify(statement, RULES) }).toMatchObject({ ok: false });
    }
  });
});
