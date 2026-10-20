import crypto from 'crypto';
import i18next from 'i18next';
import type { DemoChannel, DemoStatus, LawfulBasis, LeadSource, LeadStatus, Prisma } from '@prisma/client';
import { env } from '../../config/env';
import { logger } from '../../config/logger';
import { AppError, notFound } from '../../shared/errors';
import { toCsv } from '../../shared/csv';
import { sendMail } from '../../shared/mailer';
import { canonicalPhone, phoneSearchNeedle } from '../../shared/phone';
import { canDemoTransition, canTransition, isEarlier, isOpen, type DemoStatusName, type LeadStatusName } from '../../shared/lead-status';
import * as platformAuditService from '../platform-audit/platform-audit.service';
import * as repo from './lead.repository';

/**
 * 028 US12 (MVP v1.23 §26 G5–G10, G13, FR-051–FR-059, research R11): leads, their requests and demos. `submit()` is the one
 * entry the console uses now and the public site (029) will call later, so de-duplication, consent and attribution rules are
 * the same for both. A lead belongs to no clinic until it converts; erasure and the daily anonymisation share `scrub`.
 */
const DAY_MS = 24 * 60 * 60 * 1000;
export const DUE_WINDOW_DAYS = 30;
export const EXPORT_LIMIT = 10_000;

export type ConsentKind = 'contact' | 'marketing' | 'progress';

export interface Contact {
  name?: string | null; clinic_name?: string | null; role?: string | null; city?: string | null; country?: string | null;
  phone?: string | null; email?: string | null; language?: string | null;
}

export interface Interest {
  specialty_id?: string | null; requested_specialty_text?: string | null; plan_interest?: string | null; branches?: number | null; staff_size?: number | null;
}

export interface RequestInput {
  specialty_id?: string | null; free_text?: string | null; body_region_id?: string | null; design_partner_interest?: boolean; notify_on_progress?: boolean;
}

export interface SubmitInput {
  source: LeadSource;
  contact: Contact;
  interest?: Interest;
  consents?: { contact?: boolean; marketing?: boolean; progress?: boolean; text_version?: string | null };
  lawful_basis: LawfulBasis;
  contact_origin?: string | null;
  attribution?: { utm?: Record<string, unknown> | null; first_touch?: Record<string, unknown> | null };
  request?: RequestInput;
  entered_by?: string | null;
}

const contactRequired = () => new AppError(422, 'errors.lead_contact_required', [{ field: 'contact', key: 'errors.lead_contact_required' }]);

const normalisedEmail = (email?: string | null): string | null => {
  const trimmed = email?.trim().toLowerCase();
  return trimmed ? trimmed : null;
};

const trimmed = (value?: string | null): string | null => {
  const v = value?.trim();
  return v ? v : null;
};

type ConsentFields = Partial<Pick<Prisma.LeadUncheckedCreateInput, 'contact_consent_at' | 'marketing_consent_at' | 'progress_consent_at' | 'consent_text_version'>>;

const consentFields = (consents: SubmitInput['consents'], now: Date): ConsentFields => {
  if (!consents) return {};
  const any = consents.contact || consents.marketing || consents.progress;
  if (any && !trimmed(consents.text_version)) {
    throw new AppError(422, 'errors.validation_error', [{ field: 'consents.text_version', key: 'validation.invalid_value' }]);
  }
  return {
    ...(consents.contact ? { contact_consent_at: now } : {}),
    ...(consents.marketing ? { marketing_consent_at: now } : {}),
    ...(consents.progress ? { progress_consent_at: now } : {}),
    ...(any ? { consent_text_version: trimmed(consents.text_version) } : {}),
  };
};

const requireLead = async (id: string) => {
  const lead = await repo.findById(id);
  if (!lead) throw notFound('errors.lead_not_found');
  return lead;
};

/** A lead that was erased or merged away cannot be edited (409). */
const requireEditable = async (id: string) => {
  const lead = await requireLead(id);
  if (lead.erased_at) throw new AppError(409, 'errors.lead_erased', { code: 'lead_erased' });
  if (lead.merged_into_id) throw new AppError(409, 'errors.lead_merged', { code: 'lead_merged' });
  return lead;
};

// ---- presenting ------------------------------------------------------------------------------------------------------------

type ListRow = Awaited<ReturnType<typeof repo.list>>[number];

const consentOf = (at: Date | null, withdrawn: Date | null) => ({ at, withdrawn_at: withdrawn });

