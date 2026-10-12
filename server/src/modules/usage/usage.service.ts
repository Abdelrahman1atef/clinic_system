import { logger } from '../../config/logger';
import * as repo from './usage.repository';

const DAY_MS = 24 * 60 * 60 * 1000;
export const CATCH_UP_DAYS = 7;
export const MAX_RANGE_DAYS = 366;

/** The UTC midnight starting the day that contains `at`. */
export const utcDay = (at: Date): Date => new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth(), at.getUTCDate()));

export const parseDay = (value: string): Date | null => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const date = new Date(`${value}T00:00:00.000Z`);
  // A date that rolls over (2026-02-30 → 2 March) is not a date.
  return Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value ? null : date;
};

export const isoDay = (date: Date): string => date.toISOString().slice(0, 10);

/** Computes and stores one organisation's row for `date` (rerun-safe). */
export const computeFor = async (organization_id: string, date: Date) => repo.upsert(organization_id, date, await repo.compute(organization_id, date));

/** Computes `date` for every organisation, one at a time; a failing organisation is logged and the rest continue. */
export const computeDay = async (date: Date): Promise<{ computed: number; failed: number }> => {
  let computed = 0;
  let failed = 0;
  for (const org of await repo.organizationsForJob()) {
    try {
      await computeFor(org.id, date);
      computed += 1;
    } catch (err) {
      failed += 1;
      logger.error('Usage computation failed', { organization_id: org.id, date: isoDay(date), error: (err as Error).message });
    }
  }
  return { computed, failed };
};

/**
 * Start-up and daily job: fills every day of the last `CATCH_UP_DAYS` (yesterday back) that has no row yet, for each
 * organisation that existed that day. The scheduled run therefore also repairs a server that was down at 01:10.
 */
export const catchUp = async (now: Date = new Date(), days: number = CATCH_UP_DAYS): Promise<number> => {
  const yesterday = new Date(utcDay(now).getTime() - DAY_MS);
  const earliest = new Date(yesterday.getTime() - (days - 1) * DAY_MS);
  let filled = 0;
  for (const org of await repo.organizationsForJob()) {
    const have = await repo.datesWithRows(org.id, earliest, yesterday);
    for (let day = earliest; day <= yesterday; day = new Date(day.getTime() + DAY_MS)) {
      if (have.has(day.getTime()) || utcDay(org.created_at) > day) continue;
      try {
        await computeFor(org.id, day);
        filled += 1;
      } catch (err) {
        logger.error('Usage catch-up failed', { organization_id: org.id, date: isoDay(day), error: (err as Error).message });
      }
    }
  }
  return filled;
};

type Row = NonNullable<Awaited<ReturnType<typeof repo.findLatest>>>;

/** A usage row as the API shows it: the date as `YYYY-MM-DD`, the byte count as a number. */
export const present = (row: Row) => ({
  date: isoDay(row.date),
  users: row.users,
  active_users: row.active_users,
  providers: row.providers,
  branches: row.branches,
  patients: row.patients,
  appointments: row.appointments,
  messages_whatsapp: row.messages_whatsapp,
  messages_sms: row.messages_sms,
  messages_email: row.messages_email,
  documents: row.documents,
  storage_bytes: Number(row.storage_bytes),
  computed_at: row.computed_at,
});

export const rangeFor = async (organization_id: string, from: Date, to: Date) => (await repo.findRange(organization_id, from, to)).map(present);
