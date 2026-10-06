/**
 * 021 research R6 (MVP v1.16 §7 rule 10, FR-015): a tooth's periodontal readings, one entry per completed exam —
 * deepest pocket, bleeding sites, mobility, furcation, recession — each marked improved, stable or worse against the
 * tooth's reading in the exam before. Registered as a tooth-history source (Perio Chart Read).
 */
import * as repo from './perio.repository';
import { isoDate } from '../../shared/time';
import { toothSiteNumbers } from '../../shared/teeth';
import { registerToothHistorySource, type ToothHistoryEntry } from '../patient/patient.tooth-history';

type Reading = Awaited<ReturnType<typeof repo.findToothReadings>>[number];
export type ToothTrend = 'improved' | 'stable' | 'worse';

export interface ToothFigures {
  max_pd: number | null;
  measured_sites: number;
  bleeding_sites: number;
  suppuration_sites: number;
  mobility: number | null;
  /** The highest furcation grade of the tooth's entrances. */
  furcation: number | null;
  /** The largest positive gingival margin (recession), null when no site shows recession. */
  max_recession: number | null;
}

const maxOf = (values: (number | null)[]) => {
  const present = values.filter((v): v is number => v != null);
  return present.length ? Math.max(...present) : null;
};

export const toothFigures = (reading: Pick<Reading, 'mobility' | 'furcation_b' | 'furcation_l' | 'furcation_m' | 'furcation_d' | 'sites'>): ToothFigures => {
  const depths = reading.sites.map((s) => s.probing_depth).filter((d): d is number => d != null);
  const recession = maxOf(reading.sites.map((s) => s.gingival_margin));
  return {
    max_pd: depths.length ? Math.max(...depths) : null,
    measured_sites: depths.length,
    bleeding_sites: reading.sites.filter((s) => s.bleeding).length,
    suppuration_sites: reading.sites.filter((s) => s.suppuration).length,
    mobility: reading.mobility,
    furcation: maxOf([reading.furcation_b, reading.furcation_l, reading.furcation_m, reading.furcation_d]),
    max_recession: recession != null && recession > 0 ? recession : null,
  };
};

/** Pocket change that counts (§7 rule 10). */
const PD_CHANGE_MM = 2;

/**
 * §7 rule 10: worse when the deepest pocket is 2 mm or more deeper or bleeding appears; improved when it is 2 mm or
 * more shallower or bleeding disappears; otherwise stable. Signs both ways (e.g. a shallower pocket that now bleeds)
 * read as worse. Null without a measured reading on both sides.
 */
export const toothTrend = (previous: ToothFigures | null, current: ToothFigures): ToothTrend | null => {
  if (!previous || previous.max_pd == null || current.max_pd == null) return null;
  const delta = current.max_pd - previous.max_pd;
  const bledBefore = previous.bleeding_sites > 0;
  const bleedsNow = current.bleeding_sites > 0;
  if (delta >= PD_CHANGE_MM || (!bledBefore && bleedsNow)) return 'worse';
  if (delta <= -PD_CHANGE_MM || (bledBefore && !bleedsNow)) return 'improved';
  return 'stable';
};

const PERMANENT_MAX = 32;

registerToothHistorySource({
  key: 'perio',
  kinds: ['perio'],
  permission: 'perio_chart:read',
  load: async (patientId, organizationId, toothNumber) => {
    // Only permanent teeth are charted (§10 P1): a primary tooth's history shows its successor's readings.
    const numbers = toothSiteNumbers(toothNumber).filter((n) => n <= PERMANENT_MAX);
    if (numbers.length === 0) return [];
    const previousOf = new Map<number, ToothFigures & { exam_id: string; exam_date: string }>();
    const entries: ToothHistoryEntry[] = [];
    for (const reading of await repo.findToothReadings(patientId, organizationId, numbers)) {
      const figures = toothFigures(reading);
      if (figures.measured_sites === 0 && figures.bleeding_sites === 0 && figures.mobility == null && figures.furcation == null) continue;
      const examDate = isoDate(reading.exam.exam_date);
      const previous = previousOf.get(reading.tooth_number) ?? null;
      entries.push({
        kind: 'perio',
        // A date-only exam sits at noon UTC, so its calendar day is the same in every clinic time zone.
        occurred_at: `${examDate}T12:00:00.000Z`,
        source: { type: 'perio_exam', id: reading.exam.id },
        trend: toothTrend(previous, figures),
        data: {
          tooth_number: reading.tooth_number,
          exam_date: examDate,
          implant: reading.implant,
          ...figures,
          previous: previous ? { exam_id: previous.exam_id, exam_date: previous.exam_date, max_pd: previous.max_pd, bleeding_sites: previous.bleeding_sites } : null,
        },
      });
      if (figures.max_pd != null) previousOf.set(reading.tooth_number, { ...figures, exam_id: reading.exam.id, exam_date: examDate });
    }
    return entries;
  },
});