const presentRow = (row: ListRow, adminNames: Map<string, string>) => ({
  id: row.id,
  source: row.source,
  status: row.status,
  name: row.name,
  clinic_name: row.clinic_name,
  email: row.email,
  phone: row.phone,
  phone_e164: row.phone_e164,
  country: row.country,
  language: row.language,
  specialty: row.specialty,
  requested_specialty_text: row.requested_specialty_text,
  plan_interest: row.plan_interest,
  assigned_to: row.assigned_to,
  assigned_name: row.assigned_to ? (adminNames.get(row.assigned_to) ?? null) : null,
  organization_id: row.organization_id,
  review_flag: row.review_flag,
  erased: row.erased_at !== null,
  last_activity_at: row.last_activity_at,
  created_at: row.created_at,
});

type Detail = NonNullable<Awaited<ReturnType<typeof repo.findDetail>>>;

const presentDetail = async (lead: Detail) => {
  const names = await repo.adminNames([...new Set([lead.assigned_to, lead.entered_by, ...lead.events.map((e) => e.platform_admin_id)].filter((x): x is string => !!x))]);
  return {
    id: lead.id,
    source: lead.source,
    status: lead.status,
    lost_reason: lead.lost_reason,
    name: lead.name,
    clinic_name: lead.clinic_name,
    role: lead.role,
    city: lead.city,
    email: lead.email,
    phone: lead.phone,
    phone_e164: lead.phone_e164,
    country: lead.country,
    language: lead.language,
    specialty: lead.specialty,
    requested_specialty_text: lead.requested_specialty_text,
    plan_interest: lead.plan_interest,
    branches: lead.branches,
    staff_size: lead.staff_size,
    consents: {
      contact: consentOf(lead.contact_consent_at, lead.contact_consent_withdrawn_at),
      marketing: consentOf(lead.marketing_consent_at, lead.marketing_consent_withdrawn_at),
      progress: consentOf(lead.progress_consent_at, lead.progress_consent_withdrawn_at),
      text_version: lead.consent_text_version,
    },
    lawful_basis: lead.lawful_basis,
    contact_origin: lead.contact_origin,
    entered_by: lead.entered_by,
    entered_by_name: lead.entered_by ? (names.get(lead.entered_by) ?? null) : null,
    utm: lead.utm,
    first_touch: lead.first_touch,
    assigned_to: lead.assigned_to,
    assigned_name: lead.assigned_to ? (names.get(lead.assigned_to) ?? null) : null,
    organization_id: lead.organization_id,
    merged_into_id: lead.merged_into_id,
    erased_at: lead.erased_at,
    review_flag: lead.review_flag,
    notes: lead.notes,
    last_activity_at: lead.last_activity_at,
    created_at: lead.created_at,
    updated_at: lead.updated_at,
    events: lead.events.map((e) => ({ id: e.id, kind: e.kind, payload: e.payload, admin_name: e.platform_admin_id ? (names.get(e.platform_admin_id) ?? null) : null, created_at: e.created_at })),
    requests: lead.requests.map((r) => ({
      id: r.id, specialty: r.specialty, free_text: r.free_text, body_region_id: r.body_region_id, design_partner_interest: r.design_partner_interest,
      notify_on_progress: r.notify_on_progress, created_at: r.created_at,
    })),
    demos: lead.demos.map((d) => ({ id: d.id, preferred_slot: d.preferred_slot, channel: d.channel, status: d.status, scheduled_at: d.scheduled_at, created_at: d.created_at })),
  };
};

export const detail = async (id: string) => {
  const lead = await repo.findDetail(id);
  if (!lead) throw notFound('errors.lead_not_found');
  return presentDetail(lead);
};

// ---- listing ---------------------------------------------------------------------------------------------------------------

export interface ListQuery {
  q?: string; status?: LeadStatus; source?: LeadSource; specialty?: string; assigned?: string; country?: string; review?: boolean; page?: number; page_size?: number;
}

const filtersOf = (q: ListQuery, adminId: string | null, excludeErased: boolean): repo.LeadFilters => ({
  q: q.q?.trim() || undefined,
  phoneNeedle: q.q ? phoneSearchNeedle(q.q.trim(), null) : null,
  status: q.status,
  source: q.source,
  specialty_id: q.specialty,
  assigned: q.assigned === 'me' ? (adminId ?? undefined) : q.assigned,
  country: q.country?.toUpperCase(),
  review: q.review === true ? true : undefined,
  excludeErased,
});

export const list = async (q: ListQuery, adminId: string | null) => {
  const page = Math.max(1, q.page ?? 1);
  const pageSize = Math.min(repo.PAGE_MAX, Math.max(1, q.page_size ?? 25));
  const filters = filtersOf(q, adminId, false);
  const [rows, total] = await Promise.all([repo.list(filters, (page - 1) * pageSize, pageSize), repo.count(filters)]);
  const names = await repo.adminNames([...new Set(rows.map((r) => r.assigned_to).filter((x): x is string => !!x))]);
  return { items: rows.map((r) => presentRow(r, names)), total, page, page_size: pageSize };
};

