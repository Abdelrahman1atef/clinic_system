import { Prisma } from '@prisma/client';
import prisma from '../../config/db';
import { OPEN_STATUSES } from '../invoice/invoice.repository';
import { DEFAULT_CONSENT } from '../consent/consent.constants';
import { PERSON_SELECT } from '../../shared/person';
import type { SegmentCondition, SegmentFilter, SegmentScalar } from '../../shared/segment-filters';
import { ACTIVE_PATIENT_STATUS, COMPLETED_VISIT_STATUS, OPEN_PLAN_STATUSES, UPCOMING_APPOINTMENT_STATUSES } from './segment.constants';
import type { ExportRow } from './segment.export';
import { amount as clinicAmount, clinicDigits } from '../../shared/currency-context';

/**
 * 024 research R3 (MVP v1.19 §14 rules 7, 10, 11): a validated filter compiled into ONE parameterised SQL query over the
 * organisation's active patients. Every value — the condition values, the organisation, the local date and time, the
 * time zone and the status lists — is a bound parameter (`Prisma.sql` / `Prisma.join`); the only SQL text taken from the
 * filter is chosen by its field and operator, which `shared/segment-filters.ts` `validateFilter` restricted to the
 * catalogue before this module ever sees them. Correlated subqueries (visits, balance, appointments, plans) appear only
 * for the conditions and columns that need them.
 */

/** Where and when a filter is evaluated (the organisation's time zone — §5). */
export interface EvaluationContext {
  organization_id: string;
  timezone: string;
  /** The organisation's local date, `YYYY-MM-DD`. */
  today: string;
  /** The organisation's local time, `HH:mm` (an appointment at or after it today is upcoming). */
  time: string;
}

const FROM = Prisma.sql`FROM patients p JOIN branches b ON b.id = p.branch_id LEFT JOIN marketing_consents mc ON mc.patient_id = p.id`;

const COMPARISON = { eq: Prisma.sql`=`, gt: Prisma.sql`>`, lt: Prisma.sql`<`, gte: Prisma.sql`>=`, lte: Prisma.sql`<=` } as const;
type Comparison = keyof typeof COMPARISON;
const isComparison = (op: string): op is Comparison => Object.prototype.hasOwnProperty.call(COMPARISON, op);

const sqlList = (values: readonly SegmentScalar[], wrap: (v: SegmentScalar) => Prisma.Sql = (v) => Prisma.sql`${v}`) => Prisma.join(values.map(wrap));
const asList = (value: unknown): SegmentScalar[] => (Array.isArray(value) ? (value as SegmentScalar[]) : [value as SegmentScalar]);
const lowered = (v: SegmentScalar) => Prisma.sql`lower(${v})`;

// ----- computed values (rule 7) -----------------------------------------------------------------------------------

/** Full years on the local date (`age` field by field, so 29 February turns a year older on 1 March in other years). */
const age = (ctx: EvaluationContext) => Prisma.sql`date_part('year', age(${ctx.today}::timestamp, p.date_of_birth::timestamp))`;
const totalVisits = Prisma.sql`(SELECT count(*) FROM encounters e WHERE e.patient_id = p.id AND e.status::text = ${COMPLETED_VISIT_STATUS})`;
const outstanding = Prisma.sql`COALESCE((SELECT sum(i.patient_balance) FROM invoices i
  WHERE i.patient_id = p.id AND i.status::text IN (${sqlList(OPEN_STATUSES)}) AND i.patient_balance > 0), 0)`;
const marketingOptIn = Prisma.sql`COALESCE(mc.marketing_opt_in, ${DEFAULT_CONSENT.marketing_opt_in})`;
/** `registration_date` is an instant (UTC): its local day in the organisation's zone. */
const registrationDay = (ctx: EvaluationContext) => Prisma.sql`((p.registration_date AT TIME ZONE 'UTC') AT TIME ZONE ${ctx.timezone})::date`;
/** `last_visit_date` holds the visit's own calendar day (`encounter_date`, stored at UTC midnight) — no zone shift (I10). */
const lastVisitDay = Prisma.sql`p.last_visit_date::date`;
const upcomingAppointment = (ctx: EvaluationContext) => Prisma.sql`EXISTS (SELECT 1 FROM appointments a
  WHERE a.patient_id = p.id AND a.status::text IN (${sqlList(UPCOMING_APPOINTMENT_STATUSES)})
  AND (a.date > ${ctx.today}::date OR (a.date = ${ctx.today}::date AND a.start_time >= ${ctx.time})))`;
