import fs from 'fs';
import path from 'path';

/**
 * Audit 2026-10-25 SEC-08: the running API (and the worker of compose.split.yaml) must not hold the owner connection or the role passwords -
 * only the one-shot `migrate` service needs them. `environment` wins over `env_file`, so the service empties the three names, and
 * config/env.ts reads an empty value as unset. The test fails when a service that runs the server drops the override, or when `migrate`
 * loses the file that carries the values.
 */
const deploy = (file: string) => fs.readFileSync(path.resolve(__dirname, '../../../deploy', file), 'utf8').split(/\r?\n/);
const MIGRATE_ONLY = ['DATABASE_MIGRATION_URL', 'DB_APP_PASSWORD', 'DB_BYPASS_PASSWORD'];

/** The lines of one top-level service (two-space indent under `services:`), comments removed. */
const service = (lines: string[], name: string): string => {
  const start = lines.findIndex((line) => line === `  ${name}:`);
  if (start < 0) throw new Error(`service ${name} not found`);
  const body: string[] = [];
  for (const line of lines.slice(start + 1)) {
    if (/^ {0,2}\S/.test(line) && !line.startsWith('   ')) break; // the next service or top-level key
    body.push(line);
  }
  return body.filter((line) => !line.trim().startsWith('#')).join('\n');
};

describe('the API holds no migration secret (audit SEC-08)', () => {
  it.each([
    ['compose.yaml', 'api'],
    ['compose.split.yaml', 'worker'],
  ])('%s: service %s empties the migrate-only variables', (file, name) => {
    const block = service(deploy(file), name);
    for (const key of MIGRATE_ONLY) expect(block).toMatch(new RegExp(`\\n\\s+${key}: ''`));
  });

  it('migrate still reads the whole file, and nothing else empties its variables', () => {
    const block = service(deploy('compose.yaml'), 'migrate');
    expect(block).toMatch(/env_file: \.env\b/);
    for (const key of MIGRATE_ONLY) expect(block).not.toContain(key);
  });
});