/** `format=csv`: owners only (checked by the route); erased and merged leads are left out, text cells are formula-guarded. */
export const exportCsv = async (q: ListQuery, adminId: string | null): Promise<Buffer> => {
  const rows = await repo.list(filtersOf(q, adminId, true), 0, EXPORT_LIMIT);
  const names = await repo.adminNames([...new Set(rows.map((r) => r.assigned_to).filter((x): x is string => !!x))]);
  const headers = {
    id: 'id', created_at: 'created_at', source: 'source', status: 'status', name: 'name', clinic_name: 'clinic_name', country: 'country', language: 'language',
    email: 'email', phone: 'phone', specialty: 'specialty', requested_specialty_text: 'requested_specialty_text', plan_interest: 'plan_interest', branches: 'branches',
    staff_size: 'staff_size', lawful_basis: 'lawful_basis', contact_consent: 'contact_consent', marketing_consent: 'marketing_consent', progress_consent: 'progress_consent',
    assigned_to: 'assigned_to', review_flag: 'review_flag', last_activity_at: 'last_activity_at',
  };
  const consent = (at: Date | null, withdrawn: Date | null) => (at ? (withdrawn ? 'withdrawn' : 'yes') : 'no');
  return toCsv(
    rows.map((r) => ({
      id: r.id,
      created_at: r.created_at.toISOString(),
      source: r.source,
      status: r.status,
      name: r.name ?? '',
      clinic_name: r.clinic_name ?? '',
      country: r.country ?? '',
      language: r.language ?? '',
      email: r.email ?? '',
      phone: r.phone ?? '',
      specialty: r.specialty?.slug ?? '',
      requested_specialty_text: r.requested_specialty_text ?? '',
      plan_interest: r.plan_interest ?? '',
      branches: r.branches ?? '',
      staff_size: r.staff_size ?? '',
      lawful_basis: r.lawful_basis,
      contact_consent: consent(r.contact_consent_at, r.contact_consent_withdrawn_at),
      marketing_consent: consent(r.marketing_consent_at, r.marketing_consent_withdrawn_at),
      progress_consent: consent(r.progress_consent_at, r.progress_consent_withdrawn_at),
      assigned_to: r.assigned_to ? (names.get(r.assigned_to) ?? r.assigned_to) : '',
      review_flag: r.review_flag,
      last_activity_at: r.last_activity_at.toISOString(),
    })),
    { headers, guardFormulas: true }
  );
};

// ---- matching and submitting -----------------------------------------------------------------------------------------------

/** `GET /leads/match`: the open lead a manual entry would attach to (e-mail first, then phone), or none. */
export const match = async (email?: string | null, phone?: string | null, country?: string | null) => {
  const found = await findMatch(email, phone, country);
  if (!found.lead) return { lead: null };
  return { lead: { id: found.lead.id, name: found.lead.name, clinic_name: found.lead.clinic_name, status: found.lead.status, source: found.lead.source, matched_on: found.on } };
};

const findMatch = async (email?: string | null, phone?: string | null, country?: string | null) => {
  const emailKey = normalisedEmail(email);
  const phoneKey = canonicalPhone(phone, country);
  const byEmail = emailKey ? await repo.findOpenByEmail(emailKey) : null;
  const byPhone = phoneKey ? await repo.findOpenByPhone(phoneKey) : null;
  if (byEmail && byPhone && byEmail.id !== byPhone.id) return { lead: byEmail, other: byPhone, on: 'email' as const };
  if (byEmail) return { lead: byEmail, other: null, on: 'email' as const };
  if (byPhone) return { lead: byPhone, other: null, on: 'phone' as const };
  return { lead: null, other: null, on: null };
};

const checkInterest = async (interest: Interest | undefined) => {
  if (interest?.specialty_id && !(await repo.specialtyExists(interest.specialty_id))) throw notFound('errors.specialty_not_found');
};

