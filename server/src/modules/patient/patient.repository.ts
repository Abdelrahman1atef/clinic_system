import { $Enums, Prisma } from '@prisma/client';
import prisma from '../../config/db';
import type { PatientPhoneNeedle } from '../../shared/phone';
import { beforeDateAndTime, beforeTimestamp, type TimelinePage } from '../../shared/timeline-page';

const APPOINTMENT_SELECT = {
  id: true, appointment_number: true, date: true, start_time: true, end_time: true, type: true, status: true, priority: true, chief_complaint: true,
  cancellation_reason: true, created_at: true, updated_at: true,
  provider: { select: { id: true, first_name: true, last_name: true, first_name_ar: true, last_name_ar: true } },
} as const;

export const create = (data: Prisma.PatientUncheckedCreateInput) => prisma.patient.create({ data });

/** 047 (MVP v1.45 §6 rule 35): one branch's patients, or — `null` — the clinic's (the patient file is clinic-wide). */
const inBranch = (branch_id: string | null, organization_id: string): Prisma.PatientWhereInput =>
  branch_id ? { branch_id } : { branch: { organization_id } };

export const findMany = (branch_id: string | null, organization_id: string, skip: number, take: number) =>
  prisma.patient.findMany({ where: { ...inBranch(branch_id, organization_id), status: 'active' }, skip, take, orderBy: { created_at: 'desc' } });

/** Full profile, scoped to the organisation, with the five most recent appointments. */
export const findById = (id: string, organization_id: string) =>
  prisma.patient.findFirst({
    where: { id, branch: { organization_id } },
    include: { appointments: { take: 5, orderBy: [{ date: 'desc' }, { start_time: 'desc' }], select: APPOINTMENT_SELECT } },
  });

/** The patient record alone (021 hub summary): no appointments — those are a part of their own. */
export const findRecord = (id: string, organization_id: string) => prisma.patient.findFirst({ where: { id, branch: { organization_id } } });

export const update = (id: string, data: Prisma.PatientUncheckedUpdateInput) => prisma.patient.update({ where: { id }, data });

/** Audit C4-27: the update only when the file is still at the version the writer read - `null` when someone changed it first. */
export const updateIfCurrent = async (id: string, expected: Date, data: Prisma.PatientUncheckedUpdateInput) => {
  const claimed = await prisma.patient.updateMany({ where: { id, updated_at: expected }, data: data as Prisma.PatientUncheckedUpdateManyInput });
  return claimed.count === 1 ? prisma.patient.findUniqueOrThrow({ where: { id } }) : null;
};

export const softDelete = (id: string) => prisma.patient.update({ where: { id }, data: { status: 'inactive' } });

const BIRTH_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
/** Words of a full-name query matched one by one (a name has at most a few; more is not a name). */
const MAX_NAME_WORDS = 4;

/**
 * 021 US21 (FR-128–FR-130, §7 rule 14, R36): every arm the header and full search share — names (incl. middle,
 * EN/AR), file number, national ID, email, every phone canonically (`phone_normalized` covers `phone`;
 * `phone_secondary_normalized` / `whatsapp_normalized` cover the other two — the raw `phone` arm stays for rows
 * without a canonical form), and the exact date of birth when the query is a `YYYY-MM-DD` date.
 */
const matchArms = (query: string, phoneNeedles: readonly PatientPhoneNeedle[], matchingTags: string[]): Prisma.PatientWhereInput[] => {
  const arms: Prisma.PatientWhereInput[] = [
    { first_name: { contains: query, mode: 'insensitive' } },
    { last_name: { contains: query, mode: 'insensitive' } },
    { middle_name: { contains: query, mode: 'insensitive' } },
    { first_name_ar: { contains: query } },
    { last_name_ar: { contains: query } },
    { middle_name_ar: { contains: query } },
    { email: { contains: query, mode: 'insensitive' } },
    { national_id: { contains: query } },
    { patient_number: { contains: query, mode: 'insensitive' } },
    { phone: { contains: query } },
    // 026 (D21, FR-048, §7 rule 14): the clinic's old file number — exact, case-insensitive (never a partial match).
    { previous_file_number: { equals: query, mode: 'insensitive' } },
    ...phoneNeedles.map<Prisma.PatientWhereInput>(({ value, country, prefix }) => {
      const match = prefix ? { startsWith: value } : { contains: value };
      return {
        ...(country ? { branch: { country: { equals: country, mode: 'insensitive' } } } : {}),
        OR: [{ phone_normalized: match }, { phone_secondary_normalized: match }, { whatsapp_normalized: match }],
      };
    }),
    ...(matchingTags.length ? [{ tags: { hasSome: matchingTags } }] : []),
  ];
  if (BIRTH_DATE_RE.test(query)) {
    const dob = new Date(`${query}T00:00:00.000Z`);
    if (!Number.isNaN(dob.getTime())) arms.push({ date_of_birth: dob });
  }
  // 044 (found by the e2e reception journey): a full name — "Lina Saleh", "Saleh Lina", "لينا صالح" — matches when every
  // word is in one of the name fields; matched as a whole it never could, since no single field holds it.
  const words = query.trim().split(/\s+/).filter(Boolean);
  if (words.length > 1 && words.length <= MAX_NAME_WORDS) {
    arms.push({
      AND: words.map((word) => ({
        OR: [
          { first_name: { contains: word, mode: 'insensitive' } },
          { middle_name: { contains: word, mode: 'insensitive' } },
          { last_name: { contains: word, mode: 'insensitive' } },
          { first_name_ar: { contains: word } },
          { middle_name_ar: { contains: word } },
          { last_name_ar: { contains: word } },
        ],
      })),
    });
  }
  return arms;
};

