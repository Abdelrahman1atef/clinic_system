// 028 US13: the demand and funnel read models. Tagged `$queryRaw` templates only (every value bound, nothing concatenated) on the
// audited bypass client - leads, requests and the registry are global, and the funnel's clinic milestones read other
// organisations' status history and appointment existence (never patient data).
// The audited bypass client: its queries are NOT filtered by the row-level policies, which is why it is not named `prisma` here.
import { bypassDb as bypassPrisma } from '../../config/db-bypass';

export interface DemandFilters {
  from: Date | null;
  to: Date | null;
  country: string | null;
}

export interface DemandRow {
  id: string;
  slug: string;
  name: string;
  name_ar: string;
  status: string;
  fit_rating: number | null;
  market_rating: number | null;
  risk_rating: number | null;
  requests_total: number;
  requests_30d: number;
  previous_30d: number;
  qualified: number;
  design_partners: number;
  countries: string[];
}

export interface FreeTextRow {
  id: string;
  lead_id: string;
  free_text: string;
  country: string | null;
  created_at: Date;
}

const FREE_TEXT_LIMIT = 200;

/**
 * One row per specialty that has at least one request in the period: distinct leads (merged-away leads excluded), qualified
 * (status qualified or later), design-partner offers, countries, and the last 30 days against the 30 before.
 */
export const demandRows = async (f: DemandFilters): Promise<DemandRow[]> => {
  const rows = await bypassPrisma.$queryRaw<(Omit<DemandRow, 'requests_total' | 'requests_30d' | 'previous_30d' | 'qualified' | 'design_partners'> & Record<string, bigint | number>)[]>`
    WITH req AS (
      SELECT r.specialty_id, r.lead_id, r.created_at, r.design_partner_interest, l.country, l.status::text AS lead_status
      FROM specialty_requests r
      JOIN leads l ON l.id = r.lead_id AND l.merged_into_id IS NULL
      WHERE r.specialty_id IS NOT NULL
        AND (${f.country}::text IS NULL OR l.country = ${f.country}::text)
    )
    SELECT s.id, s.slug, s.name, s.name_ar, s.status::text AS status, s.fit_rating, s.market_rating, s.risk_rating,
      COUNT(DISTINCT q.lead_id) FILTER (WHERE (${f.from}::timestamptz IS NULL OR q.created_at >= ${f.from}::timestamptz) AND (${f.to}::timestamptz IS NULL OR q.created_at < ${f.to}::timestamptz)) AS requests_total,
      COUNT(DISTINCT q.lead_id) FILTER (WHERE q.created_at >= now() - interval '30 days') AS requests_30d,
      COUNT(DISTINCT q.lead_id) FILTER (WHERE q.created_at >= now() - interval '60 days' AND q.created_at < now() - interval '30 days') AS previous_30d,
      COUNT(DISTINCT q.lead_id) FILTER (WHERE q.lead_status IN ('qualified', 'demo_scheduled', 'trial', 'won') AND (${f.from}::timestamptz IS NULL OR q.created_at >= ${f.from}::timestamptz) AND (${f.to}::timestamptz IS NULL OR q.created_at < ${f.to}::timestamptz)) AS qualified,
      COUNT(DISTINCT q.lead_id) FILTER (WHERE q.design_partner_interest AND (${f.from}::timestamptz IS NULL OR q.created_at >= ${f.from}::timestamptz) AND (${f.to}::timestamptz IS NULL OR q.created_at < ${f.to}::timestamptz)) AS design_partners,
      COALESCE(ARRAY_REMOVE(ARRAY_AGG(DISTINCT q.country) FILTER (WHERE (${f.from}::timestamptz IS NULL OR q.created_at >= ${f.from}::timestamptz) AND (${f.to}::timestamptz IS NULL OR q.created_at < ${f.to}::timestamptz)), NULL), ARRAY[]::text[]) AS countries
    FROM specialties s
    JOIN req q ON q.specialty_id = s.id
    GROUP BY s.id
    ORDER BY s.name ASC, s.id ASC`;
  return rows
    .map((r) => ({
      id: r.id, slug: r.slug, name: r.name, name_ar: r.name_ar, status: r.status,
      fit_rating: r.fit_rating, market_rating: r.market_rating, risk_rating: r.risk_rating,
      requests_total: Number(r.requests_total), requests_30d: Number(r.requests_30d), previous_30d: Number(r.previous_30d),
      qualified: Number(r.qualified), design_partners: Number(r.design_partners), countries: r.countries,
    }))
    .filter((r) => r.requests_total > 0);
};

/** Requests that name no registry specialty, newest first (the operator maps them). */
export const freeTextRequests = (f: DemandFilters): Promise<FreeTextRow[]> =>
  bypassPrisma.$queryRaw<FreeTextRow[]>`
    SELECT r.id, r.lead_id, r.free_text, l.country, r.created_at
    FROM specialty_requests r
    JOIN leads l ON l.id = r.lead_id AND l.merged_into_id IS NULL
    WHERE r.specialty_id IS NULL AND r.free_text IS NOT NULL
      AND (${f.country}::text IS NULL OR l.country = ${f.country}::text)
      AND (${f.from}::timestamptz IS NULL OR r.created_at >= ${f.from}::timestamptz)
      AND (${f.to}::timestamptz IS NULL OR r.created_at < ${f.to}::timestamptz)
    ORDER BY r.created_at DESC, r.id ASC
    LIMIT ${FREE_TEXT_LIMIT}`;