const openPlan = Prisma.sql`EXISTS (SELECT 1 FROM treatment_plans tp WHERE tp.patient_id = p.id AND tp.status::text IN (${sqlList(OPEN_PLAN_STATUSES)}))`;
const hasTag = (v: SegmentScalar) => Prisma.sql`EXISTS (SELECT 1 FROM unnest(p.tags) AS t(tag) WHERE lower(btrim(t.tag)) = lower(${v}))`;

/** `eq` / `gt` / … against a number (or a 2-decimal amount). */
const compare = (expr: Prisma.Sql, op: string, value: unknown, cast: (v: SegmentScalar) => Prisma.Sql = (v) => Prisma.sql`${v}`): Prisma.Sql => {
  if (op === 'between') {
    const [from, to] = value as SegmentScalar[];
    return Prisma.sql`${expr} BETWEEN ${cast(from)} AND ${cast(to)}`;
  }
  if (!isComparison(op)) throw new Error(`segment: operator ${op} is not a comparison`);
  return Prisma.sql`${expr} ${COMPARISON[op]} ${cast(value as SegmentScalar)}`;
};

// 045 (§12 rule 36): a money value of a condition in the clinic currency's digits.
const amount = (v: SegmentScalar) => Prisma.sql`${clinicAmount(Number(v))}::numeric`;
const day = (v: SegmentScalar) => Prisma.sql`${v}::date`;

/** Date fields: a day comparison, a range, or a number of days before today (local days — rule 7). */
const dateCondition = (expr: Prisma.Sql, op: string, value: unknown, ctx: EvaluationContext): Prisma.Sql => {
  switch (op) {
    case 'more_than_days_ago':
      return Prisma.sql`${expr} < (${ctx.today}::date - ${value as number}::int)`;
    case 'within_days':
      return Prisma.sql`${expr} >= (${ctx.today}::date - ${value as number}::int)`;
    case 'is_null':
      return value === true ? Prisma.sql`${expr} IS NULL` : Prisma.sql`${expr} IS NOT NULL`;
    default:
      return compare(expr, op, value, day);
  }
};

/** `eq` one value / `in` a list. */
const oneOf = (expr: Prisma.Sql, op: string, value: unknown, wrap?: (v: SegmentScalar) => Prisma.Sql): Prisma.Sql =>
  op === 'in' ? Prisma.sql`${expr} IN (${sqlList(asList(value), wrap)})` : Prisma.sql`${expr} = ${(wrap ?? ((v) => Prisma.sql`${v}`))(value as SegmentScalar)}`;

const exists = (sql: Prisma.Sql, value: unknown) => (value === true ? sql : Prisma.sql`NOT ${sql}`);

/** One condition of the catalogue as a boolean SQL expression (a missing value never matches `eq` / `in` — rule 7). */
const conditionSql = (condition: SegmentCondition, ctx: EvaluationContext): Prisma.Sql => {
  const { field, operator: op, value } = condition;
  switch (field) {
    case 'gender':
      return oneOf(Prisma.sql`p.gender::text`, op, value);
    case 'age':
      return compare(age(ctx), op, value);
    case 'birth_month':
      return oneOf(Prisma.sql`extract(month from p.date_of_birth)`, op, value);
    case 'city':
      return oneOf(Prisma.sql`lower(btrim(p.city))`, op, value, lowered);
    case 'country':
      return oneOf(Prisma.sql`lower(btrim(p.country))`, op, value, lowered);
    case 'nationality':
      return oneOf(Prisma.sql`p.nationality::text`, op, value);
    case 'preferred_language':
      return oneOf(Prisma.sql`p.preferred_language`, op, value);
    case 'branch_id':
      return oneOf(Prisma.sql`p.branch_id`, op, value, (v) => Prisma.sql`${v}::uuid`);
    case 'tags':
      return op === 'not_contains' ? Prisma.sql`NOT ${hasTag(value as SegmentScalar)}` : hasTag(value as SegmentScalar);
    case 'referral_source':
      return oneOf(Prisma.sql`p.referral_source::text`, op, value);
    case 'registration_date':
      return dateCondition(registrationDay(ctx), op, value, ctx);
    case 'last_visit_date':
      return op === 'is_null' ? dateCondition(Prisma.sql`p.last_visit_date`, op, value, ctx) : dateCondition(lastVisitDay, op, value, ctx);
    case 'total_visits':
      return compare(totalVisits, op, value);
    case 'outstanding_balance':
      return compare(outstanding, op, value, amount);
    case 'marketing_opt_in':
      return Prisma.sql`${marketingOptIn} = ${value as boolean}`;
    case 'has_upcoming_appointment':
      return exists(upcomingAppointment(ctx), value);
    case 'has_open_treatment_plan':
      return exists(openPlan, value);
    default:
      throw new Error(`segment: unknown field ${String(field)}`);
  }
};