/** 065: free-text searches consider a literal fragment of a tag. The explicit tag filter still matches whole tags. */
const partialTagSpellings = async (organization_id: string, query: string): Promise<string[]> => {
  if (!query.trim()) return [];
  const rows = await prisma.$queryRaw<{ tag: string }[]>`
    SELECT DISTINCT t.tag FROM patients p CROSS JOIN LATERAL unnest(p.tags) AS t(tag)
    WHERE p.organization_id = ${organization_id}::uuid AND strpos(lower(t.tag), lower(${query.trim()})) > 0`;
  return rows.map((row) => row.tag);
};

/** Quick search: names use ILIKE (served by the §19 trigram index), identifiers use prefix/contains. */
export const search = async (branch_id: string | null, organization_id: string, query: string, phoneNeedles: readonly PatientPhoneNeedle[], take = 10) =>
  prisma.patient.findMany({
    where: {
      ...inBranch(branch_id, organization_id),
      status: 'active',
      OR: matchArms(query, phoneNeedles, await partialTagSpellings(organization_id, query)),
    },
    take,
  });

export interface AdvancedFilters {
  /** 047: `null` = the whole clinic. */
  branch_id: string | null;
  organization_id: string;
  q?: string;
  tags?: string[];
  gender?: Prisma.PatientWhereInput['gender'];
  /** A status, or `all` (013 B008-4); omitted means active. */
  status?: $Enums.PatientStatus | 'all';
  /** Canonical phone needle for `q` (013 B008-1). */
  phone_needles?: readonly PatientPhoneNeedle[];
  city?: string;
  referral_source?: Prisma.PatientWhereInput['referral_source'];
  /** Date-of-birth bounds derived from an age range. */
  born_after?: Date;
  born_before?: Date;
  /** 021 US21 (R36): ISO 3166-1 alpha-2. */
  nationality?: string;
  /** 021 US21: the *current* coverage's file type / insurance company (joined on `patient_coverages`). */
  file_type?: $Enums.FileType;
  insurance_company_id?: string;
  /** 021 US21: `last_visit_date` bounds. */
  last_visit_from?: Date;
  last_visit_to?: Date;
}

/**
 * Clinic tester note 2026-11-05: a patient tagged `Vip` was not found by `VIP` - `tags: { hasSome }` is an exact match. The stored spellings of the tags asked
 * for, compared as the segments compare them (`lower(btrim(tag))`, segment.repository hasTag): the distinct tags of the clinic's patients that match, under
 * the application client so row-level security keeps it to the clinic. The list then filters on those exact spellings, as before (tags stay as typed).
 */
const storedSpellingsOf = async (asked: string[]): Promise<string[]> => {
  const lowered = asked.map((tag) => tag.trim().toLowerCase()).filter((tag) => tag !== '');
  if (lowered.length === 0) return [];
  const rows = await prisma.$queryRaw<{ tag: string }[]>`
    SELECT DISTINCT t.tag FROM patients p, unnest(p.tags) AS t(tag) WHERE lower(btrim(t.tag)) = ANY(${lowered}::text[])`;
  return rows.map((row) => row.tag);
};

export const listTags = async (organization_id: string): Promise<string[]> => {
  const rows = await prisma.$queryRaw<{ tag: string }[]>`
    SELECT min(btrim(t.tag)) AS tag
    FROM patients p CROSS JOIN LATERAL unnest(p.tags) AS t(tag)
    WHERE p.organization_id = ${organization_id}::uuid AND btrim(t.tag) <> ''
    GROUP BY lower(btrim(t.tag))
    ORDER BY lower(btrim(t.tag))`;
  return rows.map(({ tag }) => tag);
};

/** `spellings`: the stored spellings that match the tags asked for (`undefined` when no tag filter was asked). */
const advancedWhere = (f: AdvancedFilters, matchingTags: string[], spellings?: string[]): Prisma.PatientWhereInput => ({
  ...inBranch(f.branch_id, f.organization_id),
  ...(f.status === 'all' ? {} : { status: f.status ?? 'active' }),
  ...(f.gender ? { gender: f.gender } : {}),
  ...(f.city ? { city: { equals: f.city, mode: 'insensitive' } } : {}),
  ...(f.referral_source ? { referral_source: f.referral_source } : {}),
  ...(spellings ? { tags: { hasSome: spellings } } : {}),
  ...(f.born_after || f.born_before
    ? { date_of_birth: { ...(f.born_after ? { gte: f.born_after } : {}), ...(f.born_before ? { lte: f.born_before } : {}) } }
    : {}),
  ...(f.nationality ? { nationality: f.nationality } : {}),
  ...(f.last_visit_from || f.last_visit_to
    ? { last_visit_date: { ...(f.last_visit_from ? { gte: f.last_visit_from } : {}), ...(f.last_visit_to ? { lte: f.last_visit_to } : {}) } }
    : {}),
  ...(f.file_type || f.insurance_company_id
    ? {
        coverages: {
          some: {
            is_current: true,
            ...(f.file_type ? { file_type: f.file_type } : {}),
            ...(f.insurance_company_id ? { insurance_company_id: f.insurance_company_id } : {}),
          },
        },
      }
    : {}),
  ...(f.q ? { OR: matchArms(f.q, f.phone_needles ?? [], matchingTags) } : {}),
});

