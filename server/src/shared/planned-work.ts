import type { $Enums } from '@prisma/client';

/** Spec research R12 (FR-024, rule 11) — a tiny seam so `dental.service.listTeethForChart` can attach
 * open planned procedures per tooth without importing the treatment-plan module. */
export interface PlannedToothItem {
  id: string;
  plan_id: string;
  plan_number: string;
  name: string;
  dental_kind: $Enums.DentalProcedureKind | null;
  surfaces: string[];
  status: string;
  scheduled_date: Date | null;
  /** Internal only — used by `dental.service.listTeethForChart` to group by tooth; stripped before
   * the item is attached to its tooth (the client shape has no `tooth_number`, research R12). */
  tooth_number: number;
}

export type PlannedWorkLoader = (patientId: string, organizationId: string) => Promise<PlannedToothItem[]>;

let loader: PlannedWorkLoader | null = null;

export const registerPlannedWorkSource = (fn: PlannedWorkLoader): void => {
  loader = fn;
};

export const loadPlannedWork = async (patientId: string, organizationId: string): Promise<PlannedToothItem[]> => {
  if (!loader) return [];
  return loader(patientId, organizationId);
};
