import fs from 'fs';
import path from 'path';

/**
 * 079: the rate limiter's Postgres store runs on the bypass client, which ignores row-level security. This keeps the file inside the one shape that is safe for a
 * counter: every statement narrowed by its key. A statement that filters by anything else - a clinic, a person's column, a pattern - would be a limiter that reads
 * across tenants, so it fails here before review.
 */
const SOURCE = path.resolve(__dirname, '../../src/shared/rate-limit.pg.ts');

const statements = (): string[] => {
  const text = fs.readFileSync(SOURCE, 'utf8');
  const found: string[] = [];
  const pattern = /\$(?:queryRaw|executeRaw)(?:<[^>]*>)?`([\s\S]*?)`/g;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(text))) found.push(match[1].replace(/\s+/g, ' ').trim());
  return found;
};

const narrowing = (statement: string): string | null => {
  if (/WHERE key IN \(/.test(statement)) return 'key IN (...)';
  if (/WHERE key = /.test(statement)) return 'key = ...';
  if (/ON CONFLICT \(key\) DO UPDATE/.test(statement)) return 'primary key (upsert)';
  return null;
};

describe('the rate limiter cannot be used for anything broader than one key', () => {
  it('reads the module it is about', () => {
    expect(statements().length).toBeGreaterThan(2);
  });

  it('narrows every statement by its key', () => {
    expect(statements().filter((statement) => narrowing(statement) === null)).toEqual([]);
  });

  it('never filters by a pattern or another tenant column', () => {
    const forbidden = [/LIKE/i, /organization_id/i, /user_id/i, /;/];
    expect(statements().filter((statement) => forbidden.some((rule) => rule.test(statement)))).toEqual([]);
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
});
