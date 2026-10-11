import { randomUUID } from 'crypto';
import type { $Enums } from '@prisma/client';
import { fromMinutes, parseDate, startOfDayInZone } from '../../src/shared/time';

/**
 * 026 (T067, R25): the row builders shared by every development-only data generator — `scripts/seed-report-demo.ts`
 * (the demo walk + the 025 volume year) and `scripts/perf-data.ts` (the D15 pilot-plus dataset). Pure functions only
 * (no Prisma, no I/O): a caller passes its own `GenCtx` and `Counters`, writes the rows itself (so each script keeps
 * its own chunking/transaction shape) and this module never decides *how much* to generate. Kept in `scripts/lib`
 * rather than `src/shared` — it is generator-only, development-time code with no place in the production bundle, and
 * `tests/architecture/layering.test.ts` only scans `src/`.
 */

export interface GenCtx {
  organization_id: string;
  branch_id: string;
  ownerId: string;
  timezone: string;
  /** The organisation's local "today" (`YYYY-MM-DD`), everything else is relative to it. */
  today: string;
  /** Prefix for every human-readable number this run creates (`patient_number`, `appointment_number`, …). */
  prefix: string;
}

// ---- small pure helpers -------------------------------------------------------------------------------------------

export const pad = (n: number, width: number): string => String(n).padStart(width, '0');
export const money = (cents: number): string => (cents / 100).toFixed(2);
export const percentOf = (cents: number, pct: number): number => Math.round((cents * pct) / 100);

/** A tiny LCG — the same sequence on every machine and every run, so a fixture is reproducible. */
export const createRng = (seed: number): (() => number) => {
  let state = seed;
  return () => {
    state = (state * 1_103_515_245 + 12_345) % 2_147_483_648;
    return state / 2_147_483_648;
  };
};

export const pickWith = <T>(random: () => number, items: readonly T[]): T => items[Math.floor(random() * items.length)];

/** Writes `rows` through `write` in chunks (2 000 per R25's `createMany` chunking), sequentially — never parallel,
 * so a resumed/partial run never races its own transactions. */
export const writeInChunks = async <T>(rows: readonly T[], write: (chunk: T[]) => Promise<unknown>, size = 2_000): Promise<void> => {
  for (let i = 0; i < rows.length; i += size) await write(rows.slice(i, i + size));
};

/** The pure split `writeInChunks` loops over — a caller that wants to `await` each chunk itself (e.g. a test timing
 * its own seed) uses this instead. */
export const chunkArray = <T>(items: readonly T[], size: number): T[][] =>
  Array.from({ length: Math.ceil(items.length / size) }, (_, i) => items.slice(i * size, (i + 1) * size));

export const timed = async <T>(label: string, run: () => Promise<T>): Promise<{ label: string; ms: number; value: T }> => {
  const started = process.hrtime.bigint();
  const value = await run();
  const ms = Number(process.hrtime.bigint() - started) / 1e6;
  return { label, ms: Math.round(ms), value };
};

/** A local day + minute-of-day as a UTC instant, the same way `appointment.service` reads the clinic's calendar day. */
export const instant = (ctx: Pick<GenCtx, 'timezone'>, day: string, minutes: number): Date =>
  new Date(startOfDayInZone(day, ctx.timezone).getTime() + minutes * 60_000);

/** One counter per row kind, each independent — a caller creates one per run so two runs (or two organisations in
 * the same process) never share a sequence. */
export const createCounters = () => {
  const values = { appointment: 0, encounter: 0, invoice: 0, payment: 0, credit: 0 };
  const next = (key: keyof typeof values) => (): number => {
    values[key] += 1;
    return values[key];
  };
  return {
    nextAppointment: next('appointment'),
    nextEncounter: next('encounter'),
    nextInvoice: next('invoice'),
    nextPayment: next('payment'),
    nextCredit: next('credit'),
  };
};
export type Counters = ReturnType<typeof createCounters>;

// ---- names / fixed vocabularies ------------------------------------------------------------------------------------

