import { TEETH } from '../../shared/teeth';
import { anonymise, randomDateShiftDays, shiftDateText } from './anonymise';

/**
 * 021 US14 (clinical_exchange) T134 — FR-088 (research R29): turns a patient's chart/perio data into an
 * HL7 FHIR R4 `Bundle` (type `collection`). Teeth are coded in both the ADA Universal system and ISO 3950
 * (FDI, including deciduous teeth); perio readings become `Observation`s with LOINC codes grouped under
 * the periodontal panel 86603-8.
 */

export const ADA_SYSTEM = 'http://terminology.hl7.org/CodeSystem/ADAUniversalToothDesignationSystem';
export const ISO_3950_SYSTEM = 'urn:iso:std:iso:3950';
const LOINC_SYSTEM = 'http://loinc.org';

export interface FhirPatientInput {
  id: string;
  first_name?: string | null;
  last_name?: string | null;
  patient_number?: string | null;
  phone?: string | null;
  date_of_birth?: string | Date | null;
  gender?: string | null;
}

export interface FhirConditionInput {
  id: string;
  tooth_number: number;
  condition: string;
  severity?: string | null;
  surfaces?: string[];
  diagnosed_at?: string | null;
  status?: string | null;
}

export interface FhirProcedureInput {
  id: string;
  tooth_number: number;
  kind: string;
  surfaces?: string[];
  performed_at?: string | null;
}

export interface FhirPerioSite {
  probing_depth?: number | null;
  recession?: number | null;
  bleeding?: boolean | null;
}

export interface FhirPerioTooth {
  tooth_number: number;
  sites: Record<string, FhirPerioSite>;
  mobility?: number | null;
  furcation_b?: number | null;
  furcation_l?: number | null;
}

export interface FhirPerioExamInput {
  id: string;
  exam_date: string;
  teeth: FhirPerioTooth[];
}

export interface ToFhirBundleInput {
  patient: FhirPatientInput;
  conditions?: FhirConditionInput[];
  procedures?: FhirProcedureInput[];
  perioExams?: FhirPerioExamInput[];
  anonymise?: boolean;
  /** C4-20: the days an anonymised file moves every date by (a test fixes it; otherwise it is random per export). */
  dateShiftDays?: number;
}

/** ADA Universal + ISO 3950 (FDI) coding for one tooth, permanent or deciduous (research R29). */
const toothCoding = (toothNumber: number) => {
  const info = TEETH.get(toothNumber);
  const isPermanent = info?.dentition !== 'deciduous';
  const ada = isPermanent ? String(toothNumber) : info?.universal_label ?? String(toothNumber);
  const iso = isPermanent ? String(info?.fdi ?? toothNumber) : String(toothNumber);
  return {
    coding: [
      { system: ADA_SYSTEM, code: ada },
      { system: ISO_3950_SYSTEM, code: iso },
    ],
  };
};

const conditionResource = (c: FhirConditionInput, patientRef: string | undefined) => ({
  resourceType: 'Condition',
  id: `condition-${c.id}`,
  ...(patientRef ? { subject: { reference: patientRef } } : {}),
  code: { text: c.condition },
  // FHIR R4: Condition.bodySite is 0..* (unlike Observation.bodySite, which is 0..1).
  bodySite: [toothCoding(c.tooth_number)],
  severity: c.severity ? { text: c.severity } : undefined,
  clinicalStatus: c.status ? { text: c.status } : undefined,
  onsetDateTime: c.diagnosed_at ?? undefined,
  extension: (c.surfaces ?? []).length > 0 ? [{ url: 'surfaces', valueString: (c.surfaces ?? []).join(',') }] : undefined,
});

const procedureResource = (p: FhirProcedureInput, patientRef: string | undefined) => ({
  resourceType: 'Procedure',
  id: `procedure-${p.id}`,
  ...(patientRef ? { subject: { reference: patientRef } } : {}),
  code: { text: p.kind },
  bodySite: [toothCoding(p.tooth_number)],
  performedDateTime: p.performed_at ?? undefined,
  extension: (p.surfaces ?? []).length > 0 ? [{ url: 'surfaces', valueString: (p.surfaces ?? []).join(',') }] : undefined,
});

const SITE_LABELS = ['mb', 'b', 'db', 'ml', 'l', 'dl'] as const;

