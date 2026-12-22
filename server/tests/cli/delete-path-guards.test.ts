/**
 * 079 #245: the delete-path guards are asserted by running them, not by grepping the file that contains them.
 *
 * The cases this replaces read `server/src/cli/orphan-files.ts` and `server/src/cli/demo-clinic.ts` as text and checked that a guard's
 * source appeared before the first delete. A `//` defeats that: commenting the guard out, or putting it behind `if (false)`, left every
 * case green while the tool would delete files on a production deployment. A guard that is present but not executed is exactly the state a
 * hurried edit produces, and this file is the one a reviewer trusts when they approve a tool that deletes.
 *
 * So each guard is called here with its collaborators replaced and the guard itself real: the module under test is the real one, the
 * decision is the real one, and only the I/O (the storage driver, the database) is a stand-in. Remove the guard call and the case that
 * covers it goes red; the positive control beside each one proves the same case is not simply asserting "it always refuses".
 */
export {};

const removeFile = jest.fn();
const listFiles = jest.fn();
const countFinancialRequests = jest.fn();
const countAssignmentHistory = jest.fn();
const deleteMany = jest.fn();

jest.mock('../../src/config/env', () => ({
  env: { APP_ENV: 'development', STORAGE_DRIVER: 'local', WHATSAPP_PROVIDER: 'log', SMS_PROVIDER: 'log', EMAIL_PROVIDER: 'log' },
}));

jest.mock('../../src/config/logger', () => ({
  logger: { error: jest.fn(), warn: jest.fn(), info: jest.fn(), debug: jest.fn(), clear: jest.fn(), add: jest.fn() },
}));

jest.mock('../../src/config/redis', () => ({ __esModule: true,
    // #370: the real module's other exports, so a caller that starts importing one is not undefined here.
    redisConfigured: () => true,
    RedisNotInProfileError: class extends Error {},
    default: { disconnect: jest.fn(), on: jest.fn(), quit: jest.fn() } }));

jest.mock('../../src/shared/storage', () => ({
  storage: () => ({ list: (...args: unknown[]) => listFiles(...args), remove: (...args: unknown[]) => removeFile(...args) }),
  LocalFileStorage: class {},
}));

// Every model the sweep reads its referenced keys from answers with none, so every file it lists is an orphan.
jest.mock('../../src/config/db-bypass', () => {
  const model = { findMany: jest.fn().mockResolvedValue([]) };
  const db = new Proxy({} as Record<string, unknown>, {
    get: (_target, key: string) => (key === '$disconnect' ? jest.fn() : model),
  });
  return { __esModule: true, bypassDb: db, default: db };
});

jest.mock('../../src/config/db', () => ({
  __esModule: true,
  default: {
    careFinancialRequest: { count: (...args: unknown[]) => countFinancialRequests(...args) },
    careEpisodeAssignmentHistory: { count: (...args: unknown[]) => countAssignmentHistory(...args) },
    $transaction: async (work: (tx: unknown) => Promise<unknown>) =>
      work(new Proxy({} as Record<string, unknown>, { get: () => ({ deleteMany: (...args: unknown[]) => deleteMany(...args) }) })),
    $disconnect: jest.fn(),
  },
}));

jest.mock('../../src/modules/audit/audit.queue', () => ({ closeAudit: jest.fn(), startAudit: jest.fn() }));
jest.mock('../../src/hooks', () => ({}));

import { main as orphanFiles } from '../../src/cli/orphan-files';
import { resetDemoContent } from '../../src/cli/demo-clinic';

// The mocked module itself, so a case can move the process between a production and a development deployment.
const configEnv = () => (require('../../src/config/env') as { env: { APP_ENV: string } }).env;

const ORPHAN = { key: 'org/p/2026/lost.pdf', size: 20, modified: new Date('2026-10-01T00:00:00Z') };

/** `process.exit` is a refusal, not a return: the guard calls it and the tool must not carry on afterwards. */
const exit = () =>
  jest.spyOn(process, 'exit').mockImplementation(((code?: number) => {
    throw new Error(`process.exit(${code})`);
  }) as never);

beforeEach(() => {
  removeFile.mockReset().mockResolvedValue(undefined);
  deleteMany.mockReset().mockResolvedValue({ count: 0 });
  countFinancialRequests.mockReset().mockResolvedValue(0);
  countAssignmentHistory.mockReset().mockResolvedValue(0);
  listFiles.mockReset().mockImplementation(async function* () {
    yield ORPHAN;
  });
  configEnv().APP_ENV = 'development';
  process.argv = ['node', 'orphan-files', '--delete'];
});

afterEach(() => {
  jest.restoreAllMocks();
});

describe('orphan-files --delete (#245, #218)', () => {
  it('refuses a production deployment and removes nothing, because the guard runs before the first removal', async () => {
    configEnv().APP_ENV = 'production';
    exit();

    await expect(orphanFiles()).rejects.toThrow(/process\.exit\(1\)/);
    // The property, not the exit: a guard placed after the loop would still exit 1, and the file would be gone.
    expect(removeFile).not.toHaveBeenCalled();
  });

  it('removes the same orphan outside production, so the case above is a gate and not a refusal that always fires', async () => {
    exit();

    await orphanFiles();

    expect(removeFile).toHaveBeenCalledWith(ORPHAN.key);
  });
});

describe('the demo clinic reset refuses a demo that carries immutable history (#245, #108)', () => {
  const CLINIC = '11111111-1111-4111-8111-111111111111';
  const BRANCH = '22222222-2222-4222-8222-222222222222';

  it('refuses on financial approval history, before the first delete', async () => {
    countFinancialRequests.mockResolvedValue(1);

    await expect(resetDemoContent(CLINIC, BRANCH)).rejects.toThrow(/immutable financial approval history/);
    expect(deleteMany).not.toHaveBeenCalled();
    // The count is the demo's own rows, not the table's: a clinic holding another clinic's history is not refused for it.
    expect(countFinancialRequests).toHaveBeenCalledWith({ where: { organization_id: CLINIC } });
  });

  it('refuses on visit responsibility history, before the first delete', async () => {
    countAssignmentHistory.mockResolvedValue(2);

    await expect(resetDemoContent(CLINIC, BRANCH)).rejects.toThrow(/immutable visit responsibility history/);
    expect(deleteMany).not.toHaveBeenCalled();
  });

  it('resets a demo that carries neither, so both refusals above are gates', async () => {
    await resetDemoContent(CLINIC, BRANCH);

    expect(deleteMany).toHaveBeenCalled();
  });
});
