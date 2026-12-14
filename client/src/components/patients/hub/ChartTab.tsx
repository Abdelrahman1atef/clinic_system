import { useEffect, useState } from 'react';
import DentalChartSection from '../../dental/DentalChartSection';
import * as careEpisodesApi from '../../../api/care-episodes';

export interface ChartTabProps {
  patientId: string;
  patientDateOfBirth?: string | null;
}

/** 021 contracts/ui.md §2: the hub's *Chart* tab — the patient's dental chart as the profile showed it (§10). */
export function ChartTab({ patientId, patientDateOfBirth }: ChartTabProps) {
  const [responsibilityMode, setResponsibilityMode] = useState<'legacy' | 'strict' | 'unknown'>('unknown');
  useEffect(() => {
    let active = true;
    careEpisodesApi.policyStatus()
      .then(({ strict }) => { if (active) setResponsibilityMode(strict ? 'strict' : 'legacy'); })
      .catch(() => { if (active) setResponsibilityMode('unknown'); });
    return () => { active = false; };
  }, []);
  return <DentalChartSection patientId={patientId} allowPlan patientDateOfBirth={patientDateOfBirth} responsibilityMode={responsibilityMode} />;
}

export default ChartTab;
