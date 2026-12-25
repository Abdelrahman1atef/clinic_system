import type { Prisma } from '@prisma/client';
import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { bearer } from '../setup/auth';
import { startAudit } from '../setup/audit';
import { msg, msgWith } from '../setup/i18n';
import { parseDate } from '../../src/shared/time';
import { seedCycleContext, today, type CycleContext } from '../cycle/fixtures';

/**
 * Owner decision 2026-12-24 (the dental catalogue's overlaps): a retired service is not billable. The price list keeps it out
 * of the picker, but the picker was the only thing keeping it out of a bill - `addItem` resolved a service by id with no status
 * test at all - so these cases hold the refusal itself. The same decision makes the two sedation levels exclusive: both stay
 * billable, and a visit takes one of them.
 */
describe('billing: a service that is not active cannot be billed', () => {
  let ctx: CycleContext;
  let seq = 0;

  const post = (token: string, url: string, body: Record<string, unknown> = {}) => request(app).post(`/api/v1/${url}`).set(bearer(token)).send(body);
  const put = (token: string, url: string, body: Record<string, unknown> = {}) => request(app).put(`/api/v1/${url}`).set(bearer(token)).send(body);

  const service = (name: string, data: Partial<Prisma.ServiceUncheckedCreateInput> = {}) => prisma.service.create({
    data: { branch_id: ctx.branchId, organization_id: ctx.organizationId, name, duration: 30, default_price: 100, ...data },
  });

  const newPatient = async () => {
    seq += 1;
    return prisma.patient.create({
      data: { branch_id: ctx.branchId, patient_number: `P-GRD-${seq}`, first_name: 'Guard', last_name: `Case${seq}`, phone: `+9665000086${String(seq).padStart(2, '0')}` },
    });
  };

  /** A draft of a new patient with no line yet. */
  const draft = async () => {
    const patient = await newPatient();
    const res = await post(ctx.receptionist.token, 'invoices', { patient_id: patient.id });
    expect(res.status).toBe(201);
    return res.body.data as { id: string; items: { id: string }[] };
  };

  beforeAll(async () => {
    await resetDb();
    await startAudit();
    ctx = await seedCycleContext(app);
  });
  afterAll(disconnectDb);

  it('refuses a line that names an inactive service, and adds an active one as before', async () => {
    const retired = await service('Retired crown', { status: 'inactive' });
    const live = await service('Live crown');
    const inv = await draft();

    const refused = await post(ctx.receptionist.token, `invoices/${inv.id}/items`, { service_id: retired.id, quantity: 1 });
    expect(refused.status).toBe(422);
    expect(refused.body.message).toBe(msg('billing.service_inactive'));
    expect(await prisma.invoiceItem.count({ where: { invoice_id: inv.id } })).toBe(0);

    const added = await post(ctx.receptionist.token, `invoices/${inv.id}/items`, { service_id: live.id, quantity: 1 });
    expect(added.status).toBe(201);
    expect(added.body.data).toMatchObject({ service_id: live.id, description: 'Live crown', unit_price: '100.00' });
  });

  it('refuses an inactive service on a new manual invoice too', async () => {
    const retired = await service('Retired filling', { status: 'inactive' });
    const patient = await newPatient();
    const res = await post(ctx.receptionist.token, 'invoices', { patient_id: patient.id, items: [{ service_id: retired.id, quantity: 1 }] });
    expect(res.status).toBe(422);
    expect(res.body.message).toBe(msg('billing.service_inactive'));
    expect(await prisma.invoice.count({ where: { patient_id: patient.id } })).toBe(0);
  });

  it('leaves a line that already carries its service editable after the service is retired', async () => {
    const live = await service('Later retired');
    const inv = await draft();
    const added = await post(ctx.receptionist.token, `invoices/${inv.id}/items`, { service_id: live.id, quantity: 1 });
    expect(added.status).toBe(201);
    await prisma.service.update({ where: { id: live.id }, data: { status: 'inactive' } });

    const edited = await put(ctx.receptionist.token, `invoice-items/${added.body.data.id}`, { description: 'Crown, upper right', quantity: 2 });
    expect(edited.status).toBe(200);
    expect(edited.body.data).toMatchObject({ description: 'Crown, upper right', quantity: 2 });
  });

  it('bills one service of an exclusive group per visit: the second one is refused, and another visit is free to take it', async () => {
    const iv = await service('IV sedation', { default_price: 2500, exclusive_group: 'sedation' });
    const moderate = await service('Moderate sedation', { default_price: 1500, exclusive_group: 'sedation' });
    const nitrous = await service('Nitrous sedation', { default_price: 800 });

    const inv = await draft();
    expect((await post(ctx.receptionist.token, `invoices/${inv.id}/items`, { service_id: iv.id, quantity: 1 })).status).toBe(201);

    const refused = await post(ctx.receptionist.token, `invoices/${inv.id}/items`, { service_id: moderate.id, quantity: 1 });
    expect(refused.status).toBe(409);
    expect(refused.body.message).toBe(msgWith('billing.service_exclusive', { name: 'IV sedation' }));

    // A service outside the group, and the same group on another visit, are both fine.
    expect((await post(ctx.receptionist.token, `invoices/${inv.id}/items`, { service_id: nitrous.id, quantity: 1 })).status).toBe(201);
    const elsewhere = await draft();
    expect((await post(ctx.receptionist.token, `invoices/${elsewhere.id}/items`, { service_id: moderate.id, quantity: 1 })).status).toBe(201);
  });

  it('refuses both halves of an exclusive group on one new manual invoice', async () => {
    const iv = await service('IV sedation two', { default_price: 2500, exclusive_group: 'sedation' });
    const moderate = await service('Moderate sedation two', { default_price: 1500, exclusive_group: 'sedation' });
    const patient = await newPatient();
    const res = await post(ctx.receptionist.token, 'invoices', {
      patient_id: patient.id, items: [{ service_id: iv.id, quantity: 1 }, { service_id: moderate.id, quantity: 1 }],
    });
    expect(res.status).toBe(409);
    expect(res.body.message).toBe(msgWith('billing.service_exclusive', { name: 'IV sedation two' }));
  });

  /**
   * #708: the guard has to hold when the two lines arrive at the same moment, not only in the common case. What the two writers
   * can be is fixed by the schema: `invoices_encounter_draft_key` (partial unique index on `encounter_id` where the status is
   * draft) allows one draft per visit, and only a draft takes a line, so the two concurrent adds are two adds to *one* draft.
   * `onDraft` holds that row with `FOR UPDATE` before the group is read, so the second add waits, reads what the first
   * committed, and is refused. Two live invoices of one visit cannot both be written - the second is either issued (refused by
   * `onDraft` before the group is read) or does not exist (refused by the index).
   */
  it('holds when two adds of one group reach the same draft at the same moment: exactly one line survives', async () => {
    const iv = await service('IV sedation race', { default_price: 2500, exclusive_group: 'sedation' });
    const moderate = await service('Moderate sedation race', { default_price: 1500, exclusive_group: 'sedation' });

    // One round would pass by luck on a machine that happened to serialise the two requests; five rounds do not.
    for (let round = 1; round <= 5; round += 1) {
      const patient = await newPatient();
      const visit = await prisma.encounter.create({
        data: {
          branch_id: ctx.branchId, organization_id: ctx.organizationId, patient_id: patient.id, provider_id: ctx.doctor.id,
          encounter_number: `ENC-RACE-${round}-${seq}`, encounter_date: parseDate(today()), created_by: ctx.userId,
        },
      });
      const draft = await prisma.invoice.create({
        data: { organization_id: ctx.organizationId, branch_id: ctx.branchId, patient_id: patient.id, encounter_id: visit.id, invoice_date: parseDate(today()), created_by: ctx.userId },
      });

      const [one, two] = await Promise.all([
        post(ctx.receptionist.token, `invoices/${draft.id}/items`, { service_id: iv.id, quantity: 1 }),
        post(ctx.receptionist.token, `invoices/${draft.id}/items`, { service_id: moderate.id, quantity: 1 }),
      ]);

      expect([one.status, two.status].sort()).toEqual([201, 409]);
      const billed = await prisma.invoiceItem.count({ where: { invoice_id: draft.id, service_id: { in: [iv.id, moderate.id] } } });
      expect(billed).toBe(1);
    }
  });
})
