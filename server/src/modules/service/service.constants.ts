import { $Enums } from '@prisma/client';

/** 022 (MVP v1.17 §12 `Service`): services carry procedure, medication or other lines (`consultation` is built from the visit). */
export const SERVICE_LINE_KINDS = ['procedure', 'medication', 'other'] as const;
export const SERVICE_STATUSES = ['active', 'inactive'] as const;
export const DENTAL_KINDS = Object.values($Enums.DentalProcedureKind) as readonly string[];

/** What a create or an edit may set; nothing else reaches the repository. */
export const SERVICE_FIELDS = [
  'code', 'name', 'name_ar', 'description', 'specialty', 'duration', 'default_price', 'status', 'line_kind', 'vat_exempt', 'category_id', 'dental_kind',
  'exclusive_group',
] as const;

export const SERVICE_INCLUDE = { category: { select: { id: true, name: true, name_ar: true } } } as const;
