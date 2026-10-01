import DentalChartSection from '../../dental/DentalChartSection';

export interface ChartTabProps {
  patientId: string;
  patientDateOfBirth?: string | null;
}

/** 021 contracts/ui.md §2: the hub's *Chart* tab — the patient's dental chart as the profile showed it (§10). */
export function ChartTab({ patientId, patientDateOfBirth }: ChartTabProps) {
  return <DentalChartSection patientId={patientId} allowPlan patientDateOfBirth={patientDateOfBirth} />;
}

export default ChartTab;
