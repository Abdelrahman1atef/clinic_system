/**
 * 079 #218, decided by the owner on 2026-12-18: the permanent-table refusal lives in the operator tools, and it has to be provable that the tool calls it.
 *
 * These cases import the tool with its collaborators replaced, so the guard runs for real - no source-text assertion, no spawned process. Removing either call
 * from the tool turns one of them red: the module-level guard on the cleanup's list, and the data check that refuses a clinic holding a permanent record.
 */
export {};

const findMany = jest.fn();
const deleteMany = jest.fn();
const countHeld = jest.fn();

jest.mock('../../src/shared/deployment', () => ({
  assertNotProduction: jest.fn(),
  assertCleanupDatabase: jest.fn(),
}));

jest.mock('../../src/config/env', () => ({ env: { STORAGE_DRIVER: 'local' } }));

jest.mock('../../src/shared/storage', () => ({
  storage: () => ({ remove: jest.fn().mockResolvedValue(undefined) }),
  keyBelongsTo: () => true,
}));

jest.mock('../../src/shared/request-context', () => ({
  runAsOrganization: (_id: string, work: () => Promise<unknown>) => work(),
}));

jest.mock('../../src/config/db', () => ({
  __esModule: true,
  default: {
    organization: { findMany: (...args: unknown[]) => findMany(...args) },
    invoice: { deleteMany: (...args: unknown[]) => deleteMany(...args) },
    document: { findMany: jest.fn().mockResolvedValue([]) },
    patient: { findMany: jest.fn().mockResolvedValue([]), updateMany: jest.fn() },
    sequenceCounter: { findMany: jest.fn().mockResolvedValue([]) },
    $transaction: async (work: (tx: unknown) => Promise<unknown>) =>
      work(
        new Proxy({} as Record<string, unknown>, {
          get: (_target, model: string) => {
            if (model === 'patient') return { updateMany: jest.fn().mockResolvedValue({ count: 0 }) };
            if (model === 'sequenceCounter') return { findMany: jest.fn().mockResolvedValue([]), deleteMany: jest.fn().mockResolvedValue({ count: 0 }) };
            return { deleteMany: (...args: unknown[]) => deleteMany(model, ...args) };
          },
        }),
      ),
    $disconnect: jest.fn(),
  },
}));

const linkCount = jest.fn();
let unreadable: string | null = null;
const bypass = new Proxy({} as Record<string, unknown>, {
  get: (_target, key: string) => {
    if (key === '$queryRawUnsafe') return (...args: unknown[]) => countHeld(...args);
    if (key === '$disconnect') return jest.fn();
    if (key === unreadable) return undefined;
    return { count: (...args: unknown[]) => linkCount(key, ...args) };
  },
});
jest.mock('../../src/config/db-bypass', () => ({ __esModule: true, bypassDb: bypass, default: bypass }));

const CLINIC = { id: '11111111-1111-4111-8111-111111111111', name: 'Test Clinic', slug: 'org-test' };

const answerPrompts = (answers: string[]) => {
  let index = 0;
  jest.spyOn(process.stdin, 'once').mockImplementation(((_event: string, listener: (chunk: Buffer) => void) => {
    listener(Buffer.from(`${answers[index++] ?? ''}\n`));
    return process.stdin;
  }) as never);
  jest.spyOn(process.stdin, 'resume').mockReturnValue(process.stdin);
  jest.spyOn(process.stdin, 'pause').mockReturnValue(process.stdin);
};

const loadTool = async () => {
  jest.resetModules();
  return import('../../scripts/clear-patient-records');
};

