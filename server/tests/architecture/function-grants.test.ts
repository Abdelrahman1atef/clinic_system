import fs from 'fs';
import path from 'path';

/**
 * 079: `EXECUTE` on a function is granted by the migration that creates it.
 *
 * The failure this exists for: `db:roles` grants `EXECUTE` on the functions that exist when it runs, and it runs **before** the migrations
 * in the documented order. Every function created by a migration therefore had no runtime grant on a fresh install - `clinic_app` could not
 * execute `accounting_tenant_is_being_deleted`, and every guarded write failed with `permission denied for function`.
 *
 * The repair is `20261218234500_runtime_function_grants`, which grants on everything that predates the rule. This test is what keeps the
 * rule: a migration that creates a function must grant `EXECUTE` on it in the same file, and the only ones that may not are the ones the
 * repair already covers - everything before it. A future migration that forgets reds here instead of breaking an installation, and
 * `ALTER DEFAULT PRIVILEGES` is not an answer: it grants on every later function, `SECURITY DEFINER` included.
 */
const MIGRATIONS = path.resolve(__dirname, '../../prisma/migrations');
const REPAIR = '20261218234500_runtime_function_grants';
/** The migrations that created functions before the rule existed. Their grants are the repair migration's job, and this number pins the set. */
const PREDATE_THE_RULE = 55;

const dirs = fs
  .readdirSync(MIGRATIONS, { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .map((entry) => entry.name)
  .sort();
const sqlOf = (name: string) => fs.readFileSync(path.join(MIGRATIONS, name, 'migration.sql'), 'utf8');
/** The SQL with `--` comments stripped: an assertion about what a migration *does* must not read prose - and the statement it must not miss can be quoted inside a `DO` block as `EXECUTE 'ALTER DEFAULT PRIVILEGES ...'`, which is exactly the form that got past the first version of this test. */
const statementsOf = (name: string) => sqlOf(name).replace(/--[^\n]*/g, '');
const createsFunction = (name: string) => /CREATE\s+(OR\s+REPLACE\s+)?FUNCTION/i.test(sqlOf(name));
const grantsExecute = (name: string) => /GRANT\s+EXECUTE\s+ON\s+FUNCTION/i.test(sqlOf(name));

describe('every function a migration creates is granted EXECUTE in the same migration', () => {
  it('the repair migration exists and grants on the functions that predate the rule', () => {
    expect(dirs).toContain(REPAIR);
    expect(sqlOf(REPAIR)).toMatch(/GRANT EXECUTE ON FUNCTION %s TO %s/);
    // Anywhere in the file, comments stripped: a default privilege here would grant on every function a later migration creates, `SECURITY DEFINER` included.
    expect(statementsOf(REPAIR)).not.toMatch(/ALTER\s+DEFAULT\s+PRIVILEGES/i);
  });

  it('no migration after the repair creates a function without granting EXECUTE on it', () => {
    const offenders = dirs.filter((name) => name > REPAIR && createsFunction(name) && !grantsExecute(name));
    expect(offenders).toEqual([]);
  });

  it('the migrations before the repair are exactly the ones it covers', () => {
    const predating = dirs.filter((name) => name < REPAIR && createsFunction(name) && !grantsExecute(name));
    expect(predating).toHaveLength(PREDATE_THE_RULE);
    expect(predating.every((name) => name < REPAIR)).toBe(true);
  });
});
