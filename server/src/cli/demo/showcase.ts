/**
 * 033 (T014, MVP v1.28 §26 G27–G32): the product tour's one rich patient story, built on top of the generic demo
 * clinic by `demo-clinic.ts --showcase`. The public site shows real screenshots of the fictional demo clinic; the
 * generic stories are deliberately small (a two-tooth perio exam, no insurer, every visit closed), so this adds the
 * one patient whose screens are worth capturing:
 *
 *  - Layla Al-Mansour / ليلى المنصور — an adult with an insurance coverage (80 % insurer share);
 *  - a visit three weeks ago: missing teeth, caries, pulpitis and calculus on the chart, a crown and a filling placed,
 *    a FULL periodontal exam (every present tooth, six sites), a phased treatment plan presented and accepted, and an
 *    issued insurer invoice with a partial patient payment;
 *  - an OPEN visit today: checked in, vital signs taken by the assistant, a symptom, a diagnosis and a filling recorded;
 *  - a lively day board: other demo patients booked today as scheduled, confirmed and checked in.
 *
 * Built only through the real services (numbering, pricing, audit entries all real), like `runPatientStory`. The two
 * date moves a service cannot make — spec §8 rule 1 refuses a booking in the past, even earlier today — are handed in
 * by `demo-clinic.ts` (`ShowcaseMoves`): it is the one CLI file the layering rule lets touch Prisma
 * (tests/architecture/layering.test.ts), so this file never imports the database client.
 */
import { addDays } from '../../shared/time';
import { keepBookingAhead } from '../../shared/demo-days';
import { SITE_CODES, type FurcationEntrance, type SiteCode } from '../../shared/perio';
import * as appointmentService from '../../modules/appointment/appointment.service';
import * as clinicalCatalogService from '../../modules/clinical-catalog/clinical-catalog.service';
import * as consentService from '../../modules/consent/consent.service';
import * as dentalService from '../../modules/dental/dental.service';
import * as encounterService from '../../modules/encounter/encounter.service';
import * as insuranceCompanyService from '../../modules/insurance-company/insurance-company.service';
import * as intakeService from '../../modules/intake/intake.service';
import * as invoiceService from '../../modules/invoice/invoice.service';
import * as patientService from '../../modules/patient/patient.service';
import * as coverageService from '../../modules/patient/patient.coverage.service';
import * as paymentService from '../../modules/payment/payment.service';
import * as perioService from '../../modules/perio/perio.service';
import * as treatmentPlanService from '../../modules/treatment-plan/treatment-plan.service';
import { demoPhone } from './names';

// ---- what demo-clinic.ts hands in ----------------------------------------------------------------------------------

export interface ShowcaseContext {
  organizationId: string;
  branchId: string;
  roomId: string;
  /** doctor1 first — the showcase patient's dentist. */
  doctorIds: readonly string[];
  staff: { owner: string; reception: string; assistant: string };
  servicesByName: ReadonlyMap<string, { id: string; price: number }>;
  /** Patients the generic demo already built — the other names on today's board. */
  otherPatientIds: readonly string[];
}

/** The "when" columns of a finished visit, as `demo-clinic.ts`'s `backdateStory` moves them. */
export interface BackdateIds {
  appointmentId: string;
  encounterId: string;
  invoiceId?: string;
  paymentId?: string;
  examId?: string;
  planId?: string;
}

export interface ShowcaseMoves {
  /** A finished visit and what hangs off it, moved back to the day it is shown on. */
  backdate: (displayDate: string, ids: BackdateIds) => Promise<void>;
  /** An appointment booked on a later day (the only bookable kind), moved onto `day`. */
  moveAppointment: (day: string, appointmentId: string) => Promise<void>;
}

export interface ShowcaseResult {
  patient_id: string;
  open_encounter_id: string;
  perio_exam_id: string;
  plan_id: string;
  invoice_id: string;
  insurance_company_id: string;
  /** The organisation's calendar day the open visit and the day board are on. */
  today: string;
  /** Every appointment moved onto `today` — the open visit's first. */
  today_appointment_ids: string[];
}

