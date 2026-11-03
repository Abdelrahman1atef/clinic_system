import { PrismaClient } from '@prisma/client';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, type SeededContext } from '../setup/auth';

/**
 * F1 (audit C1-05, proposal 3): with no organisation in the transaction every WRITE fails closed, on the tables the audit names - not only
 * the rooms and patients `contract.test.ts` tries. As `clinic_app`, an unfiltered client: a create that carries the right organization_id is
 * still refused (the policy's WITH CHECK needs the setting), an update or delete touches nothing, and a raw statement touches nothing - and
 * the very same create succeeds once the setting is made, so the refusal is the missing setting, not a bad row.
 */
const app = new PrismaClient({ datasources: { db: { url: process.env.DATABASE_URL } } });

const as = <T>(organizationId: string | null, fn: (tx: PrismaClient) => Promise<T>): Promise<T> =>
  app.$transaction(async (tx) => {
    if (organizationId) await tx.$executeRaw`SELECT set_config('app.organization_id', ${organizationId}, true)`;
    return fn(tx as unknown as PrismaClient);
  });
const REFUSED = /row-level security|violates|permission denied/i;

let ctx: SeededContext;
let patientId: string;

beforeAll(async () => {
  await resetDb();
  ctx = await seedOrgBranchAdmin();
  patientId = (await prisma.patient.create({ data: { branch_id: ctx.branchId, patient_number: 'PF-1', first_name: 'Fail', last_name: 'Closed', phone: '+966500000011' } })).id;
});
afterAll(async () => {
  await app.$disconnect();
  await disconnectDb();
});

describe('writes with no organisation set fail closed (audit C1-05)', () => {
  const creates: [string, (tx: PrismaClient, name: string) => Promise<unknown>, (name: string) => Promise<number>][] = [
    [
      'messages',
      (tx, name) =>
        tx.message.create({ data: { organization_id: ctx.organizationId, branch_id: ctx.branchId, patient_id: patientId, template_type: 'general', channel: 'sms', recipient: '+966500000011', body: name, language: 'en' } }),
      (name) => prisma.message.count({ where: { body: name } }),
    ],
    [
      'derm_lesions',
      (tx, name) =>
        tx.dermLesion.create({
          data: { organization_id: ctx.organizationId, patient_id: patientId, number: Math.floor(Math.random() * 1_000_000), body_site: 'face', view: 'front', pos_x: 0.5, pos_y: 0.5, lesion_type: 'macule', note: name, created_by: ctx.userId },
        }),
      (name) => prisma.dermLesion.count({ where: { note: name } }),
    ],
    [
      'text_suggestions',
      (tx, name) => tx.textSuggestion.create({ data: { organization_id: ctx.organizationId, context: 'clinical_notes', language: 'en', title: name, body: name } }),
      (name) => prisma.textSuggestion.count({ where: { title: name } }),
    ],
    [
      'rooms',
      (tx, name) => tx.room.create({ data: { organization_id: ctx.organizationId, branch_id: ctx.branchId, name } }),
      (name) => prisma.room.count({ where: { name } }),
    ],
  ];

  it.each(creates)('%s: a create is refused without the setting, and succeeds with it', async (_table, create, count) => {
    const refusedName = `closed-${Math.random().toString(36).slice(2, 8)}`;
    await expect(as(null, (tx) => create(tx, refusedName))).rejects.toThrow(REFUSED);
    expect(await count(refusedName)).toBe(0);
    const okName = `open-${Math.random().toString(36).slice(2, 8)}`;
    await expect(as(ctx.organizationId, (tx) => create(tx, okName))).resolves.toBeTruthy();
    expect(await count(okName)).toBe(1);
  });

  it('updateMany and deleteMany affect nothing, on the tables above and the patients', async () => {
    expect((await as(null, (tx) => tx.message.updateMany({ data: { body: 'changed' } }))).count).toBe(0);
    expect((await as(null, (tx) => tx.dermLesion.updateMany({ data: { note: 'changed' } }))).count).toBe(0);
    expect((await as(null, (tx) => tx.textSuggestion.updateMany({ data: { title: 'changed' } }))).count).toBe(0);
    expect((await as(null, (tx) => tx.textSuggestion.deleteMany())).count).toBe(0);
    expect((await as(null, (tx) => tx.dermLesion.deleteMany())).count).toBe(0);
    expect(await prisma.textSuggestion.count({ where: { title: 'changed' } })).toBe(0);
    expect(await prisma.textSuggestion.count()).toBeGreaterThan(0);
  });

  it('raw UPDATE and DELETE statements touch no row', async () => {
    expect(await as(null, (tx) => tx.$executeRaw`UPDATE patients SET first_name = 'Raw'`)).toBe(0);
    expect(await as(null, (tx) => tx.$executeRaw`DELETE FROM patients`)).toBe(0);
    expect(await as(null, (tx) => tx.$executeRaw`UPDATE messages SET body = 'Raw'`)).toBe(0);
    expect((await prisma.patient.findUniqueOrThrow({ where: { id: patientId } })).first_name).toBe('Fail');
  });
});
