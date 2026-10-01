import { PatientPlansSection } from '../../treatment-plans/PatientPlansSection';

export interface PlansTabProps {
  patientId: string;
  /** Opens the hub's plan form (one dialog for the tab and the header action). */
  onNewPlan: () => void;
  /** FR-011: no *New plan* for an inactive or deceased patient. */
  allowNew: boolean;
}

/** 021 contracts/ui.md §2: the hub's *Plans* tab — the patient's treatment plans as the profile showed them (§11). */
export function PlansTab({ patientId, onNewPlan, allowNew }: PlansTabProps) {
  return <PatientPlansSection patientId={patientId} onNewPlan={onNewPlan} allowNew={allowNew} />;
}

export default PlansTab;