/** The organisation's active patients (rule 7), narrowed by the conditions joined with the filter's logic. */
export const whereOf = (filter: SegmentFilter, ctx: EvaluationContext): Prisma.Sql => {
  const base = Prisma.sql`b.organization_id = ${ctx.organization_id}::uuid AND p.status::text = ${ACTIVE_PATIENT_STATUS}`;
  if (filter.conditions.length === 0) return base;
  const parts = filter.conditions.map((c) => Prisma.sql`(${conditionSql(c, ctx)})`);
  return Prisma.sql`${base} AND (${Prisma.join(parts, filter.logic === 'OR' ? ' OR ' : ' AND ')})`;
};

// ----- reads ------------------------------------------------------------------------------------------------------

/** contracts/endpoints.md `PatientRow` as the database returns it (names joined by the service). */
export interface MatchedPatientRow {
  id: string;
  patient_number: string;
  first_name: string;
  middle_name: string | null;
  last_name: string;
  first_name_ar: string | null;
  middle_name_ar: string | null;
  last_name_ar: string | null;
  gender: string | null;
  age: number | null;
  phone: string;
  city: string | null;
  last_visit_date: string | null;
  total_visits: number;
  outstanding_balance: string;
  marketing_opt_in: boolean;
}

const ROW_COLUMNS = (ctx: EvaluationContext) => Prisma.sql`p.id, p.patient_number, p.first_name, p.middle_name, p.last_name,
  p.first_name_ar, p.middle_name_ar, p.last_name_ar, p.gender::text AS gender, ${age(ctx)}::int AS age, p.phone, p.city,
  to_char(p.last_visit_date, 'YYYY-MM-DD') AS last_visit_date, ${totalVisits}::int AS total_visits,
  round(${outstanding}::numeric, ${clinicDigits()}::int)::text AS outstanding_balance, ${marketingOptIn} AS marketing_opt_in`;

export const countMatching = async (filter: SegmentFilter, ctx: EvaluationContext): Promise<number> => {
  const [row] = await prisma.$queryRaw<{ count: number }[]>(Prisma.sql`SELECT count(*)::int AS count ${FROM} WHERE ${whereOf(filter, ctx)}`);
  return row?.count ?? 0;
};

/** A page of the matching patients, by patient number (rule 10's sample, a saved segment's patients). */
export const findMatching = (filter: SegmentFilter, ctx: EvaluationContext, page: { skip: number; take: number }) =>
  prisma.$queryRaw<MatchedPatientRow[]>(Prisma.sql`SELECT ${ROW_COLUMNS(ctx)} ${FROM} WHERE ${whereOf(filter, ctx)}
    ORDER BY p.patient_number, p.id LIMIT ${page.take} OFFSET ${page.skip}`);

/** What eligibility (research R4) needs of a matched patient: the recipient fields, the branch country, the stored flags. */
export interface CandidateRow {
  id: string;
  patient_number: string;
  preferred_language: string;
  phone: string | null;
  whatsapp_number: string | null;
  email: string | null;
  country: string | null;
  /** `null` = no consent record (the defaults apply). */
  whatsapp_opt_in: boolean | null;
  sms_opt_in: boolean | null;
  email_opt_in: boolean | null;
  marketing_opt_in: boolean | null;
}

/**
 * The matching patients with what eligibility needs, by patient number — only those with marketing consent when
 * `marketingOnly` (the preview's reach), every one otherwise (a campaign's start records the others as excluded).
 */
export const findCandidates = (filter: SegmentFilter, ctx: EvaluationContext, options: { marketingOnly: boolean }) =>
  prisma.$queryRaw<CandidateRow[]>(Prisma.sql`SELECT p.id, p.patient_number, p.preferred_language, p.phone, p.whatsapp_number, p.email,
    b.country, mc.whatsapp_opt_in, mc.sms_opt_in, mc.email_opt_in, mc.marketing_opt_in
    ${FROM} WHERE ${whereOf(filter, ctx)} ${options.marketingOnly ? Prisma.sql`AND ${marketingOptIn} = ${true}` : Prisma.empty}
    ORDER BY p.patient_number, p.id`);

