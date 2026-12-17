import { prisma, resetDb, disconnectDb } from '../setup/db';
import { startAudit } from '../setup/audit';
import { runDemoClinic, parseArgs, jsonLineOf, OWNER_EMAIL, SIZE_PATIENTS, type DemoClinicResult } from '../../src/cli/demo-clinic';
import { SHOWCASE_MISSING_TEETH, SHOWCASE_PATIENT } from '../../src/cli/demo/showcase';
import { parseDate } from '../../src/shared/time';

/** A strong value for this suite only — never printed (DEMO_PASSWORD is otherwise read from the environment). */
const PASSWORD = 'Sh0wcase-Demo-Strong!';

type Showcase = NonNullable<DemoClinicResult['showcase']>;

/**
 * 033 (T014): `demo-clinic --showcase` — the product tour's one rich patient story on top of the generic demo, built
 * through the real services. One build (`--size small`) is checked from every angle, then a `--reset --showcase`
 * rebuild proves the reset clears what the showcase adds.
 */
describe('demo-clinic --showcase (033 T014)', () => {
  let first: DemoClinicResult;
  let showcase: Showcase;

  beforeAll(async () => {
    await resetDb();
    await startAudit();
    first = await runDemoClinic({ size: 'small', password: PASSWORD, showcase: true });
    showcase = first.showcase as Showcase;
  }, 180_000);
  afterAll(disconnectDb);

  it('returns every showcase id and counts the showcase patient', async () => {
    expect(showcase).toBeDefined();
    for (const key of ['patient_id', 'open_encounter_id', 'perio_exam_id', 'plan_id', 'invoice_id', 'insurance_company_id'] as const) {
      expect(showcase[key]).toMatch(/^[0-9a-f-]{36}$/);
    }
    expect(first.patients).toBe(SIZE_PATIENTS.small + 1);
    expect(await prisma.patient.count({ where: { organization_id: first.organization_id } })).toBe(SIZE_PATIENTS.small + 1);
    const patient = await prisma.patient.findUniqueOrThrow({ where: { id: showcase.patient_id } });
    expect(patient.first_name).toBe(SHOWCASE_PATIENT.first_name);
    expect(patient.first_name_ar).toBe(SHOWCASE_PATIENT.first_name_ar);
    expect(patient.tags).toContain('demo');
  });

  it('completes a full periodontal exam: 32 readings, every present tooth probed at all six sites', async () => {
    const exam = await prisma.perioExam.findUniqueOrThrow({
      where: { id: showcase.perio_exam_id },
      include: { teeth: { include: { sites: true } } },
    });
    expect(exam.status).toBe('completed');
    expect(exam.patient_id).toBe(showcase.patient_id);
    expect(exam.summary).not.toBeNull();
    expect(exam.teeth).toHaveLength(32);

    const present = exam.teeth.filter((t) => !t.skipped);
    expect(exam.teeth.filter((t) => t.skipped).map((t) => t.tooth_number).sort((a, b) => a - b)).toEqual([...SHOWCASE_MISSING_TEETH]);
    expect(present).toHaveLength(32 - SHOWCASE_MISSING_TEETH.length);
    for (const tooth of present) {
      expect(tooth.sites).toHaveLength(6);
      for (const site of tooth.sites) {
        expect(site.probing_depth).not.toBeNull();
        expect(site.gingival_margin).not.toBeNull();
      }
    }
    const depths = present.flatMap((t) => t.sites.map((s) => s.probing_depth as number));
    expect(depths.filter((d) => d >= 2 && d <= 4).length / depths.length).toBeGreaterThan(0.8); // mostly 2–4 mm
    expect(Math.max(...depths)).toBeGreaterThanOrEqual(5); // a few deep pockets
    expect(present.flatMap((t) => t.sites).some((s) => s.bleeding)).toBe(true);
    expect(present.some((t) => (t.mobility ?? 0) > 0)).toBe(true);
    expect(present.some((t) => t.furcation_b !== null)).toBe(true);
  });

  it('accepts a phased treatment plan: ≥ 2 phases, 3–5 priced items with teeth', async () => {
    const plan = await prisma.treatmentPlan.findUniqueOrThrow({
      where: { id: showcase.plan_id },
      include: { phases: { include: { procedures: true } } },
    });
    expect(plan.status).toBe('accepted');
    expect(plan.acknowledgment_method).toBe('verbal');
    expect(plan.patient_id).toBe(showcase.patient_id);
    expect(plan.phases.length).toBeGreaterThanOrEqual(2);
    const items = plan.phases.flatMap((p) => p.procedures);
    expect(items.length).toBeGreaterThanOrEqual(3);
    expect(items.length).toBeLessThanOrEqual(5);
    expect(items.every((i) => Number(i.estimated_price) > 0)).toBe(true);
    expect(items.filter((i) => i.tooth_number !== null).length).toBeGreaterThanOrEqual(3);
  });

  it('issues an insurer invoice with an insurer share and a partial patient payment', async () => {
    const invoice = await prisma.invoice.findUniqueOrThrow({ where: { id: showcase.invoice_id }, include: { payments: true } });
    expect(invoice.patient_id).toBe(showcase.patient_id);
    expect(invoice.invoice_number).toBeTruthy();
    expect(invoice.issued_at).not.toBeNull();
    expect(['issued', 'partially_paid']).toContain(invoice.status);
    expect(invoice.file_type).toBe('insurance');
    expect(invoice.insurance_company_id).toBe(showcase.insurance_company_id);
    expect(Number(invoice.insurer_total)).toBeGreaterThan(0);
    expect(invoice.payments).toHaveLength(1);
    expect(Number(invoice.payments[0].amount)).toBeGreaterThan(0);
    expect(Number(invoice.patient_balance)).toBeGreaterThan(0); // partial: some of the patient's share is still owed
  });

  it('leaves an open visit today with an intake, a finding and a procedure', async () => {
    const encounter = await prisma.encounter.findUniqueOrThrow({ where: { id: showcase.open_encounter_id } });
    expect(encounter.status).toBe('in_progress');
    expect(encounter.patient_id).toBe(showcase.patient_id);
    expect(encounter.encounter_date).toEqual(parseDate(showcase.today));
    expect(encounter.chief_complaint).toBeTruthy();

    const intake = await prisma.visitIntake.findFirst({ where: { encounter_id: encounter.id } });
    expect(intake).not.toBeNull();
    expect(intake?.systolic).not.toBeNull();
    expect(intake?.pulse).not.toBeNull();
    expect(Number(intake?.temperature)).toBeGreaterThan(35);

    expect(await prisma.diagnosis.count({ where: { encounter_id: encounter.id } })).toBeGreaterThanOrEqual(1);
    expect(await prisma.procedure.count({ where: { encounter_id: encounter.id } })).toBeGreaterThanOrEqual(1);
    // 051 (MVP v1.49 §9 rule 26): today's filling names the visit's caries diagnosis (*Linked to*).
    const linked = await prisma.procedure.findFirst({ where: { encounter_id: encounter.id, diagnosis_id: { not: null } }, include: { diagnosis: true } });
    expect(linked?.diagnosis).toMatchObject({ kind: 'diagnosis', encounter_id: encounter.id, patient_id: showcase.patient_id });

    const appointment = await prisma.appointment.findUniqueOrThrow({ where: { id: encounter.appointment_id as string } });
    expect(appointment.status).toBe('in_progress');
    expect(appointment.date).toEqual(parseDate(showcase.today));
  });

  it('puts conditions, missing teeth and placed work on the dental chart', async () => {
    const chart = await prisma.dentalChart.findUniqueOrThrow({
      where: { patient_id: showcase.patient_id },
      include: { teeth: { include: { conditions: true, procedures: true } } },
    });
    const missing = chart.teeth.filter((t) => t.status === 'missing').map((t) => t.tooth_number).sort((a, b) => a - b);
    expect(missing).toEqual([...SHOWCASE_MISSING_TEETH]);
    const conditions = chart.teeth.flatMap((t) => t.conditions.map((c) => c.condition));
    expect(conditions).toEqual(expect.arrayContaining(['caries', 'pulpitis', 'calculus']));
    const work = chart.teeth.flatMap((t) => t.procedures.filter((p) => p.deleted_at === null).map((p) => p.kind));
    expect(work).toEqual(expect.arrayContaining(['crown', 'filling']));
  });

  it('fills today\'s day board with scheduled, confirmed, checked-in and in-progress appointments', async () => {
    const todays = await prisma.appointment.findMany({
      where: { organization_id: first.organization_id, date: parseDate(showcase.today) },
    });
    expect(todays.length).toBeGreaterThanOrEqual(3);
    expect(new Set(todays.map((a) => a.status))).toEqual(new Set(['scheduled', 'confirmed', 'checked_in', 'in_progress']));
    expect(todays.map((a) => a.id).sort()).toEqual([...showcase.today_appointment_ids].sort());
  });

  it('parses --showcase and --json, and prints one JSON line of ids with no secret', () => {
    expect(parseArgs(['--showcase'])).toEqual({ size: undefined, reset: false, showcase: true });
    expect(parseArgs(['--size', 'small', '--reset', '--showcase', '--json'])).toEqual({ size: 'small', reset: true, showcase: true, json: true });
    expect(parseArgs([])).not.toHaveProperty('showcase');
    expect(parseArgs([])).not.toHaveProperty('json');

    const line = jsonLineOf(first);
    expect(line).not.toContain('\n');
    expect(line).not.toContain(PASSWORD);
    expect(JSON.parse(line)).toEqual({
      organization_id: first.organization_id,
      branch_id: first.branch_id,
      owner_email: OWNER_EMAIL,
      patient_id: showcase.patient_id,
      open_encounter_id: showcase.open_encounter_id,
      perio_exam_id: showcase.perio_exam_id,
      plan_id: showcase.plan_id,
      invoice_id: showcase.invoice_id,
    });
    // Without --showcase the ids are null, the shape the same.
    const { showcase: _omit, ...plain } = first;
    expect(Object.keys(JSON.parse(jsonLineOf(plain)))).toEqual(Object.keys(JSON.parse(line)));
    expect(JSON.parse(jsonLineOf(plain)).patient_id).toBeNull();
  });

  it('--reset --showcase rebuilds a demo the seed built (#108)', async () => {
    // The seed's bookings are marked synthetic and write no initial-assignment evidence, so the append-only trigger has nothing to block and the
    // reset rebuilds - showcase included. The reset does not clear history: a demo that carries it is refused, because only the audited tenant
    // erasure may remove that evidence.
    const reset = await runDemoClinic({ size: 'small', password: PASSWORD, reset: true, showcase: true });
    const org_id = reset.organization_id;
    expect(await prisma.patient.count({ where: { organization_id: org_id } })).toBe(SIZE_PATIENTS.small + 1);
    expect(await prisma.patient.count({ where: { organization_id: org_id, first_name: SHOWCASE_PATIENT.first_name } })).toBe(1);
    expect(await prisma.insuranceCompany.count({ where: { organization_id: org_id } })).toBe(1);
    expect(await prisma.patientCoverage.count({ where: { organization_id: org_id } })).toBe(1);
    expect(await prisma.visitIntake.count({ where: { organization_id: org_id } })).toBe(1);
    // By id, not by organisation: the generic seed gives every fourth patient a periodontal exam of its own, so a count by organisation is three
    // after a small build (two generic, one showcase) and says nothing about the showcase. The ids come from this build's result.
    expect(reset.showcase?.perio_exam_id).toBeTruthy();
    expect(await prisma.perioExam.count({ where: { id: reset.showcase!.perio_exam_id! } })).toBe(1);
    // And the property the id alone cannot state: this patient has exactly one exam, so a rebuild that duplicated it would fail even if the id
    // still existed. Scoped to the patient, not the organisation, so the generic seed's own exams are not counted.
    expect(await prisma.perioExam.count({ where: { patient_id: reset.showcase!.patient_id } })).toBe(1);
    expect(await prisma.encounter.count({ where: { id: reset.showcase!.open_encounter_id!, status: 'in_progress' } })).toBe(1);
    // The showcase seed books its own appointment (showcase.ts), and that path must not write the initial-assignment evidence either: it is the
    // one that made this suite red once, because the reset refused a demo the showcase itself had built (#108).
    expect(await prisma.careEpisodeAssignmentHistory.count({ where: { organization_id: org_id } })).toBe(0);
  }, 180_000);
});
