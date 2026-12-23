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
  it('refuses a dump that does not carry the queue schema, instead of quietly shipping a smaller backup', () => {
    // #279 part 2 review: the first version of this change reached for `--exclude-schema=pgboss` when pg_dump stopped at `pgboss.version` with 42501. That
    // would have made every backup smaller than the database and look complete while it was. The check below is what makes the next person's shortcut loud:
    // the dump's own table of contents has to name the schema, and the exclusion cannot come back on the `pg_dump` line.
    const backup = code(read('backup.sh'));
    // `-w` joined it: a backup runs from a service with no terminal, so a password prompt does not fail, it waits.
    // The client is a variable now (`$PG_RESTORE`), because on Windows the installation keeps `pg_restore` in `Host\pgsql\bin` and `PATH` is not something
    // a service account is guaranteed. What the line must contain is unchanged, so the matcher accepts either spelling - the property, not the token.
    expect(backup).toMatch(/(?:"\$PG_RESTORE"|pg_restore) -w --list "\$WORK\/backup\.dump" > "\$WORK\/dump\.list"/);
    expect(backup).toMatch(/grep -qE '[^']*SCHEMA - pgboss ' "\$WORK\/dump\.list" \|\| fail "queue-schema-missing"/);
    expect(backup).not.toMatch(/pg_dump[^\n]*--exclude-schema/);
  });

  it('dumps and counts with DATABASE_BYPASS_URL, never the API role', () => {
    const backup = code(read('backup.sh'));
    expect(backup).toMatch(/DATABASE_BYPASS_URL:\?/);
    expect(backup).toMatch(/(?:"\$PG_DUMP"|pg_dump) [^\n]*"\$DUMP_URL"/);
    // The bypass check goes through `psql_value`, which keeps psql's own status and its stderr; the URL it is handed is still the bypass one, and the
    // negative below is what keeps the API role out of the dump path.
    expect(backup).toMatch(/psql_value "\$DUMP_URL"/);
    expect(backup).not.toMatch(/\$DATABASE_URL\b|\$\{DATABASE_URL/);
  });

  it.each(['backup.sh', 'restore.sh'])(
    '%s hands libpq a URL it accepts — Prisma-only parameters dropped, ${DB_*} references filled (043)',
    (file) => {
      // deploy/env.production.example writes `?schema=public` (Prisma's); pg_dump / psql / pg_restore refuse it with
      // `invalid URI query parameter: "schema"` — every backup and restore would fail on a real server.
      const script = code(read(file));
      expect(script).toMatch(/libpq_url\(\) \{\n\s+node -e '[^\n]*searchParams\.delete[^\n]*' "\$1"/);
      expect(script).toMatch(/\["schema", "connection_limit", "pool_timeout", "pgbouncer", "statement_cache_size", "socket_timeout"\]/);
      expect(script).toMatch(/\\\$\\\{\(\[A-Za-z_\]\[A-Za-z0-9_\]\*\)\\\}/);
    },
  );

  it('takes the manifest counts from the very snapshot pg_dump dumps (043, audit BKP-04)', () => {
    // Counting in a later session let any write between the dump and the count fail verify-restore on a working
    // clinic. One psql transaction exports its snapshot, pg_dump imports it, and the counts run in that transaction.
    const backup = code(read('backup.sh'));
    expect(backup).toMatch(/BEGIN ISOLATION LEVEL REPEATABLE READ/);
    expect(backup).toMatch(/pg_export_snapshot\(\)/);
    expect(backup).toMatch(/(?:"\$PG_DUMP"|pg_dump) [^\n]*--snapshot=/);
    // The order that matters is the session's, not the file's: the dump script is written above the SQL that runs it now (its path is a literal on the
    // `\!` line, because `cmd.exe` expands nothing), so a file offset no longer says anything about the run. What is asserted is the session's own
    // sequence - export, then the dump that imports it, then the counts, then the commit - and the snapshot name the dump imports.
    const session = backup.slice(backup.indexOf('BEGIN ISOLATION LEVEL REPEATABLE READ'), backup.indexOf('COMMIT;'));
    const at = (needle: string) => {
      const i = session.indexOf(needle);
      expect({ needle, found: i > -1 }).toEqual({ needle, found: true });
      return i;
    };
    expect(at('pg_export_snapshot()')).toBeLessThan(at('\\! bash'));
    expect(at('\\! bash')).toBeLessThan(at('json_build_object'));
    expect(backup).toMatch(/(?:"\$PG_DUMP"|pg_dump) [^\n]*--snapshot="\$BACKUP_SNAPSHOT"/);
    expect(backup).toContain('\\setenv BACKUP_SNAPSHOT :snapshot');
    expect(backup).toMatch(/\[ -f "\$WORK\/dump\.ok" \] \|\| fail_with_detail "pg_dump"/);
  });

  it('verifies the restored database, not the live one, and never prints its password', () => {
    const restore = code(read('restore.sh'));
    // 043 (BKP-02): the roles' URLs are the target's with the role swapped in — never the container's own database.
    expect(restore).toMatch(/role_url\(\) \{\n\s+node -e '[^\n]*process\.argv\[1\][^\n]*' "\$TARGET_URL"/);
    expect(restore).toMatch(/DATABASE_URL="\$APP_URL" DATABASE_BYPASS_URL="\$BYPASS_URL" UPLOAD_DIR="\$FILES_DIR" node [^\n]*verify-restore/);
    expect(restore).not.toMatch(/echo [^\n]*\$(TARGET_URL|APP_URL|BYPASS_URL)/);
  });

  it('restores only into an empty database as its owner, never over the live one (043, audit BKP-02)', () => {
    const restore = code(read('restore.sh'));
    expect(restore).toMatch(/clinic_app \| clinic_bypass\) refuse/);
    expect(restore).toMatch(/\[ "\$FORCE" = "1" \] \|\| refuse/);
    expect(restore).toMatch(/for LIVE in "\$\{DATABASE_MIGRATION_URL:-\}" "\$\{DATABASE_BYPASS_URL:-\}" "\$\{DATABASE_URL:-\}"/);
    expect(restore.indexOf('refuse "$SAFE_TARGET is not empty')).toBeLessThan(restore.indexOf('"$PG_RESTORE" '));
  });

  it('restores without the dump\'s role names, then re-creates the roles and checks row-level security as clinic_app', () => {
    const restore = code(read('restore.sh'));
    expect(restore).toMatch(/(?:"\$PG_RESTORE"|pg_restore) [^\n]*--no-owner --no-privileges/);
    // Found by what each line must contain, not by its spelling. A test that pins a whole command line as text passes for a command that no longer
    // exists and fails for one that does - twice in this lane already: `node /manifest.mjs` and `/app/dist/cli/db-roles.js` were both real, both
    // moved to a variable with the image's path as the default, and both took a test with them. The properties below are the order and the count;
    // the path is `$APP_DIR`'s business.
    const lines = restore.split('\n');
    const offsets: number[] = [];
    let offset = 0;
    for (const line of lines) {
      offsets.push(offset);
      offset += line.length + 1;
    }
    const where = (...needles: string[]): number[] => lines.flatMap((line, index) => (needles.every((needle) => line.includes(needle)) ? [offsets[index]] : []));

    const restoreAt = where('"$PG_RESTORE" ', '--no-owner')[0] ?? -1;
    expect(restoreAt).toBeGreaterThan(-1);
    // D3 P1: db-roles runs exactly twice - before pg_restore (the dump's policies are TO clinic_rls_bypass, a role no dump carries) and after it
    // (the grants on the restored tables) - and both runs are against the target, never the live database.
    const rolesAt = where('db-roles.js', '$TARGET_URL');
    expect(rolesAt).toHaveLength(2);
    expect(rolesAt[0]).toBeLessThan(restoreAt);
    expect(rolesAt[1]).toBeGreaterThan(restoreAt);
    // The row-level check runs as the application role, after the roles exist; the verification runs last of all.
    const rlsAt = where('rls-check.js', '$APP_URL')[0] ?? -1;
    const verifyAt = where('verify-restore.js')[0] ?? -1;
    expect(rlsAt).toBeGreaterThan(rolesAt[1]);
    expect(verifyAt).toBeGreaterThan(rlsAt);
    expect(restore).toMatch(/FILES_DIR="\/uploads"/);
  });
});
