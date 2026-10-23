import type { SpecialtyStatus } from '@prisma/client';

/** MVP v1.23 §26 G1: statuses a clinic can be given (it is using or piloting the specialty's modules). */
export const ASSIGNABLE_STATUSES: readonly SpecialtyStatus[] = ['available', 'partial', 'beta'];

/** Statuses that promise working modules — refused unless every module key exists (G1). */
export const MODULE_BACKED_STATUSES: readonly SpecialtyStatus[] = ['available', 'partial'];

export const SPECIALTY_STATUSES: readonly SpecialtyStatus[] = ['requested', 'planned', 'in_development', 'beta', 'partial', 'available', 'declined'];

export const SLUG_PATTERN = /^[a-z0-9-]{2,60}$/;

/**
 * 033 (MVP v1.28 §26 G28): what a coverage line may be tied to — the key the public site uses for the card's icon and
 * tour step, and the module whose presence the line promises. Unkeyed lines stay plain text.
 */
export const COVERAGE_KEYS: Readonly<Record<string, string>> = {
  appointments: 'core.scheduling',
  patients: 'core.patients',
  visits: 'core.encounters',
  intake: 'core.intake',
  dental_chart: 'dental.chart',
  perio: 'dental.perio',
  treatment_plans: 'core.plans',
  documents: 'core.documents',
  billing: 'core.billing',
  insurance: 'core.billing.insurance',
  messaging: 'core.communication.manual',
  follow_ups: 'core.followups',
  reports: 'core.reports',
  // 038 (MVP v1.34 §27.1 DM2): the dermatology module's lines.
  skin_map: 'derm.chart',
  lesion_photos: 'derm.chart',
  biopsies: 'derm.chart',
};

/** 033 (G29): the places the public body explorer can point at; a region's `anchor_key` is one of these or null. */
export const BODY_ANCHORS = [
  'head', 'brain', 'ent', 'eyes', 'face', 'mouth', 'teeth', 'gums', 'jaw', 'chest', 'lungs', 'abdomen', 'kidneys', 'pelvis', 'joints', 'skin', 'whole',
] as const;
