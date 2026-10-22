/**
 * The default dental services of a branch (spec §9 research R9; 010 amendment B R29: each carries the `dental_kind`
 * that pre-fills procedures; 021 US6 research R14: one service for each kind of work MVP v1.16 adds). Seeding is
 * insert-only by name per branch (`service.service.seedBranchServices`), so a clinic's own prices and names survive
 * later releases. Prices are placeholders the clinic edits.
 */
import type { DentalProcedureKind } from '@prisma/client';

export interface ServiceSeed {
  name: string;
  /** Minutes. */
  duration: number;
  default_price: number;
  dental_kind?: DentalProcedureKind;
  /** 038: a specialty module's services carry their Arabic name and specialty slug (no service code — it is unique per organisation). */
  name_ar?: string;
  specialty?: string;
}

export const DEFAULT_SERVICES: readonly ServiceSeed[] = [
  { name: 'Consultation', duration: 20, default_price: 100 },
  { name: 'Dental cleaning (scaling)', duration: 30, default_price: 200, dental_kind: 'scaling' },
  { name: 'Composite filling', duration: 45, default_price: 350, dental_kind: 'filling' },
  { name: 'Root canal treatment (anterior)', duration: 60, default_price: 900, dental_kind: 'root_canal' },
  { name: 'Root canal treatment (molar)', duration: 90, default_price: 1200, dental_kind: 'root_canal' },
  { name: 'Tooth extraction (simple)', duration: 30, default_price: 250, dental_kind: 'extraction' },
  { name: 'Surgical extraction', duration: 60, default_price: 600, dental_kind: 'extraction' },
  { name: 'Periapical X-ray', duration: 10, default_price: 80 },
  { name: 'Porcelain crown', duration: 90, default_price: 1500, dental_kind: 'crown' },
  { name: 'Bridge unit', duration: 90, default_price: 1400, dental_kind: 'bridge_abutment' },
  { name: 'Dental implant', duration: 120, default_price: 5000, dental_kind: 'implant' },
  { name: 'Fissure sealant', duration: 15, default_price: 150, dental_kind: 'sealant' },
  // 021 US6 (MVP v1.16 §10 *Dental Procedure Kinds*).
  { name: 'Crown preparation', duration: 45, default_price: 300, dental_kind: 'crown_preparation' },
  { name: 'Medicated root canal dressing', duration: 30, default_price: 200, dental_kind: 'endo_dressing' },
  { name: 'Root filling (incomplete)', duration: 60, default_price: 600, dental_kind: 'root_filling_incomplete' },
  { name: 'Apicoectomy', duration: 90, default_price: 1800, dental_kind: 'apicoectomy' },
  { name: 'Removable partial denture', duration: 60, default_price: 1500, dental_kind: 'removable_partial_denture' },
  { name: 'Removable full denture', duration: 90, default_price: 2500, dental_kind: 'removable_full_denture' },
  { name: 'Healing abutment', duration: 20, default_price: 400, dental_kind: 'healing_abutment' },
  { name: 'Locator attachment', duration: 30, default_price: 900, dental_kind: 'locator_attachment' },
  { name: 'Bar attachment', duration: 60, default_price: 3000, dental_kind: 'bar_attachment' },
  { name: 'Locator-retained overdenture', duration: 90, default_price: 6000, dental_kind: 'locator_overdenture' },
  { name: 'Bar-retained overdenture', duration: 90, default_price: 7000, dental_kind: 'bar_overdenture' },
];
