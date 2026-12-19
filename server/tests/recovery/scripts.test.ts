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

  it('says what it is doing between the target guard and the dump, so a stall names its own statement', () => {
    // The run that hung printed the target guard's line and then nothing for forty-five minutes; `backup: starting` comes after the bypass check, so its
    // absence was the only evidence of where the run stopped. Each phase prints now.
    const script = code(read('backup.sh'));
    const order = [
      'sh "$TARGET_GUARD"',
      'echo "backup: target ok; checking the role may read every table"',
      'BYPASS_OK="$(psql',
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
