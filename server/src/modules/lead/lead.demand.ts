import { AppError, notFound } from '../../shared/errors';
import * as repo from './lead.demand.repository';
import * as leadRepo from './lead.repository';

/**
 * 028 US13 (FR-060, FR-061, MVP v1.23 §26 G11): the specialty demand view. Requests are counted as distinct leads; the score
 * applies the PRODUCT_VISION §7.3 weights - qualified requests 35, core fit 25, design-partner offers 20, market size 10,
 * regulatory risk 10 (lower risk scores higher). Measured factors are scaled against the highest specialty in the view, rated
 * factors come from the 0-5 ratings, and an unrated factor counts as zero and is named in `unrated`.
 */
export const WEIGHTS = { qualified: 35, fit: 25, design_partners: 20, market: 10, risk: 10 } as const;
const RATING_MAX = 5;

export type Trend = { last_30: number; previous_30: number; direction: 'up' | 'down' | 'flat' };

const trendOf = (last: number, previous: number): Trend => ({ last_30: last, previous_30: previous, direction: last > previous ? 'up' : last < previous ? 'down' : 'flat' });
const round1 = (n: number) => Math.round(n * 10) / 10;

export interface DemandQuery {
  from?: Date | null;
  to?: Date | null;
  country?: string | null;
}

const filtersOf = (q: DemandQuery): repo.DemandFilters => ({ from: q.from ?? null, to: q.to ?? null, country: q.country ? q.country.toUpperCase() : null });

/** Pure: the score of one row given the highest measured values across the view. */
export const scoreOf = (row: Pick<repo.DemandRow, 'qualified' | 'design_partners' | 'fit_rating' | 'market_rating' | 'risk_rating'>, maxQualified: number, maxPartners: number) => {
  const unrated: ('fit' | 'market' | 'risk')[] = [];
  const rated = (value: number | null, name: 'fit' | 'market' | 'risk') => {
    if (value === null) { unrated.push(name); return 0; }
    return value;
  };
  const fit = rated(row.fit_rating, 'fit');
  const market = rated(row.market_rating, 'market');
  const risk = row.risk_rating === null ? (unrated.push('risk'), 0) : RATING_MAX - row.risk_rating;
  const score =
    (maxQualified > 0 ? (row.qualified / maxQualified) * WEIGHTS.qualified : 0) +
    (fit / RATING_MAX) * WEIGHTS.fit +
    (maxPartners > 0 ? (row.design_partners / maxPartners) * WEIGHTS.design_partners : 0) +
    (market / RATING_MAX) * WEIGHTS.market +
    (risk / RATING_MAX) * WEIGHTS.risk;
  return { score: round1(score), unrated };
};

export const demand = async (q: DemandQuery) => {
  const f = filtersOf(q);
  const [rows, freeText] = await Promise.all([repo.demandRows(f), repo.freeTextRequests(f)]);
  const maxQualified = Math.max(0, ...rows.map((r) => r.qualified));
  const maxPartners = Math.max(0, ...rows.map((r) => r.design_partners));
  const specialties = rows
    .map((r) => {
      const { score, unrated } = scoreOf(r, maxQualified, maxPartners);
      return {
        specialty: { id: r.id, slug: r.slug, name: r.name, name_ar: r.name_ar, status: r.status },
        requests_30d: r.requests_30d,
        requests_total: r.requests_total,
        qualified: r.qualified,
        design_partners: r.design_partners,
        countries: r.countries,
        trend: trendOf(r.requests_30d, r.previous_30d),
        score,
        unrated,
      };
    })
    .sort((a, b) => b.score - a.score || b.requests_total - a.requests_total || a.specialty.name.localeCompare(b.specialty.name));
  return { specialties, free_text_requests: freeText };
};

/** `POST /specialty-requests/:id/map`: points a free-text request at a registry specialty (a duplicate for that lead is merged away). */
export const mapRequest = async (id: string, specialtyId: string, adminId: string) => {
  const request = await repo.requestById(id);
  if (!request) throw notFound('errors.request_not_found');
  if (request.specialty_id) throw new AppError(409, 'errors.request_already_mapped', { code: 'request_already_mapped' });
  if (!(await repo.specialtyIsKnown(specialtyId))) throw notFound('errors.specialty_not_found');
  const existing = await repo.specialtyRequestFor(request.lead_id, specialtyId);
  let row = request;
  if (existing) {
    await leadRepo.updateRequest(existing.id, {
      design_partner_interest: existing.design_partner_interest || request.design_partner_interest,
      notify_on_progress: existing.notify_on_progress || request.notify_on_progress,
    });
    await repo.removeRequest(request.id);
    row = { ...existing, design_partner_interest: existing.design_partner_interest || request.design_partner_interest, notify_on_progress: existing.notify_on_progress || request.notify_on_progress };
  } else {
    row = await repo.mapRequestTo(request.id, specialtyId);
  }
  await leadRepo.addEvent(request.lead_id, 'request', { specialty_id: specialtyId, mapped: true, merged: existing !== null }, adminId);
  await leadRepo.touch(request.lead_id, new Date());
  return row;
};

/**
 * 031 (MVP v1.26 §26 G14, LANDING §6.4): the social-proof number of each specialty — distinct qualified leads that asked
 * for it, shown only from 10 and rounded down to the ten; `null` otherwise. Never seeded, never inflated.
 */
export const publicRequestCounts = async (): Promise<Map<string, number | null>> => {
  const rows = await repo.demandRows({ from: null, to: null, country: null });
  return new Map(rows.map((r) => [r.id, r.qualified >= 10 ? Math.floor(r.qualified / 10) * 10 : null]));
};
