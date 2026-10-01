import type { Diagnosis, EncounterDetail } from '../../api/encounters';
import { localToday } from '../../utils/date';

export type SummaryWarning = 'no_complaint' | 'no_diagnosis' | 'no_procedure' | 'unsaved_notes' | 'follow_up_no_date' | 'follow_up_not_booked';

export interface SummaryWarningsInput {
  encounter: Pick<EncounterDetail, 'status' | 'chief_complaint' | 'clinical_notes' | 'procedures'>;
  findings: readonly Pick<Diagnosis, 'kind'>[];
  notesDirty: boolean;
  /** The follow-up as it stands on the page (it is saved with *Complete visit*). */
  followUp: { follow_up_needed: boolean; follow_up_date: string };
  /** The patient's upcoming appointments; `null` when they could not be loaded (no warning then). */
  upcomingAppointments: readonly { date: string; status: string }[] | null;
}

/** A scheduled or confirmed appointment dated today or later stands for the booked follow-up (018 R6, 021 FR-030). */
export const isFollowUpBooked = (upcomingAppointments: readonly { date: string; status: string }[], today: string = localToday()): boolean =>
  upcomingAppointments.some((a) => (a.status === 'scheduled' || a.status === 'confirmed') && a.date.slice(0, 10) >= today);

/**
 * 018 research R6 (FR-013): soft warnings for an open visit — they inform, never block *Complete visit*.
 * 021 FR-028: the periodontal exams and the documents of the visit are summary rows only — never a warning.
 * Saved values are judged (the notes draft has its own warning); a completed or cancelled visit has none.
 */
export function summaryWarnings({ encounter, findings, notesDirty, followUp, upcomingAppointments }: SummaryWarningsInput): SummaryWarning[] {
  if (encounter.status !== 'in_progress') return [];
  const warnings: SummaryWarning[] = [];
  if (!encounter.chief_complaint?.trim() && !encounter.clinical_notes?.trim()) warnings.push('no_complaint');
  if (!findings.some((f) => f.kind === 'diagnosis')) warnings.push('no_diagnosis');
  if (!encounter.procedures.some((p) => p.status !== 'cancelled')) warnings.push('no_procedure');
  if (notesDirty) warnings.push('unsaved_notes');
  if (followUp.follow_up_needed) {
    if (!followUp.follow_up_date) warnings.push('follow_up_no_date');
    else if (upcomingAppointments && !isFollowUpBooked(upcomingAppointments)) warnings.push('follow_up_not_booked');
  }
  return warnings;
}
