/**
 * 026 (R30, D18, FR-053): creates a separate demo organisation — *Demo Dental Clinic* / عيادة الأسنان التجريبية —
 * with staff in every system role, fictional bilingual patients, and every kind of clinical and billing data the
 * guide's screenshots and the owner's staff training need: appointments (past and future), visits with findings,
 * dental-chart conditions and procedures, periodontal exams, treatment plans, invoices, payments, a credit note,
 * messages (log channel only), a segment and a campaign.
 *
 * Compiled into the image as `dist/cli/demo-clinic.js`; run on staging with:
 *   node dist/cli/demo-clinic.js [--size small|full] [--reset] [--showcase] [--json]
 *
 * 033 (T014): `--showcase` adds, after the generic content, the product tour's one rich patient story
 * (`demo/showcase.ts`: an insured patient with a full perio exam, an accepted phased plan, an issued insurer invoice and
 * an open visit today, plus a lively day board). `--json` prints one JSON line of ids instead of the human summary —
 * what the screenshot capture reads (never a password or secret; log lines go to stderr so stdout holds that line only).
 *
 * Idempotent by the organisation's fixed name: present without `--reset` ⇒ refuses ("already exists, use
 * --reset"); `--reset` deletes only that organisation's own *content* rows (children before parents, one
 * transaction) and rebuilds it fresh under the same organisation, branch and staff — the audit log is immutable
 * (a database trigger refuses UPDATE/DELETE outright, spec §17) so the organisation itself is never recreated.
 * `--size small` (≈ 10 patients) is what the test suite runs; the default, `full` (≈ 300 patients), is the real
 * training dataset.
 *
 * Refuses: a production deployment (`assertNotProduction`); a missing or weak `DEMO_PASSWORD`; any message
 * channel provider other than `log` (never risk a real WhatsApp/SMS/e-mail reaching a fictional recipient); and
 * `--reset` on anything but a local test database (`assertTestDatabaseOnly`, owner decision 2026-12-17, #108) — a
 * reset is an automated delete path, so building the demo on staging is fine and resetting it there is refused.
 * A demo that carries responsibility or financial-approval history is still refused, whatever the database: that
 * evidence is append-only and only the audited tenant erasure may retire it.
 */
import winston from 'winston';
import { env } from '../config/env';
import prisma from '../config/db';
import redis from '../config/redis';
import { logger } from '../config/logger';
import { assertNotProduction, assertTestDatabaseOnly } from '../shared/deployment';
import { isWeakPassword } from '../shared/weak-passwords';
import { addDays, nowInZone, parseDate } from '../shared/time';
import { keepBookingAhead, storyDays } from '../shared/demo-days';
import { closeAudit } from '../modules/audit/audit.queue';
// 079 (#284): the CLI loads the same hooks set the API does. Before this it hand-imported only the e-invoice seam (063),
// so the demo clinic this command seeds had no check-in desk-payment gate and no dental chart - a different demo from the
// one every suite that imports `src/app` builds.
import '../hooks';
import * as organizationService from '../modules/organization/organization.service';
import { withBypass } from '../shared/bypass';
import { runAsOrganization } from '../shared/request-context';
import * as branchService from '../modules/branch/branch.service';
import * as billingSettingsService from '../modules/billing-settings/billing-settings.service';
import * as roomService from '../modules/room/room.service';
import * as workingHoursService from '../modules/working-hours/working-hours.service';
import * as roleRepository from '../modules/role/role.repository';
import * as userRepository from '../modules/user/user.repository';
import * as identityService from '../modules/identity/identity.service';
import bcrypt from 'bcryptjs';
import * as serviceService from '../modules/service/service.service';
import * as patientService from '../modules/patient/patient.service';
import * as consentService from '../modules/consent/consent.service';
import * as appointmentService from '../modules/appointment/appointment.service';
import * as encounterService from '../modules/encounter/encounter.service';
import * as treatmentPlanService from '../modules/treatment-plan/treatment-plan.service';
import * as invoiceService from '../modules/invoice/invoice.service';
import * as paymentService from '../modules/payment/payment.service';
import * as invoiceCreditService from '../modules/invoice/invoice.credit';
import * as perioService from '../modules/perio/perio.service';
import * as messageService from '../modules/message/message.service';
import * as segmentService from '../modules/segment/segment.service';
import * as campaignService from '../modules/campaign/campaign.service';
import { runCampaignTick } from '../modules/campaign/campaign.runner';
import { nameOf, demoPhone } from './demo/names';
import { buildShowcase, type BackdateIds, type ShowcaseResult } from './demo/showcase';

/**
 * #260: the demo clinic is one place. Its organisation and its branch must agree on the country, and the branch phone must be a number of that country - the state
 * this file produced after two merges (Egyptian organisation, Saudi branch) is one the product cannot reach, and it was in the thing the owner looks at.
 */
export const DEMO_COUNTRY = 'EG';
/** `+20` and a national number beginning `0`, the same shape `demoPhone` uses: no such subscriber number exists to ring. */
export const DEMO_BRANCH_PHONE = '+200223456789';

export const ORG_NAME = 'Demo Dental Clinic';
export const ORG_NAME_AR = 'عيادة الأسنان التجريبية';
export const DEMO_DOMAIN = 'demo.clinic.test';

export class DemoClinicRefusal extends Error {}

export type DemoSize = 'small' | 'full';
export const SIZE_PATIENTS: Record<DemoSize, number> = { small: 10, full: 300 };