const perioObservations = (exam: FhirPerioExamInput, patientRef: string | undefined) => {
  const entries: Array<{ resource: Record<string, unknown> }> = [];
  const memberIds: string[] = [];

  for (const tooth of exam.teeth) {
    for (const [site, reading] of Object.entries(tooth.sites)) {
      if (!SITE_LABELS.includes(site as (typeof SITE_LABELS)[number])) continue;
      if (reading.probing_depth != null) {
        const id = `obs-pd-${exam.id}-${tooth.tooth_number}-${site}`;
        entries.push({
          resource: {
            resourceType: 'Observation',
            id,
            ...(patientRef ? { subject: { reference: patientRef } } : {}),
            status: 'final',
            code: { coding: [{ system: LOINC_SYSTEM, code: '32910-2', display: 'Probing depth' }] },
            bodySite: toothCoding(tooth.tooth_number),
            valueQuantity: { value: reading.probing_depth, unit: 'mm' },
            extension: [{ url: 'perio-site', valueCode: site }],
          },
        });
        memberIds.push(id);
      }
      if (reading.bleeding != null) {
        const id = `obs-bleed-${exam.id}-${tooth.tooth_number}-${site}`;
        entries.push({
          resource: {
            resourceType: 'Observation',
            id,
            ...(patientRef ? { subject: { reference: patientRef } } : {}),
            status: 'final',
            code: { coding: [{ system: LOINC_SYSTEM, code: '85272-3', display: 'Bleeding on probing' }] },
            bodySite: toothCoding(tooth.tooth_number),
            valueBoolean: reading.bleeding,
            extension: [{ url: 'perio-site', valueCode: site }],
          },
        });
        memberIds.push(id);
      }
    }
    if (tooth.mobility != null) {
      const id = `obs-mobility-${exam.id}-${tooth.tooth_number}`;
      entries.push({
        resource: {
          resourceType: 'Observation',
          id,
          ...(patientRef ? { subject: { reference: patientRef } } : {}),
          status: 'final',
          code: { coding: [{ system: LOINC_SYSTEM, code: '34005-9', display: 'Tooth mobility' }] },
          bodySite: toothCoding(tooth.tooth_number),
          valueInteger: tooth.mobility,
        },
      });
      memberIds.push(id);
    }
  }

  const panelId = `obs-panel-${exam.id}`;
  entries.push({
    resource: {
      resourceType: 'Observation',
      id: panelId,
      ...(patientRef ? { subject: { reference: patientRef } } : {}),
      status: 'final',
      code: { coding: [{ system: LOINC_SYSTEM, code: '86603-8', display: 'Periodontal panel' }] },
      effectiveDate: exam.exam_date,
      hasMember: memberIds.map((id) => ({ reference: `Observation/${id}` })),
    },
  });

  return entries;
};

const buildPatientResource = (patient: FhirPatientInput, shouldAnonymise: boolean) => {
  if (!shouldAnonymise) {
    return {
      resourceType: 'Patient',
      id: `patient-${patient.id}`,
      identifier: patient.patient_number ? [{ value: patient.patient_number }] : undefined,
      name: [{ family: patient.last_name ?? undefined, given: [patient.first_name].filter(Boolean) }],
      gender: patient.gender ?? undefined,
      birthDate: patient.date_of_birth ? String(patient.date_of_birth).slice(0, 10) : undefined,
      telecom: patient.phone ? [{ system: 'phone', value: patient.phone }] : undefined,
    };
  }

  const anon = anonymise(patient as unknown as Record<string, unknown>);
  return {
    resourceType: 'Patient',
    id: `patient-${anon.patient_token}`,
    gender: anon.gender ?? undefined,
    birthDate: anon.birth_year != null ? `${anon.birth_year}-01-01` : undefined,
  };
};

export const toFhirBundle = (input: ToFhirBundleInput) => {
  const shouldAnonymise = input.anonymise === true;
  const patientResource = buildPatientResource(input.patient, shouldAnonymise);
  const patientRef = shouldAnonymise ? undefined : `Patient/${patientResource.id}`;
  // C4-20: an anonymised file moves every date of this export by the same number of days (intervals survive, exact days do not).
  const days = shouldAnonymise ? (input.dateShiftDays ?? randomDateShiftDays()) : 0;
  const shifted = (value: string | null | undefined) => (shouldAnonymise && value ? shiftDateText(value, days) : value);

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const entries: Array<{ resource: any }> = [{ resource: patientResource }];
  for (const c of input.conditions ?? []) entries.push({ resource: conditionResource({ ...c, diagnosed_at: shifted(c.diagnosed_at) }, patientRef) });
  for (const p of input.procedures ?? []) entries.push({ resource: procedureResource({ ...p, performed_at: shifted(p.performed_at) }, patientRef) });
  for (const exam of input.perioExams ?? []) entries.push(...perioObservations({ ...exam, exam_date: shifted(exam.exam_date) as string }, patientRef));

  return {
    resourceType: 'Bundle',
    // C4-20: an anonymised file says what it is - pseudonymised data (v3-ObservationValue PSEUDED), not anonymous data.
    ...(shouldAnonymise ? { meta: { security: [{ system: 'http://terminology.hl7.org/CodeSystem/v3-ObservationValue', code: 'PSEUDED', display: 'pseudonymized' }] } } : {}),
    type: 'collection',
    entry: entries,
  };
};