/** Rule 10: the matching patients who agreed to marketing (the preview's per-channel reach). */
export const findMarketingCandidates = (filter: SegmentFilter, ctx: EvaluationContext) => findCandidates(filter, ctx, { marketingOnly: true });

/**
 * Rule 11: the export's rows, by patient number — the matching patients (only those with marketing consent when
 * `marketingOnly`), at most `limit` (the service asks for one more than the cap to tell "too many"). Consent flags with
 * the defaults applied for a patient without a record.
 */
export const findExportRows = (filter: SegmentFilter, ctx: EvaluationContext, marketingOnly: boolean, limit: number) =>
  prisma.$queryRaw<ExportRow[]>(Prisma.sql`SELECT p.patient_number, p.first_name, p.middle_name, p.last_name, p.first_name_ar, p.middle_name_ar,
    p.last_name_ar, p.gender::text AS gender, ${age(ctx)}::int AS age, to_char(p.date_of_birth, 'YYYY-MM-DD') AS date_of_birth, p.phone,
    p.whatsapp_number, p.email, p.city, p.country, p.nationality::text AS nationality, p.preferred_language, p.tags,
    p.referral_source::text AS referral_source, to_char(${registrationDay(ctx)}, 'YYYY-MM-DD') AS registration_date,
    to_char(p.last_visit_date, 'YYYY-MM-DD') AS last_visit_date, ${totalVisits}::int AS total_visits,
    round(${outstanding}::numeric, ${clinicDigits()}::int)::text AS outstanding_balance,
    COALESCE(mc.whatsapp_opt_in, ${DEFAULT_CONSENT.whatsapp_opt_in}) AS whatsapp_opt_in,
    COALESCE(mc.sms_opt_in, ${DEFAULT_CONSENT.sms_opt_in}) AS sms_opt_in,
    COALESCE(mc.email_opt_in, ${DEFAULT_CONSENT.email_opt_in}) AS email_opt_in,
    ${marketingOptIn} AS marketing_opt_in
    ${FROM} WHERE ${whereOf(filter, ctx)} ${marketingOnly ? Prisma.sql`AND ${marketingOptIn} = ${true}` : Prisma.empty}
    ORDER BY p.patient_number, p.id LIMIT ${limit}`);

// ----- known values (rule 10) ---------------------------------------------------------------------------------------

const ACTIVE_OF = (organization_id: string) => Prisma.sql`b.organization_id = ${organization_id}::uuid AND p.status::text = ${ACTIVE_PATIENT_STATUS}`;

/**
 * Distinct values ignoring capitals and surrounding spaces, each shown in its most frequent spelling (trimmed), the most
 * common first (ties alphabetically), at most `limit`. `values` is a SQL expression over `p` (and the `FROM` extras).
 */
const spellings = async (value: Prisma.Sql, from: Prisma.Sql, organization_id: string, limit: number): Promise<string[]> => {
  const rows = await prisma.$queryRaw<{ value: string }[]>(Prisma.sql`
    WITH spelled AS (
      SELECT lower(btrim(${value})) AS k, btrim(${value}) AS v, count(*)::int AS n
      ${from} WHERE ${ACTIVE_OF(organization_id)} AND btrim(coalesce(${value}, '')) <> ''
      GROUP BY 1, 2
    ), ranked AS (
      SELECT k, v, sum(n) OVER (PARTITION BY k) AS total, row_number() OVER (PARTITION BY k ORDER BY n DESC, v) AS rn FROM spelled
    )
    SELECT v AS value FROM ranked WHERE rn = 1 ORDER BY total DESC, v LIMIT ${limit}`);
  return rows.map((r) => r.value);
};

const PATIENTS_OF_ORG = Prisma.sql`FROM patients p JOIN branches b ON b.id = p.branch_id`;
const PATIENT_TAGS_OF_ORG = Prisma.sql`FROM patients p JOIN branches b ON b.id = p.branch_id CROSS JOIN LATERAL unnest(p.tags) AS t(tag)`;

export const findCities = (organization_id: string, limit: number) => spellings(Prisma.sql`p.city`, PATIENTS_OF_ORG, organization_id, limit);
export const findCountries = (organization_id: string, limit: number) => spellings(Prisma.sql`p.country`, PATIENTS_OF_ORG, organization_id, limit);
export const findTags = (organization_id: string, limit: number) => spellings(Prisma.sql`t.tag`, PATIENT_TAGS_OF_ORG, organization_id, limit);