export const FIRST = ['Sara', 'Omar', 'Lina', 'Khalid', 'Noura', 'Faisal', 'Huda', 'Yousef', 'Reem', 'Majed', 'Dana', 'Turki'];
export const FIRST_AR = ['سارة', 'عمر', 'لينا', 'خالد', 'نورة', 'فيصل', 'هدى', 'يوسف', 'ريم', 'ماجد', 'دانة', 'تركي'];
export const LAST = ['Al-Harbi', 'Al-Qahtani', 'Al-Otaibi', 'Al-Shehri', 'Al-Zahrani', 'Al-Ghamdi'];
export const LAST_AR = ['الحربي', 'القحطاني', 'العتيبي', 'الشهري', 'الزهراني', 'الغامدي'];
export const SOURCES: ($Enums.ReferralSource | null)[] = ['walk_in', 'social_media', 'referral', 'insurance', 'advertising', 'other', null];
export const STATUS_MIX: $Enums.AppointmentStatus[] = [
  'completed', 'completed', 'completed', 'completed', 'completed', 'completed', 'completed', 'cancelled', 'no_show', 'confirmed',
];
export const PAYMENT_METHODS: $Enums.PaymentMethod[] = ['cash', 'card', 'bank_transfer', 'other'];

// ---- patients -------------------------------------------------------------------------------------------------------

export interface PatientRowOptions {
  noShows?: number;
  /** Defaults to `+9665` (Saudi mobile) — the only thing a caller overrides for a second organisation in one run. */
  phonePrefix?: string;
  /** Digits in `patient_number` after the prefix — 4 (DEMO-0001 style) unless a caller needs more (e.g. 20 000 rows). */
  numberWidth?: number;
}

export const patientRow = (
  ctx: Pick<GenCtx, 'organization_id' | 'branch_id' | 'ownerId' | 'prefix'>,
  n: number,
  registered: Date,
  options: PatientRowOptions = {}
) => {
  const f = n % FIRST.length;
  const l = (n * 7) % LAST.length;
  return {
    id: randomUUID(),
    branch_id: ctx.branch_id,
    organization_id: ctx.organization_id,
    patient_number: `${ctx.prefix}${pad(n, options.numberWidth ?? 4)}`,
    first_name: FIRST[f],
    last_name: LAST[l],
    first_name_ar: FIRST_AR[f],
    last_name_ar: LAST_AR[l],
    phone: `${options.phonePrefix ?? '+9665'}${pad(10_000_000 + n, 8)}`,
    gender: (n % 2 ? 'female' : 'male') as $Enums.Gender,
    date_of_birth: parseDate(`19${70 + (n % 30)}-0${1 + (n % 9)}-1${n % 9}`),
    referral_source: SOURCES[n % SOURCES.length],
    registration_date: registered,
    no_show_count: options.noShows ?? 0,
    created_by: ctx.ownerId,
  };
};

// ---- appointments / visits / reminders -------------------------------------------------------------------------------

export interface Booking {
  day: string;
  minutes: number;
  status: $Enums.AppointmentStatus;
  provider_id: string;
  patient_id: string;
  rescheduled_from?: string | null;
  rebooked_from?: string | null;
}

export const appointmentRow = (ctx: Pick<GenCtx, 'organization_id' | 'branch_id' | 'ownerId' | 'prefix'>, counters: Counters, b: Booking) => ({
  id: randomUUID(),
  branch_id: ctx.branch_id,
  organization_id: ctx.organization_id,
  patient_id: b.patient_id,
  provider_id: b.provider_id,
  appointment_number: `${ctx.prefix}A-${pad(counters.nextAppointment(), 6)}`,
  date: parseDate(b.day),
  start_time: fromMinutes(b.minutes),
  end_time: fromMinutes(b.minutes + 30),
  duration: 30,
  status: b.status,
  rescheduled_from: b.rescheduled_from ?? null,
  rebooked_from: b.rebooked_from ?? null,
  created_by: ctx.ownerId,
});

