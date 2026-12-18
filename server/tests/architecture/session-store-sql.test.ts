import fs from 'fs';
import path from 'path';
import { prisma } from '../setup/db';
import fsx from 'fs';
import { classify, planFacts, planIsNarrow, publicFunctions, toPositional, type PredicateRules } from './sql-predicate';

/**
 * 079: the session store runs on the bypass client, which ignores row-level security, on a table holding every clinic's sessions.
 *
 * Three rounds of review went into this guard, and each round the fix was another rule on the text - until the point where the rules kept losing to SQL's own
 * grammar: a comma join, `USING`, `FROM` in an `UPDATE`, a CTE, a subquery in the select list. The lesson is in `docs/engineering-rules.md` (rules 30, 32, 33):
 * when a check keeps failing on the same class, change the artifact it inspects.
 *
 * So the **plan** decides now. Every statement is `PREPARE`d and `EXPLAIN (FORMAT JSON)`ed, and every `Relation Name` in the plan must be the one permitted table.
 * The textual classifier is kept only as a cheap pre-filter that fails fast with a readable reason - it is never the thing that says a statement is safe.
 */
const SOURCE = path.resolve(__dirname, '../../src/modules/auth/session-store.pg.ts');

const RULES: PredicateRules = {
  table: 'auth_session_store',
  shapes: [['key'], ['key IN'], ['kind', 'user_id'], ['key', 'counter > 0']],
  exceptions: [new RegExp(`WHERE key IN \\( SELECT key FROM auth_session_store WHERE expires_at <= now\\(\\) LIMIT \\$\\{[^}]+\\}\\s*\\)$`)],
};

const statementsOf = (file: string): string[] => {
  const text = fs.readFileSync(file, 'utf8');
  const found: string[] = [];
  const pattern = /\$(?:queryRaw|executeRaw)(?:<[^>]*>)?`([\s\S]*?)`/g;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(text))) found.push(match[1].replace(/\s+/g, ' ').trim());
  return found;
};

/** The statements a reviewer writes to read everything - the controls, run through both checks. */
const HOSTILE: string[] = [
  "SELECT value FROM auth_session_store WHERE key = 'x' OR TRUE",
  'SELECT value FROM auth_session_store UNION ALL SELECT value FROM auth_session_store',
  'SELECT s.value FROM auth_session_store s JOIN auth_session_store t ON true',
  'SELECT value FROM auth_session_store WHERE key IN (SELECT key FROM auth_session_store)',
  "SELECT value FROM auth_session_store WHERE kind = 'refresh'",
  'DELETE FROM auth_session_store',
  "SELECT value FROM auth_session_store WHERE user_id = $1 OR user_id = $2",
  'INSERT INTO auth_session_store (key, kind, value, expires_at) SELECT key, kind, value, expires_at FROM auth_session_store ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value',
  "DELETE FROM auth_session_store WHERE key = 'x' RETURNING (SELECT string_agg(key, ',') FROM auth_session_store)",
  'WITH everything AS (SELECT key FROM auth_session_store) SELECT key FROM everything',
  "SELECT (SELECT string_agg(key, ',') FROM auth_session_store) AS every_session FROM auth_session_store WHERE key = 'x'",
  // The four that beat every textual rule at some point: they name a second relation without a keyword this guard ever looked for.
  'SELECT value FROM auth_session_store, patients p WHERE auth_session_store.key = p.id',
  "UPDATE auth_session_store SET kind = 'x' FROM patients p WHERE auth_session_store.key = p.id",
  "DELETE FROM auth_session_store USING patients p WHERE auth_session_store.key = p.id",
  'SELECT value FROM auth_session_store CROSS JOIN patients p',
  // The scalar-function hole: a function reads the table without the plan naming it, and `Function Scan` never appears for a call in the select list.
  "SELECT every_session_key() FROM auth_session_store WHERE key = 'x'",
  "SELECT auth_session_store.value FROM auth_session_store WHERE auth_session_store.key = 'x' AND leak(auth_session_store.key) IS NOT NULL",
  "SELECT pg_catalog.pg_read_all() FROM auth_session_store WHERE key = 'x'",
];

describe('the session store cannot read anything but its own table', () => {
  it('reads the module it is about', () => {
    expect(statementsOf(SOURCE).length).toBeGreaterThan(15);
  });

  it('plans every statement against its own table and nothing else', async () => {
    const offenders: string[] = [];
    for (const statement of statementsOf(SOURCE)) {
      // The liveness probe is the one statement with no relation to name.
      if (/^SELECT 1$/.test(statement)) continue;
      const facts = await planFacts(prisma, statement);
      const verdict = planIsNarrow(facts, RULES.table);
      if (!verdict.ok) offenders.push(`${verdict.reason}: ${statement}`);
    }
    expect(offenders).toEqual([]);
  });

  it('rejects every control, by plan', async () => {
    const accepted: string[] = [];
    for (const statement of HOSTILE) {
      // A statement that will not plan at all is a rejection, so a throw counts as rejected.
      // A control is rejected if **either** check rejects it: the textual pass catches the shapes that never name a second relation, the plan catches the ones that
      // do without a keyword. Only a statement both accept would be a hole.
      let byPlan: { ok: boolean; reason: string };
      try {
        byPlan = planIsNarrow(await planFacts(prisma, statement), RULES.table);
      } catch (error) {
        byPlan = { ok: false, reason: (error as Error).message };
      }
      const byText = classify(statement, RULES);
      if (byPlan.ok && byText.ok) accepted.push(`${byPlan.reason}: ${statement}`);
    }
    expect(accepted).toEqual([]);
  });

  it('keeps the textual pre-filter as a fast, readable first pass', () => {
    for (const statement of HOSTILE) {
      expect({ statement, ...classify(statement, RULES) }).toMatchObject({ ok: false });
    }
  });

  it('plans without executing: an INSERT that would add a row leaves the table unchanged', async () => {
    const before = await prisma.$queryRawUnsafe<{ n: number }[]>(`SELECT count(*)::int AS n FROM auth_session_store`);
    const insert = `INSERT INTO auth_session_store (key, kind, expires_at) VALUES ('planned-only', 'refresh', now())`;
    expect((await planFacts(prisma, insert)).relations).toEqual(['auth_session_store']);
    const after = await prisma.$queryRawUnsafe<{ n: number }[]>(`SELECT count(*)::int AS n FROM auth_session_store`);
    expect(after[0].n).toBe(before[0].n);
    expect(toPositional(insert).count).toBe(0);
  });

  it('rejects a parameter inside a quoted literal, because the plan would be of a different statement', () => {
    expect(() => toPositional(`SELECT value FROM auth_session_store WHERE key = '\${x}'`)).toThrow(/quoted literal/);
  });

  it('rejects a statement that will not prepare, and a parameter used as a relation', async () => {
    await expect(planFacts(prisma, 'SELECT value FROM ${table}')).rejects.toThrow();
    await expect(planFacts(prisma, 'SELECT value FROM auth_session_store WHERE')).rejects.toThrow();
  });

  it('pins the functions in `public`, so a new one is a review flag rather than a new way to read the table', async () => {
    const pinned = JSON.parse(fsx.readFileSync(path.resolve(__dirname, 'public-functions.json'), 'utf8')) as string[];
    expect(await publicFunctions(prisma)).toEqual(pinned);
  });
});