/** One request per lead and specialty; a repeat is recorded as an event (and may switch the flags on). */
const attachRequest = async (leadId: string, input: RequestInput, adminId: string | null) => {
  if (input.specialty_id && !(await repo.specialtyExists(input.specialty_id))) throw notFound('errors.specialty_not_found');
  if (input.body_region_id && !(await repo.regionExists(input.body_region_id))) throw notFound('errors.body_region_not_found');
  const free = trimmed(input.free_text);
  if (!input.specialty_id && !free) throw new AppError(422, 'errors.validation_error', [{ field: 'request', key: 'validation.invalid_value' }]);
  const existing = input.specialty_id ? await repo.findRequest(leadId, input.specialty_id) : null;
  if (existing) {
    const row = await repo.updateRequest(existing.id, {
      design_partner_interest: existing.design_partner_interest || input.design_partner_interest === true,
      notify_on_progress: existing.notify_on_progress || input.notify_on_progress === true,
    });
    await repo.addEvent(leadId, 'request', { specialty_id: input.specialty_id ?? null, repeat: true }, adminId);
    await repo.touch(leadId, new Date());
    return { request: row, repeat: true };
  }
  const row = await repo.createRequest({
    lead_id: leadId,
    specialty_id: input.specialty_id ?? null,
    free_text: free,
    body_region_id: input.body_region_id ?? null,
    design_partner_interest: input.design_partner_interest === true,
    notify_on_progress: input.notify_on_progress === true,
  });
  await repo.addEvent(leadId, 'request', { specialty_id: input.specialty_id ?? null, free_text: free !== null }, adminId);
  await repo.touch(leadId, new Date());
  return { request: row, repeat: false };
};

/**
 * Records a lead from any source. A submission matching an open lead attaches to it as an event (and its request); one
 * matching different leads by e-mail and by phone attaches to the e-mail match and flags the pair for review.
 */
export const submit = async (input: SubmitInput, adminId: string | null = null) => {
  const email = trimmed(input.contact.email);
  const phone = trimmed(input.contact.phone);
  if (!email && !phone) throw contactRequired();
  const country = trimmed(input.contact.country)?.toUpperCase() ?? null;
  const phoneE164 = canonicalPhone(phone, country);
  if (phone && !phoneE164) throw new AppError(422, 'errors.validation_error', [{ field: 'contact.phone', key: 'validation.invalid_value' }]);
  await checkInterest(input.interest);
  const now = new Date();
  const consents = consentFields(input.consents, now);

  const found = await findMatch(email, phone, country);
  if (found.lead) {
    if (found.other) {
      await repo.update(found.lead.id, { review_flag: true });
      await repo.update(found.other.id, { review_flag: true });
    }
    await repo.addEvent(found.lead.id, 'request', { source: input.source, resubmitted: true }, adminId);
    await repo.touch(found.lead.id, now);
    if (input.request) await attachRequest(found.lead.id, input.request, adminId);
    return { lead: await detail(found.lead.id), matched: true };
  }

  const created = await repo.create({
    source: input.source,
    name: trimmed(input.contact.name),
    clinic_name: trimmed(input.contact.clinic_name),
    role: trimmed(input.contact.role),
    city: trimmed(input.contact.city),
    email,
    email_normalized: normalisedEmail(email),
    phone,
    phone_e164: phoneE164,
    country,
    language: trimmed(input.contact.language)?.toLowerCase() ?? null,
    specialty_id: input.interest?.specialty_id ?? null,
    requested_specialty_text: trimmed(input.interest?.requested_specialty_text),
    plan_interest: trimmed(input.interest?.plan_interest),
    branches: input.interest?.branches ?? null,
    staff_size: input.interest?.staff_size ?? null,
    lawful_basis: input.lawful_basis,
    contact_origin: trimmed(input.contact_origin),
    entered_by: adminId ?? input.entered_by ?? null,
    utm: (input.attribution?.utm ?? undefined) as Prisma.InputJsonValue | undefined,
    first_touch: (input.attribution?.first_touch ?? undefined) as Prisma.InputJsonValue | undefined,
    last_activity_at: now,
    ...consents,
  });
  await repo.addEvent(created.id, 'created', { source: input.source }, adminId);
  if (input.request) await attachRequest(created.id, input.request, adminId);
  return { lead: await detail(created.id), matched: false };
};

// ---- editing ---------------------------------------------------------------------------------------------------------------

export interface UpdateInput {
  name?: string | null; clinic_name?: string | null; role?: string | null; city?: string | null; country?: string | null; phone?: string | null; email?: string | null;
  language?: string | null; specialty_id?: string | null; requested_specialty_text?: string | null; plan_interest?: string | null; branches?: number | null;
  staff_size?: number | null; notes?: string | null; assigned_to?: string | null; status?: LeadStatus; lost_reason?: string | null; withdraw_consent?: ConsentKind[];
}

