import type { InvoiceStatus, MessageTrigger } from '@prisma/client';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, type SeededContext } from '../setup/auth';
import { seedOrganization } from '../../src/modules/communication/communication.service';
import { runTick } from '../../src/modules/communication/communication.triggers';
import { TRIGGERS, TRIGGER_DEFAULTS } from '../../src/modules/communication/communication.constants';
import { formatAmount, formatDate } from '../../src/shared/message-placeholders';
import { resetChannels } from '../../src/shared/channels';
import { parseDate } from '../../src/shared/time';

/**
 * 023 US6 T032 (MVP v1.18 §13 rules 11 and 14–17, FR-017–FR-019, research R5): the payment and follow-up messages of the
 * tick. *Invoice issued* (when switched on) after its delay, only while the invoice still owes a patient balance, once
 * per patient and issue day; *invoice overdue* on the exact day (due date + N days), one message per patient with the
 * sum of the balances reaching the mark and the total outstanding balance — the patient's share only — never again that
 * day or the next, inside the send window only; *follow-up due* on the follow-up date of a completed visit asking for
 * one, unless it is booked with the same provider or done, never for an inactive patient.
 *
 * Every test works on its own days (Asia/Riyadh, UTC+3); assertions are per patient.
 */

const at = (day: string, hhmm: string) => new Date(`${day}T${hhmm}:00+03:00`);
const SEED_AT = at('2030-01-01', '00:00');
const SAR = (amount: string) => formatAmount(amount, 'SAR', 'en');