describe('clear-patient-records and the permanent tables (#218)', () => {
  beforeEach(() => {
    jest.spyOn(console, 'log').mockImplementation(() => undefined);
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
    findMany.mockResolvedValue([CLINIC]);
    deleteMany.mockResolvedValue({ count: 1 });
    answerPrompts([CLINIC.id, `CLEAR ${CLINIC.slug}`]);
  });

  afterEach(() => jest.restoreAllMocks());

  it('refuses at load when the cleanup list reaches a permanent table', async () => {
    // The module-level guard is the second net: it fires the day someone adds a permanent table back to the cleanup's list. Widening the list here is the
    // only way to prove the tool still calls it - delete the call and the import resolves instead of refusing.
    jest.doMock('../../scripts/clear-scope', () => {
      const actual = jest.requireActual('../../scripts/clear-scope');
      return { ...actual, clearOrder: () => [...actual.clearOrder(), 'EInvoiceDocument'] };
    });
    countHeld.mockResolvedValue([]);
    linkCount.mockResolvedValue(0);
    await expect(loadTool()).rejects.toThrow(/refused:.*einvoice_documents/);
    expect(deleteMany).not.toHaveBeenCalled();
  });

  it('refuses a clinic that holds a permanent record, by name, before any delete', async () => {
    jest.doMock('../../scripts/clear-scope', () => jest.requireActual('../../scripts/clear-scope'));
    // The data check: this clinic holds one signed e-invoice document. Delete the `permanentRecordsHeld` / `permanentRecordsRefusal` block from the tool and
    // the run proceeds to the deletes, which is the failure this test exists to catch.
    countHeld.mockResolvedValue([{ count: 1n }]);
    linkCount.mockResolvedValue(0);
    await loadTool();
    await new Promise((resolve) => setTimeout(resolve, 100));
    // The tool's own catch prints the refusal as the second argument; asserting on it is what proves the data check ran.
    expect(console.error).toHaveBeenCalledWith('Cleanup refused or failed:', expect.stringContaining('holds permanent records'));
    expect(console.error).toHaveBeenCalledWith('Cleanup refused or failed:', expect.stringContaining('einvoice_documents (1)'));
    expect(deleteMany).not.toHaveBeenCalled();
  });

  // The positive case - a clinic that holds no permanent record is cleared - is #244's, not this PR's: on master the tool refuses before its transaction with
  // "A record that stays points to one being cleared" (`outsideLinks()` reads the schema, not the data), so there is nothing here to prove until that issue
  // lands. Stated rather than skipped silently.

  it('refuses when it cannot read one of the models it must check, rather than clearing anyway', async () => {
    jest.doMock('../../scripts/clear-scope', () => jest.requireActual('../../scripts/clear-scope'));
    countHeld.mockResolvedValue([{ count: 0n }]);
    linkCount.mockResolvedValue(0);
    // The difference between "we could not check, so we refuse" and "we could not check, so we cleared a clinic anyway". Changing that branch to `continue`
    // leaves this case red, which is the only reason it exists.
    unreadable = 'patientAdvanceApplication';
    try {
      await loadTool();
      await new Promise((resolve) => setTimeout(resolve, 100));
    } finally {
      unreadable = null;
    }
    expect(console.error).toHaveBeenCalledWith('Cleanup refused or failed:', expect.stringContaining('not readable here'));
    expect(deleteMany).not.toHaveBeenCalled();
  });

  it('does not refuse a clinic whose staying records point at nothing this run deletes (#244)', async () => {
    jest.doMock('../../scripts/clear-scope', () => jest.requireActual('../../scripts/clear-scope'));
    // The clinic holds a patient and an invoice and nothing else. The schema still says four required links exist - `PatientAdvanceApplication.invoice_id`,
    // `InsurerAdjudication.invoice_id`, `TreatmentPlanAllocation.treatment_plan_id` and `.agreement_id` - and the tool used to refuse on that report alone.
    // The check now asks the database, so a link with no rows is not a link.
    countHeld.mockResolvedValue([{ count: 0n }]);
    linkCount.mockResolvedValue(0);
    await loadTool();
    await new Promise((resolve) => setTimeout(resolve, 100));

    expect(console.error).not.toHaveBeenCalledWith('Cleanup refused or failed:', expect.stringContaining('points to one being cleared'));
    expect(linkCount).toHaveBeenCalled();
    expect(deleteMany).toHaveBeenCalled();
  });
});