// ---- the story's fixed data ----------------------------------------------------------------------------------------

/** Fictional, like every name in `names.ts`. Phone index 9000 is far above any generic patient's (`full` = 0–299). */
export const SHOWCASE_PATIENT = {
  first_name: 'Layla',
  last_name: 'Al-Mansour',
  first_name_ar: 'ليلى',
  last_name_ar: 'المنصور',
  phone: demoPhone(9000),
} as const;

/** A made-up insurer — not the name of any real company. */
export const SHOWCASE_INSURER = { name: 'Sahara Shield Insurance', name_ar: 'درع الصحراء للتأمين' } as const;

/** Wisdom teeth 1, 16 and 32 and the lower-left first molar 19, extracted years ago (the perio exam skips them, P1). */
export const SHOWCASE_MISSING_TEETH: readonly number[] = [1, 16, 19, 32];

/** The visit the plan, the perio exam and the invoice come from — three weeks before today. */
const PAST_VISIT_DAYS_AGO = 21;

/** Today's board around the open visit (doctor1 10:00–10:30): distinct times, so the one room is never double-booked. */
const BOARD = [
  { time: '09:00', doctor: 1, type: 'follow_up', status: 'checked_in', complaint: 'Review after extraction' },
  { time: '11:00', doctor: 0, type: 'consultation', status: 'confirmed', complaint: 'Whitening consultation' },
  { time: '12:00', doctor: 1, type: 'new', status: 'scheduled', complaint: 'Bleeding gums when brushing' },
  { time: '14:30', doctor: 0, type: 'follow_up', status: 'confirmed', complaint: 'Crown fitting' },
] as const;

// ---- the periodontal readings --------------------------------------------------------------------------------------

/** Pockets past the healthy 2–3 mm baseline, on the molars a periodontist charts first. */
const DEEP_SITES: Readonly<Record<number, Partial<Record<SiteCode, number>>>> = {
  2: { db: 4 },
  3: { mb: 5, db: 5, dl: 4 },
  14: { mb: 5, ml: 4 },
  15: { db: 4 },
  18: { mb: 6, b: 4, ml: 5 },
  30: { mb: 5, b: 5, db: 6, dl: 5 },
  31: { mb: 4, ml: 4 },
};

/** Gingival margin per tooth (recession positive): recession on the lower incisors, slight overgrowth on 8 and 9. */
const MARGINS: Readonly<Record<number, number>> = { 6: 1, 11: 1, 23: 1, 24: 2, 25: 2, 26: 1, 8: -1, 9: -1 };

const MOBILITY: Readonly<Record<number, number>> = { 18: 1, 24: 1, 30: 1 };

/** Only real entrances (P3): upper molars b/m/d, lower molars b/l. */
const FURCATION: Readonly<Record<number, Partial<Record<FurcationEntrance, number>>>> = {
  3: { d: 1 },
  14: { b: 1 },
  18: { b: 1 },
  30: { b: 2, l: 1 },
};

/** One tooth's save: mostly 2–4 mm with a deterministic sprinkle of deeper readings — never `Math.random()`, so the same
 * command always charts the same mouth. */
export const showcaseToothBody = (tooth: number): perioService.ToothBody => ({
  mobility: MOBILITY[tooth] ?? 0,
  ...(FURCATION[tooth] ? { furcation: FURCATION[tooth] } : {}),
  sites: Object.fromEntries(
    SITE_CODES.map((code, index) => {
      const interproximal = code !== 'b' && code !== 'l';
      const wobble = (tooth * 7 + index * 5) % 6 === 0 ? 1 : 0;
      const probing_depth = DEEP_SITES[tooth]?.[code] ?? (interproximal ? 3 : 2) + wobble;
      return [
        code,
        {
          probing_depth,
          gingival_margin: MARGINS[tooth] ?? 0,
          bleeding: probing_depth >= 4 || (tooth + index * 3) % 5 === 0,
          plaque: (tooth * 3 + index) % 4 === 0,
        },
      ];
    })
  ),
});