export const encounterRow = (
  ctx: Pick<GenCtx, 'organization_id' | 'branch_id' | 'ownerId' | 'prefix'>,
  counters: Counters,
  appointment: { id: string; patient_id: string; provider_id: string; date: Date },
  category: $Enums.VisitCategory
) => ({
  id: randomUUID(),
  branch_id: ctx.branch_id,
  organization_id: ctx.organization_id,
  appointment_id: appointment.id,
  patient_id: appointment.patient_id,
  provider_id: appointment.provider_id,
  encounter_number: `${ctx.prefix}E-${pad(counters.nextEncounter(), 6)}`,
  encounter_date: appointment.date,
  status: 'completed' as const,
  visit_category: category,
  created_by: ctx.ownerId,
});

export const reminderRow = (
  ctx: Pick<GenCtx, 'branch_id'>,
  appointment: { id: string; patient_id: string },
  phone: string,
  status: $Enums.MessageStatus
) => ({
  id: randomUUID(),
  branch_id: ctx.branch_id,
  patient_id: appointment.patient_id,
  template_type: 'appointment_reminder' as const,
  trigger: 'appointment_reminder_24h' as const,
  channel: 'whatsapp' as const,
  recipient: phone,
  body: 'Demo reminder',
  status,
  related_entity_type: 'appointment' as const,
  related_entity_id: appointment.id,
  language: 'ar',
});

// ---- invoices (§12 rule 15: totals, shares, VAT, balances and status kept consistent) ------------------------------

export const VAT_PCT = 15;

export interface PaymentPlan {
  cents: number;
  method: $Enums.PaymentMethod;
  day: string;
  /** A part refunded later. */
  refund?: { cents: number; day: string };
}

export interface InvoicePlan {
  patient_id: string;
  encounter_id?: string | null;
  treatment_plan_id?: string | null;
  issueDay: string;
  dueDay: string;
  lines: { description: string; service_id?: string | null; line_kind?: $Enums.LineKind; cents: number }[];
  /** Insured with a 20 % co-payment. */
  insurance_company_id?: string | null;
  payments?: PaymentPlan[];
  credit?: { cents: number; day: string };
  /** What the insurer has paid of its share (through an allocation). */
  insurerPaid?: number;
}

export interface Batch {
  invoices: object[];
  items: object[];
  payments: object[];
  credits: object[];
  /** Invoice id → its insurer balance (for allocations). */
  insurerOwed: Map<string, number>;
}

export const newBatch = (): Batch => ({ invoices: [], items: [], payments: [], credits: [], insurerOwed: new Map() });