/** Spec §6 rule 7: 8+ characters with a lowercase, an uppercase and a digit (same rule `bootstrap.ts` checks). */
const meetsComplexity = (password: string): boolean =>
  password.length >= 8 && /[a-z]/.test(password) && /[A-Z]/.test(password) && /[0-9]/.test(password);

/** Exported so the test can check a bad `DEMO_PASSWORD` without setting `process.env`. */
export const assertStrongDemoPassword = (password: string | undefined): string => {
  if (!password) throw new DemoClinicRefusal('DEMO_PASSWORD is not set');
  if (!meetsComplexity(password)) throw new DemoClinicRefusal('DEMO_PASSWORD must be at least 8 characters with upper, lower and a digit');
  if (isWeakPassword(password)) throw new DemoClinicRefusal('DEMO_PASSWORD is too well-known — choose one nobody could guess');
  return password;
};

/**
 * 026 (R30): never risk a real message reaching one of the demo's fictional recipients — every channel provider
 * must be the log-only one. A pure function of the three provider values so the refusal is directly testable
 * without needing to re-validate the real (import-time) `env` singleton.
 */
export const assertLogOnlyChannels = (providers: { whatsapp: string; sms: string; email: string }): void => {
  const notLog = (Object.entries(providers) as [string, string][]).filter(([, v]) => v !== 'log').map(([k]) => k);
  if (notLog.length) {
    throw new DemoClinicRefusal(`every message channel provider must be "log" to run the demo clinic (not log: ${notLog.join(', ')})`);
  }
};

// ---- the generic organisation-cascade delete (--reset) ------------------------------------------------------------

type Tx = Parameters<Parameters<typeof prisma.$transaction>[0]>[0];

/**
 * Deletes every *content* row the demo clinic creates — patients onward — in FK-safe order (children before
 * parents), inside one transaction. A table with no direct `organization_id` (a line item scoped only through a
 * parent) is filtered through that relation instead. Cascades already handle `invoice_items` (on `Invoice`) and
 * `perio_tooth_readings`/`perio_sites`/`perio_assessments` (on `PerioExam`) — never deleted explicitly here.
 *
 * Deliberately stops short of the organisation, branch, staff and audit log: `audit_logs` has a database trigger
 * refusing UPDATE/DELETE outright (spec §17 — immutable, even for this command), and an audit row's
 * `organization_id` has an FK `Restrict`, so the organisation itself can never be deleted once anything has
 * happened in it. "Rebuilds" (R30) therefore means the same organisation, branch and staff, with fresh content —
 * not a new organisation id; `ensureOrganizationAndStaff` reuses what `--reset` leaves standing.
 */
export const resetDemoContent = async (organizationId: string, branchId: string): Promise<void> => {
  // #108: the seed used to write the initial-assignment evidence for every appointment it booked, and that evidence is append-only - a BEFORE
  // DELETE trigger refuses anything but the audited tenant erasure (migration 20261208130000). So the reset could never run on a demo the seed
  // itself built. The fix is upstream, not here: the seed's bookings are marked synthetic, so they write no initial-assignment row and the
  // trigger has nothing to block. These two refusals stay, because the guarantee they express is the schema's, and a demo that does carry
  // history - one built before this fix, or one where a person transferred a visit - is not something a demo command may erase.
  //
  // The cost, so nobody has to work it out from the data: every demo episode sits at revision 1 with an empty assignment timeline, which
  // production cannot produce, and after a trainee's first transfer the timeline starts at revision 2. Both transfer paths derive the next
  // revision from `care_episodes.revision`, so nothing breaks.
  const financialRequests = await prisma.careFinancialRequest.count({ where: { organization_id: organizationId } });
  if (financialRequests > 0) {
    throw new Error('Demo clinic contains immutable financial approval history; refusing to reset it. Rebuild it as a new demo organisation, or retire the demo through the audited tenant erasure (docs/operations).');
  }
  const assignmentHistory = await prisma.careEpisodeAssignmentHistory.count({ where: { organization_id: organizationId } });
  if (assignmentHistory > 0) {
    throw new Error('Demo clinic contains immutable visit responsibility history, written before the seed stopped recording it; refusing to reset it. Rebuild it as a new demo organisation, or retire the demo through the audited tenant erasure (docs/operations).');
  }
  await prisma.$transaction(
    async (tx: Tx) => {
    const org = { organization_id: organizationId };
    await tx.campaignRecipient.deleteMany({ where: { campaign: org } });
    await tx.message.deleteMany({ where: { patient: org } });
    await tx.campaign.deleteMany({ where: org });
    await tx.savedSegment.deleteMany({ where: org });
    await tx.marketingConsent.deleteMany({ where: { patient: org } });
    await tx.creditNote.deleteMany({ where: org });
    await tx.payment.deleteMany({ where: org });
    // 033 (T014): the showcase's insurer — an insurer payment (none is created, but staff may record one while
    // training) pins its allocations to invoices and itself to the company (cascades its allocations).
    await tx.insurerPaymentAllocation.deleteMany({ where: org });
    await tx.insurerPayment.deleteMany({ where: org });
    await tx.invoice.deleteMany({ where: org }); // cascades invoice_items
    await tx.plannedProcedure.deleteMany({ where: { treatment_phase: { treatment_plan: org } } });
    await tx.treatmentPhase.deleteMany({ where: { treatment_plan: org } });
    // 057: the agreement history pins its plan (the invoices that billed it are already gone).
    await tx.planAgreement.deleteMany({ where: org });
    await tx.treatmentPlan.deleteMany({ where: org });
    await tx.toothProcedure.deleteMany({ where: { tooth_record: { dental_chart: { patient: org } } } });
    await tx.toothCondition.deleteMany({ where: { tooth_record: { dental_chart: { patient: org } } } });
    await tx.toothRecord.deleteMany({ where: { dental_chart: { patient: org } } });
    await tx.dentalChart.deleteMany({ where: { patient: org } });
    await tx.diagnosis.deleteMany({ where: { patient: org } });
    await tx.perioExam.deleteMany({ where: { patient: org } }); // cascades readings/sites/assessment
    await tx.procedure.deleteMany({ where: { patient: org } });
    // 033 (T014): the showcase's open-visit intake (its appointment FK is Restrict) and its insurance coverage.
    await tx.visitIntake.deleteMany({ where: org });
    // Transfer offers are disposable only when no append-only assignment history pins them.
    await tx.careEpisodeTransferOffer.deleteMany({ where: org });
    await tx.careEpisode.deleteMany({ where: org });
    await tx.encounter.deleteMany({ where: org });
    await tx.appointment.deleteMany({ where: org });
    await tx.patientCoverage.deleteMany({ where: org });
    await tx.patient.deleteMany({ where: org });
    await tx.insuranceCompany.deleteMany({ where: org });
    await tx.service.deleteMany({ where: org });
    await tx.serviceCategory.deleteMany({ where: org });
    await tx.room.deleteMany({ where: { branch_id: branchId } });
    await tx.workingHours.deleteMany({ where: { branch_id: branchId } });
    await tx.holiday.deleteMany({ where: { branch_id: branchId } });
    },
    { timeout: 60_000 } // a full-size demo org has 300 patients' worth of rows to delete — the 5s Prisma default isn't enough.
  );
};

