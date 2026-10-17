import type { SpecialtyStatus } from '@prisma/client';

/** MVP v1.23 §26 G1: statuses a clinic can be given (it is using or piloting the specialty's modules). */
export const ASSIGNABLE_STATUSES: readonly SpecialtyStatus[] = ['available', 'partial', 'beta'];

/** Statuses that promise working modules — refused unless every module key exists (G1). */
export const MODULE_BACKED_STATUSES: readonly SpecialtyStatus[] = ['available', 'partial'];

export const SPECIALTY_STATUSES: readonly SpecialtyStatus[] = ['requested', 'planned', 'in_development', 'beta', 'partial', 'available', 'declined'];

export const SLUG_PATTERN = /^[a-z0-9-]{2,60}$/;
