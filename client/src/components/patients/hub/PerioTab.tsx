import { PatientPerioSection } from '../../perio/PatientPerioSection';

export interface PerioTabProps {
  patientId: string;
  /** FR-011: no *New exam* for an inactive or deceased patient. */
  allowNew: boolean;
}

/** 021 contracts/ui.md §2: the hub's *Periodontal* tab — the patient's exams with *New exam* and *Compare* (019). */
export function PerioTab({ patientId, allowNew }: PerioTabProps) {
  return <PatientPerioSection patientId={patientId} allowNew={allowNew} />;
}

export default PerioTab;