// ---- staff ----------------------------------------------------------------------------------------------------

const STAFF = [
  { slug: 'owner', role: 'owner', first: 'Hassan', first_ar: 'حسن', last: 'Al-Tamimi', last_ar: 'التميمي', provider: false },
  { slug: 'admin', role: 'admin', first: 'Mona', first_ar: 'منى', last: 'Al-Harthy', last_ar: 'الحارثي', provider: false },
  { slug: 'doctor1', role: 'doctor', first: 'Yara', first_ar: 'يارا', last: 'Al-Sinan', last_ar: 'السنان', provider: true },
  { slug: 'doctor2', role: 'doctor', first: 'Karim', first_ar: 'كريم', last: 'Al-Dabbagh', last_ar: 'الدباغ', provider: true },
  { slug: 'assistant', role: 'assistant', first: 'Huda', first_ar: 'هدى', last: 'Al-Najjar', last_ar: 'النجار', provider: false },
  { slug: 'reception', role: 'receptionist', first: 'Salma', first_ar: 'سلمى', last: 'Al-Bader', last_ar: 'البدر', provider: false },
  { slug: 'accountant', role: 'accountant', first: 'Tariq', first_ar: 'طارق', last: 'Al-Fawzan', last_ar: 'الفوزان', provider: false },
] as const;

interface BuiltStaff {
  [slug: string]: { id: string };
}

/** 026: like `bootstrap.ts`'s own Owner — the very first users of a fresh organisation, so there is no actor yet
 * to resolve roles against. `userRepository.create` is used directly (role assignment + password hashing),
 * bypassing `userService.createUser`'s actor-permission check (`resolveRoles`) for exactly that reason. */
const createStaff = async (organizationId: string, branchId: string, password: string): Promise<BuiltStaff> => {
  const roles = await Promise.all(STAFF.map((s) => roleRepository.findBySlug(organizationId, s.role)));
  const password_hash = await bcrypt.hash(password, 10);
  const out: BuiltStaff = {};
  for (let i = 0; i < STAFF.length; i += 1) {
    const s = STAFF[i];
    const role = roles[i];
    if (!role) throw new Error(`role "${s.role}" was not provisioned — this should never happen`);
    const created = await userRepository.create(
      {
        organization_id: organizationId,
        branch_id: branchId,
        email: `${s.slug}@${DEMO_DOMAIN}`,
        // 064: the demo staff sign in with a name too, derived from the demo address.
        username: await identityService.freeSignInName(`${s.slug}@${DEMO_DOMAIN}`),
        first_name: s.first,
        last_name: s.last,
        first_name_ar: s.first_ar,
        last_name_ar: s.last_ar,
        password_hash,
        is_provider: s.provider,
      },
      [role.id]
    );
    out[s.slug] = { id: created.id };
  }
  return out;
};

// ---- services ---------------------------------------------------------------------------------------------------

// Live walk 2026-10-20: each carries its dental kind and a length like the default catalogue's (service.seed.ts) — without
// a kind a root canal or crown never drew on the chart.
const SERVICES: readonly { name: string; name_ar: string; price: number; duration: number; dental_kind?: string }[] = [
  { name: 'Consultation', name_ar: 'استشارة', price: 50, duration: 20 },
  { name: 'Composite filling', name_ar: 'حشو تجميلي', price: 180, duration: 45, dental_kind: 'filling' },
  { name: 'Scaling and polishing', name_ar: 'تنظيف وتلميع', price: 150, duration: 30, dental_kind: 'scaling' },
  { name: 'Root canal treatment', name_ar: 'علاج عصب', price: 650, duration: 60, dental_kind: 'root_canal' },
  { name: 'Crown', name_ar: 'تلبيس', price: 900, duration: 60, dental_kind: 'crown' },
  { name: 'Extraction', name_ar: 'خلع', price: 200, duration: 30, dental_kind: 'extraction' },
];

