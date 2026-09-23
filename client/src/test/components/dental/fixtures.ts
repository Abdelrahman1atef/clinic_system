import { PERMANENT_TEETH, TEETH, surfacesFor } from '../../../components/dental/teeth';
import type { DentalProcedureKind, Tooth, ToothCondition, ToothWorkItem } from '../../../api/dental';

/** One item of a tooth's existing work (amendment B). */
export const workFor = (kind: DentalProcedureKind, surfaces: string[] = [], id = `w-${kind}-${surfaces.join('')}`): ToothWorkItem => ({ id, kind, surfaces });

/** Shared builders for the dental tests (amendment A). */
export const toothFor = (number: number, overrides: Partial<Tooth> = {}): Tooth => {
  const info = TEETH.get(number)!;
  return {
    id: `t${number}`,
    dental_chart_id: 'chart1',
    tooth_number: number,
    status: 'present',
    notes: null,
    dentition: info.dentition,
    type: info.type,
    universal_label: info.universal_label,
    fdi: info.fdi,
    valid_surfaces: surfacesFor(number),
    conditions: [],
    procedures: [],
    procedure_count: 0,
    ...overrides,
  };
};

export const conditionFor = (overrides: Partial<ToothCondition>): ToothCondition => ({
  id: 'c1',
  tooth_record_id: 't14',
  encounter_id: null,
  condition: 'caries',
  surfaces: [],
  severity: 'moderate',
  description: null,
  status: 'active',
  diagnosed_at: '2026-09-23T10:00:00.000Z',
  resolved_at: null,
  encounter: null,
  ...overrides,
});

export const adultTeeth = (overrides: Record<number, Partial<Tooth>> = {}) =>
  PERMANENT_TEETH.map((info) => toothFor(info.number, overrides[info.number]));
