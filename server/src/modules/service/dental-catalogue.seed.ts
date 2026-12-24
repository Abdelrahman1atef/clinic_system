/**
 * Owner-supplied bilingual dental catalogue. Price ranges are approximate SAR references, never universal prices.
 * For SAR clinics the editable default is the midpoint (rounded to 2 decimals); exact quoted prices remain exact.
 * Unpriced entries and all entries for non-SAR clinics are created inactive at zero until a local price is set.
 */
export interface DentalCategorySeed {
  name: string;
  name_ar: string;
  sort_order: number;
}

export interface DentalCatalogueSeed {
  code: string | null;
  name: string;
  name_ar: string;
  category: string;
  price: { min: number; max?: number; above?: boolean; unit?: 'hour' } | null;
  aliases?: readonly string[];
  review?: { en: string; ar: string };
  duration?: number;
  /**
   * Owner decision 2026-12-24: services that are one clinical choice per visit share a group, and a visit's bill takes one
   * of them (the two sedation levels carry `sedation`). Copied onto the service row, so the clinic changes it there.
   */
  exclusive_group?: string;
}

export const DENTAL_CATEGORIES: readonly DentalCategorySeed[] = [
  { name: 'Diagnostic', name_ar: 'التشخيص', sort_order: 10 },
  { name: 'Preventive', name_ar: 'الوقاية', sort_order: 20 },
  { name: 'Restorative', name_ar: 'الترميم', sort_order: 30 },
  { name: 'Endodontics', name_ar: 'علاج الجذور', sort_order: 40 },
  { name: 'Periodontics', name_ar: 'علاج اللثة', sort_order: 50 },
  { name: 'Removable Prosthodontics', name_ar: 'التركيبات المتحركة', sort_order: 60 },
  { name: 'Maxillofacial Prosthetics', name_ar: 'تعويضات الوجه والفكين', sort_order: 70 },
  { name: 'Implant Services', name_ar: 'خدمات زراعة الأسنان', sort_order: 80 },
  { name: 'Fixed Prosthodontics', name_ar: 'التركيبات الثابتة', sort_order: 90 },
  { name: 'Oral & Maxillofacial Surgery', name_ar: 'جراحة الفم والوجه والفكين', sort_order: 100 },
  { name: 'Orthodontics', name_ar: 'تقويم الأسنان', sort_order: 110 },
  { name: 'Adjunctive General Services', name_ar: 'الخدمات المساعدة والتخدير', sort_order: 120 },
  { name: 'Sleep-Related Breathing Disorders', name_ar: 'اضطرابات النوم والتنفس', sort_order: 130 },
  { name: 'Pediatric Dentistry', name_ar: 'طب أسنان الأطفال', sort_order: 140 },
  { name: 'Cosmetic Dentistry', name_ar: 'تجميل الأسنان', sort_order: 150 },
];

const coded = (
  code: string, name: string, name_ar: string, category: string,
  price: DentalCatalogueSeed['price'], options: Pick<DentalCatalogueSeed, 'aliases' | 'review' | 'duration' | 'exclusive_group'> = {},
): DentalCatalogueSeed => ({ code, name, name_ar, category, price, ...options });
const uncoded = (
  name: string, name_ar: string, category: string,
  review?: DentalCatalogueSeed['review'],
  options: Pick<DentalCatalogueSeed, 'exclusive_group'> = {},
): DentalCatalogueSeed => ({ code: null, name, name_ar, category, price: null, ...(review ? { review } : {}), ...options });

