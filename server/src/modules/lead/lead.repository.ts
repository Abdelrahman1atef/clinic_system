// 028: leads, their events, specialty requests and demo requests are global (a lead belongs to no clinic until it converts, and
// `leads.organization_id` is only the conversion link) - the audited bypass client. The personal fields live here and are
// blanked by erasure / anonymisation; nothing in these tables is patient data.
import type { DemoStatus, LeadEventKind, LeadStatus, Prisma } from '@prisma/client';
// The audited bypass client: its queries are NOT filtered by the row-level policies, which is why it is not named `prisma` here.
import { bypassDb as bypassPrisma } from '../../config/db-bypass';

export const PAGE_MAX = 100;

export interface LeadFilters {
  q?: string;
  phoneNeedle?: string | null;
  status?: LeadStatus;
  source?: Prisma.LeadWhereInput['source'];
  specialty_id?: string;
  assigned?: 'unassigned' | string;
  country?: string;
  review?: boolean;
  /** Erased leads are listed but never exported. */
  excludeErased?: boolean;
}

const whereOf = (f: LeadFilters): Prisma.LeadWhereInput => {
  const and: Prisma.LeadWhereInput[] = [{ merged_into_id: null }];
  if (f.excludeErased) and.push({ erased_at: null });
  if (f.status) and.push({ status: f.status });
  if (f.source) and.push({ source: f.source });
  // A lead is interested in a specialty by its stated interest or by a request (the demand view's drill-down).
  if (f.specialty_id) and.push({ OR: [{ specialty_id: f.specialty_id }, { requests: { some: { specialty_id: f.specialty_id } } }] });
  if (f.country) and.push({ country: f.country });
  if (f.review) and.push({ review_flag: true });
  if (f.assigned === 'unassigned') and.push({ assigned_to: null });
  else if (f.assigned) and.push({ assigned_to: f.assigned });
  if (f.q) {
    const or: Prisma.LeadWhereInput[] = [
      { name: { contains: f.q, mode: 'insensitive' } },
      { clinic_name: { contains: f.q, mode: 'insensitive' } },
      { email_normalized: { contains: f.q.toLowerCase() } },
    ];
    if (f.phoneNeedle) or.push({ phone_e164: { contains: f.phoneNeedle } });
    and.push({ OR: or });
  }
  return { AND: and };
};

const LIST_SELECT = {
  id: true, source: true, status: true, name: true, clinic_name: true, email: true, phone: true, phone_e164: true, country: true, language: true,
  specialty_id: true, requested_specialty_text: true, plan_interest: true, branches: true, staff_size: true, assigned_to: true, organization_id: true,
  review_flag: true, erased_at: true, last_activity_at: true, created_at: true, lawful_basis: true,
  contact_consent_at: true, contact_consent_withdrawn_at: true, marketing_consent_at: true, marketing_consent_withdrawn_at: true,
  progress_consent_at: true, progress_consent_withdrawn_at: true,
  specialty: { select: { id: true, slug: true, name: true, name_ar: true } },
} satisfies Prisma.LeadSelect;

export const list = (f: LeadFilters, skip: number, take: number) =>
  bypassPrisma.lead.findMany({ where: whereOf(f), orderBy: [{ last_activity_at: 'desc' }, { id: 'asc' }], skip, take, select: LIST_SELECT });

export const count = (f: LeadFilters) => bypassPrisma.lead.count({ where: whereOf(f) });

export const adminNames = async (ids: string[]): Promise<Map<string, string>> => {
  if (ids.length === 0) return new Map();
  const rows = await bypassPrisma.platformAdmin.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } });
  return new Map(rows.map((r) => [r.id, r.name]));
};

export const activeAdmin = async (id: string): Promise<boolean> => (await bypassPrisma.platformAdmin.count({ where: { id, status: 'active' } })) > 0;

export const findById = (id: string) => bypassPrisma.lead.findUnique({ where: { id } });