/** ISO codes are stored upper-case: grouped as they are, the most common first. */
export const findNationalities = async (organization_id: string, limit: number): Promise<string[]> => {
  const rows = await prisma.$queryRaw<{ value: string }[]>(Prisma.sql`
    SELECT p.nationality::text AS value ${PATIENTS_OF_ORG}
    WHERE ${ACTIVE_OF(organization_id)} AND p.nationality IS NOT NULL
    GROUP BY 1 ORDER BY count(*) DESC, 1 LIMIT ${limit}`);
  return rows.map((r) => r.value);
};

/** Every branch of the organisation (a closed one still filters its patients — spec *Edge Cases*). */
export const findBranches = (organization_id: string) =>
  prisma.branch.findMany({ where: { organization_id }, select: { id: true, name: true, name_ar: true }, orderBy: [{ is_main: 'desc' }, { name: 'asc' }] });

// ----- saved segments (rule 9, research R5) --------------------------------------------------------------------------

const SEGMENT_SELECT = {
  id: true,
  name: true,
  description: true,
  filters: true,
  patient_count: true,
  counted_at: true,
  created_at: true,
  updated_at: true,
  creator: { select: PERSON_SELECT },
  updater: { select: PERSON_SELECT },
} satisfies Prisma.SavedSegmentSelect;

export type SegmentRow = Prisma.SavedSegmentGetPayload<{ select: typeof SEGMENT_SELECT }>;

export interface SegmentData {
  name: string;
  description: string | null;
  filters: SegmentFilter;
}

const json = (filter: SegmentFilter) => filter as unknown as Prisma.InputJsonValue;

/** The name index (`lower(name)` per organisation among segments not deleted) refused the write. */
export const isNameTaken = (err: unknown): boolean => err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002';

export const create = (organization_id: string, data: SegmentData, count: { patient_count: number; counted_at: Date }, created_by: string) =>
  prisma.savedSegment.create({
    data: { organization_id, name: data.name, description: data.description, filters: json(data.filters), ...count, created_by },
    select: SEGMENT_SELECT,
  });

export const update = (
  id: string, data: Partial<SegmentData>, count: { patient_count: number; counted_at: Date } | null, updated_by: string
) =>
  prisma.savedSegment.update({
    where: { id },
    data: {
      ...(data.name !== undefined ? { name: data.name } : {}),
      ...(data.description !== undefined ? { description: data.description } : {}),
      ...(data.filters !== undefined ? { filters: json(data.filters) } : {}),
      ...(count ?? {}),
      updated_by,
    },
    select: SEGMENT_SELECT,
  });

/** Rule 9: hidden from now on, kept for the campaigns that used it. */
export const softDelete = (id: string, now: Date) =>
  prisma.savedSegment.update({ where: { id }, data: { deleted_at: now }, select: { id: true, deleted_at: true } });

/** A segment of the organisation that is not deleted (another organisation's or a deleted one looks absent). */
export const findById = (id: string, organization_id: string) =>
  prisma.savedSegment.findFirst({ where: { id, organization_id, deleted_at: null }, select: SEGMENT_SELECT });

/**
 * Rule 9: opening a segment stores its count and when. A computed cache, not an edit — `updated_at` keeps the time the
 * segment itself last changed.
 */
export const storeCount = (id: string, patient_count: number, counted_at: Date, updated_at: Date) =>
  prisma.savedSegment.update({ where: { id }, data: { patient_count, counted_at, updated_at }, select: SEGMENT_SELECT });

export interface SegmentListQuery {
  q?: string;
  skip: number;
  take: number;
}

/** The organisation's segments not deleted, newest first; `q` searches the name ignoring capitals. */
export const list = (organization_id: string, query: SegmentListQuery) => {
  const where: Prisma.SavedSegmentWhereInput = {
    organization_id,
    deleted_at: null,
    ...(query.q ? { name: { contains: query.q, mode: 'insensitive' } } : {}),
  };
  return Promise.all([
    prisma.savedSegment.findMany({ where, select: SEGMENT_SELECT, orderBy: [{ created_at: 'desc' }, { id: 'desc' }], skip: query.skip, take: query.take }),
    prisma.savedSegment.count({ where }),
  ]);
};

/** The organisation's time zone (§5, default `Asia/Riyadh`). */
export const findOrganizationTimezone = async (organization_id: string): Promise<string | null> =>
  (await prisma.organization.findUnique({ where: { id: organization_id }, select: { timezone: true } }))?.timezone ?? null;
