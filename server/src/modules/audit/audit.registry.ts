/**
 * Which API resources the audit middleware knows about (spec §17 "middleware that automatically
 * captures"). Later modules append their resource here — nothing else is needed to be audited.
 */
export interface AuditedResource {
  /** First path segment after /api/v1 (kebab-case plural, App. A). */
  route: string;
  /** Stored as `entity_type` (singular). */
  entityType: string;
  /** Prisma delegate used to snapshot the record before an update/delete. */
  model:
    | 'organization' | 'branch' | 'user' | 'role' | 'patient' | 'room' | 'workingHours' | 'holiday' | 'appointment'
    | 'waitlistEntry' | 'encounter' | 'diagnosis' | 'procedure' | 'dentalChart' | 'toothRecord' | 'toothCondition'
    | 'treatmentPlan' | 'treatmentPhase' | 'plannedProcedure' | 'document' | 'clinicalCatalogItem' | 'perioExam' | 'insuranceCompany'
    | 'microbiologySample';
  /** Relations to load into the snapshot so the diff sees what the API payload exposes. */
  include?: Record<string, unknown>;
  /** Spec §17: single-record reads of sensitive data (patient records, financial data) are recorded. */
  sensitiveRead: boolean;
  /** 011 research R11: parent-scoped sub-route -> route, consulted before the global lookup
   * (e.g. `treatment-plans/:id/phases` creates a `treatment_phase`, not a `treatment_plan` update). */
  nested?: Record<string, string>;
  /** 012-documents research R9: sub-paths under GET /:id that also count as a sensitive read (e.g. `download`). */
  readSubs?: string[];
  /** 012-documents research R9: DELETE on this resource archives (soft-deletes); take a before-snapshot and diff. */
  softDelete?: boolean;
  /** 013 K1: collection sub-paths that are reads sent as POST (e.g. `POST /patients/search`) — never recorded. */
  unaudited?: string[];
  /** 020 research R6: sub-paths under /:id whose writes are recorded by their own service (it knows the before and
   * after values) — the middleware skips them instead of recording an update of the parent with an empty diff. */
  selfAudited?: string[];
}

