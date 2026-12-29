import { execFileSync } from 'child_process';
import path from 'path';

import { TEST_DATABASE_URL } from '../setup/env';

/**
 * T132 (079 WP-04): the two models and the two tables say the same thing.
 *
 * A Prisma model that does not match its migration is worse than no model, because the drift check then passes on the model while the database says
 * something else. This case asks Prisma itself: `migrate diff` compares the migrated database against the data model, and exits non-zero with the
 * statements it would run if they disagree. An empty answer is the only passing one.
 *
 * The partial unique index on `installation_certificates` (`WHERE is_current`) cannot be expressed in the schema and is not managed by Prisma, so
 * it is invisible to this comparison by design - which is why the database case in `installation-transfer-constraints.test.ts` is what proves the
 * engine refuses a second current row. This case covers everything Prisma does manage: columns, types, defaults, nullability, the ordinary indexes.
 */
describe('the transfer models and the transfer tables agree', () => {
  it('has nothing for prisma migrate diff to do', () => {
    const server = path.resolve(__dirname, '../..');
    let output = '';
    let status = 0;
    try {
      output = execFileSync(
        process.platform === 'win32' ? 'npx.cmd' : 'npx',
        [
          '--no-install',
          'prisma',
          'migrate',
          'diff',
          '--from-url',
          TEST_DATABASE_URL,
          '--to-schema-datamodel',
          'prisma/schema.prisma',
          '--exit-code',
        ],
        { cwd: server, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 120_000 }
      );
    } catch (error) {
      const failure = error as { status?: number; stdout?: string; stderr?: string };
      status = failure.status ?? 1;
      output = `${failure.stdout ?? ''}${failure.stderr ?? ''}`;
    }

    // 0 means the database and the model are the same. Anything else is the drift, printed, so the failure names the statements rather than a code.
    expect(status).toBe(0);
    expect(output.trim()).toBe('');
  }, 180_000);
});