export const update = async (id: string, input: UpdateInput, adminId: string) => {
  const lead = await requireEditable(id);
  const data: Prisma.LeadUncheckedUpdateInput = {};
  const now = new Date();

  const text = (key: 'name' | 'clinic_name' | 'role' | 'city' | 'requested_specialty_text' | 'plan_interest' | 'notes') => {
    if (input[key] !== undefined) data[key] = trimmed(input[key]);
  };
  (['name', 'clinic_name', 'role', 'city', 'requested_specialty_text', 'plan_interest', 'notes'] as const).forEach(text);
  if (input.branches !== undefined) data.branches = input.branches;
  if (input.staff_size !== undefined) data.staff_size = input.staff_size;
  if (input.language !== undefined) data.language = trimmed(input.language)?.toLowerCase() ?? null;
  if (input.specialty_id !== undefined) {
    await checkInterest({ specialty_id: input.specialty_id });
    data.specialty_id = input.specialty_id;
  }

  const country = input.country !== undefined ? (trimmed(input.country)?.toUpperCase() ?? null) : lead.country;
  if (input.country !== undefined) data.country = country;
  const nextEmail = input.email !== undefined ? trimmed(input.email) : lead.email;
  const nextPhone = input.phone !== undefined ? trimmed(input.phone) : lead.phone;
  if (input.email !== undefined || input.phone !== undefined || input.country !== undefined) {
    if (!nextEmail && !nextPhone) throw contactRequired();
    const e164 = canonicalPhone(nextPhone, country);
    if (nextPhone && !e164) throw new AppError(422, 'errors.validation_error', [{ field: 'phone', key: 'validation.invalid_value' }]);
    data.email = nextEmail;
    data.email_normalized = normalisedEmail(nextEmail);
    data.phone = nextPhone;
    data.phone_e164 = e164;
  }

  const events: { kind: 'status' | 'assigned' | 'consent'; payload: Prisma.InputJsonValue }[] = [];
  if (input.assigned_to !== undefined && input.assigned_to !== lead.assigned_to) {
    if (input.assigned_to !== null && !(await repo.activeAdmin(input.assigned_to))) throw new AppError(422, 'errors.validation_error', [{ field: 'assigned_to', key: 'validation.invalid_value' }]);
    data.assigned_to = input.assigned_to;
    events.push({ kind: 'assigned', payload: { to: input.assigned_to } });
  }
  if (input.status !== undefined && input.status !== lead.status) {
    if (!canTransition(lead.status as LeadStatusName, input.status as LeadStatusName)) throw new AppError(422, 'errors.lead_status_transition', { code: 'lead_status_transition' });
    const reason = trimmed(input.lost_reason);
    if (input.status === 'lost' && !reason) throw new AppError(422, 'errors.validation_error', [{ field: 'lost_reason', key: 'validation.invalid_value' }]);
    data.status = input.status;
    data.lost_reason = input.status === 'lost' ? reason : null;
    events.push({ kind: 'status', payload: { from: lead.status, to: input.status, ...(reason && input.status === 'lost' ? { reason } : {}) } });
  }
  for (const kind of new Set(input.withdraw_consent ?? [])) {
    const column = `${kind}_consent_withdrawn_at` as 'contact_consent_withdrawn_at';
    if ((lead as Record<string, unknown>)[`${kind}_consent_at`] && !(lead as Record<string, unknown>)[column]) {
      data[column] = now;
      events.push({ kind: 'consent', payload: { withdrawn: kind } });
    }
  }

  data.last_activity_at = now;
  await repo.update(id, data);
  for (const e of events) await repo.addEvent(id, e.kind, e.payload, adminId);
  return detail(id);
};

export const addNote = async (id: string, kind: 'note' | 'call', text: string, adminId: string | null) => {
  await requireEditable(id);
  const event = await repo.addEvent(id, kind, { text: text.trim() }, adminId);
  await repo.touch(id, new Date());
  return event;
};

// ---- requests and demos ----------------------------------------------------------------------------------------------------

export const addRequest = async (id: string, input: RequestInput, adminId: string) => {
  await requireEditable(id);
  return attachRequest(id, input, adminId);
};

export interface DemoInput {
  preferred_slot?: string | null; channel: DemoChannel; scheduled_at?: Date | null;
}

export const addDemo = async (id: string, input: DemoInput, adminId: string | null) => {
  await requireEditable(id);
  const demo = await repo.createDemo({
    lead_id: id, preferred_slot: trimmed(input.preferred_slot), channel: input.channel, status: input.scheduled_at ? 'scheduled' : 'requested', scheduled_at: input.scheduled_at ?? null,
  });
  await repo.addEvent(id, 'demo', { demo_id: demo.id, status: demo.status }, adminId);
  await moveToDemoScheduled(id, demo.status, adminId);
  await repo.touch(id, new Date());
  return demo;
};

/** G10: scheduling a demo moves a lead that is earlier in the order to *demo_scheduled*. */
const moveToDemoScheduled = async (leadId: string, demoStatus: DemoStatus, adminId: string | null) => {
  if (demoStatus !== 'scheduled') return;
  const lead = await repo.findById(leadId);
  if (!lead || !isOpen(lead.status as LeadStatusName) || !isEarlier(lead.status as LeadStatusName, 'demo_scheduled')) return;
  await repo.update(leadId, { status: 'demo_scheduled' });
  await repo.addEvent(leadId, 'status', { from: lead.status, to: 'demo_scheduled', via: 'demo' }, adminId);
};

