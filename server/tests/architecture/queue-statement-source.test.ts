import fs from 'fs';
import path from 'path';

/**
 * 079 (#269): the database queue driver's connection is the widest in the codebase, so what it *asks for* has to be a property, not a promise.
 *
 * The driver connects with `DATABASE_BYPASS_URL ?? DATABASE_URL` because the queue is cross-tenant by nature - one worker drains every clinic's jobs - and the
 * role it uses could read a clinic table. What is true, and what this test asserts, is that nothing in the module asks it to: every statement comes from pg-boss,
 * which is constructed with `schema: 'pgboss'`, and the driver's own statements - today exactly one, the counts - name `pgboss.job` and nothing else.
 *
 * Rule 29 applies: the check reads the file's statements, not a comment about them. Rule 30 applies to the classifier itself: it carries a positive control, a
 * statement written the way a careless edit would write it, asserted to be **rejected** - otherwise a classifier that accepts everything would pass this file
 * and look like a guarantee.
 *
 * What this does NOT claim: that the connection cannot reach a clinic table. It can, until #279 gives the queue its own role. The sentence being tested is the
 * narrower true one.
 */
const source = fs.readFileSync(path.resolve(__dirname, '../../src/shared/queue.pg.ts'), 'utf8');

/** Every relation a statement names, as `schema.table` where the statement qualifies it and bare where it does not. */
const relations = (statement: string): string[] => {
  const found: string[] = [];
  for (const match of statement.matchAll(/\b(?:FROM|JOIN|INTO|UPDATE)\s+([a-zA-Z_][\w.]*)/gi)) found.push(match[1]);
  return found;
};

/** A statement is acceptable only when it names relations in the queue's own schema. Unqualified is not acceptable: `search_path` decides, not the statement. */
const offending = (statement: string): string[] => relations(statement).filter((relation) => !relation.startsWith('pgboss.'));

/** Every SQL string the module hands to a query function, so the classifier runs over what is actually issued rather than over a hand-picked example. */
const statements = (): string[] => {
  const found: string[] = [];
  for (const match of source.matchAll(/\$queryRaw(?:Unsafe)?(?:<[^`]*?>)?`([^`]+)`|\$executeRaw(?:Unsafe)?(?:<[^`]*?>)?`([^`]+)`|query\(\s*`([^`]+)`/g)) found.push(match[1] ?? match[2] ?? match[3]);
  return found;
};

describe('the queue driver asks only for its own schema', () => {
  it('classifies a statement by the relations it names, not by a banned word (positive control)', () => {
    // The controls: what a careless edit looks like, each asserted rejected. Without these the test below would pass on a classifier that accepts everything.
    expect(offending('SELECT count(*) FROM public.messages')).toEqual(['public.messages']);
    expect(offending('SELECT * FROM job WHERE name = $1')).toEqual(['job']);
    expect(offending('DELETE FROM patients WHERE id = $1')).toEqual(['patients']);
    expect(offending('UPDATE rate_limit_windows SET n = 0')).toEqual(['rate_limit_windows']);
    // And the shape that is allowed.
    expect(offending('SELECT state, count(*) FROM pgboss.job WHERE name = $1 GROUP BY state')).toEqual([]);
  });

  it('hands pg-boss a schema of its own, so its statements cannot leave it', () => {
    expect(source).toMatch(/new PgBoss\(\{[\s\S]*?schema: 'pgboss'/);
  });

  it('issues no statement of its own that names anything but pgboss', () => {
    const issued = statements();
    // The counts are the one statement the driver issues itself (pg-boss's `getQueues` answers from the monitor's pass, not from the table). If a future edit
    // adds another, it is classified by the same rule rather than by being listed here.
    expect(issued.length).toBeGreaterThan(0);
    const problems = issued.flatMap((statement) => offending(statement).map((relation) => ({ relation, statement: statement.trim().slice(0, 80) })));
    expect(problems).toEqual([]);
  });
});
