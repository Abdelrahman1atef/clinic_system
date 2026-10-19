import fs from 'fs';
import path from 'path';

/**
 * Audit 2026-10-19 (AUD-07): since row-level security (028) the API role `clinic_app` cannot dump clinic tables —
 * `pg_dump` stops with "query would be affected by row-level security policy" (seen against the test database) — so the
 * hourly backup dumped nothing. The backup reads through the bypass role, and the restore drill verifies the restored
 * copy (verify-restore counts through the bypass client, so both URLs must point at the target, never the live database).
 */
const read = (file: string) => fs.readFileSync(path.resolve(__dirname, '../../../deploy/backup', file), 'utf8');
const code = (text: string) => text.split(/\r?\n/).filter((line) => !line.trim().startsWith('#')).join('\n');

describe('backup role (audit AUD-07)', () => {
  it('dumps and counts with DATABASE_BYPASS_URL, never the API role', () => {
    const backup = code(read('backup.sh'));
    expect(backup).toMatch(/DATABASE_BYPASS_URL:\?/);
    expect(backup).toMatch(/pg_dump [^\n]*"\$DUMP_URL"/);
    expect(backup).toMatch(/psql "\$DUMP_URL"/);
    expect(backup).not.toMatch(/\$DATABASE_URL\b|\$\{DATABASE_URL/);
  });

  it('verifies the restored database, not the live one, and never prints its password', () => {
    const restore = code(read('restore.sh'));
    expect(restore).toMatch(/DATABASE_URL="\$TARGET_URL" DATABASE_BYPASS_URL="\$TARGET_URL" node [^\n]*verify-restore/);
    expect(restore).not.toMatch(/echo [^\n]*\$TARGET_URL/);
  });
});
