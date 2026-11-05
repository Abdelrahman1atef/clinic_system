import fs from 'fs';
import path from 'path';

/**
 * Audit C1-08: a parent-tenant guard (migration 20261104200000_parent_tenant_guards) is a trigger declared `UPDATE OF <fk column>` with
 * `WHEN (NEW.<fk column> ...)`, so it DEPENDS on its column: `ALTER TABLE ... DROP COLUMN` and `ALTER COLUMN ... TYPE` on that column fail
 * until the guard is gone (CASCADE is never the answer). Every rollback file, and every forward migration after the guards migration, that
 * drops or retypes a foreign-key column between two clinic tables (single column, both models with a required `organization_id` - the keys
 * that carry a guard) must call `SELECT public.drop_parent_tenant_guards('<table>', '<column>')` for it first. The keys come from
 * schema.prisma, so this needs no database; the live catalogue is checked by tests/rls/parent-tenant.test.ts.
 */
const prismaDir = path.resolve(__dirname, '../../prisma');
const GUARDS_MIGRATION = '20261104200000_parent_tenant_guards';

interface Field { type: string; optional: boolean; rest: string; column: string }
const models = new Map<string, { table: string; fields: Map<string, Field> }>();
const schema = fs.readFileSync(path.join(prismaDir, 'schema.prisma'), 'utf8');
for (const m of schema.matchAll(/^model (\w+) \{([\s\S]*?)^\}/gm)) {
  const [, name, body] = m;
  const table = /@@map\("([^"]+)"\)/.exec(body)?.[1] ?? name;
  const fields = new Map<string, Field>();
  for (const line of body.split('\n')) {
    const f = /^\s{2}(\w+)\s+(\w+)(\[\])?(\?)?(.*)$/.exec(line);
    if (!f || line.trim().startsWith('@@') || line.trim().startsWith('//')) continue;
    fields.set(f[1], { type: f[2], optional: !!f[4], rest: f[5], column: /@map\("([^"]+)"\)/.exec(f[5])?.[1] ?? f[1] });
  }
  models.set(name, { table, fields });
}
const hasRequiredOrganization = (model: string) => {
  const f = models.get(model)?.fields.get('organization_id');
  return !!f && !f.optional;
};

const guarded = new Set<string>(); // "table.column"
for (const [name, model] of models) {
  if (!hasRequiredOrganization(name)) continue;
  for (const f of model.fields.values()) {
    const rel = /@relation\([^)]*fields:\s*\[([^\]]+)\][^)]*references:\s*\[([^\]]+)\]/.exec(f.rest);
    if (!rel) continue;
    const columns = rel[1].split(',').map((s) => s.trim());
    if (columns.length !== 1 || columns[0] === 'organization_id') continue;
    if (!models.has(f.type) || !hasRequiredOrganization(f.type)) continue;
    guarded.add(`${model.table}.${model.fields.get(columns[0])?.column ?? columns[0]}`);
  }
}

interface SqlFile { label: string; sql: string }
const sqlFiles = (): SqlFile[] => {
  const files: SqlFile[] = [];
  const rollbackDir = path.join(prismaDir, 'rollback');
  for (const f of fs.readdirSync(rollbackDir).filter((n) => n.endsWith('.sql')).sort()) files.push({ label: `rollback/${f}`, sql: fs.readFileSync(path.join(rollbackDir, f), 'utf8') });
  const migrationsDir = path.join(prismaDir, 'migrations');
  for (const d of fs.readdirSync(migrationsDir).filter((n) => /^\d{14}_/.test(n) && n > GUARDS_MIGRATION).sort()) {
    files.push({ label: `migrations/${d}`, sql: fs.readFileSync(path.join(migrationsDir, d, 'migration.sql'), 'utf8') });
  }
  return files;
};

/** Every drop / retype of a guarded column in a file, with whether the file calls the helper for that very pair. */
const dropsIn = ({ label, sql }: SqlFile) => {
  const text = sql.split('\n').filter((l) => !l.trimStart().startsWith('--')).join('\n');
  const found: { label: string; what: string; pair: string; called: boolean }[] = [];
  for (const statement of text.split(/;\s*\n|;\s*$/)) {
    const table = /ALTER TABLE (?:IF EXISTS )?(?:ONLY )?"?(\w+)"?/i.exec(statement)?.[1];
    if (!table) continue;
    const columns: [string, string][] = [
      ...[...statement.matchAll(/DROP COLUMN (?:IF EXISTS )?"?(\w+)"?/gi)].map((m): [string, string] => ['DROP COLUMN', m[1]]),
      ...[...statement.matchAll(/ALTER COLUMN "?(\w+)"? (?:SET DATA )?TYPE/gi)].map((m): [string, string] => ['ALTER COLUMN TYPE', m[1]]),
    ];
    for (const [what, column] of columns) {
      if (!guarded.has(`${table}.${column}`)) continue;
      const called = new RegExp(`drop_parent_tenant_guards\\(\\s*'${table}'\\s*,\\s*'${column}'\\s*\\)`).test(sql);
      found.push({ label, what, pair: `${table}.${column}`, called });
    }
  }
  return found;
};

describe('a guarded foreign-key column is never dropped or retyped without drop_parent_tenant_guards (C1-08)', () => {
  it('finds the guarded keys in the schema (the scan itself is not matching nothing)', () => {
    expect(guarded.size).toBeGreaterThan(150);
    expect(guarded.has('invoice_items.invoice_id')).toBe(true);
    expect(guarded.has('appointments.treatment_plan_id')).toBe(true);
  });

  it('knows the files to read: the rollback files and the migrations after the guards migration', () => {
    const labels = sqlFiles().map((f) => f.label);
    expect(labels).toContain('rollback/20261031100100_treatment_sessions.sql');
    expect(labels).toContain('rollback/20261104200000_parent_tenant_guards.sql');
    expect(labels).not.toContain(`migrations/${GUARDS_MIGRATION}`); // only the migrations AFTER the guards migration are read
  });

  it('every rollback file and later migration that drops or retypes a guarded column calls the helper for that column', () => {
    const missing = sqlFiles().flatMap(dropsIn).filter((d) => !d.called);
    expect(missing.map((d) => `${d.label}: ${d.what} ${d.pair} - add SELECT public.drop_parent_tenant_guards('<table>', '<column>') before it`)).toEqual([]);
  });

  it('the rollback files that already call the helper name a real pair (a typo would leave the column blocked)', () => {
    const calls = sqlFiles()
      .filter((f) => f.label.startsWith('rollback/'))
      .flatMap((f) => [...f.sql.matchAll(/drop_parent_tenant_guards\(\s*'(\w+)'\s*,\s*'(\w+)'\s*\)/g)].map((m) => ({ label: f.label, table: m[1], column: m[2] })));
    const known = new Set([...models.values()].flatMap((m) => [...m.fields.values()].map((f) => `${m.table}.${f.column}`)));
    expect(calls.filter((c) => !known.has(`${c.table}.${c.column}`)).map((c) => `${c.label}: ${c.table}.${c.column}`)).toEqual([]);
  });
});
