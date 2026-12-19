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
 * **#279 has landed the role, so this is the second line now, not the only one.** The connection is `DATABASE_QUEUE_URL` - `app_queue`, with DML on `pgboss.*`
 * and nothing in `public` - and `tests/architecture/queue-role.test.ts` proves that by connecting as it and running a query against a clinic table. This file
 * still has a job: the grant says which tables the role *may* reach, and this says which ones the driver *asks for*. A future statement naming a `public`
 * table would pass the grant test only if the role were widened, and fail here either way.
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

/**
 * Every call the module makes to a query function, and whether it is a shape this test can read.
 *
 * **Fail closed.** The first version of this scan looked for a tagged template and silently ignored anything else, so `$queryRawUnsafe(probeSql)` and
 * `$queryRawUnsafe(String.raw\`…\`)` were invisible to it and the guard stayed green on a statement it could not see. Now every `$queryRaw`/`$executeRaw`
 * occurrence has to be a plain tagged template with a literal body: the `Unsafe` forms take a string the scan cannot read, and `String.raw` assembles one, so
 * both are refused by name rather than skipped.
 */
const callSites = (text = source): { ok: boolean; at: string }[] => {
  const found: { ok: boolean; at: string }[] = [];
  for (const match of text.matchAll(/\$(?:query|execute)Raw(Unsafe)?/g)) {
    const at = match.index ?? 0;
    const rest = text.slice(at + match[0].length);
    // A tagged template: an optional generic argument, then a backtick. Anything else is a string the scan cannot classify.
    const tagged = /^\s*(?:<[^`]*?>)?\s*`/.test(rest);
    found.push({ ok: !match[1] && tagged, at: text.slice(at, at + 70).replace(/\s+/g, ' ') });
  }
  // **pg-boss's own handle, which is where the counts run.** `getDb().executeSql(text, values)` takes a string, so the same fail-closed rule applies to it: the
  // argument has to be a literal this scan can read - a backtick template with no `${}` in it, or a single-quoted string. A variable is refused by name.
  for (const match of text.matchAll(/\.executeSql\(\s*/g)) {
    const at = match.index ?? 0;
    const rest = text.slice(at + match[0].length);
    const literal = /^(?:`[^`]*`|'(?:[^'\\]|\\.)*')/.test(rest) && !/^`[^`]*\$\{/.test(rest);
    found.push({ ok: literal, at: text.slice(at, at + 70).replace(/\s+/g, ' ') });
  }
  return found;
};

/** The bodies of the tagged templates the module issues, which the relation classifier can then judge. */
const statements = (): string[] => {
  const found: string[] = [];
  for (const match of source.matchAll(/\$(?:query|execute)Raw(?:<[^`]*?>)?`([^`]+)`/g)) found.push(match[1]);
  // The driver's own two reads, issued through pg-boss's handle on the queue's connection.
  for (const match of source.matchAll(/\.executeSql\(\s*`([^`]+)`/g)) found.push(match[1]);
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

  it('does not let pg-boss create that schema, which a login role cannot do', () => {
    // #288: pg-boss's install starts with `CREATE SCHEMA IF NOT EXISTS pgboss`, and PostgreSQL checks it against `CREATE` on the *database* before its
    // `IF NOT EXISTS` short circuit - so `clinic_app` and `clinic_bypass` are refused with `permission denied for database` even when the schema exists and
    // is granted (measured on PostgreSQL 16, pg-boss 10). `20261219030000_queue_schema` owns the schema; the constructor must not try to make it, and a
    // driver that left the default `true` would boot nothing on a real installation while every job here stayed green as `postgres`.
    expect(source).toMatch(/new PgBoss\(\{[\s\S]*?createSchema: false/);
  });

  it('refuses a query call it cannot read, rather than skipping it (fail closed)', () => {
    // The two statements that got past the first version of this scan, each asserted rejected.
    const unsafe = callSites('const rows = await db.$queryRawUnsafe(probeSql);');
    expect(unsafe).toEqual([{ ok: false, at: expect.stringContaining('$queryRawUnsafe') }]);
    const raw = callSites('const rows = await db.$queryRawUnsafe(String.raw`SELECT 1 FROM public.messages`);');
    expect(raw.some((site) => !site.ok)).toBe(true);
    // The same rule for pg-boss's handle: a variable it cannot read is refused, a literal is read.
    expect(callSites('await db.executeSql(probeSql, [name])').some((site) => !site.ok)).toBe(true);
    expect(callSites('await db.executeSql(`SELECT count(*) FROM pgboss.job WHERE name = $1`, [name])')).toEqual([
      { ok: true, at: expect.stringContaining('.executeSql(') },
    ]);
    // And the shape that is allowed: a tagged template with a literal body.
    expect(callSites('await db.$queryRaw`SELECT 1 FROM pgboss.job`')).toEqual([{ ok: true, at: expect.stringContaining('$queryRaw') }]);
    expect(callSites('await db.$executeRaw`DELETE FROM pgboss.job`')).toEqual([{ ok: true, at: expect.stringContaining('$executeRaw') }]);
  });

  it('makes every query call in the driver a tagged template it can read', () => {
    const sites = callSites();
    expect(sites.length).toBeGreaterThan(0);
    expect(sites.filter((site) => !site.ok)).toEqual([]);
    // Named as well as classified, because a reviewer reading the driver should not have to infer it from a regex.
    expect(source).not.toMatch(/\$queryRawUnsafe|\$executeRawUnsafe|String\.raw/);
    // **And the widest connection is not imported at all.** The statements naming `pgboss` used to run through the bypass client, which made the module's claim
    // true of the SQL and false of the call path; the import is the thing that would bring it back, so the import is what is asserted absent.
    expect(source).not.toMatch(/from '\.\.\/config\/db-bypass'/);
  });

  it('issues no statement of its own that names anything but pgboss', () => {
    const issued = statements();
    // The counts are the two statements the driver issues itself (pg-boss's `getQueues` answers from the monitor's pass, not from the table), and since #302
    // they run on pg-boss's own handle rather than on the bypass client. If a future edit adds another, it is classified by the same rule rather than by
    // being listed here.
    expect(issued.length).toBeGreaterThan(0);
    const problems = issued.flatMap((statement) => offending(statement).map((relation) => ({ relation, statement: statement.trim().slice(0, 80) })));
    expect(problems).toEqual([]);
  });
});
