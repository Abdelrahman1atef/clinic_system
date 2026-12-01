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
  price: DentalCatalogueSeed['price'], options: Pick<DentalCatalogueSeed, 'aliases' | 'review' | 'duration'> = {},
): DentalCatalogueSeed => ({ code, name, name_ar, category, price, ...options });
const uncoded = (
  name: string, name_ar: string, category: string,
  review?: DentalCatalogueSeed['review'],
): DentalCatalogueSeed => ({ code: null, name, name_ar, category, price: null, ...(review ? { review } : {}) });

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
  coded('DENT-43', 'Implant Crown', 'تاج على الزرعة', 'Implant Services', { min: 1500, max: 2167 }),
  coded('DENT-45', 'Implant Placement — Fixture Only', 'زراعة سن — الغرسة فقط', 'Implant Services', { min: 2100, max: 4000 }, { aliases: ['Dental implant'] }),
  coded('DENT-46', 'Implant and Crown Package', 'باقة زراعة وتاج', 'Implant Services', { min: 1996, max: 9800 }, {
    review: { en: 'Review package contents before activation; avoid billing it together with its implant or crown components.', ar: 'تُراجع مكونات الباقة قبل تفعيلها لتجنب احتسابها مع مكونات الزراعة أو التاج بصورة مزدوجة.' },
  }),
  coded('DENT-47', 'Sinus Lift', 'رفع الجيب الفكي', 'Implant Services', { min: 3300, max: 7500 }),
  coded('DENT-48', 'Implant Exposure', 'كشف الزرعة', 'Implant Services', { min: 500, max: 1000 }),
  coded('DENT-49', 'Implant Removal', 'إزالة الزرعة', 'Implant Services', { min: 800, max: 1500 }),
  coded('DENT-50', 'Peri-implantitis Debridement', 'تنظيف التهاب ما حول الزرعة', 'Implant Services', { min: 500, max: 1200 }),
  uncoded('Implant Maintenance', 'صيانة الزرعات', 'Implant Services'),

  // 9. Fixed Prosthodontics
  coded('DENT-42', 'Dental Bridge — per Unit', 'جسر أسنان — لكل وحدة', 'Fixed Prosthodontics', { min: 550, max: 1000 }, { aliases: ['Bridge unit'] }),
  coded('DENT-44', 'Implant-supported Bridge', 'جسر مدعوم بالزرعات', 'Fixed Prosthodontics', { min: 2000, max: 4000 }),
  uncoded('Bridge Retainer', 'دعامة جسر', 'Fixed Prosthodontics', { en: 'Review whether this is included in the per-unit bridge service before activation.', ar: 'تُراجع علاقتها بخدمة الجسر لكل وحدة قبل تفعيلها.' }),
  uncoded('Pontic', 'سن تعويضي ضمن الجسر', 'Fixed Prosthodontics', { en: 'Review whether this is included in the per-unit bridge service before activation.', ar: 'تُراجع علاقته بخدمة الجسر لكل وحدة قبل تفعيله.' }),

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
  coded('DENT-72', 'IV Sedation', 'تهدئة وريدية', 'Adjunctive General Services', { min: 800, unit: 'hour' }, { duration: 60 }),
  coded('DENT-73', 'General Anesthesia', 'تخدير عام', 'Adjunctive General Services', { min: 2000, max: 5000 }),
  coded('DENT-81', 'Tooth Sensitivity Treatment', 'علاج حساسية الأسنان', 'Adjunctive General Services', { min: 200, max: 500 }),
  coded('DENT-82', 'Dental Trauma Management', 'تدبير إصابات الأسنان الرضّية', 'Adjunctive General Services', { min: 500, max: 2000 }),
  coded('DENT-83', 'Abscess Drainage', 'تصريف خراج', 'Adjunctive General Services', { min: 300, max: 800 }),
  coded('DENT-84', 'Oral Cancer Screening', 'فحص سرطان الفم', 'Adjunctive General Services', { min: 100, max: 300 }),
  coded('DENT-85', 'Halitosis Treatment', 'علاج رائحة الفم الكريهة', 'Adjunctive General Services', { min: 200, max: 500 }),
  uncoded('Moderate Sedation', 'تهدئة متوسطة', 'Adjunctive General Services', { en: 'Specify the sedation method and level before setting a price or activating this item.', ar: 'يُحدد نوع التهدئة ومستواها قبل تسعير هذه الخدمة أو تفعيلها.' }),
  uncoded('Emergency Pain Relief', 'تخفيف الألم الطارئ', 'Adjunctive General Services', { en: 'Review what is included in the emergency visit before activating this item.', ar: 'تُراجع علاقتها برسوم الزيارة الطارئة قبل تفعيلها.' }),

  // 13. Sleep-related breathing disorders
  coded('DENT-79', 'Oral Appliance for Sleep Apnea', 'جهاز فموي لانقطاع النفس النومي', 'Sleep-Related Breathing Disorders', { min: 1500, max: 3500 }),
  coded('DENT-80', 'Snoring Prevention Device', 'جهاز الوقاية من الشخير', 'Sleep-Related Breathing Disorders', { min: 800, max: 1500 }),

  // 14. Pediatric Dentistry
  coded('DENT-21', 'Stainless Steel Crown — Primary Tooth', 'تاج من الفولاذ المقاوم للصدأ لسن لبني', 'Pediatric Dentistry', { min: 260 }),
  coded('DENT-65', 'Pediatric Filling', 'حشوة أسنان للأطفال', 'Pediatric Dentistry', { min: 200, max: 400 }),
  coded('DENT-66', 'Pulpectomy — Primary Tooth', 'استئصال لب سن لبني وعلاج قنواته', 'Pediatric Dentistry', { min: 400, max: 700 }),
  coded('DENT-67', 'Pediatric Crown — Material Unspecified', 'تاج أسنان للأطفال — المادة غير محددة', 'Pediatric Dentistry', { min: 260, max: 500 }, {
    review: { en: 'Confirm its material and distinguish it from the stainless steel crown before activation.', ar: 'تُحدد مادته ويُميّز عن التاج الفولاذي قبل تفعيله.' },
  }),
  coded('DENT-68', 'Primary Tooth Extraction', 'خلع سن لبني', 'Pediatric Dentistry', { min: 100, max: 250 }),
  coded('DENT-69', 'Dental Treatment under General Anesthesia', 'علاج الأسنان تحت التخدير العام للأطفال أو ذوي الاحتياجات الخاصة', 'Pediatric Dentistry', { min: 5000, max: 15000, above: true }, {
    review: { en: 'Confirm whether the package includes anesthesia and do not bill it with general anesthesia unless the scope is explicit.', ar: 'تُحدد مكونات الباقة وما إذا كانت تشمل التخدير، ولا تُجمع مع خدمة التخدير العام دون توضيح النطاق.' },
  }),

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
