import fs from 'fs';
import path from 'path';

/** Finish plan D2 (audit C7-31, the OFL text, the unused sequence): checks that need no stack. */
const repo = path.resolve(__dirname, '../../..');
const read = (file: string) => fs.readFileSync(path.join(repo, file), 'utf8');

describe('backup.sh edge cases (C7-31)', () => {
  const script = read('deploy/backup/backup.sh');

  it('lists the dump with pg_restore before it is encrypted and uploaded', () => {
    // One listing, written to a file: the integrity check reads it, and so does the check that the queue's schema is in the archive (#279 part 2 - the check
    // that stops the next permission error being answered with `--exclude-schema`). Piping `pg_restore` into `grep -q` would SIGPIPE it instead.
    // `-w`: a backup runs from a service with no terminal, so a password prompt waits instead of failing.
    // The client is a variable now (`$PG_RESTORE`), because on Windows the installation keeps it in `Host\pgsql\bin`. The property - one listing to a file,
    // before anything is encrypted - is unchanged, so the matcher accepts either spelling.
    expect(script).toMatch(/(?:"\$PG_RESTORE"|pg_restore) -w --list "\$WORK\/backup\.dump" > "\$WORK\/dump\.list" \|\| fail "dump-integrity"/);
    expect(script).toContain('grep -qE \'^[0-9]+; [0-9]+ [0-9]+ SCHEMA - pgboss \' "$WORK/dump.list" || fail "queue-schema-missing"');
    expect(script.indexOf('dump-integrity')).toBeLessThan(script.indexOf('encrypt-dump'));
  });

  it('makes the daily copy with --daily or, when that run failed, at the first successful run of the UTC day', () => {
    expect(script).toContain('if [ "$DAILY" = "true" ] || ! rclone lsf "$BACKUP_REMOTE/daily/"');
    expect(script).toContain('TODAY="$(date -u +%Y%m%d)"');
  });
});

describe('the Cairo licence file', () => {
  it('carries the full SIL Open Font License 1.1, not only a pointer to it', () => {
    const ofl = read('packages/ui/fonts/cairo/OFL.txt');
    for (const part of ['SIL OPEN FONT LICENSE Version 1.1', 'PREAMBLE', 'PERMISSION & CONDITIONS', 'TERMINATION', 'DISCLAIMER', 'Copyright 2016 The Cairo Project Authors']) {
      expect(ofl).toContain(part);
    }
  });
});

describe('the unused appointment sequence', () => {
  it('is dropped by its own migration, with a rollback and the safety note', () => {
    const dir = 'server/prisma/migrations/20261102300000_drop_appointment_number_seq';
    expect(read(`${dir}/migration.sql`)).toMatch(/-- rollback-safe: .+\nDROP SEQUENCE IF EXISTS "appointment_number_seq";/);
    expect(read('server/prisma/rollback/20261102300000_drop_appointment_number_seq.sql')).toContain('CREATE SEQUENCE IF NOT EXISTS "appointment_number_seq"');
  });
});