describe('automatic payment and follow-up messages (the tick)', () => {
  let ctx: SeededContext;
  let n = 0;

  const newPatient = async (over: Record<string, unknown> = {}) => {
    n += 1;
    return (
      await prisma.patient.create({
        data: {
          branch_id: ctx.branchId, patient_number: `P-BF-${n}`, first_name: 'Faris', last_name: 'Omar', phone: `05${String(20_000_000 + n)}`,
          email: `faris${n}@example.com`, preferred_language: 'en', gender: 'male', date_of_birth: new Date('1980-01-01'), ...over,
        },
      })
    ).id;
  };

  /** An issued invoice with a patient share (and optionally an insurer share) and what is left of each. */
  const invoice = async (
    patient_id: string,
    o: { status?: InvoiceStatus; patient_total: number; patient_balance: number; insurer_balance?: number; issued_at?: Date; due_date?: string }
  ) => {
    n += 1;
    return (
      await prisma.invoice.create({
        data: {
          organization_id: ctx.organizationId, branch_id: ctx.branchId, patient_id, invoice_number: `INV-BF-${n}`, invoice_date: parseDate('2030-01-01'),
          status: o.status ?? 'issued', created_by: ctx.userId,
          total: o.patient_total + (o.insurer_balance ?? 0), patient_total: o.patient_total, insurer_total: o.insurer_balance ?? 0,
          patient_paid: o.patient_total - o.patient_balance, patient_balance: o.patient_balance, balance: o.patient_balance, insurer_balance: o.insurer_balance ?? 0,
          issued_at: o.issued_at ?? at('2030-01-01', '09:00'), due_date: o.due_date ? parseDate(o.due_date) : null,
        },
      })
    ).id;
  };

  /** A visit of `patient` with `provider` asking for a follow-up on `follow_up_date`. */
  const visit = async (patient_id: string, follow_up_date: string, over: Record<string, unknown> = {}) => {
    n += 1;
    return (
      await prisma.encounter.create({
        data: {
          branch_id: ctx.branchId, patient_id, provider_id: ctx.userId, created_by: ctx.userId, encounter_number: `ENC-BF-${n}`,
          encounter_date: parseDate('2030-09-01'), start_time: at('2030-09-01', '10:00'), status: 'completed', follow_up_needed: true,
          follow_up_date: parseDate(follow_up_date), ...over,
        },
      })
    ).id;
  };

  const book = async (patient_id: string, provider_id: string, day: string) => {
    n += 1;
    await prisma.appointment.create({
      data: {
        branch_id: ctx.branchId, patient_id, provider_id, created_by: ctx.userId, appointment_number: `APT-BF-${n}`, date: parseDate(day),
        start_time: '10:00', end_time: '10:30', duration: 30, status: 'scheduled', created_at: at('2030-09-01', '12:00'),
      },
    });
  };

  const messagesOf = (patient_id: string, trigger?: MessageTrigger) =>
    prisma.message.findMany({ where: { patient_id, ...(trigger ? { trigger } : {}) }, orderBy: [{ created_at: 'asc' }, { id: 'asc' }] });

  const setAutomation = (trigger: MessageTrigger, data: { is_enabled?: boolean; enabled_at?: Date | null; offset_minutes?: number }) =>
    prisma.messageAutomation.update({ where: { organization_id_trigger: { organization_id: ctx.organizationId, trigger } }, data });

  beforeAll(async () => {
    await resetDb();
    ctx = await seedOrgBranchAdmin();
    await seedOrganization(ctx.organizationId, SEED_AT);
    await prisma.organization.update({ where: { id: ctx.organizationId }, data: { currency: 'SAR' } });
  });
  beforeEach(async () => {
    resetChannels();
    for (const trigger of TRIGGERS) {
      const d = TRIGGER_DEFAULTS[trigger];
      await setAutomation(trigger, { is_enabled: d.is_enabled, offset_minutes: d.offset_minutes, enabled_at: d.is_enabled ? SEED_AT : null });
    }
  });
  afterAll(disconnectDb);

  describe('invoice issued', () => {
    it('is off by default (rule 14)', async () => {
      const patient = await newPatient();
      await invoice(patient, { patient_total: 300, patient_balance: 300, issued_at: at('2030-08-01', '09:00') });
      await runTick(at('2030-08-01', '10:00'));
      expect(await messagesOf(patient)).toHaveLength(0);
    });

    it('sends after the delay while the patient balance is still owed — once per patient and issue day; not when paid at the desk', async () => {
      await setAutomation('invoice_issued', { is_enabled: true, enabled_at: SEED_AT, offset_minutes: 60 });
      const owing = await newPatient();
      const first = await invoice(owing, { patient_total: 500, patient_balance: 500, issued_at: at('2030-08-05', '09:00') });
      await invoice(owing, { patient_total: 120, patient_balance: 120, issued_at: at('2030-08-05', '09:05') });
      const paid = await newPatient();
      await invoice(paid, { status: 'paid', patient_total: 400, patient_balance: 0, issued_at: at('2030-08-05', '09:00') });

      await runTick(at('2030-08-05', '09:59'));
      expect(await messagesOf(owing)).toHaveLength(0);

      await runTick(at('2030-08-05', '10:00'));
      await runTick(at('2030-08-05', '10:05'));
      await runTick(at('2030-08-06', '09:30'));
      const messages = await messagesOf(owing);
      expect(messages).toHaveLength(1);
      expect(messages[0]).toMatchObject({
        trigger: 'invoice_issued', template_type: 'payment_reminder', channel: 'whatsapp', status: 'queued', dedup_key: `inv:${owing}:2030-08-05`,
        related_entity_type: 'invoice', related_entity_id: first,
      });
      // `invoice_amount` = the invoice's patient share; `outstanding_balance` = everything the patient owes.
      expect(messages[0].body).toContain(`that ${SAR('500.00')} is due`);
      expect(messages[0].body).toContain(`balance is ${SAR('620.00')}`);
      expect(await messagesOf(paid)).toHaveLength(0);
    });

    it('waits for the send window and falls back to e-mail when WhatsApp is opted out', async () => {
      await setAutomation('invoice_issued', { is_enabled: true, enabled_at: SEED_AT, offset_minutes: 30 });
      const patient = await newPatient();
      await prisma.marketingConsent.create({ data: { patient_id: patient, whatsapp_opt_in: false } });
      await invoice(patient, { patient_total: 80, patient_balance: 80, issued_at: at('2030-08-10', '20:50') });
      await runTick(at('2030-08-10', '21:20'));
      expect(await messagesOf(patient)).toHaveLength(0);
      await runTick(at('2030-08-11', '08:00'));
      const [message] = await messagesOf(patient, 'invoice_issued');
      expect(message).toMatchObject({ channel: 'email', recipient: expect.stringMatching(/^faris\d+@example\.com$/), dedup_key: `inv:${patient}:2030-08-10` });
      expect(message.subject).toBe('Payment reminder from Test Clinic');
    });
  });

  describe('invoice overdue', () => {
    it('reminds once per patient on the exact day, with the sum of the balances reaching the mark and the total outstanding (patient share only)', async () => {
      const patient = await newPatient();
      // Due 13 August + 7 days = 20 August.
      await invoice(patient, { status: 'overdue', patient_total: 100, patient_balance: 100, insurer_balance: 400, due_date: '2030-08-13' });
      await invoice(patient, { status: 'partially_paid', patient_total: 100, patient_balance: 50.5, due_date: '2030-08-13' });
      await invoice(patient, { patient_total: 200, patient_balance: 200, due_date: '2030-08-17' });
      // Only an insurer share left → nothing to remind the patient of.
      await invoice(patient, { status: 'overdue', patient_total: 90, patient_balance: 0, insurer_balance: 300, due_date: '2030-08-13' });
      const single = await newPatient();
      const only = await invoice(single, { status: 'overdue', patient_total: 60, patient_balance: 60, due_date: '2030-08-13' });
      const paid = await newPatient();
      await invoice(paid, { status: 'paid', patient_total: 70, patient_balance: 0, due_date: '2030-08-13' });
      const inactive = await newPatient({ status: 'inactive' });
      await invoice(inactive, { status: 'overdue', patient_total: 80, patient_balance: 80, due_date: '2030-08-13' });

      await runTick(at('2030-08-20', '07:59'));
      expect(await messagesOf(patient)).toHaveLength(0);

      await runTick(at('2030-08-20', '08:00'));
      await runTick(at('2030-08-20', '08:01'));
      await runTick(at('2030-08-21', '08:00'));
      const messages = await messagesOf(patient);
      expect(messages).toHaveLength(1);
      expect(messages[0]).toMatchObject({
        trigger: 'invoice_overdue', template_type: 'payment_reminder', status: 'queued', channel: 'whatsapp', dedup_key: `od:${patient}:2030-08-20`,
        related_entity_type: null, related_entity_id: null,
      });
      expect(messages[0].body).toContain(`that ${SAR('150.50')} is due`);
      expect(messages[0].body).toContain(`balance is ${SAR('350.50')}`);

      const [one] = await messagesOf(single);
      expect(one).toMatchObject({ dedup_key: `od:${single}:2030-08-20`, related_entity_type: 'invoice', related_entity_id: only });
      expect(one.body).toContain(`that ${SAR('60.00')} is due`);
      expect(await messagesOf(paid)).toHaveLength(0);
      expect(await messagesOf(inactive)).toHaveLength(0);
    });

    it('follows the delay in days and sends nothing on a day whose window opened before the switch-on (§21 #11)', async () => {
      await setAutomation('invoice_overdue', { offset_minutes: 3 * 1440 });
      const patient = await newPatient();
      await invoice(patient, { status: 'overdue', patient_total: 40, patient_balance: 40, due_date: '2030-08-25' });
      await runTick(at('2030-08-27', '09:00'));
      expect(await messagesOf(patient)).toHaveLength(0);
      await runTick(at('2030-08-28', '09:00'));
      expect(await messagesOf(patient, 'invoice_overdue')).toHaveLength(1);

      const late = await newPatient();
      await invoice(late, { status: 'overdue', patient_total: 40, patient_balance: 40, due_date: '2030-08-26' });
      await setAutomation('invoice_overdue', { enabled_at: at('2030-08-29', '09:00') });
      await runTick(at('2030-08-29', '10:00'));
      await runTick(at('2030-08-30', '10:00'));
      expect(await messagesOf(late)).toHaveLength(0);
    });
  });

  describe('follow-up due', () => {
    it('messages a patient on the follow-up date unless booked with the same provider, done, or inactive', async () => {
      const other = await prisma.user.create({
        data: { organization_id: ctx.organizationId, branch_id: ctx.branchId, email: 'second.doctor@test.clinic', password_hash: 'x', first_name: 'Rana', last_name: 'Adel', is_provider: true },
      });
      const due = await newPatient();
      const dueVisit = await visit(due, '2030-09-10');
      const booked = await newPatient();
      await visit(booked, '2030-09-10');
      await book(booked, ctx.userId, '2030-09-12');
      const bookedElsewhere = await newPatient();
      await visit(bookedElsewhere, '2030-09-10');
      await book(bookedElsewhere, other.id, '2030-09-12');
      const done = await newPatient();
      await visit(done, '2030-09-10');
      await visit(done, '2030-09-10', { follow_up_needed: false, start_time: at('2030-09-05', '10:00'), encounter_date: parseDate('2030-09-05') });
      const inactive = await newPatient({ status: 'inactive' });
      await visit(inactive, '2030-09-10');
      const open = await newPatient();
      await visit(open, '2030-09-10', { status: 'in_progress' });
      const tomorrow = await newPatient();
      await visit(tomorrow, '2030-09-11');

      await runTick(at('2030-09-10', '08:00'));
      await runTick(at('2030-09-10', '08:01'));
      const messages = await messagesOf(due);
      expect(messages).toHaveLength(1);
      expect(messages[0]).toMatchObject({
        trigger: 'follow_up_due', template_type: 'follow_up', status: 'queued', channel: 'whatsapp', dedup_key: `fu:${due}:2030-09-10`,
        related_entity_type: 'encounter', related_entity_id: dueVisit,
      });
      expect(messages[0].body).toContain(`with Admin User (${formatDate('2030-09-10', 'en')})`);
      expect(await messagesOf(bookedElsewhere, 'follow_up_due')).toHaveLength(1);
      for (const patient of [booked, done, inactive, open, tomorrow]) expect(await messagesOf(patient)).toHaveLength(0);

      await runTick(at('2030-09-11', '08:00'));
      expect(await messagesOf(tomorrow, 'follow_up_due')).toHaveLength(1);
      expect(await messagesOf(due)).toHaveLength(1);
    });
  });
});
