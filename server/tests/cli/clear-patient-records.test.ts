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

jest.mock('../../src/config/db-bypass', () => ({
  __esModule: true,
  bypassDb: { $queryRawUnsafe: (...args: unknown[]) => countHeld(...args) },
  default: { $queryRawUnsafe: (...args: unknown[]) => countHeld(...args) },
}));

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
    await expect(loadTool()).rejects.toThrow(/refused:.*einvoice_documents/);
    expect(deleteMany).not.toHaveBeenCalled();
  });

  it('refuses a clinic that holds a permanent record, by name, before any delete', async () => {
    jest.doMock('../../scripts/clear-scope', () => jest.requireActual('../../scripts/clear-scope'));
    // The data check: this clinic holds one signed e-invoice document. Delete the `permanentRecordsHeld` / `permanentRecordsRefusal` block from the tool and
    // the run proceeds to the deletes, which is the failure this test exists to catch.
    countHeld.mockResolvedValue([{ count: 1n }]);
    await loadTool();
    await new Promise((resolve) => setTimeout(resolve, 100));
    // The tool's own catch prints the refusal as the second argument; asserting on it is what proves the data check ran.
    expect(console.error).toHaveBeenCalledWith('Cleanup refused or failed:', expect.stringContaining('holds permanent records'));
    expect(console.error).toHaveBeenCalledWith('Cleanup refused or failed:', expect.stringContaining('einvoice_documents (1)'));
    expect(deleteMany).not.toHaveBeenCalled();
  });

  it('clears a clinic that holds none, and the order it uses deletes the dependants first (#244)', async () => {
    jest.doMock('../../scripts/clear-scope', () => jest.requireActual('../../scripts/clear-scope'));
    countHeld.mockResolvedValue([{ count: 0n }]);
    await loadTool();
    await new Promise((resolve) => setTimeout(resolve, 100));

    // No refusal, and the deletes happened - which is the property #244 restored: on master the tool refused before its transaction because records that stay
    // pointed at records being cleared.
    expect(console.error).not.toHaveBeenCalledWith('Cleanup refused or failed:', expect.stringContaining('points to one being cleared'));
    expect(deleteMany).toHaveBeenCalled();
    // The tool calls Prisma delegates, not model names: `patientAdvanceApplication`, not `PatientAdvanceApplication`.
    const deleted = deleteMany.mock.calls.map((call) => { const model = call[0] as string; return model[0].toUpperCase() + model.slice(1); });
    // The dependants go before what they point at, taken from the same list the tool walks.
    const position = (model: string) => deleted.indexOf(model);
    for (const [dependant, target] of [
      ['PatientAdvanceApplication', 'Invoice'],
      ['InsurerAdjudication', 'Invoice'],
      ['TreatmentPlanAllocation', 'TreatmentPlan'],
      ['TreatmentPlanAllocation', 'PlanAgreement'],
      ['TreatmentPlanAllocationLine', 'TreatmentPlanAllocation'],
    ]) {
      expect(position(dependant)).toBeGreaterThanOrEqual(0);
      expect(position(target)).toBeGreaterThanOrEqual(0);
      expect(position(dependant)).toBeLessThan(position(target));
    }
  });
});
