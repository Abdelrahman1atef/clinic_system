import { PatientPerioSection } from '../../perio/PatientPerioSection';
import { MicrobiologyCard } from '../../perio/MicrobiologyCard';

export interface PerioTabProps {
  patientId: string;
  /** FR-011: no *New exam* for an inactive or deceased patient. */
  allowNew: boolean;
}

/**
 * 021 contracts/ui.md §2: the hub's *Periodontal* tab — the patient's exams with *New exam* and *Compare* (019),
 * and (US15, FR-096) the patient's microbiology samples.
 */
export function PerioTab({ patientId, allowNew }: PerioTabProps) {
  return (
    <div className="space-y-ds-4">
      <PatientPerioSection patientId={patientId} allowNew={allowNew} />
      <MicrobiologyCard patientId={patientId} />
    </div>
  );
}

export default PerioTab;