export const updateDemo = async (demoId: string, input: { status: DemoStatus; scheduled_at?: Date | null }, adminId: string) => {
  const demo = await repo.findDemo(demoId);
  if (!demo) throw notFound('errors.demo_request_not_found');
  await requireEditable(demo.lead_id);
  if (!canDemoTransition(demo.status as DemoStatusName, input.status as DemoStatusName)) throw new AppError(422, 'errors.demo_status_transition', { code: 'demo_status_transition' });
  if (input.status === 'scheduled' && !input.scheduled_at) throw new AppError(422, 'errors.validation_error', [{ field: 'scheduled_at', key: 'validation.invalid_value' }]);
  const row = await repo.updateDemo(demoId, { status: input.status, scheduled_at: input.status === 'scheduled' ? input.scheduled_at : demo.scheduled_at });
  await repo.addEvent(demo.lead_id, 'demo', { demo_id: demoId, status: input.status }, adminId);
  await moveToDemoScheduled(demo.lead_id, input.status, adminId);
  await repo.touch(demo.lead_id, new Date());
  return row;
};

// ---- merge, erase, anonymise -----------------------------------------------------------------------------------------------

/** `POST /leads/:id/merge`: the lead in the path survives; it keeps every request and event and the earliest attribution. */
export const merge = async (survivorId: string, otherId: string, adminId: string) => {
  if (survivorId === otherId) throw new AppError(422, 'errors.validation_error', [{ field: 'other_id', key: 'validation.invalid_value' }]);
  const survivor = await requireEditable(survivorId);
  const other = await requireEditable(otherId);
  const earlier = other.created_at < survivor.created_at ? other : survivor;
  const patch: Prisma.LeadUncheckedUpdateInput = {
    utm: (earlier.utm ?? survivor.utm ?? other.utm ?? undefined) as Prisma.InputJsonValue | undefined,
    first_touch: (earlier.first_touch ?? survivor.first_touch ?? other.first_touch ?? undefined) as Prisma.InputJsonValue | undefined,
    last_activity_at: new Date(),
    review_flag: false,
  };
  // Blanks on the survivor are filled from the other lead (nothing is lost; the other keeps no personal data afterwards).
  for (const key of ['name', 'clinic_name', 'role', 'city', 'email', 'phone', 'country', 'language', 'specialty_id', 'plan_interest', 'branches', 'staff_size'] as const) {
    if (survivor[key] === null && other[key] !== null) (patch as Record<string, unknown>)[key] = other[key];
  }
  if (survivor.email === null && other.email !== null) patch.email_normalized = other.email_normalized;
  if (survivor.phone === null && other.phone !== null) patch.phone_e164 = other.phone_e164;
  if (!survivor.organization_id && other.organization_id) patch.organization_id = other.organization_id;
  await repo.merge(survivorId, otherId, patch);
  await repo.addEvent(survivorId, 'merged', { merged_lead_id: otherId }, adminId);
  return detail(survivorId);
};

/** Erasure and anonymisation share this path (research R11). */
export const scrub = async (id: string, kind: 'erased' | 'anonymised', adminId: string | null) => {
  const lead = await requireLead(id);
  if (lead.erased_at) return false;
  await repo.scrub(id, new Date(), kind, adminId);
  return true;
};

export const erase = async (id: string, adminId: string) => {
  const lead = await requireLead(id);
  if (lead.erased_at) throw new AppError(409, 'errors.lead_erased', { code: 'lead_erased' });
  await scrub(id, 'erased', adminId);
};

export const retentionCutoff = (now: Date): Date => {
  const cutoff = new Date(now);
  cutoff.setUTCMonth(cutoff.getUTCMonth() - env.LEAD_RETENTION_MONTHS);
  return cutoff;
};

/** The daily run (FR-056a): leads that never became a clinic and have been quiet for `LEAD_RETENTION_MONTHS` are anonymised. */
export const anonymiseDue = async (now: Date = new Date()): Promise<number> => {
  let done = 0;
  for (const { id } of await repo.findDueForAnonymisation(retentionCutoff(now))) {
    try {
      if (await scrub(id, 'anonymised', null)) {
        done += 1;
        await platformAuditService.record({ action: 'lead.anonymise', target_type: 'lead', target_id: id, outcome: 'success', reason: 'Retention period passed' });
      }
    } catch (err) {
      logger.error('Lead anonymisation failed', { lead_id: id, error: (err as Error).message });
    }
  }
  return done;
};

