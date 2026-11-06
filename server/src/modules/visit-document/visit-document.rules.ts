import { dateInZone, isoDate } from '../../shared/time';
import { PLACEHOLDERS, STATEMENT_PLACEHOLDER, type Placeholder } from './visit-document.constants';

/** v1.63.14 (MVP §29): the pure rules of the visit documents - no database, no request. */

export interface VisitWindow {
  status: string;
  encounter_date: Date;
  end_time: Date | null;
}

/** VD2: a visit In-progress (a reopened one counts), or Completed on the same local day - the day it was completed, in the organisation's time zone - takes a medical report. */
export const windowOpen = (visit: VisitWindow, timeZone: string, now: Date = new Date()): boolean => {
  if (visit.status === 'in_progress') return true;
  if (visit.status !== 'completed') return false;
  const completedOn = visit.end_time ? dateInZone(visit.end_time, timeZone) : isoDate(visit.encounter_date);
  return completedOn === dateInZone(now, timeZone);
};

/**
 * VD7: the wording with its placeholders filled. A known placeholder with no value becomes empty; an unknown placeholder is left out too (a template can never print its own markup).
 * Runs of blank lines left by an empty value are tightened to one.
 */
export const renderWording = (template: string, values: Partial<Record<Placeholder, string | null | undefined>>): string => {
  const filled = template.replace(/\{\{\s*([a-z_]+)\s*\}\}/g, (_match, name: string) =>
    (PLACEHOLDERS as readonly string[]).includes(name) ? (values[name as Placeholder] ?? '').trim() : ''
  );
  return filled.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
};

/** VD7: a medical report template must say where the doctor's text goes. */
export const hasStatementSlot = (template: string): boolean => template.includes(STATEMENT_PLACEHOLDER);

/**
 * VD5: the doctor's text as one language prints it. A doctor who wrote one language only is shown in both (the other framing stays the template's).
 */
export const statementIn = (own: string | null, other: string | null): string => (own?.trim() ? own : (other ?? '')).trim();

export interface PrefillVisit {
  chief_complaint: string | null;
  diagnoses: { name: string; name_ar: string | null; kind: string }[];
  procedures: { name: string; tooth_number: number | null; status: string }[];
}

/** VD5: the editable text a medical report is prefilled with from the visit (complaint, diagnoses, procedures), in one language. */
export const prefillFromVisit = (visit: PrefillVisit, language: 'en' | 'ar', labels: { complaint: string; diagnoses: string; procedures: string; tooth: string }): string => {
  const lines: string[] = [];
  if (visit.chief_complaint?.trim()) lines.push(`${labels.complaint}: ${visit.chief_complaint.trim()}`);
  const diagnoses = visit.diagnoses.filter((d) => d.kind === 'diagnosis').map((d) => (language === 'ar' && d.name_ar ? d.name_ar : d.name));
  if (diagnoses.length > 0) lines.push(`${labels.diagnoses}: ${diagnoses.join('; ')}`);
  const procedures = visit.procedures.filter((p) => p.status === 'completed').map((p) => (p.tooth_number ? `${p.name} (${labels.tooth} ${p.tooth_number})` : p.name));
  if (procedures.length > 0) lines.push(`${labels.procedures}: ${procedures.join('; ')}`);
  return lines.join('\n');
};

/** VD6: where a review notice's date comes from - the visit's own follow-up date first, else the earliest later booked appointment, else nothing. */
export const followUpOf = (
  visit: { follow_up_date: Date | null; follow_up_notes: string | null },
  next: { date: Date; start_time: string } | null,
): { date: string; time: string | null; reason: string | null; source: 'visit' | 'appointment' } | null => {
  if (visit.follow_up_date) return { date: isoDate(visit.follow_up_date), time: null, reason: visit.follow_up_notes?.trim() || null, source: 'visit' };
  if (next) return { date: isoDate(next.date), time: next.start_time, reason: null, source: 'appointment' };
  return null;
};