// ---- the per-patient story -----------------------------------------------------------------------------------

const TIME_SLOTS = ['09:00', '09:30', '10:00', '10:30', '11:00', '11:30', '12:00', '13:00', '13:30', '14:00', '14:30', '15:00', '15:30', '16:00'];

/**
 * `createAppointment` refuses a date in the past (spec §8 rule 1 — a real booking can never predate "now"), so a
 * "three months in the past" visit cannot be booked directly at its intended calendar day. Every past patient is
 * instead booked today-or-later (`bookingDate`, always valid) and run through the full clinical/billing
 * services exactly as they would happen live — numbering, balances and audit entries all real — then one
 * `backdateStory` pass (below) moves the handful of "when" columns to the *display* day this function also
 * returns (`dayOffset`, -1..-90). No two patients ever share a (provider, day, time) booking slot: `TIME_SLOTS`
 * (14) × 2 providers = 28 bookable slots/day, so `wrap = floor(index / 28)` spends one more real day once a
 * day's slots are spent.
 */
export const slotOf = (index: number, doctorIds: readonly string[], today: string) => {
  const slotsPerDay = TIME_SLOTS.length * doctorIds.length;
  const wrap = Math.floor(index / slotsPerDay);
  // `+ 1`, not `+ 0`: booking "today" at a fixed 09:00 start could already be in the past by wall-clock time,
  // whatever hour this command happens to run at — tomorrow is always safely in the future.
  const bookingDate = addDays(today, wrap + 1);
  const start_time = TIME_SLOTS[Math.floor(index / doctorIds.length) % TIME_SLOTS.length];
  const provider_id = doctorIds[index % doctorIds.length];
  const dayOffset = -(1 + (index % 90));
  return { bookingDate, start_time, provider_id, dayOffset };
};

interface BuildCtx {
  organizationId: string;
  branchId: string;
  roomId: string;
  today: string;
  /** The clinic's own zone: the day every service the seed calls compares its bookings with. */
  timezone: string;
  doctorIds: readonly string[];
  ownerActor: { id: string; organization_id: string; branch_id: string };
  servicesByName: Map<string, { id: string; price: number }>;
}

/** Moves every "when this happened" column of one patient's story back to its intended display day — see
 * `slotOf`'s note. Always midnight UTC of that day; nobody trains on the time-of-day of a demo invoice. */
const backdateStory = async (displayDate: string, ids: BackdateIds) => {
  const at = parseDate(displayDate);
  await prisma.appointment.update({ where: { id: ids.appointmentId }, data: { date: at } });
  await prisma.encounter.update({ where: { id: ids.encounterId }, data: { encounter_date: at, start_time: at, end_time: at } });
  if (ids.invoiceId) await prisma.invoice.update({ where: { id: ids.invoiceId }, data: { invoice_date: at, issued_at: at } });
  if (ids.paymentId) await prisma.payment.update({ where: { id: ids.paymentId }, data: { payment_date: at } });
  if (ids.examId) await prisma.perioExam.update({ where: { id: ids.examId }, data: { exam_date: at } });
  if (ids.planId) await prisma.treatmentPlan.update({ where: { id: ids.planId }, data: { presented_at: at, accepted_at: at } });
};

/**
 * 033 (T014): the showcase's appointments for *today*. `createAppointment` refuses a past start time even on today's
 * date (spec §8 rule 1), and the day board needs some appointments earlier than whatever hour this command runs at —
 * so each is booked tomorrow, run through the real check-in / visit services, then moved onto today here: the same
 * calendar-day move `backdateStory` makes for a finished story, never a new booking that skips the service's checks.
 */
const moveAppointmentToDay = async (day: string, appointmentId: string) => {
  await prisma.appointment.update({ where: { id: appointmentId }, data: { date: parseDate(day) } });
};

/**
 * Keeps a story's booking ahead of the clinic's day after the clinic's midnight has passed under the seed — the day the
 * check-in and the desk-payment gate will read is asked for here, live, not taken from the seed's `today` (see
 * `keepBookingAhead` for what goes wrong without it). Moves nothing while the booking is still ahead, which is every seed
 * that does not outlive the clinic's midnight.
 */
const keepBookingAheadOfClinic = async (appointmentId: string, bookedDay: string, timezone: string) => {
  const move = keepBookingAhead(bookedDay, nowInZone(timezone).date);
  if (move) await moveAppointmentToDay(move, appointmentId);
};

/** Books, checks in, opens, treats and completes one visit — invoice, a payment and (every 5th patient) a credit
 * note. Every 3rd also gets a treatment plan; every 4th a periodontal exam. */
