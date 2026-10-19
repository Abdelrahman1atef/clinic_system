import * as repo from './lead.demand.repository';
import * as siteEventService from '../site-event/site-event.service';

/**
 * 028 US13 (FR-062, MVP v1.23 §26 G12): the funnel. For leads created in the period, how many reached each status (from the
 * status history as well as the current status, so a later *lost* does not erase an earlier *qualified*) and the clinic
 * milestones of leads that converted: trial started, first appointment booked, activated. The conversion of a step is its count
 * over the step before; the biggest drop is the consecutive pair that lost the most leads. 031 adds the public site's visitor
 * steps (distinct anonymous sessions) and the median minutes from self-service sign-up to the first appointment.
 */
export const STEP_KEYS = ['new', 'contacted', 'qualified', 'demo_scheduled', 'trial', 'trial_started', 'first_appointment', 'activated', 'won'] as const;
export type StepKey = (typeof STEP_KEYS)[number];

const DAY_MS = 24 * 60 * 60 * 1000;
export const DEFAULT_PERIOD_DAYS = 90;

export interface FunnelQuery {
  from?: Date | null;
  to?: Date | null;
  country?: string | null;
  specialty?: string | null;
  source?: string | null;
  campaign?: string | null;
  language?: string | null;
}

export interface FunnelStep { key: StepKey; count: number; conversion: number | null }
export interface BiggestDrop { from: StepKey; to: StepKey; lost: number; conversion: number }

/** Pure: steps with conversions and the biggest drop from the raw counts. */
export const assemble = (counts: Record<string, number>): { steps: FunnelStep[]; biggest_drop: BiggestDrop | null } => {
  const steps = STEP_KEYS.map((key, index): FunnelStep => {
    const count = counts[key] ?? 0;
    const previous = index === 0 ? null : (counts[STEP_KEYS[index - 1] as string] ?? 0);
    return { key, count, conversion: previous === null || previous === 0 ? null : Math.round((count / previous) * 10_000) / 10_000 };
  });
  let biggest: BiggestDrop | null = null;
  for (let i = 1; i < steps.length; i += 1) {
    const previous = steps[i - 1] as FunnelStep;
    const step = steps[i] as FunnelStep;
    const lost = previous.count - step.count;
    if (lost > 0 && (biggest === null || lost > biggest.lost)) biggest = { from: previous.key, to: step.key, lost, conversion: step.conversion ?? 0 };
  }
  return { steps, biggest_drop: biggest };
};

export const funnel = async (q: FunnelQuery) => {
  const to = q.to ?? new Date(Date.now() + DAY_MS);
  const from = q.from ?? new Date(to.getTime() - DEFAULT_PERIOD_DAYS * DAY_MS);
  const language = q.language ? q.language.toLowerCase() : null;
  const [counts, visitor_steps, minutes_to_first_appointment] = await Promise.all([
    repo.funnelCounts({
      from, to,
      country: q.country ? q.country.toUpperCase() : null,
      specialty: q.specialty ?? null,
      source: q.source ?? null,
      campaign: q.campaign ?? null,
      language,
    }),
    // 031 (G12, G20): the public site's anonymous steps before anyone becomes a lead — the period and language only.
    siteEventService.visitorSteps(from, to, language),
    repo.medianMinutesToFirstAppointment(from, to),
  ]);
  return { period: { from, to }, ...assemble(counts), visitor_steps, minutes_to_first_appointment };
};
