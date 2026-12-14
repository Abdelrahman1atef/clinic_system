import fs from 'fs';
import path from 'path';
import { prisma, disconnectDb } from '../setup/db';

/** FR-012 / spec App. A: database tables are snake_case plural; the 003 migration renamed the ten originals in place. */
/** 027: the one table whose spec name (MVP v1.22 §19, `tenant_usage_daily`: "usage, daily") is not a plural noun. */
// Uncountable names: daily usage, the history of former organization slugs, and append-only responsibility history.
const PLURAL_EXCEPTIONS = ['tenant_usage_daily', 'organization_slug_history', 'care_episode_assignment_history'];
const isSnakePlural = (name: string): boolean => PLURAL_EXCEPTIONS.includes(name) || /^[a-z][a-z0-9_]*s$/.test(name);

describe('database naming (spec App. A)', () => {
  afterAll(disconnectDb);

  it('every table in the database is snake_case plural', async () => {
    const rows = await prisma.$queryRawUnsafe<{ tablename: string }[]>(
      "SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'"
    );
    const names = rows.map((r) => r.tablename).sort();
    expect(names.length).toBeGreaterThanOrEqual(13);
    for (const name of names) {
      expect(isSnakePlural(name)).toBe(true);
    }
    expect(names).toEqual(expect.arrayContaining(['organizations', 'branches', 'users', 'roles', 'patients', 'permissions', 'role_permissions', 'user_roles']));
  });

  it('the rbac migration renames the ten original tables instead of recreating them', () => {
    const dir = fs.readdirSync(path.resolve(__dirname, '../../prisma/migrations')).find((d) => /_rbac_permissions$/.test(d))!;
    const sql = fs.readFileSync(path.resolve(__dirname, '../../prisma/migrations', dir, 'migration.sql'), 'utf8');
    for (const table of ['Organization', 'Branch', 'User', 'Role', 'Room', 'WorkingHours', 'Holiday', 'Service', 'Patient', 'Appointment']) {
      expect(sql).toContain(`ALTER TABLE "${table}" RENAME TO`);
      expect(sql).not.toContain(`DROP TABLE "${table}"`);
    }
  });

  it('every Prisma model maps to a snake_case plural table', () => {
    const schema = fs.readFileSync(path.resolve(__dirname, '../../prisma/schema.prisma'), 'utf8');
    const models = [...schema.matchAll(/^model (\w+) \{([\s\S]*?)^\}/gm)];
    expect(models.length).toBeGreaterThan(0);
    for (const [, name, body] of models) {
      const map = /@@map\("([a-z_]+)"\)/.exec(body);
      expect(map).not.toBeNull();
      expect(isSnakePlural(map![1])).toBe(true);
      expect(name).toMatch(/^[A-Z]/);
    }
  });
});