const runPatientStory = async (ctx: BuildCtx, index: number, patientId: string) => {
  const { bookingDate, start_time, provider_id, dayOffset } = slotOf(index, ctx.doctorIds, ctx.today);
  const doctorActor = { id: provider_id, organization_id: ctx.organizationId, branch_id: ctx.branchId };

  const appointment = await appointmentService.createAppointment(
    { branch_id: ctx.branchId, patient_id: patientId, provider_id, room_id: ctx.roomId, date: bookingDate, start_time, duration: 30, type: 'new' },
    ctx.ownerActor,
    undefined,
    { synthetic: true }
  );
  await keepBookingAheadOfClinic(appointment.id, bookingDate, ctx.timezone);
  await appointmentService.transition(appointment.id, 'checked_in', ctx.ownerActor, 'all', { keepDay: true });
  const encounter = await encounterService.createEncounter({ appointment_id: appointment.id, chief_complaint: 'Tooth pain, upper right' }, doctorActor);

  const { diagnosis: caries } = await encounterService.addDiagnosis(encounter.id, { kind: 'diagnosis', name: 'Dental caries', name_ar: 'تسوس الأسنان', tooth_numbers: [14] }, doctorActor, {
    scope: 'all', widen: false, canDiagnose: true,
  });

  // 051 (MVP v1.49 §9 rule 26): the filling names the caries it treats, so the demo shows *Linked to*.
  const filling = ctx.servicesByName.get('Composite filling')!;
  await encounterService.addProcedure(encounter.id, { service_id: filling.id, tooth_number: 14, diagnosis_id: caries.id }, doctorActor, 'all');

  let planId: string | undefined;
  if (index % 3 === 0) {
    const plan = await treatmentPlanService.createPlan({ patient_id: patientId, title: 'Full-mouth restoration', encounter_id: encounter.id, provider_id }, doctorActor);
    const phase = await treatmentPlanService.addPhase(plan.id, { name: 'Phase 1' }, doctorActor);
    const crown = ctx.servicesByName.get('Crown')!;
    await treatmentPlanService.addItem(phase.id, { service_id: crown.id, tooth_number: 15, estimated_price: crown.price }, doctorActor);
    await treatmentPlanService.presentPlan(plan.id, doctorActor);
    await treatmentPlanService.acceptPlan(plan.id, { acknowledgment_method: 'verbal' }, doctorActor);
    planId = plan.id;
  }

  let examId: string | undefined;
  if (index % 4 === 0) {
    const exam = await perioService.startExam(patientId, { encounter_id: encounter.id }, doctorActor);
    await perioService.saveTooth(exam.id, 14, { sites: { mb: { probing_depth: 3, gingival_margin: 0 }, b: { probing_depth: 2, gingival_margin: 0 } } }, doctorActor);
    await perioService.saveTooth(exam.id, 15, { sites: { mb: { probing_depth: 2, gingival_margin: 0 } } }, doctorActor);
    await perioService.completeExam(exam.id, doctorActor);
    examId = exam.id;
  }

  // todo-later F-016: every fourth visit (the ones that carry neither a plan nor an exam) ends with a follow-up to book, so the Follow-ups list and *Book follow-up* have rows in a demo.
  if (index % 4 === 1) {
    // 079: the follow-up save names the version it read, like every other edit of a record that already exists.
    const { updated_at: encounterVersion } = await prisma.encounter.findUniqueOrThrow({ where: { id: encounter.id }, select: { updated_at: true } });
    await encounterService.updateFollowUp(
      encounter.id,
      { follow_up_needed: true, follow_up_date: addDays(addDays(ctx.today, dayOffset), 14), follow_up_notes: 'Review the filling', expected_updated_at: encounterVersion.toISOString() },
      doctorActor,
      'all'
    );
  }

  await encounterService.completeEncounter(encounter.id, {}, doctorActor, 'all');

  let invoiceId: string | undefined;
  let paymentId: string | undefined;
  const { invoice } = await invoiceService.invoiceForEncounter(encounter.id, ctx.ownerActor, { ip_address: null, user_agent: null });
  if (invoice) {
    await invoiceService.issueInvoice(invoice.id, ctx.ownerActor);
    invoiceId = invoice.id;
    let balance = Number(invoice.patient_total);
    if (index % 5 === 0) {
      const credited = await invoiceCreditService.createCreditNote(invoice.id, { reason: 'Goodwill discount', patient_amount: 20 }, ctx.ownerActor);
      balance = Number(credited.invoice.patient_balance);
    }
    const share = index % 6 === 0 ? 0.5 : 1; // every 6th: a partial payment only (an outstanding balance).
    // The balance itself, never a rounded-up figure: a 150 fee with VAT is 172.50 (payment_exceeds_balance otherwise).
    const due = share === 1 ? Math.round(balance * 100) / 100 : Math.max(1, Math.floor(balance * share));
    const payment = await paymentService.createPayment(invoice.id, { amount: due, payment_method: index % 2 ? 'card' : 'cash' }, ctx.ownerActor);
    paymentId = payment.id;
  }

  await messageService.send(
    { patient_id: patientId, channel: 'whatsapp', body: 'Thank you for your visit — see you at your next appointment!' },
    { id: ctx.ownerActor.id, organization_id: ctx.organizationId, branch_id: ctx.branchId },
    { ip_address: null, user_agent: null }
  );

  await backdateStory(addDays(ctx.today, dayOffset), { appointmentId: appointment.id, encounterId: encounter.id, invoiceId, paymentId, examId, planId });
};