export const findDetail = (id: string) =>
  bypassPrisma.lead.findUnique({
    where: { id },
    include: {
      specialty: { select: { id: true, slug: true, name: true, name_ar: true } },
      events: { orderBy: [{ created_at: 'asc' }, { id: 'asc' }] },
      requests: { orderBy: { created_at: 'asc' }, include: { specialty: { select: { id: true, slug: true, name: true, name_ar: true } } } },
      demos: { orderBy: { created_at: 'asc' } },
    },
  });

/** Open (not won / lost), un-erased, un-merged leads with this normalised e-mail, oldest first. */
export const findOpenByEmail = (email_normalized: string) =>
  bypassPrisma.lead.findFirst({
    where: { email_normalized, erased_at: null, merged_into_id: null, status: { notIn: ['won', 'lost'] } },
    orderBy: { created_at: 'asc' },
  });

export const findOpenByPhone = (phone_e164: string) =>
  bypassPrisma.lead.findFirst({
    where: { phone_e164, erased_at: null, merged_into_id: null, status: { notIn: ['won', 'lost'] } },
    orderBy: { created_at: 'asc' },
  });

export const create = (data: Prisma.LeadUncheckedCreateInput) => bypassPrisma.lead.create({ data });

export const update = (id: string, data: Prisma.LeadUncheckedUpdateInput) => bypassPrisma.lead.update({ where: { id }, data });

export const addEvent = (lead_id: string, kind: LeadEventKind, payload: Prisma.InputJsonValue, platform_admin_id: string | null) =>
  bypassPrisma.leadEvent.create({ data: { lead_id, kind, payload, platform_admin_id } });

export const touch = (id: string, at: Date) => bypassPrisma.lead.update({ where: { id }, data: { last_activity_at: at } });

// ---- requests and demos ----------------------------------------------------------------------------------------------------

export const findRequest = (lead_id: string, specialty_id: string) =>
  bypassPrisma.specialtyRequest.findFirst({ where: { lead_id, specialty_id } });

export const createRequest = (data: Prisma.SpecialtyRequestUncheckedCreateInput) => bypassPrisma.specialtyRequest.create({ data });

export const updateRequest = (id: string, data: Prisma.SpecialtyRequestUncheckedUpdateInput) => bypassPrisma.specialtyRequest.update({ where: { id }, data });

export const createDemo = (data: Prisma.DemoRequestUncheckedCreateInput) => bypassPrisma.demoRequest.create({ data });

export const findDemo = (id: string) => bypassPrisma.demoRequest.findUnique({ where: { id } });

export const updateDemo = (id: string, data: { status: DemoStatus; scheduled_at?: Date | null }) => bypassPrisma.demoRequest.update({ where: { id }, data });

export const specialtyExists = async (id: string): Promise<boolean> => (await bypassPrisma.specialty.count({ where: { id } })) > 0;

export const regionExists = async (id: string): Promise<boolean> => (await bypassPrisma.bodyRegion.count({ where: { id } })) > 0;

// ---- merge -----------------------------------------------------------------------------------------------------------------

export const PERSONAL_BLANK = {
  name: null, clinic_name: null, role: null, city: null, email: null, email_normalized: null, phone: null, phone_e164: null,
  requested_specialty_text: null, contact_origin: null, notes: null,
} as const;

/** Moves the loser's requests, demos and events to the survivor and blanks the loser, all in one transaction. */
export const merge = (survivorId: string, loserId: string, survivorPatch: Prisma.LeadUncheckedUpdateInput) =>
  bypassPrisma.$transaction(async (tx) => {
    const loserRequests = await tx.specialtyRequest.findMany({ where: { lead_id: loserId } });
    for (const request of loserRequests) {
      const twin = request.specialty_id ? await tx.specialtyRequest.findFirst({ where: { lead_id: survivorId, specialty_id: request.specialty_id } }) : null;
      if (twin) {
        await tx.specialtyRequest.update({
          where: { id: twin.id },
          data: {
            design_partner_interest: twin.design_partner_interest || request.design_partner_interest,
            notify_on_progress: twin.notify_on_progress || request.notify_on_progress,
          },
        });
        await tx.specialtyRequest.delete({ where: { id: request.id } });
      } else {
        await tx.specialtyRequest.update({ where: { id: request.id }, data: { lead_id: survivorId } });
      }
    }
    await tx.demoRequest.updateMany({ where: { lead_id: loserId }, data: { lead_id: survivorId } });
    await tx.leadEvent.updateMany({ where: { lead_id: loserId }, data: { lead_id: survivorId } });
    await tx.lead.update({ where: { id: loserId }, data: { ...PERSONAL_BLANK, merged_into_id: survivorId, organization_id: null, review_flag: false } });
    return tx.lead.update({ where: { id: survivorId }, data: survivorPatch });
  });