export const advancedSearch = async (f: AdvancedFilters, skip: number, take: number) => {
  const spellings = f.tags && f.tags.length ? await storedSpellingsOf(f.tags) : undefined;
  // No patient carries any of the tags asked for: nothing matches, and the list is not run.
  if (spellings && spellings.length === 0) return { items: [], total: 0 };
  const matchingTags = f.q ? await partialTagSpellings(f.organization_id, f.q) : [];
  const where = advancedWhere(f, matchingTags, spellings);
  const [items, total] = await Promise.all([
    prisma.patient.findMany({ where, skip, take, orderBy: [{ last_name: 'asc' }, { first_name: 'asc' }] }),
    prisma.patient.count({ where }),
  ]);
  return { items, total };
};

/** Spec §7 rule 3 (v1.5): same phone (canonical form, or the raw value for rows without one) + first + last
 * name anywhere in the organisation (inactive included). */
export interface DuplicateQuery {
  canonical: string | null;
  phones: string[];
  first_name: string;
  last_name: string;
  /** Audit CLN-09 / C4-10: the same national ID (any spelling of the name, any phone) is the same person until a person says otherwise. */
  national_id?: string | null;
  /** The Arabic name with the date of birth is a second way to the same person. */
  first_name_ar?: string | null;
  last_name_ar?: string | null;
  date_of_birth?: Date | null;
}

export const findDuplicates = (organization_id: string, q: DuplicateQuery, excludeId?: string) =>
  prisma.patient.findMany({
    where: {
      branch: { organization_id },
      OR: [
        {
          OR: [...(q.canonical ? [{ phone_normalized: q.canonical }] : []), { phone: { in: q.phones } }],
          first_name: { equals: q.first_name, mode: 'insensitive' },
          last_name: { equals: q.last_name, mode: 'insensitive' },
        },
        ...(q.national_id ? [{ national_id: { equals: q.national_id, mode: 'insensitive' as const } }] : []),
        ...(q.first_name_ar && q.last_name_ar && q.date_of_birth
          ? [{ first_name_ar: { equals: q.first_name_ar, mode: 'insensitive' as const }, last_name_ar: { equals: q.last_name_ar, mode: 'insensitive' as const }, date_of_birth: q.date_of_birth }]
          : []),
      ],
      ...(excludeId ? { id: { not: excludeId } } : {}),
    },
    select: {
      id: true, patient_number: true, first_name: true, last_name: true, phone: true, phone_normalized: true, status: true, branch_id: true, date_of_birth: true,
      national_id: true, first_name_ar: true, last_name_ar: true,
    },
    take: 10,
  });

export const findAppointments = (patient_id: string, skip: number, take: number) =>
  Promise.all([
    prisma.appointment.findMany({ where: { patient_id }, select: APPOINTMENT_SELECT, orderBy: [{ date: 'desc' }, { start_time: 'desc' }], skip, take }),
    prisma.appointment.count({ where: { patient_id } }),
  ]);

/** 021 research R5: one timeline page of the patient's appointments (no fixed cap). */
export const findAppointmentsForTimeline = (patient_id: string, page: TimelinePage) =>
  prisma.appointment.findMany({
    where: { patient_id, ...beforeDateAndTime<Prisma.AppointmentWhereInput>('date', 'start_time', 'appointment', page) },
    select: APPOINTMENT_SELECT,
    orderBy: [{ date: 'desc' }, { start_time: 'desc' }, { id: 'desc' }],
    take: page.limit,
  });

/** One timeline page of the patient record's audit trail. */
export const findAuditTrail = (patient_id: string, page: TimelinePage) =>
  prisma.auditLog.findMany({
    where: { entity_type: 'patient', entity_id: patient_id, ...beforeTimestamp<Prisma.AuditLogWhereInput>('created_at', 'audit', page) },
    orderBy: [{ created_at: 'desc' }, { id: 'desc' }],
    take: page.limit,
    select: { id: true, action: true, created_at: true, changes: true, user: { select: { id: true, first_name: true, last_name: true } } },
  });

export const findOrganizationOfBranch = (branch_id: string) =>
  prisma.branch.findUnique({ where: { id: branch_id }, select: { organization_id: true, country: true, organization: { select: { patient_number_prefix: true } } } });

export const countByBranch = (branch_id: string) => prisma.patient.count({ where: { branch_id } });