/** A future appointment only — no visit yet (D18: "one month of future appointments"). */
const runFutureAppointment = async (ctx: BuildCtx, index: number, patientId: string, daysAhead: number) => {
  const provider_id = ctx.doctorIds[index % ctx.doctorIds.length];
  const date = addDays(ctx.today, daysAhead);
  await appointmentService.createAppointment(
    { branch_id: ctx.branchId, patient_id: patientId, provider_id, room_id: ctx.roomId, date, start_time: TIME_SLOTS[index % TIME_SLOTS.length], duration: 30, type: 'follow_up' },
    ctx.ownerActor,
    undefined,
    { synthetic: true }
  );
};

// ---- building the organisation --------------------------------------------------------------------------------

export interface DemoClinicResult {
  organization_id: string;
  branch_id: string;
  patients: number;
  staff: string[];
  /** 033 (T014): the showcase story's ids — only with `--showcase`. */
  showcase?: ShowcaseResult;
}

/** The demo Owner's sign-in (the password is `DEMO_PASSWORD`, never printed). */
export const OWNER_EMAIL = `owner@${DEMO_DOMAIN}`;

/** What the generic content leaves for the showcase to build on. */
interface Populated {
  result: DemoClinicResult;
  ctx: BuildCtx;
  patientIds: string[];
}

/** The organisation, branch and staff — created once; reused across every `--reset` (audit-log immutability
 * means they can never be deleted — see `resetDemoContent`'s note). */
/** 028: the demo organisation is looked up by its fixed name before any organisation is known — the audited bypass client (a CLI). */
const findDemoOrganization = () => withBypass('demo-clinic', (client) => client.organization.findFirst({ where: { name: ORG_NAME } }));

/**
 * 065 requires the clinic and each member to opt in to private staff messages, and both columns default to false. Access to the
 * module is not a role grant at all: `staff_chat:read` and `staff_chat:send` enter a session from those two flags
 * (`permission.service.ts`), while `syncOwnerGrants` deliberately leaves them out of the role, so the seeded owner held
 * `staff_chat:manage` (the settings screen) and answered 403 to all six chat routes (#101). The demo exists to show the product
 * working, so it opts the clinic and its staff in - on the reset path too, so a demo built before this fix is repaired.
 */
const enableStaffChat = async (organizationId: string): Promise<void> => {
  await withBypass('demo-clinic', async (client) => {
    await client.organization.update({ where: { id: organizationId }, data: { staff_chat_enabled: true } });
    await client.user.updateMany({
      where: { organization_id: organizationId, email: { endsWith: `@${DEMO_DOMAIN}` } },
      data: { staff_chat_enabled: true },
    });
  });
};

/**
 * Exported for the tests that pin the `--reset` path: the command calls this for an organisation that already exists, and a test that targets
 * the repair inside this function calls it directly rather than rebuilding the whole demo to reach it (#108, the reset's own history refusal,
 * is fixed - the reset clears that history and refuses outside the test database).
 */
export const ensureOrganizationAndStaff = async (password: string): Promise<{ organizationId: string; branchId: string; staff: BuiltStaff }> => {
  const existing = await findDemoOrganization();
  if (existing) {
    const { branch, users } = await runAsOrganization(existing.id, async () => ({
      branch: await prisma.branch.findFirstOrThrow({ where: { organization_id: existing.id } }),
      users: await prisma.user.findMany({ where: { organization_id: existing.id, email: { endsWith: `@${DEMO_DOMAIN}` } }, select: { id: true, email: true } }),
    }));
    const staff: BuiltStaff = {};
    for (const s of STAFF) {
      const user = users.find((u) => u.email === `${s.slug}@${DEMO_DOMAIN}`);
      if (!user) throw new Error(`staff "${s.slug}" is missing from the existing "${ORG_NAME}" — this should never happen`);
      staff[s.slug] = { id: user.id };
    }
    await enableStaffChat(existing.id);
    return { organizationId: existing.id, branchId: branch.id, staff };
  }
  const organization = await organizationService.createOrganization({ name: ORG_NAME, name_ar: ORG_NAME_AR, timezone: 'Africa/Cairo', currency: 'EGP', country: DEMO_COUNTRY });
  return runAsOrganization(organization.id, async () => {
    const branch = await branchService.createBranch({ name: 'Main Branch', name_ar: 'الفرع الرئيسي', code: 'MAIN', country: DEMO_COUNTRY }, organization.id);
    const staff = await createStaff(organization.id, branch.id, password);
    await enableStaffChat(organization.id);
    return { organizationId: organization.id, branchId: branch.id, staff };
  });
};