// ---- erasure / anonymisation -----------------------------------------------------------------------------------------------

/**
 * Removes the personal data of one lead (research R11, MVP §26 G8): personal fields, notes, free texts and the notes / calls
 * of its timeline go; source, specialty, country, dates and status stay for counts. Consents are kept as times only.
 */
export const scrub = (id: string, at: Date, kind: 'erased' | 'anonymised', by: string | null) =>
  bypassPrisma.$transaction(async (tx) => {
    await tx.lead.update({
      where: { id },
      data: { ...PERSONAL_BLANK, consent_text_version: null, assigned_to: null, entered_by: null, review_flag: false, erased_at: at },
    });
    await tx.specialtyRequest.updateMany({ where: { lead_id: id }, data: { free_text: null } });
    await tx.demoRequest.updateMany({ where: { lead_id: id }, data: { preferred_slot: null } });
    await tx.leadEvent.deleteMany({ where: { lead_id: id, kind: { in: ['note', 'call'] } } });
    await tx.leadEvent.updateMany({ where: { lead_id: id, kind: { in: ['request', 'demo', 'consent', 'created'] } }, data: { payload: {} } });
    await tx.leadEvent.create({ data: { lead_id: id, kind, payload: { by: by ? 'operator' : 'system' }, platform_admin_id: by } });
  });

export const findDueForAnonymisation = (before: Date) =>
  bypassPrisma.lead.findMany({ where: { organization_id: null, erased_at: null, merged_into_id: null, last_activity_at: { lt: before } }, select: { id: true } });

/** Un-erased leads without a clinic whose last activity falls between `from` (inclusive) and `to` (exclusive). */
export const countCreatedSince = (since: Date) =>
  bypassPrisma.lead.count({ where: { merged_into_id: null, erased_at: null, created_at: { gte: since } } });

export const countActivityBetween = (from: Date, to: Date) =>
  bypassPrisma.lead.count({ where: { organization_id: null, erased_at: null, merged_into_id: null, last_activity_at: { gte: from, lt: to } } });

export const findActivityBetween = (from: Date, to: Date) =>
  bypassPrisma.lead.findMany({
    where: { organization_id: null, erased_at: null, merged_into_id: null, last_activity_at: { gte: from, lt: to } },
    orderBy: { last_activity_at: 'asc' },
    select: { id: true, name: true, clinic_name: true, source: true, status: true, last_activity_at: true },
  });

// ---- conversion ------------------------------------------------------------------------------------------------------------

export const findByOrganization = (organization_id: string) => bypassPrisma.lead.findFirst({ where: { organization_id } });

// ---- progress notices ------------------------------------------------------------------------------------------------------

/** Requests to be notified about one specialty, from leads that agreed to progress notices and have not withdrawn. */
export const findNotifiable = (specialty_id: string) =>
  bypassPrisma.specialtyRequest.findMany({
    where: {
      specialty_id,
      notify_on_progress: true,
      lead: { erased_at: null, merged_into_id: null, progress_consent_at: { not: null }, progress_consent_withdrawn_at: null, email: { not: null } },
    },
    select: { id: true, lead: { select: { id: true, email: true, name: true, language: true } } },
  });

export const noticesSent = (lead_ids: string[], specialty_id: string, status: string) =>
  bypassPrisma.leadEvent.findMany({
    where: { lead_id: { in: lead_ids }, kind: 'request', AND: [{ payload: { path: ['notified_specialty'], equals: specialty_id } }, { payload: { path: ['notified_status'], equals: status } }] },
    select: { lead_id: true },
  });

export const specialtyForNotice = (id: string) => bypassPrisma.specialty.findUnique({ where: { id }, select: { id: true, slug: true, name: true, name_ar: true, status: true } });