export const DENTAL_CATALOGUE: readonly DentalCatalogueSeed[] = [
  // 1. Diagnostic
  coded('DENT-1', 'Initial / Periodic Examination', 'فحص أولي أو دوري', 'Diagnostic', { min: 150, max: 300 }),
  coded('DENT-2', 'Specialist Consultation', 'استشارة تخصصية', 'Diagnostic', { min: 300, max: 500 }),
  coded('DENT-3', 'Emergency Visit', 'زيارة طارئة', 'Diagnostic', { min: 200, max: 400 }),
  coded('DENT-4', 'Periapical Radiograph', 'أشعة ذروية — لكل صورة', 'Diagnostic', { min: 50, max: 100 }, { aliases: ['Periapical X-ray'] }),
  coded('DENT-5', 'Panoramic Radiograph', 'أشعة بانورامية', 'Diagnostic', { min: 250, max: 300 }),
  coded('DENT-6', 'CBCT Scan', 'تصوير مقطعي محوسب للأسنان', 'Diagnostic', { min: 500, max: 1200 }),
  coded('DENT-7', 'Bitewing Radiograph', 'أشعة جناحية «أشعة العضة» — لكل صورة', 'Diagnostic', { min: 80, max: 150 }),
  coded('DENT-8', 'Pulp Vitality Test', 'اختبار حيوية اللب', 'Diagnostic', { min: 50, max: 100 }),
  uncoded('Comprehensive Oral Evaluation', 'فحص فموي شامل', 'Diagnostic'),

  // 2. Preventive
  coded('DENT-9', 'Simple Prophylaxis / Scaling', 'تنظيف الأسنان وإزالة الجير', 'Preventive', { min: 96, max: 400 }, { aliases: ['Dental cleaning (scaling)'] }),
  coded('DENT-10', 'Topical Fluoride Application', 'تطبيق فلورايد موضعي', 'Preventive', { min: 50, max: 150 }),
  coded('DENT-11', 'Pit and Fissure Sealant', 'سدّ شقوق وحفر الأسنان — لكل سن', 'Preventive', { min: 80, max: 150 }, { aliases: ['Fissure sealant'] }),
  coded('DENT-12', 'Space Maintainer', 'حافظ المسافة', 'Preventive', { min: 400, max: 800 }),
  uncoded('Child Prophylaxis', 'تنظيف وقائي لأسنان الأطفال', 'Preventive'),

  // 3. Restorative
  coded('DENT-13', 'Composite Filling — Anterior', 'حشوة كومبوزيت أمامية', 'Restorative', { min: 300, max: 500 }),
  coded('DENT-14', 'Composite Filling — Posterior', 'حشوة كومبوزيت خلفية', 'Restorative', { min: 350, max: 600 }),
  coded('DENT-15', 'Amalgam Filling', 'حشوة أملغم', 'Restorative', { min: 150, max: 300 }),
  coded('DENT-16', 'Build-up with Composite', 'بناء السن بالكومبوزيت', 'Restorative', { min: 304 }),
  coded('DENT-17', 'Inlay', 'حشوة داخلية', 'Restorative', { min: 800, max: 1500 }),
  coded('DENT-18', 'Onlay', 'حشوة تغطية', 'Restorative', { min: 900, max: 1800 }),
  coded('DENT-19', 'Porcelain Crown', 'تاج بورسلين', 'Restorative', { min: 550, max: 900 }, { aliases: ['Porcelain crown'] }),
  coded('DENT-20', 'Zirconia Crown', 'تاج زركونيا', 'Restorative', { min: 596, max: 1083 }),
  coded('DENT-22', 'Veneer — per Tooth', 'قشرة تجميلية «فينير» — لكل سن', 'Restorative', { min: 900, max: 4200 }),
  coded('DENT-23', 'Post and Core', 'وتد ودعامة', 'Restorative', { min: 400, max: 800 }),
  uncoded('Metal Crown', 'تاج معدني', 'Restorative'),

  // 4. Endodontics
  coded('DENT-24', 'Direct / Indirect Pulp Cap', 'تغطية اللب المباشرة أو غير المباشرة', 'Endodontics', { min: 200, max: 400 }),
  coded('DENT-25', 'Pulpotomy', 'بتر اللب', 'Endodontics', { min: 300, max: 600 }),
  coded('DENT-26', 'Root Canal Therapy — Anterior / Premolar', 'علاج قناة الجذر — سن أمامي أو ضاحك', 'Endodontics', { min: 800, max: 1200 }, { aliases: ['Root canal treatment (anterior)'] }),
  coded('DENT-27', 'Root Canal Therapy — Molar', 'علاج قناة الجذر — ضرس طاحن', 'Endodontics', { min: 1100, max: 1800 }, { aliases: ['Root canal treatment (molar)'] }),
  coded('DENT-28', 'Endodontic Retreatment', 'إعادة علاج الجذور', 'Endodontics', { min: 1500, max: 3500 }),
  coded('DENT-29', 'Apicoectomy', 'استئصال قمة الجذر', 'Endodontics', { min: 1200, max: 2500 }, { aliases: ['Apicoectomy'] }),

  // 5. Periodontics
  coded('DENT-30', 'Scaling and Root Planing — per Quadrant', 'تقليح وتنعيم الجذور — لكل ربع', 'Periodontics', { min: 300, max: 600 }),
  coded('DENT-31', 'Periodontal Maintenance', 'صيانة اللثة الدورية', 'Periodontics', { min: 250, max: 400 }),
  coded('DENT-32', 'Gingival Flap Surgery', 'جراحة سديلة اللثة', 'Periodontics', { min: 1500, max: 3000 }),
  coded('DENT-33', 'Bone Graft', 'ترقيع العظام', 'Periodontics', { min: 1500, max: 3500 }),
  coded('DENT-34', 'Soft Tissue / Gum Graft', 'ترقيع الأنسجة الرخوة أو اللثة', 'Periodontics', { min: 3000, max: 4800 }),
  coded('DENT-35', 'Crown Lengthening', 'تطويل التاج', 'Periodontics', { min: 1800, max: 6000 }),
  coded('DENT-36', 'Laser Gum Reshaping', 'إعادة تشكيل اللثة بالليزر', 'Periodontics', { min: 800, max: 1500 }),

  // 6. Removable Prosthodontics
  coded('DENT-37', 'Complete Acrylic Denture', 'طقم كامل أكريليك', 'Removable Prosthodontics', { min: 1445 }),
  coded('DENT-38', 'Partial Denture', 'طقم جزئي متحرك', 'Removable Prosthodontics', { min: 800, max: 1500 }, { aliases: ['Removable partial denture'] }),
  coded('DENT-39', 'Overdenture — Two Implants', 'طقم فوقي على زرعتين', 'Removable Prosthodontics', { min: 2520 }),
  coded('DENT-40', 'Denture Repair', 'إصلاح طقم الأسنان', 'Removable Prosthodontics', { min: 200, max: 500 }),
  coded('DENT-41', 'Denture Reline', 'إعادة تبطين طقم الأسنان', 'Removable Prosthodontics', { min: 300, max: 600 }),
  uncoded('Immediate Denture', 'طقم أسنان فوري', 'Removable Prosthodontics'),

  // 7. Maxillofacial Prosthetics
  uncoded('Facial Prosthesis', 'تعويض وجهي', 'Maxillofacial Prosthetics'),
  uncoded('Nasal Prosthesis', 'تعويض الأنف', 'Maxillofacial Prosthetics'),
  uncoded('Ocular Prosthesis', 'تعويض العين', 'Maxillofacial Prosthetics'),
  uncoded('Radiation Stent', 'دعامة العلاج الإشعاعي', 'Maxillofacial Prosthetics'),

  // 8. Implant Services
  coded('DENT-43', 'Implant Crown', 'تاج على الزرعة', 'Implant Services', { min: 1500, max: 2167 }, {
    review: {
      en: 'Owner decision 2026-12-24: the implant and crown package (DENT-46) is the billable item and covers this crown, so this line is not billed beside it. Activate it only if this clinic prices the crown apart from the implant.',
      ar: 'قرار المالك 2026-12-24: باقة الزراعة والتاج (DENT-46) هي البند المحتسب وتشمل هذا التاج، فلا يُحتسب هذا السطر معها. يُفعَّل فقط إذا كانت العيادة تسعّر التاج منفصلًا عن الزرعة.',
    },
  }),
  coded('DENT-45', 'Implant Placement — Fixture Only', 'زراعة سن — الغرسة فقط', 'Implant Services', { min: 2100, max: 4000 }, {
    aliases: ['Dental implant'],
    review: {
      en: 'Owner decision 2026-12-24: the implant and crown package (DENT-46) is the billable item and covers the fixture, so this line is not billed beside it. Activate it only if this clinic prices the fixture apart from the crown.',
      ar: 'قرار المالك 2026-12-24: باقة الزراعة والتاج (DENT-46) هي البند المحتسب وتشمل الغرسة، فلا يُحتسب هذا السطر معها. يُفعَّل فقط إذا كانت العيادة تسعّر الغرسة منفصلة عن التاج.',
    },
  }),
  coded('DENT-46', 'Implant and Crown Package', 'باقة زراعة وتاج', 'Implant Services', { min: 1996, max: 9800 }),
  coded('DENT-47', 'Sinus Lift', 'رفع الجيب الفكي', 'Implant Services', { min: 3300, max: 7500 }),
  coded('DENT-48', 'Implant Exposure', 'كشف الزرعة', 'Implant Services', { min: 500, max: 1000 }),
  coded('DENT-49', 'Implant Removal', 'إزالة الزرعة', 'Implant Services', { min: 800, max: 1500 }),
  coded('DENT-50', 'Peri-implantitis Debridement', 'تنظيف التهاب ما حول الزرعة', 'Implant Services', { min: 500, max: 1200 }),
  uncoded('Implant Maintenance', 'صيانة الزرعات', 'Implant Services'),

  // 9. Fixed Prosthodontics
  coded('DENT-42', 'Dental Bridge — per Unit', 'جسر أسنان — لكل وحدة', 'Fixed Prosthodontics', { min: 550, max: 1000 }, { aliases: ['Bridge unit'] }),
  coded('DENT-44', 'Implant-supported Bridge', 'جسر مدعوم بالزرعات', 'Fixed Prosthodontics', { min: 2000, max: 4000 }),
  uncoded('Bridge Retainer', 'دعامة جسر', 'Fixed Prosthodontics', {
    en: 'Owner decision 2026-12-24: the per-unit bridge price (DENT-42) covers the retainer, so this line is not billed beside it. Kept as a reference entry; activate it only if this clinic prices retainers apart from the per-unit bridge.',
    ar: 'قرار المالك 2026-12-24: سعر الجسر لكل وحدة (DENT-42) يشمل الدعامة، فلا يُحتسب هذا السطر معه. يبقى مرجعًا، ويُفعَّل فقط إذا كانت العيادة تسعّر الدعامة منفصلة عن سعر الوحدة.',
  }),
  uncoded('Pontic', 'سن تعويضي ضمن الجسر', 'Fixed Prosthodontics', {
    en: 'Owner decision 2026-12-24: the per-unit bridge price (DENT-42) covers the pontic, so this line is not billed beside it. Kept as a reference entry; activate it only if this clinic prices pontics apart from the per-unit bridge.',
    ar: 'قرار المالك 2026-12-24: سعر الجسر لكل وحدة (DENT-42) يشمل السن التعويضي، فلا يُحتسب هذا السطر معه. يبقى مرجعًا، ويُفعَّل فقط إذا كانت العيادة تسعّر السن التعويضي منفصلًا عن سعر الوحدة.',
  }),

  // 10. Oral & Maxillofacial Surgery
  coded('DENT-51', 'Simple Extraction', 'خلع بسيط', 'Oral & Maxillofacial Surgery', { min: 200, max: 400 }, { aliases: ['Tooth extraction (simple)'] }),
  coded('DENT-52', 'Surgical Extraction / Wisdom Tooth Removal', 'خلع جراحي أو خلع ضرس العقل', 'Oral & Maxillofacial Surgery', { min: 600, max: 1500 }, { aliases: ['Surgical extraction'] }),
  coded('DENT-53', 'Cyst Excision', 'استئصال كيس', 'Oral & Maxillofacial Surgery', { min: 1000, max: 2500 }),
  coded('DENT-54', 'Biopsy', 'خزعة', 'Oral & Maxillofacial Surgery', { min: 500, max: 1200 }),
  coded('DENT-55', 'Orthognathic Surgery', 'جراحة تصحيح الفكين', 'Oral & Maxillofacial Surgery', { min: 20000, max: 60000, above: true }),
  coded('DENT-56', 'Jaw Fracture Treatment', 'علاج كسور الفك', 'Oral & Maxillofacial Surgery', { min: 5000, max: 20000, above: true }),
  coded('DENT-57', 'TMJ Disorder Management', 'تدبير اضطرابات المفصل الصدغي الفكي', 'Oral & Maxillofacial Surgery', { min: 500, max: 2000 }),

  // 11. Orthodontics
  coded('DENT-58', 'Fixed Metal Braces — Full Case', 'تقويم معدني ثابت — حالة كاملة', 'Orthodontics', { min: 4000, max: 18180 }),
  coded('DENT-59', 'Ceramic Braces', 'تقويم خزفي ثابت', 'Orthodontics', { min: 8000, max: 20000 }),
  coded('DENT-60', 'Clear Aligner Therapy', 'علاج بالمصففات الشفافة', 'Orthodontics', { min: 12000, max: 39000 }),
  coded('DENT-61', 'Lingual Braces', 'تقويم لساني', 'Orthodontics', { min: 15000, max: 30000 }),
  coded('DENT-62', 'Removable Orthodontic Appliance', 'جهاز تقويم متحرك', 'Orthodontics', { min: 1500, max: 3000 }),
  coded('DENT-63', 'Orthodontic Retainer', 'مثبت تقويم', 'Orthodontics', { min: 500, max: 1000 }),
  coded('DENT-64', 'Pediatric Orthodontics — Phase I', 'تقويم الأطفال — المرحلة الأولى', 'Orthodontics', { min: 8000, max: 15000 }),

  // 12. Adjunctive General Services
  coded('DENT-70', 'Local Anesthesia', 'تخدير موضعي', 'Adjunctive General Services', { min: 50, max: 150 }),
  coded('DENT-71', 'Nitrous Oxide Sedation', 'تهدئة بأكسيد النيتروز', 'Adjunctive General Services', { min: 250, unit: 'hour' }, { duration: 60 }),
  coded('DENT-72', 'IV Sedation', 'تهدئة وريدية', 'Adjunctive General Services', { min: 800, unit: 'hour' }, { duration: 60, exclusive_group: 'sedation' }),
  coded('DENT-73', 'General Anesthesia', 'تخدير عام', 'Adjunctive General Services', { min: 2000, max: 5000 }, {
    review: {
      en: 'Owner decision 2026-12-24: treatment under general anesthesia (DENT-69) is the package that covers the anesthesia, so this line is not billed for the same episode.',
      ar: 'قرار المالك 2026-12-24: علاج الأسنان تحت التخدير العام (DENT-69) هو الباقة التي تشمل التخدير، فلا يُحتسب هذا السطر عن الجلسة نفسها.',
    },
  }),
  coded('DENT-81', 'Tooth Sensitivity Treatment', 'علاج حساسية الأسنان', 'Adjunctive General Services', { min: 200, max: 500 }),
  coded('DENT-82', 'Dental Trauma Management', 'تدبير إصابات الأسنان الرضّية', 'Adjunctive General Services', { min: 500, max: 2000 }),
  coded('DENT-83', 'Abscess Drainage', 'تصريف خراج', 'Adjunctive General Services', { min: 300, max: 800 }),
  coded('DENT-84', 'Oral Cancer Screening', 'فحص سرطان الفم', 'Adjunctive General Services', { min: 100, max: 300 }),
  coded('DENT-85', 'Halitosis Treatment', 'علاج رائحة الفم الكريهة', 'Adjunctive General Services', { min: 200, max: 500 }),
  uncoded('Moderate Sedation', 'تهدئة متوسطة', 'Adjunctive General Services', undefined, { exclusive_group: 'sedation' }),
  uncoded('Emergency Pain Relief', 'تخفيف الألم الطارئ', 'Adjunctive General Services', {
    en: 'Owner decision 2026-12-24: the emergency visit fee (DENT-3) covers pain relief at that visit, so this line is not billed beside it. Kept as a reference entry; activate it only if this clinic charges pain relief apart from the visit.',
    ar: 'قرار المالك 2026-12-24: رسم الزيارة الطارئة (DENT-3) يشمل تخفيف الألم في الزيارة نفسها، فلا يُحتسب هذا السطر معه. يبقى مرجعًا، ويُفعَّل فقط إذا كانت العيادة تحتسب تخفيف الألم منفصلًا عن الزيارة.',
  }),

  // 13. Sleep-related breathing disorders
  coded('DENT-79', 'Oral Appliance for Sleep Apnea', 'جهاز فموي لانقطاع النفس النومي', 'Sleep-Related Breathing Disorders', { min: 1500, max: 3500 }),
  coded('DENT-80', 'Snoring Prevention Device', 'جهاز الوقاية من الشخير', 'Sleep-Related Breathing Disorders', { min: 800, max: 1500 }),

  // 14. Pediatric Dentistry
  coded('DENT-21', 'Stainless Steel Crown — Primary Tooth', 'تاج من الفولاذ المقاوم للصدأ لسن لبني', 'Pediatric Dentistry', { min: 260 }),
  coded('DENT-65', 'Pediatric Filling', 'حشوة أسنان للأطفال', 'Pediatric Dentistry', { min: 200, max: 400 }),
  coded('DENT-66', 'Pulpectomy — Primary Tooth', 'استئصال لب سن لبني وعلاج قنواته', 'Pediatric Dentistry', { min: 400, max: 700 }),
  coded('DENT-67', 'Pediatric Crown — Material Unspecified', 'تاج أسنان للأطفال — المادة غير محددة', 'Pediatric Dentistry', { min: 260, max: 500 }, {
    review: {
      en: "Owner decision 2026-12-24: the stainless steel crown for a primary tooth (DENT-21) is the billable pediatric crown. This line's material is unspecified and its price is the same, so it stays as a reference entry.",
      ar: 'قرار المالك 2026-12-24: التاج الفولاذي للسن اللبني (DENT-21) هو تاج الأطفال المحتسب. مادة هذا السطر غير محددة وسعره مطابق، فيبقى مرجعًا فقط.',
    },
  }),
  coded('DENT-68', 'Primary Tooth Extraction', 'خلع سن لبني', 'Pediatric Dentistry', { min: 100, max: 250 }),
  coded('DENT-69', 'Dental Treatment under General Anesthesia', 'علاج الأسنان تحت التخدير العام للأطفال أو ذوي الاحتياجات الخاصة', 'Pediatric Dentistry', { min: 5000, max: 15000, above: true }),

  // 15. Cosmetic Dentistry
  coded('DENT-74', 'Laser Teeth Whitening', 'تبييض الأسنان بالليزر', 'Cosmetic Dentistry', { min: 396, max: 750 }),
  coded('DENT-75', 'Home Whitening with Custom Trays', 'تبييض منزلي بقوالب مخصصة', 'Cosmetic Dentistry', { min: 800, max: 1500 }),
  coded('DENT-76', 'Hollywood Smile — Eight Teeth', 'ابتسامة هوليود — 8 أسنان', 'Cosmetic Dentistry', { min: 7500 }),
  coded('DENT-77', 'Anterior Composite Bonding — per Tooth', 'بوندنغ تجميلي أمامي — لكل سن', 'Cosmetic Dentistry', { min: 300, max: 600 }),
  coded('DENT-78', 'Resin Infiltration — Icon', 'علاج البقع بتغلغل الراتنج «Icon»', 'Cosmetic Dentistry', { min: 400, max: 800 }),
];

