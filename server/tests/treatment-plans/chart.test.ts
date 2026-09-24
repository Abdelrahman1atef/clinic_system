import bcrypt from 'bcryptjs';
import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, ADMIN_PASSWORD, loginAs, bearer, SeededContext } from '../setup/auth';
import { seedBranchCalendar, seedProvider } from '../setup/scheduling';

/** Spec §11 US5 (T050) — planned work appears on the odontogram (R12, rule 11). */
describe('treatment-plans: chart', () => {
  let ctx: SeededContext;
  let token: string;
  let provider: { id: string; token: string };
  let patientId: string;
  let chartId: string;

  const createPlan = async (title = 'Chart plan') => {
    const res = await request(app).post('/api/v1/treatment-plans').set(bearer(token)).send({ patient_id: patientId, title });
    return res.body.data as { id: string };
  };
  const addPhase = async (planId: string, name = 'Phase 1') => {
    const res = await request(app).post(`/api/v1/treatment-plans/${planId}/phases`).set(bearer(token)).send({ name });
    return res.body.data as { id: string };
  };
  const addItem = async (phaseId: string, body: Record<string, unknown>) => {
    const res = await request(app).post(`/api/v1/treatment-phases/${phaseId}/procedures`).set(bearer(token)).send({ name: 'Item', estimated_price: 100, ...body });
    return res.body.data as { id: string };
  };
  const present = (planId: string) => request(app).post(`/api/v1/treatment-plans/${planId}/present`).set(bearer(token));
  const accept = (planId: string) => request(app).post(`/api/v1/treatment-plans/${planId}/accept`).set(bearer(token)).send({ acknowledgment_method: 'verbal' });

  const getTeeth = async (asToken = token) => {
    const res = await request(app).get(`/api/v1/dental-charts/${chartId}/teeth`).set(bearer(asToken));
    return res.body.data as { tooth_number: number; planned?: { id: string; plan_id: string; name: string; dental_kind: string | null; surfaces: string[]; status: string }[] }[];
  };
  const toothOf = (teeth: Awaited<ReturnType<typeof getTeeth>>, n: number) => teeth.find((t) => t.tooth_number === n)!;

  const createEncounter = async (asToken = provider.token) => {
    const res = await request(app).post('/api/v1/encounters').set(bearer(asToken)).send({ patient_id: patientId });
    return res.body.data as { id: string };
  };
  const addProcedure = async (encounterId: string, body: Record<string, unknown>) => {
    const res = await request(app).post(`/api/v1/encounters/${encounterId}/procedures`).set(bearer(provider.token)).send({ name: 'Filling', unit_price: 100, ...body });
    return res.body.data as { id: string };
  };

  beforeAll(async () => {
    await resetDb();
    ctx = await seedOrgBranchAdmin();
    token = await loginAs(app);
    await prisma.user.update({ where: { id: ctx.userId }, data: { is_provider: true } });
    const seeded = await seedBranchCalendar(ctx);
    patientId = seeded.patient.id;
    provider = await seedProvider(app, ctx, { schedule: false });

    // Auto-creates the dental chart.
    await createEncounter();
    const chart = await request(app).get(`/api/v1/patients/${patientId}/dental-chart`).set(bearer(token));
    chartId = chart.body.data.id as string;
  });
  afterAll(disconnectDb);

  it('attaches open planned items to their teeth, in the right shape, and omits everything closed', async () => {
    const plan = await createPlan();
    const phase = await addPhase(plan.id);
    const crownItem = await addItem(phase.id, { name: 'Crown', tooth_number: 3, dental_kind: 'crown' });
    const fillingItem = await addItem(phase.id, { name: 'Filling', tooth_number: 14, tooth_surfaces: ['M', 'O'], dental_kind: 'filling' });
    const toothlessItem = await addItem(phase.id, { name: 'Consult' });
    await present(plan.id);
    await accept(plan.id);

    // Absent: a draft plan's item.
    const draftPlan = await createPlan('Draft');
    const draftPhase = await addPhase(draftPlan.id);
    await addItem(draftPhase.id, { name: 'Draft crown', tooth_number: 4, dental_kind: 'crown' });

    // Absent: a cancelled plan's item.
    const cancelledPlan = await createPlan('Cancelled');
    const cancelledPhase = await addPhase(cancelledPlan.id);
    await addItem(cancelledPhase.id, { name: 'Cancelled crown', tooth_number: 5, dental_kind: 'crown' });
    await present(cancelledPlan.id);
    await request(app).post(`/api/v1/treatment-plans/${cancelledPlan.id}/cancel`).set(bearer(token)).send({ reason: 'Patient declined the plan' });

    const teeth = await getTeeth();
    expect(teeth).toHaveLength(32);

    const tooth3 = toothOf(teeth, 3);
    expect(tooth3.planned).toHaveLength(1);
    expect(tooth3.planned![0]).toMatchObject({ id: crownItem.id, plan_id: plan.id, name: 'Crown', dental_kind: 'crown', surfaces: [], status: 'planned' });

    const tooth14 = toothOf(teeth, 14);
    expect(tooth14.planned).toHaveLength(1);
    expect(tooth14.planned![0]).toMatchObject({ id: fillingItem.id, dental_kind: 'filling', surfaces: ['M', 'O'] });

    expect(toothOf(teeth, 4).planned ?? []).toHaveLength(0);
    expect(toothOf(teeth, 5).planned ?? []).toHaveLength(0);
    // The tooth-less item never appears anywhere.
    for (const tooth of teeth) {
      expect((tooth.planned ?? []).some((i) => i.id === toothlessItem.id)).toBe(false);
    }

    // Completing the filling through a visit procedure: existing work appears, the planned item is gone.
    const encounter = await createEncounter();
    await addProcedure(encounter.id, { planned_procedure_id: fillingItem.id, tooth_number: 14, tooth_surface: ['M', 'O'] });
    const afterLink = await getTeeth();
    const tooth14AfterLink = toothOf(afterLink, 14);
    expect(tooth14AfterLink.planned ?? []).toHaveLength(0);
    expect((tooth14AfterLink as unknown as { procedures: unknown[] }).procedures.length).toBeGreaterThan(0);

    // Completing another item by hand: its planned item disappears and no existing work is added.
    await request(app).post(`/api/v1/planned-procedures/${crownItem.id}/complete`).set(bearer(token)).send({});
    const afterManual = await getTeeth();
    const tooth3AfterManual = toothOf(afterManual, 3);
    expect(tooth3AfterManual.planned ?? []).toHaveLength(0);
    expect((tooth3AfterManual as unknown as { procedures: unknown[] }).procedures).toHaveLength(0);
  });

  it('omits `planned` for a caller with dental_chart:read but without treatment_plans:read', async () => {
    const plan = await createPlan('Custom role plan');
    const phase = await addPhase(plan.id);
    await addItem(phase.id, { name: 'Crown', tooth_number: 6, dental_kind: 'crown' });
    await present(plan.id);
    await accept(plan.id);

    const grants = [{ resource: 'dental_chart', action: 'read' }];
    const permissions = await prisma.permission.findMany({ where: { OR: grants } });
    const idOf = new Map(permissions.map((p) => [`${p.resource}:${p.action}`, p.id]));
    const role = await prisma.role.create({
      data: {
        organization_id: ctx.organizationId,
        name: 'Dental chart only',
        slug: `dental-chart-only-${Math.random().toString(36).slice(2, 8)}`,
        role_permissions: { create: grants.map((g) => ({ permission_id: idOf.get(`${g.resource}:${g.action}`)!, scope: 'all' as never })) },
      },
    });
    const email = 'dental-chart-only@test.clinic';
    await prisma.user.create({
      data: {
        organization_id: ctx.organizationId,
        branch_id: ctx.branchId,
        email,
        password_hash: await bcrypt.hash(ADMIN_PASSWORD, 4),
        first_name: 'Dental',
        last_name: 'Only',
        user_roles: { create: [{ role_id: role.id }] },
      },
    });
    const limitedToken = await loginAs(app, email);

    const teeth = await getTeeth(limitedToken);
    for (const tooth of teeth) {
      expect(Object.prototype.hasOwnProperty.call(tooth, 'planned')).toBe(false);
    }
  });
});