export const AUDITED_RESOURCES: readonly AuditedResource[] = [
  { route: 'organizations', entityType: 'organization', model: 'organization', sensitiveRead: false },
  { route: 'branches', entityType: 'branch', model: 'branch', sensitiveRead: false },
  {
    route: 'users',
    entityType: 'user',
    model: 'user',
    include: { user_roles: { select: { role: { select: { id: true, name: true, slug: true } } } } },
    sensitiveRead: false,
  },
  {
    route: 'roles',
    entityType: 'role',
    model: 'role',
    include: { role_permissions: { select: { scope: true, permission: { select: { resource: true, action: true } } } } },
    sensitiveRead: false,
  },
  // 021 US19: PUT /:id/coverage is recorded by the coverage service — a `patient_coverage` create for the new row and
  // an update of the one it replaced — not as an update of the patient.
  // 021 US14 (clinical_exchange): clinical-export is a read recorded by the export service itself; clinical-imports
  // (preview) is recorded by the import service as a `clinical_import` create.
  { route: 'patients', entityType: 'patient', model: 'patient', sensitiveRead: true, unaudited: ['search'], selfAudited: ['coverage', 'clinical-export', 'clinical-imports'] },
  { route: 'rooms', entityType: 'room', model: 'room', sensitiveRead: false },
  { route: 'working-hours', entityType: 'working_hours', model: 'workingHours', sensitiveRead: false },
  { route: 'holidays', entityType: 'holiday', model: 'holiday', sensitiveRead: false },
  // 020: PUT /:id/intake is recorded by the intake service as a `visit_intake` create / update (and its
  // appointment-side read as a `visit_intake` read); reading the intake in a visit is a sensitive read of that visit.
  { route: 'appointments', entityType: 'appointment', model: 'appointment', sensitiveRead: false, selfAudited: ['intake'] },
  { route: 'waitlist', entityType: 'waitlist_entry', model: 'waitlistEntry', sensitiveRead: false },
  { route: 'encounters', entityType: 'encounter', model: 'encounter', sensitiveRead: true, readSubs: ['intake'], selfAudited: ['intake'] },
  { route: 'diagnoses', entityType: 'diagnosis', model: 'diagnosis', include: { catalog_item: { select: { dental_condition: true, tooth_status: true } } }, sensitiveRead: false },
  { route: 'procedures', entityType: 'procedure', model: 'procedure', sensitiveRead: false },
  { route: 'dental-chart', entityType: 'dental_chart', model: 'dentalChart', sensitiveRead: false },
  { route: 'dental-charts', entityType: 'dental_chart', model: 'dentalChart', sensitiveRead: false },
  { route: 'teeth', entityType: 'tooth_record', model: 'toothRecord', sensitiveRead: false },
  { route: 'conditions', entityType: 'tooth_condition', model: 'toothCondition', sensitiveRead: false },
  { route: 'tooth-conditions', entityType: 'tooth_condition', model: 'toothCondition', sensitiveRead: false },
  {
    route: 'treatment-plans',
    entityType: 'treatment_plan',
    model: 'treatmentPlan',
    sensitiveRead: true, // spec §17 / constitution VII — patient record carrying financial data
    nested: { phases: 'treatment-phases', amend: 'treatment-plans' },
  },
  {
    route: 'treatment-phases',
    entityType: 'treatment_phase',
    model: 'treatmentPhase',
    sensitiveRead: false,
    nested: { procedures: 'planned-procedures' },
  },
  { route: 'planned-procedures', entityType: 'planned_procedure', model: 'plannedProcedure', sensitiveRead: false },
  {
    route: 'documents',
    entityType: 'document',
    model: 'document',
    sensitiveRead: true,
    readSubs: ['download'],
    softDelete: true,
  },
  // 019: start = create (nested under /patients/:id), complete / reopen = update with a before-snapshot (the old summary
  // stays in the trail), DELETE = soft delete; the 5-segment tooth PUT is recorded by the service.
  // 021 US10 (R21): POST/DELETE /:id/copy touch nested readings only (an empty top-level diff), so the service
  // records its own audit entry, same as the tooth PUT.
  { route: 'perio-exams', entityType: 'perio_exam', model: 'perioExam', sensitiveRead: true, softDelete: true, selfAudited: ['copy', 'assessment'] },
  // 021 US15 (FR-096): microbiology samples, nested under /patients/:id for create/list, standalone for read/update/
  // delete; DELETE soft-deletes (service sets deleted_at).
  { route: 'microbiology-samples', entityType: 'microbiology_sample', model: 'microbiologySample', sensitiveRead: true, softDelete: true },
  // 017: POST /:id/deactivate|activate count as an update of the entry (generic sub-route rule).
  { route: 'clinical-catalog', entityType: 'clinical_catalog_item', model: 'clinicalCatalogItem', sensitiveRead: false },
  // 021 US19 (FR-099): add = create, edit / (de)activate = update with a before-snapshot; never deleted.
  { route: 'insurance-companies', entityType: 'insurance_company', model: 'insuranceCompany', sensitiveRead: false },
];

export const findResource = (route: string) => AUDITED_RESOURCES.find((r) => r.route === route);

// 021 US8: `finding_suggestion_dismissal` is recorded by the encounter service (POST /encounters/:id/finding-suggestions/dismiss
// lies deeper than the middleware's resource paths).
export const ENTITY_TYPES = [
  ...new Set([...AUDITED_RESOURCES.map((r) => r.entityType), 'tooth_procedure', 'visit_intake', 'patient_coverage', 'finding_suggestion_dismissal', 'report_event', 'clinical_import', 'cohort']),
];
