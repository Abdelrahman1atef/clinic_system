import type { MessageChannel } from '@prisma/client';
import { AppError, notFound } from '../../shared/errors';
import { personRef, type PersonRef } from '../../shared/person';
import { fromMinutes, zonedDateTime } from '../../shared/time';
import { pick } from '../../shared/validation';
import { GENDERS, REFERRAL_SOURCES, filterErrorField, validateFilter, type SegmentFilter } from '../../shared/segment-filters';
import * as auditService from '../audit/audit.service';
import * as consentService from '../consent/consent.service';
import { recipientFor } from '../message/message.recipient';
import * as segmentRepository from './segment.repository';
import { DEFAULT_PAGE_SIZE, SEGMENT_ENTITY_TYPE, SEGMENT_LIMITS } from './segment.constants';
import { buildCsv, fileNameOf, type Translate } from './segment.export';
import { clinicDigits } from '../../shared/currency-context';

export { SEGMENT_LIMITS } from './segment.constants';
export type { EvaluationContext } from './segment.repository';

/**
 * 024 US1 (MVP v1.19 §14 *Segmentation Amendment* rules 7–10, research R3–R4): evaluates a validated filter against the
 * organisation's active patients at a moment in the organisation's time zone, previews it (count, marketing reach per
 * channel, the first patients) and lists the known values the builder offers. `eligibility` is the one rule that decides
 * whether a matched patient may receive marketing on a channel — the preview counts with it and the campaign module
 * (dry run, start, release) uses the same function, so the numbers agree for the same moment (SC-008).
 */

const DEFAULT_TIMEZONE = 'Asia/Riyadh';

/** Rule 7: "today" and "now" are the organisation's local date and time. */
export const contextOf = async (organization_id: string, now: Date = new Date()): Promise<segmentRepository.EvaluationContext> => {
  const timezone = (await segmentRepository.findOrganizationTimezone(organization_id)) ?? DEFAULT_TIMEZONE;
  const local = zonedDateTime(now, timezone);
  return { organization_id, timezone, today: local.date, time: fromMinutes(local.minutes) };
};

/** contracts/endpoints.md `PatientRow`. */
export interface PatientRow {
  id: string;
  patient_number: string;
  name: string;
  name_ar: string | null;
  gender: string | null;
  age: number | null;
  phone: string;
  city: string | null;
  last_visit_date: string | null;
  total_visits: number;
  outstanding_balance: string;
  marketing_opt_in: boolean;
}

const joinName = (parts: readonly (string | null | undefined)[]) =>
  parts
    .map((p) => p?.trim())
    .filter(Boolean)
    .join(' ');

const presentRow = (r: segmentRepository.MatchedPatientRow): PatientRow => ({
  id: r.id,
  patient_number: r.patient_number,
  name: joinName([r.first_name, r.middle_name, r.last_name]),
  name_ar: joinName([r.first_name_ar, r.middle_name_ar, r.last_name_ar]) || null,
  gender: r.gender,
  age: r.age,
  phone: r.phone,
  city: r.city,
  last_visit_date: r.last_visit_date,
  total_visits: r.total_visits,
  outstanding_balance: r.outstanding_balance,
  marketing_opt_in: r.marketing_opt_in,
});

export interface Page {
  skip: number;
  take: number;
}

export interface Evaluation {
  count: number;
  /** The requested page of matching patients, by patient number. */
  items: PatientRow[];
}

/** Rule 7: the number of matching patients and one page of them, at `now` in the organisation's zone. */
export const evaluate = async (
  organization_id: string, filter: SegmentFilter, now: Date = new Date(), page: Page = { skip: 0, take: SEGMENT_LIMITS.SAMPLE_SIZE }
): Promise<Evaluation> => evaluateIn(await contextOf(organization_id, now), filter, page);

const evaluateIn = async (ctx: segmentRepository.EvaluationContext, filter: SegmentFilter, page: Page): Promise<Evaluation> => {
  const [count, rows] = await Promise.all([segmentRepository.countMatching(filter, ctx), segmentRepository.findMatching(filter, ctx, page)]);
  return { count, items: rows.map(presentRow) };
};

// ----- marketing eligibility (research R4) --------------------------------------------------------------------------

/** A matched patient as eligibility sees them: the recipient fields, the branch's country and the consent flags. */
export interface MarketingCandidate {
  id: string;
  patient_number: string;
  preferred_language: string;
  phone: string | null;
  whatsapp_number: string | null;
  email: string | null;
  country: string | null;
  consent: consentService.ConsentFlags;
}

