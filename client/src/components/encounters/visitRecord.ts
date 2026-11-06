/**
 * v1.63.10 (MVP §9 rule 31): what a visit still lacks before a service may be added when the clinic requires the consultation record - a chief complaint that is not blank,
 * a sign or symptom and a diagnosis (a chronic condition does not count). The server decides (`missing_for_services` on the visit read, the 400 on the write); this mirror
 * lets the page follow the findings as they are recorded, without another read. Tested against the same cases as the server's `missingForServices`.
 */
export type RecordPart = 'complaint' | 'signs_symptoms' | 'diagnosis';

export const missingForServices = (visit: { chief_complaint?: string | null; diagnoses: { kind: string }[] }): RecordPart[] => {
  const missing: RecordPart[] = [];
  if (!(visit.chief_complaint ?? '').trim()) missing.push('complaint');
  if (!visit.diagnoses.some((d) => d.kind === 'symptom' || d.kind === 'sign')) missing.push('signs_symptoms');
  if (!visit.diagnoses.some((d) => d.kind === 'diagnosis')) missing.push('diagnosis');
  return missing;
};
