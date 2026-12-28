import request from 'supertest';
import { putFresh } from '../setup/fresh-put';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { bearer } from '../setup/auth';
import { msg } from '../setup/i18n';
import { API, createDraft, createVisit, dayPlus, drugOf, issue, seedRxContext, today, type RxContext } from '../prescriptions/fixtures';

/**
 * 053 phase 1b (MVP v1.51 §7, §28 RX21, RX9): the patient's allergy status — `listed` whenever allergies exist, *No known
 * allergies* (`none_known`) only with an empty list (422 otherwise), `unknown` again when the list is cleared — and the pregnancy
 * flag of a female patient (recorded on the clinic's today, never in the future, a due date for *Pregnant* only). The prescription
 * checks read both; a pregnancy recorded more than 42 weeks ago is ignored with an info "confirm"; the print keeps the status.
 */
describe('allergy status and pregnancy flag', () => {
  let ctx: RxContext;

  const update = (id: string, body: Record<string, unknown>, token = ctx.receptionistToken) => putFresh(app, `${API}/patients/${id}`, token, body);
  const register = (body: Record<string, unknown>) =>
    request(app)
      .post(`${API}/patients`)
      .set(bearer(ctx.receptionistToken))
      .send({ branch_id: ctx.branchId, first_name: 'Noor', last_name: 'Hassan', phone: '+966500053001', gender: 'female', date_of_birth: '1992-03-04', ...body });
  const stored = (id: string) => prisma.patient.findUniqueOrThrow({ where: { id } });

  beforeAll(async () => {
    await resetDb();
    ctx = await seedRxContext(app, 'flags');
  });
  afterAll(disconnectDb);

  describe('the allergy status (RX21)', () => {
    it('registers a patient with allergies as listed, without as unknown, and "No known allergies" when said', async () => {
      const listed = await register({ allergies: ['Penicillin / البنسلين'] });
      expect(listed.status).toBe(201);
      expect(listed.body.data.allergy_status).toBe('listed');
      const plain = await register({ phone: '+966500053002' });
      expect(plain.body.data.allergy_status).toBe('unknown');
      const none = await register({ phone: '+966500053003', allergy_status: 'none_known' });
      expect(none.body.data.allergy_status).toBe('none_known');
    });

    it('refuses "No known allergies" with allergies on the list (422) and moves to listed when one is added', async () => {
      const none = await register({ phone: '+966500053004', allergy_status: 'none_known' });
      const id = none.body.data.id as string;
      const refused = await update(id, { allergy_status: 'none_known', allergies: ['Latex'] });
      expect(refused.status).toBe(422);
      expect(refused.body.message).toBe(msg('patient.allergies_none_known_conflict'));
      const added = await update(id, { allergies: ['Latex / اللاتكس'] });
      expect(added.status).toBe(200);
      expect(added.body.data.allergy_status).toBe('listed');
    });

    it('returns to unknown when the list is cleared, and keeps "none known" across other edits', async () => {
      const listed = await register({ phone: '+966500053005', allergies: ['Iodine'] });
      const id = listed.body.data.id as string;
      expect((await update(id, { allergies: [] })).body.data.allergy_status).toBe('unknown');
      expect((await update(id, { allergy_status: 'none_known' })).body.data.allergy_status).toBe('none_known');
      expect((await update(id, { occupation: 'Teacher' })).body.data.allergy_status).toBe('none_known');
      expect((await stored(id)).allergy_status).toBe('none_known');
      // The edit form's box unticked (sent as null): not asked again.
      expect((await update(id, { allergy_status: null })).body.data.allergy_status).toBe('unknown');
    });
  });

  describe('the pregnancy flag (RX21)', () => {
    it('records it for a female patient on the clinic\'s today, with a due date for "Pregnant" only', async () => {
      const res = await register({ phone: '+966500053010', pregnancy_status: 'pregnant', pregnancy_due_on: dayPlus(today(), 120) });
      expect(res.status).toBe(201);
      const row = await stored(res.body.data.id);
      expect(row.pregnancy_status).toBe('pregnant');
      expect(row.pregnancy_status_on?.toISOString().slice(0, 10)).toBe(today());
      expect(row.pregnancy_due_on?.toISOString().slice(0, 10)).toBe(dayPlus(today(), 120));
      const breastfeeding = await update(res.body.data.id, { pregnancy_status: 'breastfeeding' });
      expect(breastfeeding.status).toBe(200);
      expect((await stored(res.body.data.id)).pregnancy_due_on).toBeNull();
      const wrong = await update(res.body.data.id, { pregnancy_due_on: dayPlus(today(), 30) });
      expect(wrong.status).toBe(422);
      expect(wrong.body.message).toBe(msg('patient.due_date_pregnant_only'));
    });

    it('refuses it for a patient who is not female (422) and a recorded day after today (400)', async () => {
      const male = await register({ phone: '+966500053011', gender: 'male' });
      const refused = await update(male.body.data.id, { pregnancy_status: 'pregnant' });
      expect(refused.status).toBe(422);
      expect(refused.body.message).toBe(msg('patient.pregnancy_female_only'));
      const female = await register({ phone: '+966500053012' });
      const future = await update(female.body.data.id, { pregnancy_status: 'pregnant', pregnancy_status_on: dayPlus(today(), 3) });
      expect(future.status).toBe(400);
    });

    it('clears its dates with the flag, and leaves when the gender changes away from female', async () => {
      const res = await register({ phone: '+966500053013', pregnancy_status: 'pregnant' });
      const id = res.body.data.id as string;
      await update(id, { pregnancy_status: null });
      expect(await stored(id)).toMatchObject({ pregnancy_status: null, pregnancy_status_on: null, pregnancy_due_on: null });
      await update(id, { pregnancy_status: 'breastfeeding' });
      await update(id, { gender: 'male' });
      expect(await stored(id)).toMatchObject({ pregnancy_status: null, pregnancy_status_on: null });
    });
  });

  describe('what the prescription checks make of them (RX9, RX21)', () => {
    const warningsFor = async (patientId: string, slug: string) => {
      const visit = await createVisit(ctx, { patient_id: patientId });
      const res = await createDraft(app, ctx.doctorToken, visit.id, { items: [{ drug_catalog_item_id: (await drugOf(ctx.organizationId, slug)).id }] });
      expect(res.status).toBe(201);
      return { id: res.body.data.id as string, labels: (res.body.data.warnings as { key: string; severity: string }[]).map((w) => `${w.severity}|${w.key}`) };
    };

    it('says nothing about allergies once the patient said "none known", and cautions while unknown', async () => {
      const none = await register({ phone: '+966500053020', allergy_status: 'none_known' });
      expect((await warningsFor(none.body.data.id, 'amoxicillin-500-capsule')).labels).toEqual([]);
      const unknown = await register({ phone: '+966500053021' });
      expect((await warningsFor(unknown.body.data.id, 'amoxicillin-500-capsule')).labels).toEqual(['caution|allergy_unknown']);
    });

    it('reads the pregnancy flag (high for a drug to avoid) and ignores one older than 42 weeks with a "confirm" note', async () => {
      const pregnant = await register({ phone: '+966500053022', allergy_status: 'none_known', pregnancy_status: 'pregnant' });
      expect((await warningsFor(pregnant.body.data.id, 'ibuprofen-400-tablet')).labels).toEqual(['high|pregnancy:1']);
      await prisma.patient.update({ where: { id: pregnant.body.data.id }, data: { pregnancy_status_on: new Date(`${dayPlus(today(), -300)}T00:00:00.000Z`) } });
      expect((await warningsFor(pregnant.body.data.id, 'ibuprofen-400-tablet')).labels).toEqual(['info|pregnancy_confirm']);
    });

    it('keeps the allergy status on the prescription at issue — the print says "None known"', async () => {
      const none = await register({ phone: '+966500053023', allergy_status: 'none_known' });
      const draft = await warningsFor(none.body.data.id, 'paracetamol-500-tablet');
      const issued = await issue(app, ctx.doctorToken, draft.id);
      expect(issued.status).toBe(200);
      expect(issued.body.data).toMatchObject({ allergies_snapshot: [], allergy_status_snapshot: 'none_known' });
      // A later change does not touch the issued copy.
      await update(none.body.data.id, { allergies: ['Latex'] });
      expect((await request(app).get(`${API}/prescriptions/${draft.id}`).set(bearer(ctx.doctorToken))).body.data.allergy_status_snapshot).toBe('none_known');
    });
  });
});
