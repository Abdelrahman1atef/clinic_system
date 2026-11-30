/**
 * The default dental services of a branch (spec §9 research R9; 010 amendment B R29: each carries the `dental_kind`
 * that pre-fills procedures; 021 US6 research R14: one service for each kind of work MVP v1.16 adds). Seeding adds
 * missing rows by English name and fills only a missing Arabic name, preserving clinic edits and prices. Prices are
 * placeholders the clinic edits.
 */
import type { DentalProcedureKind } from '@prisma/client';

export interface ServiceSeed {
  name: string;
  /** Minutes. */
  duration: number;
  default_price: number;
  dental_kind?: DentalProcedureKind;
  /** Arabic display name; specialty seeders use this too. Service codes remain organization-unique. */
  name_ar?: string;
  specialty?: string;
}

export const DEFAULT_SERVICES: readonly ServiceSeed[] = [
  { name: 'Consultation', name_ar: 'استشارة', duration: 20, default_price: 100 },
  { name: 'Dental cleaning (scaling)', name_ar: 'تنظيف الأسنان (إزالة الجير)', duration: 30, default_price: 200, dental_kind: 'scaling' },
  { name: 'Composite filling', name_ar: 'حشوة كومبوزيت', duration: 45, default_price: 350, dental_kind: 'filling' },
  { name: 'Root canal treatment (anterior)', name_ar: 'علاج قناة الجذر للأسنان الأمامية', duration: 60, default_price: 900, dental_kind: 'root_canal' },
  { name: 'Root canal treatment (molar)', name_ar: 'علاج قناة الجذر للضرس', duration: 90, default_price: 1200, dental_kind: 'root_canal' },
  { name: 'Tooth extraction (simple)', name_ar: 'خلع سن بسيط', duration: 30, default_price: 250, dental_kind: 'extraction' },
  { name: 'Surgical extraction', name_ar: 'خلع جراحي', duration: 60, default_price: 600, dental_kind: 'extraction' },
  { name: 'Periapical X-ray', name_ar: 'أشعة حول ذروية', duration: 10, default_price: 80 },
  { name: 'Porcelain crown', name_ar: 'تاج خزفي', duration: 90, default_price: 1500, dental_kind: 'crown' },
  { name: 'Bridge unit', name_ar: 'وحدة جسر سني', duration: 90, default_price: 1400, dental_kind: 'bridge_abutment' },
  { name: 'Dental implant', name_ar: 'زراعة سن', duration: 120, default_price: 5000, dental_kind: 'implant' },
  { name: 'Fissure sealant', name_ar: 'سد الشقوق السنية', duration: 15, default_price: 150, dental_kind: 'sealant' },
  // 021 US6 (MVP v1.16 §10 *Dental Procedure Kinds*).
  { name: 'Crown preparation', name_ar: 'تحضير التاج', duration: 45, default_price: 300, dental_kind: 'crown_preparation' },
  { name: 'Medicated root canal dressing', name_ar: 'ضماد دوائي لقناة الجذر', duration: 30, default_price: 200, dental_kind: 'endo_dressing' },
  { name: 'Root filling (incomplete)', name_ar: 'حشو قناة الجذر (غير مكتمل)', duration: 60, default_price: 600, dental_kind: 'root_filling_incomplete' },
  { name: 'Apicoectomy', name_ar: 'استئصال ذروة الجذر', duration: 90, default_price: 1800, dental_kind: 'apicoectomy' },
  { name: 'Removable partial denture', name_ar: 'طقم أسنان جزئي متحرك', duration: 60, default_price: 1500, dental_kind: 'removable_partial_denture' },
  { name: 'Removable full denture', name_ar: 'طقم أسنان كامل متحرك', duration: 90, default_price: 2500, dental_kind: 'removable_full_denture' },
  { name: 'Healing abutment', name_ar: 'دعامة التئام', duration: 20, default_price: 400, dental_kind: 'healing_abutment' },
  { name: 'Locator attachment', name_ar: 'ملحق لوكيتر', duration: 30, default_price: 900, dental_kind: 'locator_attachment' },
  { name: 'Bar attachment', name_ar: 'ملحق قضيب', duration: 60, default_price: 3000, dental_kind: 'bar_attachment' },
  { name: 'Locator-retained overdenture', name_ar: 'طقم أسنان فوقي متحرك مثبت بلوكيتر', duration: 90, default_price: 6000, dental_kind: 'locator_overdenture' },
  { name: 'Bar-retained overdenture', name_ar: 'طقم أسنان فوقي متحرك مثبت بقضيب', duration: 90, default_price: 7000, dental_kind: 'bar_overdenture' },
];