export const dentalDefaultPrice = (entry: DentalCatalogueSeed): number => {
  if (!entry.price) return 0;
  const { min, max } = entry.price;
  return max === undefined ? min : Math.round(((min + max) / 2) * 100) / 100;
};

export const dentalReferencePrice = (price: DentalCatalogueSeed['price']): string | null => {
  if (!price) return null;
  const amount = (n: number) => new Intl.NumberFormat('en', { maximumFractionDigits: 2 }).format(n);
  if (price.unit === 'hour') return `SAR ${amount(price.min)} / hour`;
  if (price.max === undefined) return `SAR ${amount(price.min)}`;
  return `SAR ${amount(price.min)}–${amount(price.max)}${price.above ? '+' : ''}`;
};

/**
 * Prepared starting prices in Egyptian pounds (EGP), one for every catalogue entry above, for a clinic that bills in EGP.
 *
 * Owner instruction 2026-12-24: «جهزها وخلاص تبقا تتعدل بعدين» - prepare them, they can be adjusted later. So these are
 * starting prices, not approved pricing: the clinic reviews this list and edits any line it disagrees with, and none of
 * it is a quote to a patient until the clinic says so. One number per line, keyed by the entry's English name: correct a
 * price by editing that number and nothing else.
 *
 * Where the numbers come from, 2026-12-24. The anchors are the midpoints of the Mansoura market ranges imdent publishes
 * for Delta clinics (`imdent.com/clinics/mantsr-gswd554w`, "الأسعار المعتادة في المنطقة"): examination 200-320,
 * pediatric dentistry 400-650, extraction/surgery 480-780, periodontics 720-1200, cosmetic filling 640-1000,
 * endodontics 1600-2600, veneers 3600-5800, orthodontics 14000-23000, implants 16000-26000, zirconia crown 4000-6500,
 * whitening 3200-5200. Services those ranges do not name are set from the published Cairo price list at
 * `capitaldental.clinic/faq` (crown 8000, filling from 2000, root canal from 3500, simple extraction from 1500, surgical
 * 5000, deep cleaning from 2500, denture from 15000, abutment from 4000, children's filling 1500, children's root canal
 * 2000, children's crown 2000, fluoride 1000, full-arch implant from 250000) brought down to Delta levels by the ratio
 * the anchored pairs show - roughly 0.4 to 0.65 of the Cairo figure.
 *
 * Unit: one service unit, whichever the entry's own name states - one tooth, one quadrant, one arch, one case, one hour.
 * Currency: EGP, and this table is in no other currency.
 */