export interface FunnelFilters {
  from: Date;
  to: Date;
  country: string | null;
  specialty: string | null;
  source: string | null;
  campaign: string | null;
  language: string | null;
}

/** Counts of leads (created in the period, merged-away ones excluded) that reached each status or clinic milestone. */
export const funnelCounts = async (f: FunnelFilters): Promise<Record<string, number>> => {
  const rows = await bypassPrisma.$queryRaw<Record<string, bigint>[]>`
    WITH cohort AS (
      SELECT l.id, l.organization_id,
        CASE l.status::text WHEN 'new' THEN 0 WHEN 'contacted' THEN 1 WHEN 'qualified' THEN 2 WHEN 'demo_scheduled' THEN 3 WHEN 'trial' THEN 4 WHEN 'won' THEN 5 ELSE 0 END AS current_rank
      FROM leads l
      WHERE l.merged_into_id IS NULL
        AND l.created_at >= ${f.from}::timestamptz AND l.created_at < ${f.to}::timestamptz
        AND (${f.country}::text IS NULL OR l.country = ${f.country}::text)
        AND (${f.specialty}::uuid IS NULL OR l.specialty_id = ${f.specialty}::uuid)
        AND (${f.source}::text IS NULL OR l.source::text = ${f.source}::text)
        AND (${f.language}::text IS NULL OR l.language = ${f.language}::text)
        AND (${f.campaign}::text IS NULL OR l.utm ->> 'campaign' = ${f.campaign}::text OR l.utm ->> 'utm_campaign' = ${f.campaign}::text)
    ), history AS (
      SELECT e.lead_id,
        MAX(CASE e.payload ->> 'to' WHEN 'contacted' THEN 1 WHEN 'qualified' THEN 2 WHEN 'demo_scheduled' THEN 3 WHEN 'trial' THEN 4 WHEN 'won' THEN 5 ELSE 0 END) AS history_rank
      FROM lead_events e
      WHERE e.kind = 'status'
      GROUP BY e.lead_id
    ), ranked AS (
      SELECT c.id, c.organization_id, GREATEST(c.current_rank, COALESCE(h.history_rank, 0)) AS best
      FROM cohort c LEFT JOIN history h ON h.lead_id = c.id
    )
    SELECT
      COUNT(*) AS new,
      COUNT(*) FILTER (WHERE best >= 1) AS contacted,
      COUNT(*) FILTER (WHERE best >= 2) AS qualified,
      COUNT(*) FILTER (WHERE best >= 3) AS demo_scheduled,
      COUNT(*) FILTER (WHERE best >= 4) AS trial,
      COUNT(*) FILTER (WHERE best >= 5) AS won,
      COUNT(*) FILTER (WHERE organization_id IS NOT NULL AND EXISTS (
        SELECT 1 FROM organization_status_changes s WHERE s.organization_id = ranked.organization_id AND s.to_status::text = 'trialing')) AS trial_started,
      COUNT(*) FILTER (WHERE organization_id IS NOT NULL AND EXISTS (
        SELECT 1 FROM appointments a WHERE a.organization_id = ranked.organization_id)) AS first_appointment,
      COUNT(*) FILTER (WHERE organization_id IS NOT NULL AND EXISTS (
        SELECT 1 FROM organization_status_changes s WHERE s.organization_id = ranked.organization_id AND s.to_status::text = 'active')) AS activated
    FROM ranked`;
  const row = rows[0] ?? {};
  return Object.fromEntries(Object.entries(row).map(([key, value]) => [key, Number(value)]));
};

/**
 * 031 (MVP v1.26 §26 G23): the median minutes from sign-up to the first booking over clinics that signed up in the period
 * and have booked (`null` when none has).
 */
export const medianMinutesToFirstAppointment = async (from: Date, to: Date): Promise<number | null> => {
  const rows = await bypassPrisma.$queryRaw<{ median: number | null }[]>`
    SELECT percentile_cont(0.5) WITHIN GROUP (ORDER BY EXTRACT(EPOCH FROM (o.first_appointment_at - o.signup_at)) / 60) AS median
    FROM organizations o
    WHERE o.signup_at >= ${from}::timestamptz AND o.signup_at < ${to}::timestamptz AND o.first_appointment_at IS NOT NULL`;
  const median = rows[0]?.median;
  return median === null || median === undefined ? null : Math.round(Number(median));
};

export const requestById = (id: string) => bypassPrisma.specialtyRequest.findUnique({ where: { id } });

export const specialtyRequestFor = (lead_id: string, specialty_id: string) => bypassPrisma.specialtyRequest.findFirst({ where: { lead_id, specialty_id } });

export const mapRequestTo = (id: string, specialty_id: string) => bypassPrisma.specialtyRequest.update({ where: { id }, data: { specialty_id } });

export const removeRequest = (id: string) => bypassPrisma.specialtyRequest.delete({ where: { id } });

export const specialtyIsKnown = async (id: string): Promise<boolean> => (await bypassPrisma.specialty.count({ where: { id } })) > 0;