/** Leads whose anonymisation falls within the next 30 days (last activity between the cut-off and the cut-off plus 30 days), soonest first. */
export const dueForAnonymisation = async (now: Date = new Date()) => {
  const cutoff = retentionCutoff(now);
  const rows = await repo.findActivityBetween(cutoff, new Date(cutoff.getTime() + DUE_WINDOW_DAYS * DAY_MS));
  return rows.map((r) => {
    const dueAt = new Date(r.last_activity_at);
    dueAt.setUTCMonth(dueAt.getUTCMonth() + env.LEAD_RETENTION_MONTHS);
    return { id: r.id, name: r.name, clinic_name: r.clinic_name, source: r.source, status: r.status, last_activity_at: r.last_activity_at, due_at: dueAt };
  });
};

/** Overview tiles (US13): leads created in the last 7 days and leads that the daily job will anonymise within the 30-day window. */
export const overviewCounts = async (now: Date = new Date()) => {
  const cutoff = retentionCutoff(now);
  const [new7d, due] = await Promise.all([
    repo.countCreatedSince(new Date(now.getTime() - 7 * DAY_MS)),
    repo.countActivityBetween(cutoff, new Date(cutoff.getTime() + DUE_WINDOW_DAYS * DAY_MS)),
  ]);
  return { new_7d: new7d, due_anonymisation: due };
};

// ---- conversion ------------------------------------------------------------------------------------------------------------

/** Checked before a clinic is created from a lead (FR-057): it exists, is live and is not linked yet. */
export const requireConvertible = async (leadId: string) => {
  const lead = await requireLead(leadId);
  if (lead.erased_at) throw new AppError(409, 'errors.lead_erased', { code: 'lead_erased' });
  if (lead.merged_into_id) throw new AppError(409, 'errors.lead_merged', { code: 'lead_merged' });
  if (lead.organization_id) throw new AppError(409, 'errors.lead_already_converted', { code: 'lead_already_converted' });
  return lead;
};

/** Links a lead to the clinic made from it: *trial* when created trialing, *won* when created active. */
export const link = async (leadId: string, organizationId: string, asTrial: boolean, adminId: string | null) => {
  const lead = await requireLead(leadId);
  const target: LeadStatusName = asTrial ? 'trial' : 'won';
  const data: Prisma.LeadUncheckedUpdateInput = { organization_id: organizationId, last_activity_at: new Date() };
  if (lead.status !== target && canTransition(lead.status as LeadStatusName, target)) data.status = target;
  await repo.update(leadId, data);
  await repo.addEvent(leadId, 'converted', { organization_id: organizationId, as: asTrial ? 'trial' : 'active' }, adminId);
  if (data.status) await repo.addEvent(leadId, 'status', { from: lead.status, to: target, via: 'conversion' }, adminId);
};

/** A trial clinic created without a lead gets one (source *trial*), attaching to an open lead with the same e-mail or phone. */
export const ensureForTrial = async (
  input: { organization_name: string; owner_name: string; owner_email: string; owner_phone?: string | null; country: string; language: string },
  adminId: string | null,
  origin = 'Trial clinic created from the console'
): Promise<string> => {
  const result = await submit(
    {
      source: 'trial',
      contact: { name: input.owner_name, clinic_name: input.organization_name, email: input.owner_email, phone: input.owner_phone ?? null, country: input.country, language: input.language },
      lawful_basis: 'own_request',
      contact_origin: origin,
    },
    adminId
  );
  return result.lead.id;
};

/** Activation of a linked clinic moves its lead to *won*. A clinic without a lead is nothing to do. */
export const markWon = async (organizationId: string, adminId: string | null) => {
  const lead = await repo.findByOrganization(organizationId);
  if (!lead || lead.status === 'won') return;
  if (!canTransition(lead.status as LeadStatusName, 'won')) return;
  await repo.update(lead.id, { status: 'won', last_activity_at: new Date() });
  await repo.addEvent(lead.id, 'status', { from: lead.status, to: 'won', via: 'activation' }, adminId);
};

// ---- progress notices ------------------------------------------------------------------------------------------------------

/**
 * `POST /specialties/:id/notify-requesters` (FR-048, G3): e-mails the leads that asked to be told about this specialty and agreed
 * to progress notices (and have not withdrawn), once per specialty and status. The text carries the "reply stop or contact
 * support" line; a withdrawal is recorded by the operator on the lead.
 */