const populateContent = async (organizationId: string, branchId: string, staff: BuiltStaff, size: DemoSize, now: () => Date): Promise<Populated> => {
  const ownerActor = { id: staff.owner.id, organization_id: organizationId, branch_id: branchId };
  const doctorIds = [staff.doctor1.id, staff.doctor2.id] as const;

  // Final walk 2026-10-23: a consultation fee and a branch phone, so the demo shows *Check in and pay* (037 — with every
  // fee 0 there was nothing to collect) and a message template can be sent (an empty {{branch_phone}} blocked sending).
  await branchService.updateBranch(branchId, { phone: DEMO_BRANCH_PHONE }, organizationId);
  await billingSettingsService.updateSettings({ default_new_consultation_fee: 150, default_follow_up_fee: 0 }, ownerActor, { ip_address: null, user_agent: null });

  const room = await roomService.createRoom(branchId, { name: 'Room 1', type: 'general' }, organizationId);
  for (let day = 0; day <= 6; day += 1) {
    await workingHoursService.createWorkingHours(branchId, { day_of_week: day, start_time: '08:00', end_time: '20:00', is_open: true }, organizationId);
  }

  const servicesByName = new Map<string, { id: string; price: number }>();
  for (const s of SERVICES) {
    const created = await serviceService.createService(
      { name: s.name, name_ar: s.name_ar, default_price: s.price, duration: s.duration, ...(s.dental_kind ? { dental_kind: s.dental_kind } : {}) },
      { organization_id: organizationId, branch_id: branchId }
    );
    servicesByName.set(s.name, { id: created.id, price: s.price });
  }

  // The clinic's own day, never UTC's: `appointmentService.transition` and `invoiceService.checkInPaymentDue` both compare a
  // booking with `nowInZone(<clinic zone>)`. Reading the zone is not enough on its own — the services read the clock when they
  // run, and this seed runs for minutes, so the clinic's midnight can pass under it and turn the day it booked as "tomorrow"
  // into the clinic's today. Every booking is therefore re-checked against the live clinic day before it is checked in
  // (`keepBookingAheadOfClinic`), which is what keeps the check-in off the pay-first path at any hour.
  const { timezone } = await prisma.organization.findUniqueOrThrow({ where: { id: organizationId }, select: { timezone: true } });
  const { today } = storyDays(now(), timezone);
  const ctx: BuildCtx = { organizationId, branchId, roomId: room.id, today, timezone, doctorIds, ownerActor, servicesByName };

  const total = SIZE_PATIENTS[size];
  const futureCount = 2;
  const pastCount = total - futureCount;

  // Rule 19 / D10: manual messages are capped at 30/minute per sender. runPatientStory sends one per patient, so at
  // `full` size (300) the loop must pace itself under that cap instead of bursting past it and failing outright.
  const MESSAGE_SENDS_PER_WINDOW = 25;
  let sendsInWindow = 0;
  const pauseForNextRateWindow = async () => {
    const msIntoMinute = Date.now() % 60_000;
    const msUntilNextMinute = 60_000 - msIntoMinute + 1_000; // +1s margin past the window boundary
    await new Promise((resolve) => setTimeout(resolve, msUntilNextMinute));
    sendsInWindow = 0;
  };

  const patientIds: string[] = [];
  for (let i = 0; i < pastCount; i += 1) {
    const name = nameOf(i);
    const patient = await patientService.createPatient(
      {
        branch_id: branchId, first_name: name.first, last_name: name.last, first_name_ar: name.first_ar, last_name_ar: name.last_ar,
        // 1960..1999 only (not the original `% 50`, which reached 2009 at `full` size's 300 patients and made some
        // of them a minor as of "today" — `assertEmergencyContactForMinor` then refuses the create since this seed
        // never supplies one). Capped at 1999 so every demo patient stays an adult indefinitely into the future.
        date_of_birth: `${1960 + (i % 40)}-0${1 + (i % 9)}-1${i % 2}T00:00:00.000Z`, gender: i % 2 ? 'female' : 'male', phone: demoPhone(i), tags: ['demo'],
      },
      staff.reception.id,
      organizationId
    );
    patientIds.push(patient.id);
    // Marketing consent (D18: a segment and a campaign need at least one eligible recipient — FR-056/§14 rule 19).
    await consentService.updateConsent(patient.id, { marketing_opt_in: true, marketing_method: 'in_person' }, ownerActor, { ip_address: null, user_agent: null });
    if (sendsInWindow >= MESSAGE_SENDS_PER_WINDOW) await pauseForNextRateWindow();
    await runPatientStory(ctx, i, patient.id);
    sendsInWindow += 1;
  }
  for (let i = 0; i < futureCount; i += 1) {
    const idx = pastCount + i;
    const name = nameOf(idx);
    const patient = await patientService.createPatient(
      {
        branch_id: branchId, first_name: name.first, last_name: name.last, first_name_ar: name.first_ar, last_name_ar: name.last_ar,
        date_of_birth: `1990-01-0${1 + i}T00:00:00.000Z`, gender: i % 2 ? 'female' : 'male', phone: demoPhone(idx), tags: ['demo'],
      },
      staff.reception.id,
      organizationId
    );
    patientIds.push(patient.id);
    await runFutureAppointment(ctx, idx, patient.id, 7 + i * 14);
  }

  // A segment of the demo's own patients (tagged `demo`) and a campaign sent from it (on the log channel only).
  const segment = await segmentService.createSegment(
    { name: 'Demo patients', description: 'Every patient this demo command created.', filters: { logic: 'and', conditions: [{ field: 'tags', operator: 'contains', value: 'demo' }] } },
    ownerActor
  );
  await campaignService.createCampaign(
    segment.id,
    { name: 'Welcome campaign', channel: 'whatsapp', content: { ar: { custom_message: 'مرحبًا بك في عيادتنا! نسعد بزيارتك دائمًا.' }, en: { custom_message: 'Welcome to our clinic! We are always glad to see you.' } } },
    ownerActor,
    { ip_address: null, user_agent: null }
  );
  await runCampaignTick(new Date(), { rate: total + 10 });

  return {
    result: { organization_id: organizationId, branch_id: branchId, patients: total, staff: STAFF.map((s) => `${s.slug}@${DEMO_DOMAIN}`) },
    ctx,
    patientIds,
  };
};