/** Why a matched patient gets no marketing on a channel — most telling first (a `CampaignExclusion` value). */
export type MarketingExclusion = 'no_marketing_consent' | 'channel_opted_out' | 'no_recipient';

export type Eligibility = { eligible: true; recipient: string } | { eligible: false; exclusion: MarketingExclusion };

/** No consent record = the defaults (§14 rules 1–2): channels on, marketing off. */
const candidateOf = (row: segmentRepository.CandidateRow): MarketingCandidate => ({
  id: row.id,
  patient_number: row.patient_number,
  preferred_language: row.preferred_language,
  phone: row.phone,
  whatsapp_number: row.whatsapp_number,
  email: row.email,
  country: row.country,
  consent: {
    whatsapp_opt_in: row.whatsapp_opt_in ?? consentService.DEFAULT_CONSENT.whatsapp_opt_in,
    sms_opt_in: row.sms_opt_in ?? consentService.DEFAULT_CONSENT.sms_opt_in,
    email_opt_in: row.email_opt_in ?? consentService.DEFAULT_CONSENT.email_opt_in,
    marketing_opt_in: row.marketing_opt_in ?? consentService.DEFAULT_CONSENT.marketing_opt_in,
  },
});

/**
 * Research R4 (rule 14): whether a patient may receive marketing on a channel — marketing consent, then the channel's
 * opt-in (023 rule 13), then a usable recipient for the channel (023 rule 12: a WhatsApp number that cannot be made
 * canonical is not replaced by the phone). The preview, the campaign dry run, its start and each release all ask here.
 */
export const eligibility = (candidate: MarketingCandidate, channel: MessageChannel): Eligibility => {
  if (!candidate.consent.marketing_opt_in) return { eligible: false, exclusion: 'no_marketing_consent' };
  if (!consentService.allowsChannel(candidate.consent, channel)) return { eligible: false, exclusion: 'channel_opted_out' };
  const recipient = recipientFor(channel, candidate, candidate.country);
  if (!recipient.valid || !recipient.recipient) return { eligible: false, exclusion: 'no_recipient' };
  return { eligible: true, recipient: recipient.recipient };
};

/**
 * The matching patients as eligibility candidates, by patient number — only those with marketing consent when
 * `marketingOnly`, every matching patient otherwise (a campaign's start records the others as excluded).
 */
export const candidatesIn = async (
  ctx: segmentRepository.EvaluationContext, filter: SegmentFilter, options: { marketingOnly: boolean } = { marketingOnly: true }
): Promise<MarketingCandidate[]> => (await segmentRepository.findCandidates(filter, ctx, options)).map(candidateOf);

/** contracts/endpoints.md `Eligible`: the matched patients with marketing consent, and of them those reachable per channel. */
export interface MarketingReach {
  opted_in: number;
  whatsapp: number;
  sms: number;
  email: number;
}

const CHANNELS: readonly MessageChannel[] = ['whatsapp', 'sms', 'email'];

export const reachOf = (candidates: readonly MarketingCandidate[]): MarketingReach => {
  const reach: MarketingReach = { opted_in: 0, whatsapp: 0, sms: 0, email: 0 };
  for (const candidate of candidates) {
    if (!candidate.consent.marketing_opt_in) continue;
    reach.opted_in += 1;
    for (const channel of CHANNELS) if (eligibility(candidate, channel).eligible) reach[channel] += 1;
  }
  return reach;
};

// ----- preview and known values (rule 10) -----------------------------------------------------------------------------

/** contracts/endpoints.md `Preview`. */
export interface Preview {
  count: number;
  marketing: MarketingReach;
  sample: PatientRow[];
}

/** Evaluated patients plus their marketing reach, at one moment (the preview, a saved segment's page). */
const withReach = async (ctx: segmentRepository.EvaluationContext, filter: SegmentFilter, page: Page) => {
  const [evaluation, candidates] = await Promise.all([evaluateIn(ctx, filter, page), candidatesIn(ctx, filter)]);
  return { ...evaluation, marketing: reachOf(candidates) };
};

/** `POST /segments/preview` (Segmentation Read): nothing is stored (rule 10). */
export const preview = async (organization_id: string, filter: SegmentFilter, now: Date = new Date()): Promise<Preview> => {
  const result = await withReach(await contextOf(organization_id, now), filter, { skip: 0, take: SEGMENT_LIMITS.SAMPLE_SIZE });
  return { count: result.count, marketing: result.marketing, sample: result.items };
};

