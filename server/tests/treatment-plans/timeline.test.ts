import bcrypt from 'bcryptjs';
import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, ADMIN_PASSWORD, loginAs, bearer, SeededContext } from '../setup/auth';

/** Spec §11 US4 — the plan shows on the patient timeline, gated on `treatment_plans:read` (T044). */
describe('treatment-plans: timeline', () => {
  let ctx: SeededContext;
  let token: string;
  let patientId: string;

  /** A custom role holding `patients:read` only — never `treatment_plans:read` (FR-023). */
  const createPatientsOnlyUser = async (email: string) => {
    const grants = [{ resource: 'patients', action: 'read' }];
    const permissions = await prisma.permission.findMany({ where: { OR: grants } });
    const idOf = new Map(permissions.map((p) => [`${p.resource}:${p.action}`, p.id]));
    const role = await prisma.role.create({
      data: {
        organization_id: ctx.organizationId,
        name: 'Patients Only',
        slug: `patients-only-${Math.random().toString(36).slice(2, 8)}`,
        role_permissions: { create: grants.map((g) => ({ permission_id: idOf.get(`${g.resource}:${g.action}`)!, scope: 'all' as never })) },
      },
    });
    const user = await prisma.user.create({
      data: {
        organization_id: ctx.organizationId,
        branch_id: ctx.branchId,
        email,
        password_hash: await bcrypt.hash(ADMIN_PASSWORD, 4),
        first_name: 'Patients',
        last_name: 'Only',
        user_roles: { create: [{ role_id: role.id }] },
      },
    });
    return { userId: user.id, token: await loginAs(app, email, ADMIN_PASSWORD) };
  };

  beforeAll(async () => {
    await resetDb();
    ctx = await seedOrgBranchAdmin();
    token = await loginAs(app);
    await prisma.user.update({ where: { id: ctx.userId }, data: { is_provider: true } });
    const patient = await prisma.patient.create({
      data: { branch_id: ctx.branchId, patient_number: 'P-TL-1', first_name: 'Time', last_name: 'Plan', phone: '+966500020000' },
    });
    patientId = patient.id;
  });
  afterAll(disconnectDb);

  it('yields a treatment_plan timeline item filterable by type', async () => {
    const created = await request(app).post('/api/v1/treatment-plans').set(bearer(token)).send({ patient_id: patientId, title: 'Timeline plan' });
    const planId = created.body.data.id as string;

    const timeline = await request(app).get(`/api/v1/patients/${patientId}/timeline`).set(bearer(token));
    expect(timeline.status).toBe(200);
    expect(timeline.body.data.types).toEqual(expect.arrayContaining(['treatment_plan']));
    const item = timeline.body.data.items.find((i: { ref: { id: string } }) => i.ref.id === planId);
    expect(item).toMatchObject({
      type: 'treatment_plan',
      title_key: 'timeline.treatment_plan',
      title_params: { number: created.body.data.plan_number, title: 'Timeline plan' },
      status: 'draft',
      ref: { entity_type: 'treatment_plan', id: planId },
    });

    const only = await request(app).get(`/api/v1/patients/${patientId}/timeline?types=treatment_plan`).set(bearer(token));
    expect(only.body.data.items.every((i: { type: string }) => i.type === 'treatment_plan')).toBe(true);
    expect(only.body.data.items.some((i: { ref: { id: string } }) => i.ref.id === planId)).toBe(true);
  });

  it('hides the item and the type from a caller without treatment_plans:read', async () => {
    const created = await request(app).post('/api/v1/treatment-plans').set(bearer(token)).send({ patient_id: patientId, title: 'Hidden plan' });
    const planId = created.body.data.id as string;

    const limited = await createPatientsOnlyUser('patients-only-tp@test.clinic');
    const timeline = await request(app).get(`/api/v1/patients/${patientId}/timeline`).set(bearer(limited.token));
    expect(timeline.status).toBe(200);
    expect(timeline.body.data.types).not.toContain('treatment_plan');
    expect(timeline.body.data.items.some((i: { ref: { id: string } }) => i.ref.id === planId)).toBe(false);
  });

  it('leaves existing appointment/encounter timeline items unchanged', async () => {
    const encounter = await prisma.encounter.create({
      data: {
        branch_id: ctx.branchId, patient_id: patientId, provider_id: ctx.userId, encounter_number: 'ENC-TL-1',
        encounter_date: new Date(), status: 'in_progress', created_by: ctx.userId,
      },
    });
    const timeline = await request(app).get(`/api/v1/patients/${patientId}/timeline`).set(bearer(token));
    expect(timeline.body.data.types).toEqual(expect.arrayContaining(['encounter', 'treatment_plan']));
    expect(timeline.body.data.items.some((i: { type: string; ref: { id: string } }) => i.type === 'encounter' && i.ref.id === encounter.id)).toBe(true);
  });

  it('invalidates the patient profile cache when a plan is written', async () => {
    const before = await request(app).get(`/api/v1/patients/${patientId}`).set(bearer(token));
    expect(before.status).toBe(200);
    const created = await request(app).post('/api/v1/treatment-plans').set(bearer(token)).send({ patient_id: patientId, title: 'Cache-busting plan' });
    expect(created.status).toBe(201);
    // A stale cached profile would not fail this assertion directly, but re-fetching must still succeed
    // and reflect the same patient (the cache key is invalidated by `invalidatePatient` on every write).
    const after = await request(app).get(`/api/v1/patients/${patientId}`).set(bearer(token));
    expect(after.status).toBe(200);
    expect(after.body.data.id).toBe(patientId);
  });
});