export const notifyRequesters = async (specialtyId: string, adminId: string): Promise<{ sent: number }> => {
  const specialty = await repo.specialtyForNotice(specialtyId);
  if (!specialty) throw notFound('errors.specialty_not_found');
  if (specialty.status !== 'beta' && specialty.status !== 'available') throw new AppError(422, 'errors.specialty_not_notifiable', { code: 'specialty_not_notifiable' });
  const recipients = await repo.findNotifiable(specialtyId);
  const already = new Set((await repo.noticesSent(recipients.map((r) => r.lead.id), specialtyId, specialty.status)).map((e) => e.lead_id));
  let sent = 0;
  for (const { lead } of recipients) {
    if (already.has(lead.id) || !lead.email) continue;
    already.add(lead.id);
    const t = i18next.getFixedT(lead.language === 'ar' ? 'ar' : 'en');
    const options = { name: lead.name ?? '', specialty: lead.language === 'ar' ? specialty.name_ar : specialty.name, interpolation: { escapeValue: false } };
    try {
      // 031 (G19): every progress e-mail ends with the one-click unsubscribe link.
      const text = `${t(`mail.specialty_${specialty.status}_body`, options)}

${t('mail.unsubscribe_line', { link: unsubscribeLink(lead.id, lead.language), interpolation: { escapeValue: false } })}`;
      await sendMail({ to: lead.email, subject: t(`mail.specialty_${specialty.status}_subject`, options), text, kind: `specialty_${specialty.status}` });
      await repo.addEvent(lead.id, 'request', { notified_specialty: specialtyId, notified_status: specialty.status }, adminId);
      sent += 1;
    } catch (err) {
      logger.error('Progress notice failed', { lead_id: lead.id, error: (err as Error).message });
    }
  }
  return { sent };
};

// ---- 031 (MVP v1.26 §26 G18–G19): the public site ------------------------------------------------------------------------

export const ALREADY_LISTED_DAYS = 30;

/**
 * A request or demo from the public site, through the ordinary lead rules (G5–G6, G10). `already_listed` when the same
 * contact had already asked for the same specialty in the last 30 days (the request is then only refreshed, G18).
 */
export const submitFromPublicSite = async (input: SubmitInput, extra: { demo?: DemoInput; note?: string | null } = {}): Promise<{ status: 'received' | 'already_listed' }> => {
  const startedAt = new Date();
  const { lead } = await submit(input, null);
  const demo = extra.demo;
  if (demo) await addDemo(lead.id, demo, null);
  if (extra.note?.trim()) await addNote(lead.id, 'note', extra.note, null);
  const specialtyId = input.request?.specialty_id ?? null;
  const listed =
    !demo &&
    !!specialtyId &&
    lead.requests.some((r) => r.specialty?.id === specialtyId && r.created_at < startedAt && startedAt.getTime() - r.created_at.getTime() < ALREADY_LISTED_DAYS * DAY_MS);
  return { status: listed ? 'already_listed' : 'received' };
};

const unsubscribeSignature = (leadId: string) => crypto.createHmac('sha256', env.PUBLIC_CHALLENGE_SECRET).update(`unsubscribe:${leadId}`).digest('base64url');

/** G19: the token of a lead's one-click unsubscribe link — the lead id and its signature; it never expires. */
export const unsubscribeToken = (leadId: string) => `${Buffer.from(leadId).toString('base64url')}.${unsubscribeSignature(leadId)}`;

export const unsubscribeLink = (leadId: string, language?: string | null) =>
  `${env.PUBLIC_SITE_URL.replace(/\/$/, '')}${language === 'en' ? '/en' : ''}/unsubscribe/?token=${unsubscribeToken(leadId)}`;

const leadOfToken = (token: unknown): string | null => {
  if (typeof token !== 'string' || token.length > 200) return null;
  const [idPart, signature] = token.split('.');
  if (!idPart || !signature) return null;
  const leadId = Buffer.from(idPart, 'base64url').toString('utf8');
  const expected = unsubscribeSignature(leadId);
  if (expected.length !== signature.length || !crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(signature))) return null;
  return leadId;
};

export const unsubscribeStatus = async (token: unknown): Promise<'valid' | 'invalid'> => {
  const leadId = leadOfToken(token);
  if (!leadId) return 'invalid';
  const lead = await repo.findById(leadId);
  return lead && !lead.erased_at ? 'valid' : 'invalid';
};

/** G19: withdraws the marketing and progress consents (their times kept) and records a `consent` event. */
export const unsubscribe = async (token: unknown): Promise<boolean> => {
  const leadId = leadOfToken(token);
  if (!leadId) return false;
  const lead = await repo.findById(leadId);
  if (!lead || lead.erased_at) return false;
  const now = new Date();
  const data: Prisma.LeadUncheckedUpdateInput = {};
  if (lead.marketing_consent_at && !lead.marketing_consent_withdrawn_at) data.marketing_consent_withdrawn_at = now;
  if (lead.progress_consent_at && !lead.progress_consent_withdrawn_at) data.progress_consent_withdrawn_at = now;
  if (Object.keys(data).length) await repo.update(lead.id, data);
  await repo.addEvent(lead.id, 'consent', { withdrawn: ['marketing', 'progress'], via: 'unsubscribe_link' }, null);
  return true;
};