// ----- saved segments (rule 9, research R5) --------------------------------------------------------------------------

export interface Actor {
  id: string;
  organization_id: string;
  branch_id: string;
}

export interface RequestMeta {
  ip_address: string | null;
  user_agent: string | null;
}

/** contracts/endpoints.md `Segment`. */
export interface Segment {
  id: string;
  name: string;
  description: string | null;
  filters: SegmentFilter;
  patient_count: number;
  counted_at: Date | null;
  created_by: PersonRef;
  updated_by: PersonRef | null;
  created_at: Date;
  updated_at: Date;
}

const present = (row: segmentRepository.SegmentRow): Segment => ({
  id: row.id,
  name: row.name,
  description: row.description,
  filters: row.filters as unknown as SegmentFilter,
  patient_count: row.patient_count,
  counted_at: row.counted_at,
  created_by: personRef(row.creator),
  updated_by: row.updater ? personRef(row.updater) : null,
  created_at: row.created_at,
  updated_at: row.updated_at,
});

const nameTaken = () => new AppError(409, 'segment.name_taken', [{ field: 'name', key: 'segment.name_taken' }]);

/** A segment of the caller's organisation, not deleted — 404 `segment.not_found` otherwise. */
const segmentOrThrow = async (id: string, organization_id: string) => {
  const row = await segmentRepository.findById(id, organization_id);
  if (!row) throw notFound('segment.not_found');
  return row;
};

/** A stored filter, checked again (it was valid when saved; the catalogue is the authority at every evaluation). */
const storedFilter = (row: segmentRepository.SegmentRow): SegmentFilter => {
  const result = validateFilter(row.filters, { moneyDigits: clinicDigits() });
  if (!result.ok) {
    throw new AppError(422, 'errors.validation_error', result.errors.map((e) => ({ field: filterErrorField(e), key: e.key, ...(e.params ? { params: e.params } : {}) })));
  }
  return result.filter;
};

/**
 * 024 US4 (research R8): the saved segment a campaign is sent from — the organisation's, not deleted (404
 * `segment.not_found` otherwise) — with its conditions checked and normalised, as the campaign copies them.
 */
export const segmentForCampaign = async (id: string, organization_id: string): Promise<{ id: string; name: string; filter: SegmentFilter }> => {
  const row = await segmentOrThrow(id, organization_id);
  return { id: row.id, name: row.name, filter: storedFilter(row) };
};

/** The writable fields a request sent (the rest of the body is ignored — no mass assignment). */
const inputOf = (body: Record<string, unknown>): Partial<segmentRepository.SegmentData> => {
  const input = pick(body, ['name', 'description', 'filters']) as Record<string, unknown>;
  return {
    ...(typeof input.name === 'string' ? { name: input.name } : {}),
    ...(input.description !== undefined ? { description: typeof input.description === 'string' && input.description !== '' ? input.description : null } : {}),
    ...(input.filters !== undefined ? { filters: input.filters as SegmentFilter } : {}),
  };
};

/** `POST /segments` (Segmentation Write): saved with its count at this moment. Audited by the middleware (create). */
export const createSegment = async (body: Record<string, unknown>, actor: Actor, now: Date = new Date()): Promise<Segment> => {
  const input = inputOf(body);
  const filter = input.filters as SegmentFilter;
  const patient_count = await segmentRepository.countMatching(filter, await contextOf(actor.organization_id, now));
  try {
    const row = await segmentRepository.create(
      actor.organization_id,
      { name: input.name as string, description: input.description ?? null, filters: filter },
      { patient_count, counted_at: now },
      actor.id
    );
    return present(row);
  } catch (err) {
    if (segmentRepository.isNameTaken(err)) throw nameTaken();
    throw err;
  }
};

export interface ListQuery {
  q?: string;
  skip?: number;
  take?: number;
}

/** `GET /segments` (Segmentation Read): every segment of the organisation (rule 9: organisation-wide). */
export const listSegments = async (organization_id: string, query: ListQuery) => {
  const skip = query.skip ?? 0;
  const take = query.take ?? DEFAULT_PAGE_SIZE;
  const q = query.q?.trim() || undefined;
  const [rows, total] = await segmentRepository.list(organization_id, { q, skip, take });
  return { items: rows.map(present), total, skip, take };
};

export interface SegmentDetail extends Segment {
  patients: { items: PatientRow[]; total: number; skip: number; take: number };
  marketing: MarketingReach;
}

