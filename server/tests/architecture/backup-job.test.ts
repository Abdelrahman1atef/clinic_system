import { spawnSync } from 'child_process';
import fs from 'fs';
import path from 'path';

/** D3 P7: the backup is a job - `backup.sh --daily` instead of a clock test, one image for crond or a one-off run, a non-root user. */
const root = path.resolve(__dirname, '../../..');
const read = (file: string) => fs.readFileSync(path.join(root, file), 'utf8');
const lines = (text: string) => text.split(/\r?\n/).filter((l) => l.trim() && !l.trim().startsWith('#'));

describe('backup as a job (P7)', () => {
  const script = read('deploy/backup/backup.sh');

  it('takes the daily copy by --daily, with no test of the UTC hour', () => {
    expect(script).toContain('--daily) DAILY=true ;;');
    expect(script).not.toContain('HOUR=');
    expect(script).not.toContain('"$HOUR"');
    expect(script).toContain('if [ "$DAILY" = "true" ] || ! rclone lsf "$BACKUP_REMOTE/daily/"');
  });

  it('refuses an unknown argument before it reads any setting', () => {
    const result = spawnSync('sh', [path.join(root, 'deploy/backup/backup.sh'), '--nope'], { encoding: 'utf8', env: { PATH: process.env.PATH ?? '' } });
    expect(result.status).toBe(2);
    expect(result.stderr).toContain('usage: backup.sh [--daily]');
  });

  it('the crontab runs hourly except 02:00, and at 02:00 with --daily, both logging to the container', () => {
    const entries = lines(read('deploy/backup/crontab'));
    expect(entries).toEqual([
      '0 0-1,3-23 * * * /backup.sh >>/proc/1/fd/1 2>>/proc/1/fd/2',
      '0 2 * * * /backup.sh --daily >>/proc/1/fd/1 2>>/proc/1/fd/2',
    ]);
  });

  it('the image runs as the non-root node user, with crond reading that user’s crontab', () => {
    const dockerfile = lines(read('deploy/backup/Dockerfile')).join('\n');
    expect(dockerfile).toContain('COPY deploy/backup/crontab /etc/crontabs/node');
    expect(dockerfile).not.toContain('/etc/crontabs/root');
    expect(dockerfile).toMatch(/^USER node$/m);
    expect(dockerfile).toContain('CMD ["crond", "-f", "-l", "2", "-c", "/etc/crontabs"]');
    // USER comes after every COPY / RUN that needs root, and before the command.
    expect(dockerfile.indexOf('USER node')).toBeGreaterThan(dockerfile.lastIndexOf('RUN '));
  });
});