// ---- building it ---------------------------------------------------------------------------------------------------

const NO_META = { ip_address: null, user_agent: null };

/** How the CLI locates a visit's findings — the whole organisation, with the diagnosis grant (what a doctor holds). */
const FINDING_ACCESS = { scope: 'all' as const, widen: false, canDiagnose: true };

export const buildShowcase = async (ctx: ShowcaseContext, moves: ShowcaseMoves): Promise<ShowcaseResult> => {
  // 079 (#284): the dental chart's clinical hooks are registered by `src/hooks.ts`, which `demo-clinic.ts` imports as its
  // entry point - the same set the API registers through its routes. This used to be a hand import here, on the reasoning
  // that a CLI loads no routes; the entry point is the right place for it, and the module registry runs a file once, so
  // repeating it here would register nothing new.

  const actorOf = (id: string) => ({ id, organization_id: ctx.organizationId, branch_id: ctx.branchId });
  const owner = actorOf(ctx.staff.owner);
  const reception = actorOf(ctx.staff.reception);
  const assistant = actorOf(ctx.staff.assistant);
  const doctorIds = [ctx.doctorIds[0], ctx.doctorIds[1] ?? ctx.doctorIds[0]];
  const doctor = actorOf(doctorIds[0]);
  const service = (name: string) => {
    const found = ctx.servicesByName.get(name);
    if (!found) throw new Error(`demo service "${name}" is missing — this should never happen`);
    return found;
  };

  // The organisation's own day (Africa/Cairo), as the day board reads it — not the UTC day.
  const today = await invoiceService.organizationToday(ctx.organizationId);
  const bookingDay = addDays(today, 1);
  const book = async (body: Record<string, unknown>) => {
    // #108: part of the demo seed, so no initial-assignment evidence - the same reason the generic seed passes it.
    const booked = await appointmentService.createAppointment({ branch_id: ctx.branchId, room_id: ctx.roomId, date: bookingDay, duration: 30, source: 'phone', ...body }, reception, undefined, { synthetic: true });
    // The clinic's midnight can pass between reading `today` and this story's check-in, which would date the appointment the
    // clinic's today and send the check-in down the pay-first path (see `keepBookingAhead`). Asked live, per booking.
    const move = keepBookingAhead(bookingDay, await invoiceService.organizationToday(ctx.organizationId));
    if (move) await moves.moveAppointment(move, booked.id);
    return booked;
  };

  // ---- the patient and her coverage --------------------------------------------------------------------------------
  const patient = await patientService.createPatient(
    {
      branch_id: ctx.branchId,
      first_name: SHOWCASE_PATIENT.first_name,
      last_name: SHOWCASE_PATIENT.last_name,
      first_name_ar: SHOWCASE_PATIENT.first_name_ar,
      last_name_ar: SHOWCASE_PATIENT.last_name_ar,
      date_of_birth: '1986-03-14T00:00:00.000Z',
      gender: 'female',
      phone: SHOWCASE_PATIENT.phone,
      occupation: 'Architect',
      allergies: ['Penicillin'],
      chronic_conditions: ['Hypertension / ارتفاع ضغط الدم'],
      current_medications: ['Amlodipine 5 mg'],
      tags: ['demo'],
    },
    ctx.staff.reception,
    ctx.organizationId
  );
  await consentService.updateConsent(patient.id, { marketing_opt_in: true, marketing_method: 'in_person' }, owner, NO_META);

  const insurer = await insuranceCompanyService.createCompany({ ...SHOWCASE_INSURER }, ctx.organizationId);
  // Copay 20 % → the insurer carries 80 % of every procedure line (shared/billing-math.ts lineShares). The card is valid
  // well past the 30-day "expiring" window, so the coverage shows as valid and is never billed as cash.
  await coverageService.saveCoverage(
    patient.id,
    {
      file_type: 'insurance',
      insurance_company_id: insurer.id,
      insurance_class: 'B',
      policy_name: 'Family Gold',
      policy_number: 'SSI-DEMO-20431',
      member_number: 'M-7781-04',
      card_expiry: addDays(today, 300),
      copay_pct: 20,
      medication_copay_pct: 10,
      // 037 (MVP v1.33 §7 rule 13): an insurance file needs the patient's ID — a fictional one, saved on the patient.
      national_id: '1000000001',
      national_id_type: 'national_id',
    },
    owner,
    NO_META
  );

  // Catalogue entries give the findings their ICD-10 codes; an entry missing from an older demo falls back to free text.
  const catalogue = await clinicalCatalogService.findActiveByCodes(ctx.organizationId, ['K02.52', 'K04.02', 'K05.312']);
  const finding = (code: string, name: string, name_ar: string) => {
    const item = catalogue.get(code);
    return item ? { catalog_item_id: item.id } : { name, name_ar, code };
  };

  // ---- three weeks ago: the examination visit ----------------------------------------------------------------------
  const pastAppointment = await book({
    patient_id: patient.id, provider_id: doctor.id, start_time: '08:30', type: 'new', chief_complaint: 'Check-up and cleaning',
  });
  await appointmentService.transition(pastAppointment.id, 'checked_in', reception, 'all', { keepDay: true });
  const pastVisit = await encounterService.createEncounter(
    {
      appointment_id: pastAppointment.id,
      chief_complaint: 'Routine check-up; gums bleed when brushing, occasional pain on the lower right',
      examination_notes: 'Generalised plaque, localised deep pockets on the molars. Deep caries on 30 with lingering cold response.',
    },
    doctor
  );

  // The chart: the hooks create it as the visit opens; asking again is a no-op that returns it.
  const { chart } = await dentalService.ensureChart(patient.id, doctor, { source: 'hook', reason: `encounter:${pastVisit.id}` });
  const teeth: { id: string; tooth_number: number }[] = await dentalService.listTeethForChart(chart.id, doctor);
  const toothId = (n: number) => {
    const tooth = teeth.find((t) => t.tooth_number === n);
    if (!tooth) throw new Error(`tooth ${n} is missing from the showcase chart — this should never happen`);
    return tooth.id;
  };
  const encounter_id = pastVisit.id;
  await dentalService.setStatusBulk(chart.id, { status: 'missing', tooth_ids: SHOWCASE_MISSING_TEETH.map(toothId) }, doctor, NO_META);
  await dentalService.addCondition(
    toothId(14),
    { condition: 'caries', severity: 'moderate', surfaces: ['O', 'D'], surface_details: { O: { icdas: 3 }, D: { icdas: 5, radiographic_depth: 'D2' } }, encounter_id },
    doctor
  );
  await dentalService.addCondition(toothId(5), { condition: 'caries', severity: 'mild', surfaces: ['O'], surface_details: { O: { icdas: 2 } }, encounter_id }, doctor);
  await dentalService.addCondition(
    toothId(30),
    { condition: 'caries', severity: 'severe', surfaces: ['M', 'O'], surface_details: { M: { icdas: 6, radiographic_depth: 'D3' } }, encounter_id },
    doctor
  );
  await dentalService.addCondition(toothId(30), { condition: 'pulpitis', severity: 'severe', detail: 'irreversible', encounter_id }, doctor);
  await dentalService.addConditionsBulk(chart.id, { tooth_ids: [23, 24, 25, 26].map(toothId), condition: 'calculus', severity: 'mild', encounter_id }, doctor, NO_META);

  const { diagnosis: periodontitis } = await encounterService.addDiagnosis(
    pastVisit.id,
    { kind: 'diagnosis', type: 'primary', ...finding('K05.312', 'Chronic periodontitis, localized, moderate', 'التهاب دواعم السن المزمن، موضعي، متوسط'), tooth_numbers: [3, 14, 18, 30] },
    doctor,
    FINDING_ACCESS
  );
  await encounterService.addDiagnosis(
    pastVisit.id,
    { kind: 'diagnosis', type: 'secondary', ...finding('K04.02', 'Irreversible pulpitis', 'التهاب اللب غير العكوس'), tooth_numbers: [30] },
    doctor,
    FINDING_ACCESS
  );
  const { diagnosis: pastCaries } = await encounterService.addDiagnosis(
    pastVisit.id,
    { kind: 'diagnosis', type: 'secondary', ...finding('K02.52', 'Dental caries on pit and fissure surface penetrating into dentin', 'تسوس الأسنان على سطح الحفر والشقوق، يخترق العاج'), tooth_numbers: [12] },
    doctor,
    FINDING_ACCESS
  );

  // Work placed that day — with the dental hooks it lands on the chart as a crown and a filling. 051 (MVP v1.49 §9 rule
  // 26): each service names the diagnosis it treats (*Linked to*) — v1.53: a new clinic needs one (services need a diagnosis).
  await encounterService.addProcedure(pastVisit.id, { service_id: service('Scaling and polishing').id, diagnosis_id: periodontitis.id }, doctor, 'all');
  await encounterService.addProcedure(
    pastVisit.id,
    { service_id: service('Crown').id, tooth_number: 3, diagnosis_id: periodontitis.id, dental: { kind: 'crown', material_code: 'zirconia', shade: 'A2' } },
    doctor,
    'all'
  );
  await encounterService.addProcedure(
    pastVisit.id,
    { service_id: service('Composite filling').id, tooth_number: 12, tooth_surface: ['M'], diagnosis_id: pastCaries.id, dental: { kind: 'filling', material_code: 'composite', shade: 'A2' } },
    doctor,
    'all'
  );

  // The full periodontal exam: every present tooth, six sites each (the missing teeth start skipped).
  const exam = await perioService.startExam(patient.id, { encounter_id, notes: 'Full-mouth charting before periodontal therapy.' }, doctor);
  for (let tooth = 1; tooth <= 32; tooth += 1) {
    if (SHOWCASE_MISSING_TEETH.includes(tooth)) continue;
    await perioService.saveTooth(exam.id, tooth, showcaseToothBody(tooth), doctor);
  }
  await perioService.completeExam(exam.id, doctor);

  // The phased plan, presented and accepted chair-side.
  const plan = await treatmentPlanService.createPlan(
    { patient_id: patient.id, title: 'Periodontal therapy and restoration', encounter_id, provider_id: doctor.id, notes: 'Start with the root canal on 30.' },
    doctor
  );
  const urgent = await treatmentPlanService.addPhase(plan.id, { name: 'Phase 1 — Urgent care' }, doctor);
  const restore = await treatmentPlanService.addPhase(plan.id, { name: 'Phase 2 — Restoration' }, doctor);
  const maintain = await treatmentPlanService.addPhase(plan.id, { name: 'Phase 3 — Maintenance' }, doctor);
  await treatmentPlanService.addItem(urgent.id, { service_id: service('Root canal treatment').id, tooth_number: 30, dental_kind: 'root_canal' }, doctor);
  await treatmentPlanService.addItem(restore.id, { service_id: service('Crown').id, tooth_number: 30, dental_kind: 'crown' }, doctor);
  await treatmentPlanService.addItem(restore.id, { service_id: service('Composite filling').id, tooth_number: 5, tooth_surfaces: ['O'], dental_kind: 'filling' }, doctor);
  await treatmentPlanService.addItem(maintain.id, { service_id: service('Scaling and polishing').id, notes: 'Re-evaluate the pockets in three months.' }, doctor);
  await treatmentPlanService.presentPlan(plan.id, doctor);
  await treatmentPlanService.acceptPlan(plan.id, { acknowledgment_method: 'verbal', acknowledgment_note: 'Explained chair-side; agreed to start with tooth 30.' }, doctor);

  await encounterService.completeEncounter(pastVisit.id, {}, doctor, 'all');

  // The insurer invoice: issued, the patient pays half of her share by card, the insurer's share stays receivable.
  const { invoice } = await invoiceService.invoiceForEncounter(pastVisit.id, owner, NO_META);
  if (!invoice) throw new Error('the showcase visit produced no invoice — this should never happen');
  await invoiceService.issueInvoice(invoice.id, owner);
  const payment = await paymentService.createPayment(
    invoice.id,
    { amount: Math.max(1, Math.floor(Number(invoice.patient_total) / 2)), payment_method: 'card' },
    owner
  );

  await moves.backdate(addDays(today, -PAST_VISIT_DAYS_AGO), {
    appointmentId: pastAppointment.id, encounterId: pastVisit.id, invoiceId: invoice.id, paymentId: payment.id, examId: exam.id, planId: plan.id,
  });

  // ---- today: the open visit ---------------------------------------------------------------------------------------
  const visitAppointment = await book({
    patient_id: patient.id, provider_id: doctor.id, start_time: '10:00', type: 'follow_up', chief_complaint: 'Sensitivity to cold, upper right',
  });
  await appointmentService.transition(visitAppointment.id, 'checked_in', reception, 'all', { keepDay: true });
  const openVisit = await encounterService.createEncounter(
    {
      appointment_id: visitAppointment.id,
      chief_complaint: 'Sharp sensitivity to cold on the upper right for two weeks',
      examination_notes: 'Distal caries on 14 confirmed on the bitewing; no tenderness to percussion.',
    },
    doctor
  );
  // The assistant takes the vital signs before the dentist comes in (an in-progress visit takes an intake, rule 18).
  await intakeService.saveForEncounter(
    openVisit.id,
    {
      systolic: 128, diastolic: 82, pulse: 76, respiratory_rate: 16, temperature: 36.8, oxygen_saturation: 98,
      blood_glucose: 104, glucose_timing: 'random', weight: 64.5, height: 162, notes: 'Took her amlodipine this morning.',
    },
    assistant,
    { scope: 'all', widen: false }
  );
  await encounterService.addDiagnosis(openVisit.id, { kind: 'symptom', name: 'Sensitivity to cold', name_ar: 'حساسية للبرودة', tooth_numbers: [14] }, doctor, FINDING_ACCESS);
  const { diagnosis: caries } = await encounterService.addDiagnosis(
    openVisit.id,
    { kind: 'diagnosis', type: 'primary', ...finding('K02.52', 'Dental caries on pit and fissure surface penetrating into dentin', 'تسوس الأسنان على سطح الحفر والشقوق، يخترق العاج'), tooth_numbers: [14] },
    doctor,
    FINDING_ACCESS
  );
  // 051 (MVP v1.49 §9 rule 26): today's filling names the caries it treats.
  await encounterService.addProcedure(
    openVisit.id,
    {
      service_id: service('Composite filling').id, tooth_number: 14, tooth_surface: ['O', 'D'], diagnosis_id: caries.id,
      dental: { kind: 'filling', material_code: 'composite', shade: 'A2' },
    },
    doctor,
    'all'
  );

  // ---- today: the rest of the board --------------------------------------------------------------------------------
  const boardIds: string[] = [];
  for (let i = 0; i < Math.min(BOARD.length, ctx.otherPatientIds.length); i += 1) {
    const row = BOARD[i];
    const appointment = await book({
      patient_id: ctx.otherPatientIds[i], provider_id: doctorIds[row.doctor], start_time: row.time, type: row.type, chief_complaint: row.complaint,
    });
    if (row.status !== 'scheduled') await appointmentService.transition(appointment.id, row.status, reception, 'all', { keepDay: true });
    boardIds.push(appointment.id);
  }

  // Booked tomorrow (spec §8 rule 1: never a past time, even earlier today), now moved onto today's board.
  const todayIds = [visitAppointment.id, ...boardIds];
  for (const id of todayIds) await moves.moveAppointment(today, id);

  return {
    patient_id: patient.id,
    open_encounter_id: openVisit.id,
    perio_exam_id: exam.id,
    plan_id: plan.id,
    invoice_id: invoice.id,
    insurance_company_id: insurer.id,
    today,
    today_appointment_ids: todayIds,
  };
};