/**
 * `GET /segments/:id` (Segmentation Read): evaluated now (rule 4 — never the stored count), the count and the time
 * stored, one page of its patients and the marketing reach.
 */
export const getSegment = async (id: string, organization_id: string, page: Partial<Page> = {}, now: Date = new Date()): Promise<SegmentDetail> => {
  const row = await segmentOrThrow(id, organization_id);
  const skip = page.skip ?? 0;
  const take = page.take ?? DEFAULT_PAGE_SIZE;
  const result = await withReach(await contextOf(organization_id, now), storedFilter(row), { skip, take });
  const stored = await segmentRepository.storeCount(id, result.count, now, row.updated_at);
  return { ...present(stored), patients: { items: result.items, total: result.count, skip, take }, marketing: result.marketing };
};

/**
 * `PUT /segments/:id` (Segmentation Write): any of name, description and filters; new filters are counted again. Audited
 * by the middleware (update with the diff).
 */
export const updateSegment = async (id: string, body: Record<string, unknown>, actor: Actor, now: Date = new Date()): Promise<Segment> => {
  await segmentOrThrow(id, actor.organization_id);
  const input = inputOf(body);
  const count = input.filters
    ? { patient_count: await segmentRepository.countMatching(input.filters, await contextOf(actor.organization_id, now)), counted_at: now }
    : null;
  try {
    return present(await segmentRepository.update(id, input, count, actor.id));
  } catch (err) {
    if (segmentRepository.isNameTaken(err)) throw nameTaken();
    throw err;
  }
};

/** `DELETE /segments/:id` (Segmentation Write): soft delete (rule 9). Audited by the middleware with the record as it was. */
export const deleteSegment = async (id: string, actor: Actor, now: Date = new Date()) => {
  await segmentOrThrow(id, actor.organization_id);
  return segmentRepository.softDelete(id, now);
};

// ----- export (rule 11, research R6) ---------------------------------------------------------------------------------

export interface ExportResult {
  buffer: Buffer;
  fileName: string;
  rows: number;
}

/**
 * `POST /segments/:id/export` (Segmentation Read): the segment's patients evaluated now as a CSV file in the request's
 * language; at most `SEGMENT_LIMITS.EXPORT_MAX_ROWS` rows (422 `segment.export_too_large` — nothing is recorded then).
 * Recorded here as an `export` of the segment with the row count and the option (`export` is `selfAudited`); the file is
 * not kept.
 */
export const exportSegment = async (
  id: string, actor: Actor, options: { marketing_only: boolean }, t: Translate, meta: RequestMeta, now: Date = new Date()
): Promise<ExportResult> => {
  const row = await segmentOrThrow(id, actor.organization_id);
  const ctx = await contextOf(actor.organization_id, now);
  const max = SEGMENT_LIMITS.EXPORT_MAX_ROWS;
  const rows = await segmentRepository.findExportRows(storedFilter(row), ctx, options.marketing_only, max + 1);
  if (rows.length > max) throw new AppError(422, 'segment.export_too_large', undefined, { max });
  const buffer = buildCsv(rows, t);
  await auditService.record({
    organization_id: actor.organization_id,
    branch_id: actor.branch_id,
    user_id: actor.id,
    action: 'export',
    entity_type: SEGMENT_ENTITY_TYPE,
    entity_id: id,
    description: auditService.describe('export', SEGMENT_ENTITY_TYPE, id),
    changes: { rows: { before: null, after: rows.length }, marketing_only: { before: null, after: options.marketing_only } },
    ip_address: meta.ip_address,
    user_agent: meta.user_agent,
  });
  return { buffer, fileName: fileNameOf(row.name, ctx.today), rows: rows.length };
};

/** `GET /segments/options` (Segmentation Read): the values the builder offers to pick from. */
export const options = async (organization_id: string) => {
  const limit = SEGMENT_LIMITS.OPTIONS_LIMIT;
  const [cities, countries, nationalities, tags, branches] = await Promise.all([
    segmentRepository.findCities(organization_id, limit),
    segmentRepository.findCountries(organization_id, limit),
    segmentRepository.findNationalities(organization_id, limit),
    segmentRepository.findTags(organization_id, limit),
    segmentRepository.findBranches(organization_id),
  ]);
  return { cities, countries, nationalities, tags, referral_sources: [...REFERRAL_SOURCES], genders: [...GENDERS], branches };
};