export const EGP_STARTING_PRICES: Readonly<Record<string, number>> = {
  'Initial / Periodic Examination': 260,
  'Specialist Consultation': 350,
  'Emergency Visit': 400,
  'Periapical Radiograph': 100,
  'Panoramic Radiograph': 350,
  'CBCT Scan': 1200,
  'Bitewing Radiograph': 120,
  'Pulp Vitality Test': 100,
  'Comprehensive Oral Evaluation': 300,
  'Simple Prophylaxis / Scaling': 850,
  'Topical Fluoride Application': 500,
  'Pit and Fissure Sealant': 400,
  'Space Maintainer': 900,
  'Child Prophylaxis': 450,
  'Composite Filling — Anterior': 820,
  'Composite Filling — Posterior': 950,
  'Amalgam Filling': 550,
  'Build-up with Composite': 1000,
  'Inlay': 2500,
  'Onlay': 2800,
  'Porcelain Crown': 4500,
  'Zirconia Crown': 5250,
  'Veneer — per Tooth': 4700,
  'Post and Core': 1000,
  'Metal Crown': 2000,
  'Direct / Indirect Pulp Cap': 700,
  'Pulpotomy': 900,
  'Root Canal Therapy — Anterior / Premolar': 1800,
  'Root Canal Therapy — Molar': 2600,
  'Endodontic Retreatment': 3200,
  'Apicoectomy': 3000,
  'Scaling and Root Planing — per Quadrant': 1100,
  'Periodontal Maintenance': 800,
  'Gingival Flap Surgery': 3500,
  'Bone Graft': 3500,
  'Soft Tissue / Gum Graft': 4500,
  'Crown Lengthening': 3000,
  'Laser Gum Reshaping': 5000,
  'Complete Acrylic Denture': 7500,
  'Partial Denture': 5000,
  'Overdenture — Two Implants': 30000,
  'Denture Repair': 700,
  'Denture Reline': 900,
  'Immediate Denture': 8000,
  'Facial Prosthesis': 15000,
  'Nasal Prosthesis': 12000,
  'Ocular Prosthesis': 12000,
  'Radiation Stent': 5000,
  'Implant Crown': 5250,
  'Implant Placement — Fixture Only': 21000,
  'Implant and Crown Package': 26000,
  'Sinus Lift': 12000,
  'Implant Exposure': 2000,
  'Implant Removal': 3000,
  'Peri-implantitis Debridement': 2000,
  'Implant Maintenance': 1000,
  'Dental Bridge — per Unit': 5250,
  'Implant-supported Bridge': 12000,
  'Bridge Retainer': 5250,
  'Pontic': 4500,
  'Simple Extraction': 630,
  'Surgical Extraction / Wisdom Tooth Removal': 2500,
  'Cyst Excision': 4000,
  'Biopsy': 2000,
  'Orthognathic Surgery': 120000,
  'Jaw Fracture Treatment': 40000,
  'TMJ Disorder Management': 2000,
  'Fixed Metal Braces — Full Case': 18000,
  'Ceramic Braces': 22000,
  'Clear Aligner Therapy': 35000,
  'Lingual Braces': 40000,
  'Removable Orthodontic Appliance': 4000,
  'Orthodontic Retainer': 1500,
  'Pediatric Orthodontics — Phase I': 12000,
  'Local Anesthesia': 150,
  'Nitrous Oxide Sedation': 800,
  'IV Sedation': 2500,
  'General Anesthesia': 5000,
  'Tooth Sensitivity Treatment': 600,
  'Dental Trauma Management': 1500,
  'Abscess Drainage': 700,
  'Oral Cancer Screening': 400,
  'Halitosis Treatment': 500,
  'Moderate Sedation': 1500,
  'Emergency Pain Relief': 400,
  'Oral Appliance for Sleep Apnea': 4000,
  'Snoring Prevention Device': 3000,
  'Stainless Steel Crown — Primary Tooth': 2000,
  'Pediatric Filling': 550,
  'Pulpectomy — Primary Tooth': 1200,
  'Pediatric Crown — Material Unspecified': 2000,
  'Primary Tooth Extraction': 400,
  'Dental Treatment under General Anesthesia': 8000,
  'Laser Teeth Whitening': 4200,
  'Home Whitening with Custom Trays': 2500,
  'Hollywood Smile — Eight Teeth': 32000,
  'Anterior Composite Bonding — per Tooth': 900,
  'Resin Infiltration — Icon': 1200,
};

/** The prepared EGP starting price of one catalogue entry. A missing price is the blank this table exists to remove, so it throws. */
export const dentalPreparedPrice = (entry: DentalCatalogueSeed): number => {
  const prepared = EGP_STARTING_PRICES[entry.name];
  if (prepared === undefined) throw new Error(`no prepared EGP price for the catalogue entry "${entry.name}"`);
  return prepared;
};

/** The entries the table is missing, so a call site can refuse to seed half a price list. Empty is the only good answer. */
export const catalogueEntriesWithoutPreparedPrice = (): string[] =>
  DENTAL_CATALOGUE.filter((entry) => EGP_STARTING_PRICES[entry.name] === undefined).map((entry) => entry.name);

/** Keys in the table that no longer name a catalogue entry - a renamed entry leaves its old price behind otherwise. */
export const preparedPricesWithoutCatalogueEntry = (): string[] => {
  const names = new Set(DENTAL_CATALOGUE.map((entry) => entry.name));
  return Object.keys(EGP_STARTING_PRICES).filter((name) => !names.has(name));
};
