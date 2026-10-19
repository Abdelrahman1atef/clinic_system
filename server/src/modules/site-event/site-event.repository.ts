import type { Prisma } from '@prisma/client';
import prisma from '../../config/db';

/** 031 (MVP v1.26 §26 G20): anonymous site events — platform-level rows, never personal data. */
export const createMany = (rows: Prisma.SiteEventCreateManyInput[]) => prisma.siteEvent.createMany({ data: rows });

export const deleteOlderThan = async (cutoff: Date): Promise<number> => (await prisma.siteEvent.deleteMany({ where: { created_at: { lt: cutoff } } })).count;

/** Distinct sessions per event name in a period (and language), for the funnel's visitor steps. */
export const sessionsByName = async (from: Date, to: Date, language: string | null): Promise<Map<string, number>> => {
  const rows = await prisma.$queryRaw<{ name: string; sessions: bigint }[]>`
    SELECT name, COUNT(DISTINCT session_id) AS sessions
    FROM site_events
    WHERE occurred_on >= ${from}::date AND occurred_on < ${to}::date
      AND (${language}::text IS NULL OR language = ${language}::text)
    GROUP BY name`;
  return new Map(rows.map((r) => [r.name, Number(r.sessions)]));
};
