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
        // The client is a variable now (`$PSQL`, `$PG_DUMP`), because on Windows the path is the installation's own and not `PATH`'s. An invocation is
        // still an invocation: the command at the start of a line, after a `\!`, or inside a `$( )`, whether it is spelled out or held in a variable.
        .filter((line) => /^\s*(\\!\s+)?("?\$(PSQL|PG_DUMP|PG_RESTORE)"?|psql|pg_dump|pg_restore)\s/.test(line) || /\$\(("?\$(PSQL|PG_DUMP|PG_RESTORE)"?|psql|pg_dump|pg_restore)\s/.test(line));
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
          // `PSQL` is what the function runs, and it is `psql` here: the stub is on `PATH`. The variable exists so the service can name an absolute
          // path on Windows; the function is the same function either way.
          ['-c', `PSQL=psql\n${fn}\npsql_value anything; s=$?\nprintf '%s|%s|%s' "$s" "$PSQL_VALUE" "$PSQL_ERROR"`],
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

  it('create the documents directory before listing it, so a clinic with no documents can back up', () => {
    // The scan lists `files/` and fails the run when it cannot - correctly, because a target that has gone away must not pass as a clean one. But the
    // mirror copies per document, so with zero documents `files/` is never created: a fresh installation's first backup failed, and every one after it,
    // because nothing ever created the directory. `rehearse-local.sh` writes a rehearsal document, which is why the Docker drill never saw it.
    const text = code(read('backup.sh'));
    const scriptLines = text.split('\n');
    const mkdirAt = scriptLines.findIndex((line) => line.includes('rclone mkdir "$BACKUP_REMOTE/files/"'));
    // The statement, not just its first line: it ends in `||` and its failure arm is on the next one.
    const mkdir = scriptLines.slice(mkdirAt, scriptLines[mkdirAt].trimEnd().endsWith('||') ? mkdirAt + 2 : mkdirAt + 1).join('\n');
    const scan = text.split('\n').find((line) => line.includes('rclone lsf -R --files-only "$BACKUP_REMOTE/files/"'));
    expect(mkdir).toBeDefined();
    expect(scan).toBeDefined();
    expect(text.indexOf(mkdir ?? '')).toBeLessThan(text.indexOf(scan ?? ''));
    expect(text).toContain('fail_with_detail "files-uncreatable"');

    // And the mechanism, run: a stub rclone that models the target - `mkdir` creates the directory, `lsf` fails when it is not there. With the mkdir the
    // listing succeeds and is empty; without it the listing fails, which is the defect.
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'files-layout-'));
    try {
      fs.mkdirSync(path.join(dir, 'bin'));
      fs.writeFileSync(
        path.join(dir, 'bin', 'rclone'),
        '#!/bin/sh\ncase "$1" in\n  mkdir) mkdir -p "$BACKUP_REMOTE/files" ;;\n  lsf) [ -d "$BACKUP_REMOTE/files" ] || { echo "rclone: error listing: directory not found" >&2; exit 1; } ;;\n  *) exit 0 ;;\nesac\n',
        { mode: 0o755 },
      );
      const env = { ...process.env, BACKUP_REMOTE: path.join(dir, 'target'), WORK: dir, PATH: `${path.join(dir, 'bin')}:${process.env.PATH ?? ''}` };
      // The command inside the `if`, because the `if` itself needs its `then` body to parse.
      const scanCommand = (scan ?? '').replace(/^\s*if /, '').replace(/; then\s*$/, '');
      const withMkdir = spawnSync('bash', ['-c', `${mkdir}\n${scanCommand}\nprintf 'listed=%s' "$FILES_LISTING"`], { env, encoding: 'utf8' });
      expect({ status: withMkdir.status, listed: withMkdir.stdout }).toEqual({ status: 0, listed: 'listed=' });
      // The positive run created the directory, so the target is cleared before the negative one - otherwise it would be testing a target that exists.
      fs.rmSync(path.join(dir, 'target'), { recursive: true, force: true });
      const withoutMkdir = spawnSync('bash', ['-c', scanCommand], { env, encoding: 'utf8' });
      expect(withoutMkdir.status).not.toBe(0);
      // rclone's message is redirected into `$WORK/rclone.err`, which is where the failure arm reads it from.
      expect(fs.readFileSync(path.join(dir, 'rclone.err'), 'utf8')).toContain('directory not found');
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('run the dump from a script a cmd.exe `\\!` can start, and mark it only when pg_dump succeeded', () => {
    // `\!` is executed by the C runtime's `system()`: `cmd.exe` on Windows, which has no `touch` and does not expand `$WORK`. The dump is a script with one
    // word on the `\!` line now, and this runs that script - extracted from `backup.sh` - against a stub `pg_dump` and a stub `cygpath`.
    const text = read('backup.sh');
    const start = text.indexOf(`cat > "$WORK/dump.sh" <<'DUMP'`);
    expect(start).toBeGreaterThan(-1);
    const bodyStart = text.indexOf('\n', start) + 1;
    const bodyEnd = text.indexOf('\nDUMP\n', bodyStart);
    const script = text.slice(bodyStart, bodyEnd);

    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dump-script-'));
    try {
      fs.mkdirSync(path.join(dir, 'bin'));
      // 0644, which is what `cat > "$WORK/dump.sh"` produces: the mode is not something the script sets, so the fix must not depend on it.
      fs.writeFileSync(path.join(dir, 'dump.sh'), script, { mode: 0o644 });
      // pg_dump that records its arguments and fails only when asked to.
      fs.writeFileSync(
        path.join(dir, 'bin', 'pg_dump'),
        '#!/bin/sh\nprintf \'%s\\n\' "$@" > "$WORK/pg_dump.argv"\n[ -f "$WORK/fail" ] && { echo "pg_dump: error: could not open output file" >&2; exit 1; }\nexit 0\n',
        { mode: 0o755 },
      );
      // cygpath that answers with a Windows path, as it does on the runner.
      fs.writeFileSync(path.join(dir, 'bin', 'cygpath'), '#!/bin/sh\nprintf \'C:\\\\Temp\\\\backup.dump\'\n', { mode: 0o755 });

      const env = {
        ...process.env,
        WORK: dir,
        BACKUP_SNAPSHOT: '00000003-0000001B-1',
        DUMP_URL: 'postgresql://clinic_bypass:secret@127.0.0.1:5432/db',
        // The script calls the client the service resolved, and `backup.sh` exports it: this is that variable, arriving the way it arrives on the machine.
        PG_DUMP: 'pg_dump',
        PATH: `${path.join(dir, 'bin')}:${process.env.PATH ?? ''}`,
      };
      const ok = spawnSync('bash', [path.join(dir, 'dump.sh')], { env, encoding: 'utf8' });
      expect({ code: ok.status, marked: fs.existsSync(path.join(dir, 'dump.ok')) }).toEqual({ code: 0, marked: true });
      const argv = fs.readFileSync(path.join(dir, 'pg_dump.argv'), 'utf8');
      // The output path is the native one `cygpath` gave, not the POSIX path from the shell.
      expect(argv).toContain('C:\\Temp\\backup.dump');
      expect(argv).not.toContain('/backup.dump\n');
      expect(argv).toContain('--snapshot=00000003-0000001B-1');

      // And a pg_dump that fails leaves no marker, with its own message kept for the record.
      fs.rmSync(path.join(dir, 'dump.ok'));
      fs.writeFileSync(path.join(dir, 'fail'), '');
      const bad = spawnSync('bash', [path.join(dir, 'dump.sh')], { env, encoding: 'utf8' });
      expect({ marked: fs.existsSync(path.join(dir, 'dump.ok')) }).toEqual({ marked: false });
      expect(bad.stdout).toContain('pg_dump failed');
      expect(fs.readFileSync(path.join(dir, 'pg_dump.err'), 'utf8')).toContain('could not open output file');

    // And what psql does with that line on Linux, where `\!` runs `sh -c '<line>'`: the script is 644, so `bash <path>` runs it and `bash -c <path>`
    // does not - which is how the Docker drill went red while Windows stayed green.
    const psqlEnv = { ...process.env, WORK: dir, BACKUP_SNAPSHOT: 'x', DUMP_URL: 'postgresql://u:p@127.0.0.1:5432/db', PG_DUMP: 'pg_dump', PATH: `${path.join(dir, 'bin')}:${process.env.PATH ?? ''}` };
    const asPsqlRunsIt = spawnSync('sh', ['-c', `bash "${path.join(dir, 'dump.sh')}"`], { env: psqlEnv, encoding: 'utf8' });
    expect({ status: asPsqlRunsIt.status }).toEqual({ status: 0 });
    const asItWas = spawnSync('sh', ['-c', `bash -c "${path.join(dir, 'dump.sh')}"`], { env: psqlEnv, encoding: 'utf8' });
    expect({ status: asItWas.status, refused: /[Pp]ermission denied/.test(asItWas.stderr) }).toEqual({ status: 126, refused: true });

    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
    // And the `\!` line carries a literal path, so neither `cmd.exe` nor `sh` has to expand anything, and the script is an argument to bash rather than a
    // command for it: `bash -c <path>` would need the execute bit, and `\!` ignores the failure.
    expect(text).toContain('printf \'\\\\! bash "%s"\\n\' "$WORK/dump.sh"');
    expect(code(text)).not.toContain('bash -c $DUMP_SH');
    expect(code(text)).not.toContain('\\! pg_dump');
    expect(code(text)).toContain('fail_with_detail "pg_dump" "$(tail -1 "$WORK/pg_dump.err"');
  });

  it('never put a flag after the connection string on any psql line', () => {
    // The property, not the two instances. On a build whose getopt does not permute - the Windows one - everything after the database name is a trailing
    // argument, ignored with a warning: a dropped `-c` reads the SQL from a closed stdin and exits 0 having done nothing, and a dropped `-o` writes the
    // manifest to stdout and never to the file. Both happened here. `rehearse-local.sh` is out of scope on purpose: it runs psql inside the container,
    // where getopt permutes, and it is not a file the native installation runs.
    for (const name of ['backup.sh', 'restore.sh', 'check-key.sh']) {
      const lines = code(read(name))
        .split('\n')
        // **`psql` only, and that is the property being checked.** This is psql's getopt: it drops everything after the database name. `pg_dump` takes its
        // connection string as `--dbname=` and accepts flags after it, so scanning `$PG_DUMP` lines here asserts a rule that does not exist - which is what
        // this case did once the client became a variable, and it failed on the one `pg_dump` line that has `-f` after `--dbname=`. The rule is psql's,
        // and `$PSQL` is psql.
        .filter((line) => /(^|\s)("?\$PSQL"?|psql)\s/.test(line) && !line.includes('command -v'));
      for (const line of lines) {
        const tokens = line.trim().split(/\s+/);
        const at = tokens.findIndex((token) => /URL"?$/.test(token) || token.startsWith('postgresql://') || token === '"$url"');
        if (at < 0) continue;
        const flagsAfter = tokens.slice(at + 1).filter((token) => token.startsWith('-'));
        expect({ name, line: line.trim().slice(0, 70), flagsAfter }).toEqual({ name, line: line.trim().slice(0, 70), flagsAfter: [] });
      }
    }
    // And the two lines that failed are the ones asserted by name, so a reader sees which.
    expect(code(read('backup.sh'))).toContain('"$PSQL" -X -q -w -v ON_ERROR_STOP=1 -c "$RECORD_SQL" "$DUMP_URL"');
    expect(code(read('backup.sh'))).toContain('"$PSQL" -X -q -A -t -w -v ON_ERROR_STOP=1 -o "$WORK/db-manifest.json" -f "$WORK/snapshot.sql" "$DUMP_URL"');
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
          // `PSQL=psql`: the function runs the variable - the service sets it to an absolute path on Windows - and the stub is on `PATH` here. Without
          // it the call is an empty command and the case reads `last: ""`, which is how this one failed.
          ['-c', `PSQL=psql\n${fn}\npsql_value postgresql://clinic_bypass:secret@127.0.0.1:5432/db -X -A -t -v ON_ERROR_STOP=1 -c 'SELECT 1'; printf '%s' "$PSQL_VALUE"`],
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
    // #206: a non-zero psql is "the check did not run", not a verdict about the role - and its message travels with it.
    expect(script).toContain('fail_with_detail "rls-bypass-not-examined" "psql exited $BYPASS_RC, so the dump role\'s bypass was not examined (role=$DUMP_ROLE password-in-url=$DUMP_PASSWORD_IN_URL): $PSQL_ERROR"');
    // And the refusal that names the wrong cause is gone: a `psql` that is on `PATH` and unreachable is not "not on PATH", and saying so sent the reader to
    // the environment instead of the grant. What it names now is the client it tried to run.
    expect(script).not.toContain('psql is not on PATH');
    expect(script).toContain('the database client could not be run: $PSQL');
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
    expect(script).toContain('refuse "target-empty: there is no hourly/ directory under $TARGET, so there is no backup here to open"');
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
      'cat > "$WORK/dump.sh"',
      'echo "backup: opening the snapshot"',
      'printf \'\\\\! bash "%s"\\n\' "$WORK/dump.sh"',
      '-f "$WORK/snapshot.sql"',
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

  it('restore an empty document set, because a clinic that has never uploaded one has nothing to decrypt', () => {
    // The other half of the `files/` shape. `backup.sh` copies per document, so a target that has never had a document has no `files/` at all. The
    // restore fetched into a staging tree that `rclone copy` was left to create - and an empty source copies nothing, so it creates nothing - and the
    // `find` after it ran on a path that did not exist: a correct restore of a correct backup failed at `documents`. `rehearse-local.sh` writes a
    // rehearsal document, which is why the Docker drill never saw either half.
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'restore-documents-'));
    try {
      fs.mkdirSync(path.join(dir, 'bin'));
      // rclone as it behaves rather than as it is wished to: `copy` of an existing empty directory copies nothing and creates nothing; a source that
      // is not there is an error, which is the case the script must still refuse.
      fs.writeFileSync(
        path.join(dir, 'bin', 'rclone'),
        '#!/bin/sh\n[ "$1" = copy ] || exit 0\n[ -d "$2" ] || { echo "rclone: error: directory not found" >&2; exit 1; }\n[ -n "$(ls -A "$2")" ] || exit 0\nmkdir -p "$3"\ncp -R "$2/." "$3"\n',
        { mode: 0o755 },
      );
      // No document is ever decrypted here; the stub is there so a change that reaches `age` says so instead of "command not found".
      fs.writeFileSync(path.join(dir, 'bin', 'age'), '#!/bin/sh\nprintf \'age %s\\n\' "$*" >> "$WORK_AGE_CALLS"\nexit 0\n', { mode: 0o755 });
      const key = path.join(dir, 'clinic.age.key');
      fs.writeFileSync(key, 'AGE-SECRET-KEY-1\n');
      const env = { ...process.env, WORK_AGE_CALLS: path.join(dir, 'age.calls'), PATH: `${path.join(dir, 'bin')}:${process.env.PATH ?? ''}` };

      const empty = path.join(dir, 'files');
      fs.mkdirSync(empty);
      const destination = path.join(dir, 'uploads');
      const ok = spawnSync('sh', [path.join(BACKUP, 'restore-documents.sh'), empty, key, destination], { env, encoding: 'utf8' });
      // Zero documents is an answer, not a failure: the run says how many it restored, and that is what it restored.
      expect({ status: ok.status, said: (ok.stdout ?? '').trim().split('\n').pop() }).toEqual({ status: 0, said: `restore-documents: 0 documents restored to ${destination}` });
      expect(fs.readdirSync(destination)).toEqual([]);
      expect(fs.existsSync(path.join(dir, 'age.calls'))).toBe(false);

      // And a source that is not there is still refused, by name - the fix must not turn a target that has gone away into an empty one.
      const gone = spawnSync('sh', [path.join(BACKUP, 'restore-documents.sh'), path.join(dir, 'no-such-files'), key, path.join(dir, 'uploads2')], { env, encoding: 'utf8' });
      expect(gone.status).not.toBe(0);
      expect(gone.stderr).toContain('could not read');
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('names the destination it could not create, because the failure that found this named nothing useful', () => {
    // Run 51972234805, stage 7: `mkdir: cannot create directory '/c/ProgramData/Kelancare': Permission denied` - the installation root, not the staging
    // directory the restore had asked for. Whether that was the wrong path or a right one the account cannot create could not be answered from the
    // record, and a reader who cannot tell those apart looks in the wrong place. The script now says which destination it was given. A destination that
    // is a file makes `mkdir -p` fail as any user, root included, which is what makes this case portable.
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'restore-documents-dest-'));
    try {
      fs.mkdirSync(path.join(dir, 'bin'));
      fs.writeFileSync(path.join(dir, 'bin', 'rclone'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
      fs.writeFileSync(path.join(dir, 'bin', 'age'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
      const key = path.join(dir, 'clinic.age.key');
      fs.writeFileSync(key, 'AGE-SECRET-KEY-1\n');
      const files = path.join(dir, 'files');
      fs.mkdirSync(files);
      const destination = path.join(dir, 'not-a-directory');
      fs.writeFileSync(destination, 'this is a file\n');
      const env = { ...process.env, PATH: `${path.join(dir, 'bin')}:${process.env.PATH ?? ''}` };
      const run = spawnSync('sh', [path.join(BACKUP, 'restore-documents.sh'), files, key, destination], { env, encoding: 'utf8' });
      expect(run.status).not.toBe(0);
      // The same record the documents loop uses (`dir_failure_record`): the path and its length, the write probe, the stat, the SID and the owner.
      expect(run.stderr).toContain(`cannot create ${destination}`);
      expect(run.stderr).toContain(`write probe in ${dir} rc=0`);
      expect(run.stderr).toContain('shell SID: ');
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('records the identity, the owner and a write probe when a document directory cannot be made, not just the sentence', () => {
    // This is the case that closed the identity question on the Windows leg: `mkdir -p` failed on a path the same account had just written two levels up,
    // and the run's own line could not say who the shell was or whether the destination was writable at all. The failure now carries the argument and its
    // length, a write probe in the destination (removed again), the destination's stat, the shell's SID and the destination's owner.
    //
    // Fixture: the destination exists and is writable, and the first component of the document's own path is a regular file - so `make_dir` fails on the
    // name, not on permission. The probe's rc therefore has to be 0, which is the distinction the line exists to make.
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'restore-documents-record-'));
    try {
      fs.mkdirSync(path.join(dir, 'bin'));
      // The fetch has to actually land a file: the loop below only runs over what was copied, and a no-op `rclone` would report a restore of nothing.
      fs.writeFileSync(path.join(dir, 'bin', 'rclone'), '#!/bin/sh\ncp -a "$2"/. "$3"/\n', { mode: 0o755 });
      fs.writeFileSync(path.join(dir, 'bin', 'age'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
      const key = path.join(dir, 'clinic.age.key');
      fs.writeFileSync(key, 'AGE-SECRET-KEY-1\n');
      const files = path.join(dir, 'files');
      fs.mkdirSync(path.join(files, 'photo'), { recursive: true });
      fs.writeFileSync(path.join(files, 'photo', 'pic.png.age'), 'not really encrypted\n');
      const destination = path.join(dir, 'dest');
      fs.mkdirSync(destination);
      fs.writeFileSync(path.join(destination, 'photo'), 'a file where the directory has to go\n');
      const env = { ...process.env, PATH: `${path.join(dir, 'bin')}:${process.env.PATH ?? ''}` };
      const run = spawnSync('sh', [path.join(BACKUP, 'restore-documents.sh'), files, key, destination], { env, encoding: 'utf8' });
      expect(run.status).not.toBe(0);
      const line = run.stderr;
      expect(line).toContain(`cannot create ${path.join(destination, 'photo')}`);
      expect(line).toMatch(/\(\d+ chars\)/);
      expect(line).toContain(`write probe in ${destination} rc=0`);
      expect(line).toContain(`${destination} stat: `);
      expect(line).toContain('shell SID: ');
      expect(line).toContain(`${destination} owner: `);
      // The probe is a file made and removed, not a leftover in the clinic's document directory.
      expect(fs.readdirSync(destination)).toEqual(['photo']);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('read a directory only after making it or while saying how absence is meant, because empty and never-made are not the same answer', () => {
    // The class, not the two lines. A `find` or `ls` over a path this code did not create reports two different situations the same way: a clinic with
    // nothing in it, and a tree that was never made or cannot be read. Both `backup.sh` and `restore-documents.sh` have now failed that way, one on each
    // side of the same `files/` directory, and the Docker drill cannot catch the third because its fixture always has a document. The list below is the
    // inventory: every directory read in the scripts the native installation runs, with which of the two it is. A new read has to say, and this fails
    // until it does.
    const reads: { file: string; line: string; absence: string; guard: string }[] = [
      {
        file: 'backup.sh',
        line: 'find "$LOCAL_UPLOAD_DIR" -type l',
        absence: 'guarded: the documents block runs only inside `[ -d "$LOCAL_UPLOAD_DIR" ]`, and the symlink scan tolerates a failing find with `|| true`',
        guard: 'if [ "$STORAGE_DRIVER" = "local" ] && [ -d "$LOCAL_UPLOAD_DIR" ]; then',
      },
      {
        file: 'backup.sh',
        line: 'find "$LOCAL_UPLOAD_DIR" -type f',
        absence: 'guarded: the directory is required by the block, and a find that cannot read it fails the run as `documents-unlistable`',
        guard: 'fail_files "documents-unlistable"',
      },
      {
        file: 'restore-documents.sh',
        line: 'find "$WORK/files" -type f',
        absence: 'created: `make_dir "$WORK/files"` before the fetch, and a listing that fails says so',
        guard: 'make_dir "$WORK/files"',
      },
    ];
    // The read still exists, and so does what makes its absence mean one thing rather than two: a guard that is deleted takes the inventory entry with it.
    for (const { file, line, absence, guard } of reads) {
      const text = code(read(file));
      expect({ file, line, absence, found: text.includes(line) && text.includes(guard) }).toEqual({ file, line, absence, found: true });
    }
    const scripts = ['backup.sh', 'restore.sh', 'restore-documents.sh', 'check-key.sh', 'target-guard.sh', 'rehearsal-record.sh'];
    for (const file of scripts) {
      const unlisted = code(read(file))
        .split('\n')
        .filter((line) => /\b(find|ls)\s+"\$/.test(line))
        .filter((line) => !reads.some((read_) => read_.file === file && line.includes(read_.line)));
      expect({ file, unlisted }).toEqual({ file, unlisted: [] });
    }

    // The ordering is the fix, so it is asserted as an ordering: the tree is made before anything fetches into it.
    const text = code(read('restore-documents.sh'));
    const mkdirAt = text.indexOf('make_dir "$WORK/files"');
    expect(mkdirAt).toBeGreaterThan(-1);
    expect(mkdirAt).toBeLessThan(text.indexOf('rclone copy "$SRC" "$WORK/files/"'));
  });

  it('never makes a directory with `mkdir -p`, because on an absolute path it walks up to the drive and fails there', () => {
    // Run 52003937295, on the Windows runner: `mkdir -p` of `/c/ProgramData/Kelancare/Recovery/restore/<stamp>-documents/images/synthetic` failed with
    // `mkdir: cannot create directory '/c/ProgramData/Kelancare': Permission denied` - the drive root, not the directory under it - while plain `mkdir`
    // of `images` and of `images/synthetic` both returned 0 in the same process seconds later, with the argument's bytes identical and `mkdir` being
    // coreutils 9.0. A clinic runs these scripts through Git for Windows' bash, which is that same shell, so this is not an artefact of the runner.
    //
    // `restore-documents.sh` makes its directories one component at a time through `make_dir`, which is a workaround for that tool, not a better way to
    // make a directory. This case is the guard: a new `mkdir -p` in one of these scripts is refused here rather than found by a clinic.
    //
    // The list is the scripts that run where that shell is, and nothing else: the seven the backup bundle and the recovery service invoke, plus the two
    // the Windows installer runs on the clinic's own machine (`deploy/local/start.sh`, `deploy/local/trust-root.sh`). Deliberately outside it, because
    // their paths are Linux paths inside a container or inside the Docker drill: `deploy/backup/rehearse-local.sh`, the grafana entrypoint,
    // `deploy/scripts/deploy.sh`, `rollback.sh`, the web entrypoint, and the test fixtures. If one of those ever runs on a clinic machine, it belongs in
    // this list first.
    // `deploy/local/start.sh` is here because the Windows installer runs it on the clinic's own machine (`install-clinic.ps1` step 5) - the one shipped
    // script that is not part of the backup bundle and still runs where the shell is Git for Windows'.
    const repo = path.resolve(__dirname, '../../..');
    const shipped = [
      'deploy/backup/backup.sh',
      'deploy/backup/restore.sh',
      'deploy/backup/restore-documents.sh',
      'deploy/backup/check-key.sh',
      'deploy/backup/target-guard.sh',
      'deploy/backup/rehearsal-record.sh',
      'deploy/backup/einvoice-submission-basis.sh',
      'deploy/local/start.sh',
      'deploy/local/trust-root.sh',
    ];
    const offenders = shipped.filter((file) => /^\s*mkdir\s+-p\b/m.test(code(fs.readFileSync(path.join(repo, file), 'utf8'))));
    expect(offenders).toEqual([]);
  });

  it('never hand psql a connection string first, or one libpq refuses - including in the proof, which is code that ships', () => {
    // The third place the same two rules were broken, and the first the shell and the TypeScript could not see: `prove-recovery.ps1` asked the database
    // about leftover scratch databases with `@($ownerUrl, '-X', '-tAc', <sql>)` - the URL first, so a Windows psql drops the flags and the query and
    // reads its SQL from a closed stdin, and the raw `DATABASE_MIGRATION_URL`, which carries `?schema=public` and is refused before connecting. Each
    // was found by a run rather than by a check, so the check is here now: every `Invoke-Native` array that carries a connection string carries it
    // last, and the proof has the one door that strips it. What the array actually is, and what the stripped URL is, is asserted by running the proof's
    // own functions in `deploy/windows/recovery/test-cli-order.ps1` on the Windows job - this is the text-level half that catches a new call site.
    const proof = fs.readFileSync(path.resolve(__dirname, '../../../deploy/windows/recovery/prove-recovery.ps1'), 'utf8');
    const arrays: string[][] = [];
    const marker = '-ArgList @(';
    for (let at = proof.indexOf(marker); at > -1; at = proof.indexOf(marker, at + marker.length)) {
      const start = at + marker.length;
      let depth = 1;
      let quote = '';
      let i = start;
      for (; i < proof.length && depth > 0; i++) {
        const c = proof[i];
        if (quote) {
          if (c === quote) quote = '';
          continue;
        }
        if (c === "'" || c === '"') quote = c;
        else if (c === '(') depth++;
        else if (c === ')') depth--;
      }
      const body = proof.slice(start, i - 1);
      const parts: string[] = [];
      let nested = 0;
      let inner = '';
      let element = '';
      for (const c of body) {
        if (inner) {
          element += c;
          if (c === inner) inner = '';
          continue;
        }
        if (c === "'" || c === '"') {
          inner = c;
          element += c;
          continue;
        }
        if (c === '(') nested++;
        if (c === ')') nested--;
        if (c === ',' && nested === 0) {
          parts.push(element.trim());
          element = '';
          continue;
        }
        element += c;
      }
      if (element.trim() !== '') parts.push(element.trim());
      arrays.push(parts);
    }
    // The proof does build arrays: if this ever finds none, the scan has stopped reading the file rather than found nothing wrong.
    expect(arrays.length).toBeGreaterThan(2);
    const isUrl = (element: string): boolean => /^\$[A-Za-z_]*[Uu]rl$/.test(element) || /^['"]postgres/.test(element);
    for (const args of arrays) {
      const urlAt = args.findIndex(isUrl);
      if (urlAt < 0) continue;
      expect({ args: args.join(' '), urlIsLast: urlAt === args.length - 1 }).toEqual({ args: args.join(' '), urlIsLast: true });
    }
    // And the URL that reaches psql is the stripped one: one door, the PowerShell twin of `libpqUrl`, with the same list.
    expect(proof).toContain('function Get-LibpqUrl {');
    for (const parameter of ['schema', 'connection_limit', 'pool_timeout', 'pgbouncer', 'statement_cache_size', 'socket_timeout']) {
      expect({ parameter, listed: proof.includes(`'${parameter}'`) }).toEqual({ parameter, listed: true });
    }
    expect(proof).toContain('$dbs = Get-RehearsalDatabases -PsqlExe $psqlExe -OwnerUrl $ownerUrl');
    expect(code(proof)).not.toContain("Invoke-Native -Exe $psqlExe -ArgList @($ownerUrl");
  });

  it('has the clinic save a document through its own API, rather than read the folder\'s entries and call that proof', () => {
    // 079, the upload blocker of 2026-12-23. The clinic's report was a folder whose ACL named `clinic-api` and an API that answered EPERM on its first
    // photo, and stage 7's last row was on the wrong side of that: it read `Get-Acl` on the restored `Uploads` and passed on exactly that folder, because
    // an entry that names an account does not say a request from that account can create a directory three levels below it. The row is the clinic's own
    // path now - a signed-in owner, an upload, the file on disk, the same bytes back - and this case is what stops the reading from coming back in its
    // place, which is the shape the whole track kept producing: a function nobody invokes, a grant described and never applied, a row that describes
    // the machine instead of asking it.
    const proof = fs.readFileSync(path.resolve(__dirname, '../../../deploy/windows/recovery/prove-recovery.ps1'), 'utf8');
    const executed = code(proof);
    for (const call of ["Path 'auth/login'", "Path 'documents/upload'", "'/download'", 'Test-SameBytes']) {
      expect({ call, present: executed.includes(call) }).toEqual({ call, present: true });
    }
    expect(executed).not.toContain("Get-Acl -LiteralPath (Join-Path $DataRoot 'Uploads')");
    // And the row is made able to fail: the write is denied to the account the grant names, the refusal is the clinic's own answer, the deny is
    // removed, and the same upload has to succeed again. A row that has only ever seen a writable folder cannot tell the clinic's report (an ACL that
    // said yes, an application that said no) from a folder that works, and a row that proves it can fail without proving it can pass again leaves a
    // clinic unable to save a document.
    for (const marker of ["'/deny'", "'/remove:d'", "'/T'", 'save a document again once the write is given back', 'no deny to be left anywhere under', 'hold its grant by inheritance']) {
      expect({ marker, present: executed.includes(marker) }).toEqual({ marker, present: true });
    }
    // #1129: the first answer to the first upload is the answer. This row used to wait up to a minute for `recovery_mode` to clear, and that wait hid a clinic
    // that said it was ready, or that its restore was complete, and refused the save.
    for (const wait of ["-ne 'recovery_mode'", 'still read-only in this process', '$uploadDeadline']) {
      expect({ wait, present: executed.includes(wait) }).toEqual({ wait, present: false });
    }
    // The deny is removed before the last upload, and the clean-up fails on one left behind rather than removing it quietly.
    expect(executed.indexOf("'/remove:d'")).toBeLessThan(executed.indexOf('save a document again once the write is given back'));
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
