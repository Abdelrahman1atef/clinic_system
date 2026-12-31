import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, type SeededContext, inOrg } from '../setup/auth';
import * as realService from '../../src/modules/patient-import/patient-import.service';
import * as queue from '../../src/modules/patient-import/patient-import.queue';
import * as repo from '../../src/modules/patient-import/patient-import.repository';
import { closePatientImportJobs, processApply } from '../../src/modules/patient-import/patient-import.queue';
import { closeAudit } from '../../src/modules/audit/audit.queue';
import { startAudit } from '../setup/audit';
import { runAsOrganization } from '../../src/shared/request-context';
import { APPLY_IDLE_MINUTES, FAILURE_NO_JOB, FAILURE_QUEUE_UNAVAILABLE } from '../../src/modules/patient-import/patient-import.constants';

const HEADER = ['First Name', 'Last Name', 'Phone', 'Date of Birth', 'Gender', 'National ID', 'Previous File Number'];

/**
 * 026 US5: a run that nothing is going to finish must end `failed`, with a reason, instead of saying "importing" for
 * ever - and a run that a worker is merely busy with must be left alone, because age alone cannot tell the two apart.
 * A clinic hit the first: every file it ever imported sat at "importing" with zero created and no explanation.
 */
describe('patient-import runs that nothing will finish (026 US5)', () => {
  let ctx: SeededContext;
  const service = inOrg(() => ctx.organizationId, realService);
  const actor = () => ({ id: ctx.userId, organization_id: ctx.organizationId });

  beforeAll(async () => {
    await resetDb();
    ctx = await seedOrgBranchAdmin();
    await startAudit();
  });
  afterEach(() => jest.restoreAllMocks());
  afterAll(async () => {
    await closePatientImportJobs();
    await closeAudit();
    await disconnectDb();
  });

  const preview = async () => {
    const rows = [['Stall', 'One', '+966500000601', '', '', '', '']];
    const created = await service.previewImport({ branch_id: ctx.branchId, file_name: 'stalled.csv', header: HEADER, rows }, actor());
    return created.id;
  };

  /** Puts the row's last progress back in time - what a worker that died mid-run leaves behind. */
  const ageTheRun = (id: string, minutes: number) =>
    runAsOrganization(ctx.organizationId, () =>
      prisma.$executeRaw`UPDATE patient_imports SET updated_at = now() - ${minutes} * interval '1 minute' WHERE id = ${id}::uuid`);

  it('ends a run as failed when the queue holds no job for it, and says which fact it used', async () => {
    jest.spyOn(queue, 'enqueueApply').mockResolvedValue(undefined);
    const id = await preview();
    await service.apply(id, ctx.organizationId, actor(), []);
    await ageTheRun(id, APPLY_IDLE_MINUTES + 5);
    // The queue's own answer: nothing is queued for this import any more.
    jest.spyOn(queue, 'orphanReasonOf').mockResolvedValue(FAILURE_NO_JOB);

    const listed = (await service.list(ctx.organizationId)).items.find((item) => item.id === id);
    expect(listed?.status).toBe('failed');
    expect(listed?.failure_reason).toBe(FAILURE_NO_JOB);
    expect(listed?.created_count).toBe(0);
  });

  it('leaves a run alone while its job is queued and its owner is alive', async () => {
    jest.spyOn(queue, 'enqueueApply').mockResolvedValue(undefined);
    const id = await preview();
    await service.apply(id, ctx.organizationId, actor(), []);
    await ageTheRun(id, APPLY_IDLE_MINUTES + 5);
    // A busy worker looks exactly like this: the job is still queued, and the claim is renewed.
    jest.spyOn(queue, 'orphanReasonOf').mockResolvedValue(null);

    const listed = (await service.list(ctx.organizationId)).items.find((item) => item.id === id);
    expect(listed?.status).toBe('applying');
    expect(listed?.failure_reason).toBeNull();
  });

  it('says nothing at all about a run that is inside the idle window', async () => {
    jest.spyOn(queue, 'enqueueApply').mockResolvedValue(undefined);
    const id = await preview();
    await service.apply(id, ctx.organizationId, actor(), []);

    // The window is the first thing `orphanReasonOf` checks, so a row that has just written progress is answered
    // without asking the queue anything - which is why this test needs no mock and no database of its own.
    await expect(queue.orphanReasonOf(id, new Date())).resolves.toBeNull();
  });

  it('ends the run as failed when the queue refuses the job, and still tells the caller', async () => {
    jest.spyOn(queue, 'enqueueApply').mockRejectedValue(new Error('queue unavailable'));
    const id = await preview();

    await expect(service.apply(id, ctx.organizationId, actor(), [])).rejects.toThrow('queue unavailable');

    const row = await service.get(id, ctx.organizationId);
    expect(row.status).toBe('failed');
    expect(row.failure_reason).toBe(FAILURE_QUEUE_UNAVAILABLE);
  });

  it('lets the job re-open a run that was ended while it waited, and finishes it', async () => {
    // The job running is the proof that something is running the queue, which is what the sweep concluded was not
    // happening. An import must never be dropped because that verdict was early.
    jest.spyOn(queue, 'enqueueApply').mockResolvedValue(undefined);
    const id = await preview();
    await service.apply(id, ctx.organizationId, actor(), []);
    await runAsOrganization(ctx.organizationId, () => repo.markFailed(id, FAILURE_NO_JOB));

    await processApply(id);

    const row = await service.get(id, ctx.organizationId);
    expect(row.status).toBe('applied');
    expect(row.failure_reason).toBeNull();
    expect(row.created_count).toBe(1);
  });
});