export const planInvoice = (
  ctx: Pick<GenCtx, 'organization_id' | 'branch_id' | 'ownerId' | 'prefix' | 'today' | 'timezone'>,
  counters: Counters,
  batch: Batch,
  plan: InvoicePlan
): string => {
  const id = randomUUID();
  const insured = !!plan.insurance_company_id;
  let net = 0;
  let tax = 0;
  let patientTotal = 0;
  let insurerTotal = 0;
  for (const line of plan.lines) {
    const lineTax = percentOf(line.cents, VAT_PCT);
    const patientShare = insured ? percentOf(line.cents, 20) : line.cents;
    const patientTax = insured ? percentOf(patientShare, VAT_PCT) : lineTax;
    net += line.cents;
    tax += lineTax;
    patientTotal += patientShare + patientTax;
    insurerTotal += line.cents - patientShare + (lineTax - patientTax);
    batch.items.push({
      id: randomUUID(), invoice_id: id, service_id: line.service_id ?? null, line_kind: line.line_kind ?? 'procedure', description: line.description,
      quantity: 1, unit_price: money(line.cents), total: money(line.cents), patient_share: money(patientShare), insurer_share: money(line.cents - patientShare),
      patient_tax: money(patientTax), insurer_tax: money(lineTax - patientTax),
    });
  }
  let paid = 0;
  for (const payment of plan.payments ?? []) {
    const paymentId = randomUUID();
    paid += payment.cents;
    batch.payments.push({
      id: paymentId, organization_id: ctx.organization_id, invoice_id: id, patient_id: plan.patient_id, payment_number: `${ctx.prefix}P-${pad(counters.nextPayment(), 6)}`,
      amount: money(payment.cents), payment_method: payment.method, payment_date: parseDate(payment.day), received_by: ctx.ownerId,
    });
    if (payment.refund) {
      paid -= payment.refund.cents;
      batch.payments.push({
        id: randomUUID(), organization_id: ctx.organization_id, invoice_id: id, patient_id: plan.patient_id, payment_number: `${ctx.prefix}P-${pad(counters.nextPayment(), 6)}`,
        kind: 'refund', refund_of_payment_id: paymentId, amount: money(payment.refund.cents), payment_method: payment.method,
        payment_date: parseDate(payment.refund.day), refund_reason: 'Performance fixture refund', received_by: ctx.ownerId,
      });
    }
  }
  const credit = plan.credit?.cents ?? 0;
  if (plan.credit) {
    batch.credits.push({
      id: randomUUID(), organization_id: ctx.organization_id, invoice_id: id, credit_number: `${ctx.prefix}C-${pad(counters.nextCredit(), 6)}`, reason: 'Performance fixture credit',
      patient_amount: money(credit), patient_tax: money(Math.round((credit * VAT_PCT) / (100 + VAT_PCT))), created_by: ctx.ownerId,
      created_at: instant(ctx, plan.credit.day, 12 * 60),
    });
  }
  const insurerPaid = Math.min(plan.insurerPaid ?? 0, insurerTotal);
  const patientBalance = patientTotal - paid - credit;
  const insurerBalance = insurerTotal - insurerPaid;
  const owing = patientBalance > 0 || insurerBalance > 0;
  const status: $Enums.InvoiceStatus = !owing
    ? 'paid'
    : plan.dueDay < ctx.today
      ? 'overdue'
      : paid > 0 || insurerPaid > 0
        ? 'partially_paid'
        : 'issued';
  if (insurerBalance > 0) batch.insurerOwed.set(id, insurerBalance);
  batch.invoices.push({
    id, organization_id: ctx.organization_id, branch_id: ctx.branch_id, patient_id: plan.patient_id, encounter_id: plan.encounter_id ?? null,
    treatment_plan_id: plan.treatment_plan_id ?? null, invoice_number: `${ctx.prefix}I-${pad(counters.nextInvoice(), 6)}`, invoice_date: parseDate(plan.issueDay),
    due_date: parseDate(plan.dueDay), status, file_type: insured ? 'insurance' : 'cash', insurance_company_id: plan.insurance_company_id ?? null,
    copay_pct: insured ? '20.00' : null, vat_rate: money(VAT_PCT * 100), subtotal: money(net), tax_amount: money(tax), total: money(net + tax),
    patient_total: money(patientTotal), insurer_total: money(insurerTotal), patient_paid: money(paid), insurer_paid: money(insurerPaid),
    credit_patient: money(credit), patient_balance: money(patientBalance), insurer_balance: money(insurerBalance), paid_amount: money(paid + insurerPaid),
    balance: money(patientBalance + insurerBalance), issued_at: instant(ctx, plan.issueDay, 17 * 60), issued_by: ctx.ownerId, created_by: ctx.ownerId,
  });
  return id;
};

/** `prisma` is passed in rather than imported: this module has no Prisma client of its own (scripts open their own). */
export interface BatchWriter {
  invoiceCreateMany: (data: object[]) => Promise<unknown>;
  invoiceItemCreateMany: (data: object[]) => Promise<unknown>;
  paymentCreateMany: (data: object[]) => Promise<unknown>;
  creditNoteCreateMany: (data: object[]) => Promise<unknown>;
}

export const writeBatch = async (writer: BatchWriter, batch: Batch): Promise<void> => {
  await writeInChunks(batch.invoices, (rows) => writer.invoiceCreateMany(rows));
  await writeInChunks(batch.items, (rows) => writer.invoiceItemCreateMany(rows));
  await writeInChunks(batch.payments, (rows) => writer.paymentCreateMany(rows));
  await writeInChunks(batch.credits, (rows) => writer.creditNoteCreateMany(rows));
};
