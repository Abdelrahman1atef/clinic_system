import fs from 'fs';
import path from 'path';

const serverRoot = path.resolve(__dirname, '../..');
const migrationsDir = path.join(serverRoot, 'prisma', 'migrations');

describe('recorded migration history (FR-001, FR-004, FR-005a)', () => {
  it('has a migration lock file for postgresql', () => {
    const lock = path.join(migrationsDir, 'migration_lock.toml');
    expect(fs.existsSync(lock)).toBe(true);
    expect(fs.readFileSync(lock, 'utf8')).toMatch(/provider\s*=\s*"postgresql"/);
  });

  it('has the exact baseline migration 0_init', () => {
    const sql = path.join(migrationsDir, '0_init', 'migration.sql');
    expect(fs.existsSync(sql)).toBe(true);
    const content = fs.readFileSync(sql, 'utf8');
    for (const table of [
      'Organization', 'Branch', 'User', 'Role', 'Room', 'WorkingHours', 'Holiday', 'Service', 'Patient', 'Appointment',
    ]) {
      expect(content).toContain(`CREATE TABLE "${table}"`);
    }
  });

  it('has a typed_enums migration with data guards for the seven columns', () => {
    const dirs = fs.readdirSync(migrationsDir).filter((d) => /_typed_enums$/.test(d));
    expect(dirs).toHaveLength(1);
    const content = fs.readFileSync(path.join(migrationsDir, dirs[0], 'migration.sql'), 'utf8');
    for (const enumName of [
      'OrganizationStatus', 'BranchStatus', 'UserStatus', 'PatientStatus', 'Gender', 'BloodType', 'ReferralSource',
    ]) {
      expect(content).toContain(`CREATE TYPE "${enumName}"`);
    }
    // One guard per converted column.
    expect((content.match(/RAISE EXCEPTION/g) ?? []).length).toBeGreaterThanOrEqual(7);
    // Room / Service / Appointment must be untouched (Q1).
    expect(content).not.toMatch(/ALTER TABLE "(Room|Service|Appointment)"/);
  });

  it('no longer offers the db push shortcut', () => {
    const pkg = JSON.parse(fs.readFileSync(path.join(serverRoot, 'package.json'), 'utf8'));
    expect(pkg.scripts['prisma:push']).toBeUndefined();
    expect(pkg.scripts['prisma:migrate']).toMatch(/prisma migrate dev/);
    expect(pkg.scripts['prisma:baseline']).toMatch(/migrate resolve --applied 0_init/);
  });
});
