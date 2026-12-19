/**
 * 079 (WP-06): the two places `deploy/backup` was tied to the image, and the guard that keeps the container working.
 *
 * `backup.sh` ran `node /manifest.mjs` and `restore.sh` ran `node /app/dist/cli/…`, which are paths inside the backup image. The native installation
 * runs the same scripts from a versioned directory on a clinic's machine, where neither path exists. Both are now named, with the image's path as the
 * default - so the container, the rehearsal and the native service run the same file, and this suite is what stops the default from drifting away
 * from the path the image actually has.
 */

import { spawnSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';

const BACKUP = path.resolve(__dirname, '../../../deploy/backup');

const read = (name: string): string => fs.readFileSync(path.join(BACKUP, name), 'utf8');

/** The script's executable lines: comments explain the change, they do not run it. */
const code = (text: string): string =>
  text
    .split('\n')
    .filter((line) => !line.trim().startsWith('#'))
    .join('\n');

describe('the backup shell outside the image', () => {
  it('never lets a database client wait for a password it cannot be given', () => {
    // A service has no terminal, so a prompt does not fail - it waits. `-w` turns that wait into "no password supplied", which is a message. Every
    // client in the backup scripts carries it, and this walks them all rather than the one that hung.
    for (const name of ['backup.sh', 'restore.sh', 'check-key.sh']) {
      // An invocation, not a mention: the command at the start of a line, after a `\!`, or inside a `$( )`. `fail "pg_dump"` and `command -v psql` are
      // neither.
      const invocations = code(read(name))
        .split('\n')
        .filter((line) => /^\s*(\\!\s+)?(psql|pg_dump|pg_restore)\s/.test(line) || /\$\((psql|pg_dump|pg_restore)\s/.test(line));
      for (const line of invocations) {
        expect({ name, line: line.trim().slice(0, 60), nonInteractive: /\s-w\s|\s--no-password\b/.test(line) }).toEqual({
          name,
          line: line.trim().slice(0, 60),
          nonInteractive: true,
        });
      }
    }
  });

  it('keeps psql\'s own status and its stderr, so a query that never ran is not read as a query that answered nothing', () => {
    // The helper was a pipeline, so its status was `tr`'s - always 0 - and `|| fail` could never fire. A psql that failed outright then looked exactly
    // like a psql that returned nothing, and the run reported `rls-bypass-missing` with "the tool gave no message" for a query that never ran. Both
    // halves are asserted here by running the function against stubs: the status, and the message that was being thrown away.
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'psql-value-'));
    try {
      const stub = (body: string): void => fs.writeFileSync(path.join(dir, 'psql'), `#!/bin/sh\n${body}\n`, { mode: 0o755 });
      const fnOf = (name: string): string => {
        const text = read(name);
        const start = text.indexOf('psql_value() {');
        expect({ name, found: start > -1 }).toEqual({ name, found: true });
        return text.slice(start, text.indexOf('\n}', start) + 2);
      };
      const runWith = (fn: string, body: string): { status: number | null; value: string; error: string } => {
        stub(body);
        const run = spawnSync(
          'bash',
          ['-c', `${fn}\npsql_value anything; s=$?\nprintf '%s|%s|%s' "$s" "$PSQL_VALUE" "$PSQL_ERROR"`],
          { env: { ...process.env, PATH: `${dir}:${process.env.PATH ?? ''}` }, encoding: 'utf8' },
        );
        const [status, value, error] = (run.stdout ?? '').split('|');
        return { status: Number(status), value: value ?? '', error: error ?? '' };
      };

      for (const name of ['backup.sh', 'restore.sh']) {
        const fn = fnOf(name);
        // An answer, with the carriage return Windows puts on it.
        const ok = runWith(fn, "printf 'ok-group\\r\\n'");
        expect({ name, ...ok }).toEqual({ name, status: 0, value: 'ok-group', error: '' });
        // A psql that failed: the status is psql's, and its message survives.
        const bad = runWith(fn, 'echo "psql: error: no password supplied" >&2; exit 2');
        expect({ name, status: bad.status, value: bad.value }).toEqual({ name, status: 2, value: '' });
        expect(bad.error).toContain('no password supplied');
      }
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('put the connection string last on psql\'s command line, where psql wants it', () => {
    // `psql -w <url> -X -A -t -c <sql>` drops everything after the database name - the Windows build says so with a warning and then reads its SQL from a
    // stdin that is closed by design, so the answer is empty and the reason is "the query returned nothing". The shape is asserted by running the helper
    // against a psql that prints its own argv, because a text assertion would not see an argument order.
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'psql-argv-'));
    try {
      fs.writeFileSync(path.join(dir, 'psql'), '#!/bin/sh\nfor a in "$@"; do printf \'%s\\n\' "$a"; done\n', { mode: 0o755 });
      for (const name of ['backup.sh', 'restore.sh']) {
        const text = read(name);
        const start = text.indexOf('psql_value() {');
        const fn = text.slice(start, text.indexOf('\n}', start) + 2);
        const run = spawnSync(
          'bash',
          ['-c', `${fn}\npsql_value postgresql://clinic_bypass:secret@127.0.0.1:5432/db -X -A -t -v ON_ERROR_STOP=1 -c 'SELECT 1'; printf '%s' "$PSQL_VALUE"`],
          { env: { ...process.env, PATH: `${dir}:${process.env.PATH ?? ''}` }, encoding: 'utf8' },
        );
        const argv = (run.stdout ?? '').split('\n');
        expect({ name, last: argv[argv.length - 1] }).toEqual({ name, last: 'postgresql://clinic_bypass:secret@127.0.0.1:5432/db' });
        // Every flag is before it, and the value-bearing ones are there at all.
        const flags = argv.slice(0, -1);
        expect({ name, has: ['-w', '-X', '-A', '-t', '-v', '-c'].every((flag) => flags.includes(flag)) }).toEqual({ name, has: true });
        expect({ name, urlTwice: flags.some((arg) => arg.startsWith('postgresql://')) }).toEqual({ name, urlTwice: false });
      }
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('carries psql\'s message into the failure, so the next run says why it could not ask', () => {
    const script = code(read('backup.sh'));
    expect(script).toContain('fail_with_detail "rls-bypass-check" "role=$DUMP_ROLE password-in-url=$DUMP_PASSWORD_IN_URL: $PSQL_ERROR"');
    // The diagnostic says whether the URL carries a password and never what it is.
    expect(script).toContain('echo "backup: dump role $DUMP_ROLE, password in the connection string: $DUMP_PASSWORD_IN_URL"');
    expect(script).not.toMatch(/DUMP_PASSWORD_IN_URL=.*\$DB_BYPASS_PASSWORD/);
    expect(script).toContain('${PSQL_ERROR:+ | psql: $PSQL_ERROR}');
    const restore = code(read('restore.sh'));
    expect(restore).toContain('|| refuse "cannot connect to $SAFE_TARGET ($PSQL_ERROR)"');
  });

  it('says which clause of the bypass check failed, not just that it did', () => {
    // `false` was three different problems in one word: no membership, a missing policy, or a role that is not there at all. The database answers with
    // the clause and the tables, and the run carries that sentence into its detail.
    const script = code(read('backup.sh'));
    for (const clause of ["'ok-superuser'", "'ok-bypassrls'", "'ok-group'", "'missing-group-role'", "'missing-membership:'", "'missing-policy:'"]) {
      expect(script).toContain(clause);
    }
    expect(script).toContain('case "$BYPASS_OK" in');
    expect(script).toContain('ok-*) : ;;');
    expect(script).toContain('fail_with_detail "rls-bypass-missing" "${BYPASS_OK:-the query returned nothing}');
  });

  it('tell a target that has never had a backup from one it cannot read', () => {
    // The first native run's key check said `target-unreadable` because the backup before it had failed and there was no `hourly/` directory yet - the
    // right answer was `target-empty`. The documents listing already made this distinction; the hourly one did not.
    const script = code(read('check-key.sh'));
    expect(script).toContain("if ! HOURLY=\"$(list_files \"$TARGET/hourly/\")\"");
    expect(script).toContain('! printf \'%s\\n\' "$PARENT" | grep -qxF \'hourly/\'');
    expect(script).toContain('refuse "target-empty: no hourly/ directory under $TARGET yet');
    // And a listing that fails for a directory that IS there is still unreadable, not empty.
    expect(script).toContain('refuse "target-unreadable: could not list $TARGET/hourly/ ($HOURLY_MESSAGE)');
  });

  it('says what it is doing between the target guard and the dump, so a stall names its own statement', () => {
    // The run that hung printed the target guard's line and then nothing for forty-five minutes; `backup: starting` comes after the bypass check, so its
    // absence was the only evidence of where the run stopped. Each phase prints now.
    const script = code(read('backup.sh'));
    const order = [
      'sh "$TARGET_GUARD"',
      'echo "backup: target ok; checking the role may read every table"',
      'psql_value "$DUMP_URL"',
      'echo "backup: the role may read every table"',
      'echo "backup: starting $TS"',
      'echo "backup: opening the snapshot"',
      '\\! echo "backup: pg_dump starting"',
      '\\! pg_dump',
      '\\! echo "backup: pg_dump finished"',
      'echo "backup: dump and manifest written"',
    ];
    let at = -1;
    for (const line of order) {
      const found = script.indexOf(line);
      expect({ line, found: found > at }).toEqual({ line, found: true });
      at = found;
    }
  });

  it('names the manifest path, and defaults it to the one the image has', () => {
    const script = read('backup.sh');
    expect(script).toContain('MANIFEST_JS="${MANIFEST_JS:-/manifest.mjs}"');
    expect(code(script)).toContain('node "$MANIFEST_JS"');
    // The bare form is what broke on a native installation: `/manifest.mjs` is the image's root, not this machine's.
    expect(code(script)).not.toContain('node /manifest.mjs');
  });

  it('names the compiled-server root, and defaults it to the one the image has', () => {
    const script = read('restore.sh');
    expect(script).toContain('APP_DIR="${APP_DIR:-/app}"');
    const uses = code(script).match(/"\$APP_DIR\/dist\/cli\//g) ?? [];
    // db-roles twice, recovery-arm, rls-check and verify-restore: every CLI the restore runs goes through the one variable.
    expect(uses.length).toBe(5);
    expect(code(script)).not.toContain('node /app/dist/cli');
  });

  it('still parses, because a shell script that does not parse is a backup that does not happen', () => {
    for (const name of ['backup.sh', 'restore.sh', 'check-key.sh', 'restore-documents.sh', 'rehearsal-record.sh', 'target-guard.sh']) {
      const result = spawnSync('sh', ['-n', path.join(BACKUP, name)], { encoding: 'utf8' });
      // `sh` is not on a Windows runner; this suite runs on Linux, and where it cannot run the check says so rather than passing quietly.
      if (result.error) {
        expect(result.error.message).toMatch(/ENOENT/);
        continue;
      }
      expect(`${name}: ${result.stderr}`).toBe(`${name}: `);
    }
  });

  it('keeps the heartbeat file the service and the API both name', () => {
    // The service writes it natively and the API reads it (`shared/backup-heartbeat.ts`); the script's own write stays for the container.
    expect(code(read('backup.sh'))).toContain('BACKUP_HEARTBEAT_FILE');
  });
});