/** 033 (T014): the showcase story on top of the generic content, with the two date moves only this file may make. */
const addShowcase = ({ result, ctx, patientIds }: Populated, staff: BuiltStaff) =>
  buildShowcase(
    {
      organizationId: ctx.organizationId,
      branchId: ctx.branchId,
      roomId: ctx.roomId,
      doctorIds: ctx.doctorIds,
      staff: { owner: staff.owner.id, reception: staff.reception.id, assistant: staff.assistant.id },
      servicesByName: ctx.servicesByName,
      otherPatientIds: patientIds,
    },
    { backdate: backdateStory, moveAppointment: moveAppointmentToDay }
  ).then((showcase): DemoClinicResult => ({ ...result, patients: result.patients + 1, showcase }));

// ---- the public entry point ------------------------------------------------------------------------------------

export interface RunOptions {
  size?: DemoSize;
  reset?: boolean;
  password?: string;
  /** 033 (T014): also build the product tour's showcase story (`demo/showcase.ts`). */
  showcase?: boolean;
  /**
   * The clock the seed reads its calendar days from. The command omits it; a test pins it so the seed can be run as it was
   * on the night of 2026-12-18 — reading its `today` a second before the clinic's midnight and booking a second after it.
   */
  now?: () => Date;
}

/** The core of the command — no process I/O, directly testable. */
export const runDemoClinic = async (opts: RunOptions = {}): Promise<DemoClinicResult> => {
  // Owner decision, 2026-12-17 (#108): the reset is an automated delete path, and those run against the test database only. First statement in
  // the command, before it reads or writes anything, so a refusal leaves the clinic exactly as it was - and it fires on the request to reset,
  // not only when there is something to reset.
  if (opts.reset) assertTestDatabaseOnly('demo:clinic --reset');
  const size = opts.size ?? 'full';
  const password = assertStrongDemoPassword(opts.password ?? process.env.DEMO_PASSWORD);
  assertLogOnlyChannels({ whatsapp: env.WHATSAPP_PROVIDER, sms: env.SMS_PROVIDER, email: env.EMAIL_PROVIDER });

  const existing = await findDemoOrganization();
  if (existing && !opts.reset) throw new DemoClinicRefusal(`"${ORG_NAME}" already exists — use --reset to rebuild it`);

  const { organizationId, branchId, staff } = await ensureOrganizationAndStaff(password);
  return runAsOrganization(organizationId, async () => {
    if (existing) await resetDemoContent(organizationId, branchId);
    const populated = await populateContent(organizationId, branchId, staff, size, opts.now ?? (() => new Date()));
    return opts.showcase ? addShowcase(populated, staff) : populated.result;
  });
};

// ---- process entry point ----------------------------------------------------------------------------------------

export interface CliOptions extends RunOptions {
  /** 033 (T014): print one JSON line of ids (`jsonLineOf`) instead of the human summary. */
  json?: boolean;
}

/** The flags present, and only those — an absent flag is left out rather than set to `false`. */
export const parseArgs = (argv: string[]): CliOptions => {
  const sizeIndex = argv.indexOf('--size');
  const size = sizeIndex >= 0 ? (argv[sizeIndex + 1] as DemoSize) : undefined;
  if (size !== undefined && size !== 'small' && size !== 'full') throw new DemoClinicRefusal(`--size takes "small" or "full" (got "${size}")`);
  return {
    size,
    reset: argv.includes('--reset'),
    ...(argv.includes('--showcase') ? { showcase: true } : {}),
    ...(argv.includes('--json') ? { json: true } : {}),
  };
};

/**
 * 033 (T014): the one line `--json` prints — the ids the product-tour capture signs in with and opens. Ids and the Owner's
 * e-mail only: never the password or any other secret. The showcase ids are `null` without `--showcase`.
 */
export const jsonLineOf = (result: DemoClinicResult): string =>
  JSON.stringify({
    organization_id: result.organization_id,
    branch_id: result.branch_id,
    owner_email: OWNER_EMAIL,
    patient_id: result.showcase?.patient_id ?? null,
    open_encounter_id: result.showcase?.open_encounter_id ?? null,
    perio_exam_id: result.showcase?.perio_exam_id ?? null,
    plan_id: result.showcase?.plan_id ?? null,
    invoice_id: result.showcase?.invoice_id ?? null,
  });

/** `--json`: stdout carries that one line only — every log line (same format and redaction) goes to stderr instead. */
const logsToStderr = () => {
  logger.clear();
  logger.add(new winston.transports.Console({ stderrLevels: Object.keys(logger.levels) }));
};

const main = async () => {
  assertNotProduction('demo-clinic');
  try {
    const { json, ...opts } = parseArgs(process.argv.slice(2));
    if (json) logsToStderr();
    const result = await runDemoClinic(opts);
    if (json) {
      process.stdout.write(`${jsonLineOf(result)}\n`);
    } else {
      const showcase = result.showcase ? ` showcase_patient=${result.showcase.patient_id}` : '';
      console.log(`demo-clinic complete: organization=${result.organization_id} patients=${result.patients} staff=${result.staff.join(', ')}${showcase}`);
    }
  } catch (err) {
    console.error(`demo-clinic refused: ${err instanceof Error ? err.message : String(err)}`);
    process.exitCode = 1;
  }
};

if (require.main === module) {
  void main().finally(async () => {
    await closeAudit();
    await prisma.$disconnect();
    redis.disconnect();
    // 033: the message and campaign queues the stories touch keep connections open, so the process would never end
    // on its own (the capture stack waits for it) — everything is written by now, so exit explicitly.
    process.exit(process.exitCode ?? 0);
  });
}
