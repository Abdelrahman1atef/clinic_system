import { spawnSync } from 'child_process';
import path from 'path';

/** Finish plan D2 (audit SEC-09, C3-14, C3-15): other .env variants and local archives are ignored; the tracked examples are not. */
const repo = path.resolve(__dirname, '../../..');
const ignored = (file: string): boolean => spawnSync('git', ['check-ignore', '-q', '--no-index', file], { cwd: repo }).status === 0;

describe('.gitignore', () => {
  it.each(['server/.env.e2e', 'server/.env.prod', '.env.backup', 'deploy/.env', 'client/.env.production', 'clinic_system.rar', 'backup.zip', 'db.dump', 'x.tar.gz'])('ignores %s', (file) => {
    expect(ignored(file)).toBe(true);
  });

  it.each(['server/.env.example', 'client/.env.example', 'server/.env.test', 'deploy/env.production.example', 'server/prisma/migrations/20261102200000_audit_logs_no_truncate/migration.sql'])('does not ignore %s', (file) => {
    expect(ignored(file)).toBe(false);
  });
});
