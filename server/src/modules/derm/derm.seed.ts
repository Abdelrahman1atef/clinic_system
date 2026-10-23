import type { ClinicalFindingKind } from '@prisma/client';
import type { SeedEntry } from '../clinical-catalog/clinical-catalog.seed';
import * as clinicalCatalogService from '../clinical-catalog/clinical-catalog.service';
import type { ServiceSeed } from '../service/service.seed';
import * as serviceService from '../service/service.service';
import { registerSpecialtySeeder } from '../../shared/specialty-seeders';
import { DERM_SPECIALTY } from './derm.constants';

/**
 * 038 (MVP v1.34 §27.1 DM3): the dermatology starter content, inserted once for every organisation that holds the
 * specialty (insert-only by seed key / service name — the clinic's edits are never touched). A reviewed but not
 * clinically signed list (owner item, like D18): common ICD-10-CM dermatology diagnoses (L00–L99), skin infections and
 * infestations often seen in the Gulf, skin neoplasms for biopsy results (D22/D23/C43/C44 …), frequent symptoms and signs.
 */

const icd = (code: string, name: string, name_ar: string, synonyms: readonly string[] = []): SeedEntry => ({
  seed_key: `derm:${code}`,
  kind: 'diagnosis',
  code_system: 'icd10_cm',
  code,
  name,
  name_ar,
  synonyms,
});

const local = (kind: ClinicalFindingKind, slug: string, name: string, name_ar: string, synonyms: readonly string[] = []): SeedEntry => ({
  seed_key: `derm:local:${slug}`,
  kind,
  code_system: 'local',
  code: null,
  name,
  name_ar,
  synonyms,
});

export const DERM_CATALOG_SEED: readonly SeedEntry[] = Object.freeze([
  // Dermatitis, eczema, papulosquamous
  icd('L20.9', 'Atopic dermatitis', 'التهاب الجلد التأتبي', ['eczema', 'اكزيما']),
  icd('L21.9', 'Seborrheic dermatitis', 'التهاب الجلد الدهني', ['dandruff', 'قشرة']),
  icd('L23.9', 'Allergic contact dermatitis', 'التهاب الجلد التماسي التحسسي'),
  icd('L24.9', 'Irritant contact dermatitis', 'التهاب الجلد التماسي التهيجي'),
  icd('L28.0', 'Lichen simplex chronicus', 'الحزاز البسيط المزمن'),
  icd('L30.9', 'Dermatitis, unspecified', 'التهاب الجلد غير المحدد'),
  icd('L40.0', 'Psoriasis vulgaris', 'الصدفية الشائعة', ['psoriasis', 'صدفية']),
  icd('L40.50', 'Psoriatic arthritis', 'التهاب المفاصل الصدفي'),
  icd('L42', 'Pityriasis rosea', 'النخالية الوردية'),
  icd('L43.9', 'Lichen planus', 'الحزاز المسطح'),
  // Urticaria, erythema, drug eruptions, bullous, connective tissue
  icd('L50.9', 'Urticaria', 'الشرى', ['hives', 'أرتيكاريا']),
  icd('L52', 'Erythema nodosum', 'الحمامى العقدية'),
  icd('L27.0', 'Generalized drug eruption', 'طفح دوائي معمم'),
  icd('L10.0', 'Pemphigus vulgaris', 'الفقاع الشائع'),
  icd('L12.0', 'Bullous pemphigoid', 'الفقاعاني الفقاعي'),
  icd('L93.0', 'Discoid lupus erythematosus', 'الذئبة الحمامية القرصية'),
  icd('L94.0', 'Morphea (localized scleroderma)', 'المورفيا (تصلب الجلد الموضعي)'),
  // Appendages: acne, rosacea, hair, nails, sweat glands
  icd('L70.0', 'Acne vulgaris', 'حب الشباب الشائع', ['acne', 'حبوب']),
  icd('L70.1', 'Acne conglobata', 'حب الشباب التكتلي'),
  icd('L71.9', 'Rosacea', 'الوردية'),
  icd('L73.2', 'Hidradenitis suppurativa', 'التهاب الغدد العرقية القيحي'),
  icd('L74.510', 'Primary focal hyperhidrosis, axilla', 'فرط التعرق البؤري الأولي في الإبط'),
  icd('L63.9', 'Alopecia areata', 'الثعلبة البقعية'),
  icd('L64.9', 'Androgenetic alopecia', 'الصلع الوراثي'),
  icd('L65.0', 'Telogen effluvium', 'تساقط الشعر الكربي'),
  icd('L68.0', 'Hirsutism', 'الشعرانية'),
  icd('L60.0', 'Ingrowing nail', 'الظفر الناشب'),
  // Pigmentation, keratoses, cysts, scars, other skin
  icd('L80', 'Vitiligo', 'البهاق'),
  icd('L81.1', 'Melasma (chloasma)', 'الكلف', ['melasma']),
  icd('L81.4', 'Other melanin hyperpigmentation', 'فرط التصبغ الميلانيني'),
  icd('L57.0', 'Actinic keratosis', 'التقران السفعي'),
  icd('L82.1', 'Seborrheic keratosis', 'التقران الدهني'),
  icd('L84', 'Corns and callosities', 'المسامير والثفن'),
  icd('L85.3', 'Xerosis cutis', 'جفاف الجلد'),
  icd('L72.0', 'Epidermal cyst', 'الكيسة البشروية'),
  icd('L72.3', 'Sebaceous cyst', 'الكيسة الدهنية'),
  icd('L90.5', 'Scar and fibrosis of skin', 'الندبات وتليف الجلد'),
  icd('L91.0', 'Hypertrophic scar (keloid)', 'الندبة الضخامية (الجدرة)', ['keloid', 'جدرة']),
  icd('L98.0', 'Pyogenic granuloma', 'الورم الحبيبي القيحي'),
  // Skin infections and infestations
  icd('L01.00', 'Impetigo', 'القوباء'),
  icd('L02.91', 'Cutaneous abscess', 'خراج جلدي'),
  icd('L03.90', 'Cellulitis', 'التهاب النسيج الخلوي'),
  icd('B07.9', 'Viral wart', 'الثؤلول الفيروسي', ['wart', 'ثآليل']),
  icd('B08.1', 'Molluscum contagiosum', 'المليساء المعدية'),
  icd('B00.1', 'Herpes simplex (cold sore)', 'الحلأ البسيط (قرحة البرد)'),
  icd('B02.9', 'Herpes zoster', 'الحزام الناري', ['shingles']),
  icd('B35.0', 'Tinea capitis / barbae', 'سعفة الرأس واللحية'),
  icd('B35.1', 'Onychomycosis (tinea unguium)', 'فطريات الأظافر'),
  icd('B35.3', 'Tinea pedis', 'سعفة القدم'),
  icd('B35.4', 'Tinea corporis', 'سعفة الجسم'),
  icd('B36.0', 'Pityriasis versicolor', 'النخالية المبرقشة'),
  icd('B37.2', 'Cutaneous candidiasis', 'داء المبيضات الجلدي'),
  icd('B55.1', 'Cutaneous leishmaniasis', 'داء الليشمانيات الجلدي', ['حبة بغداد']),
  icd('B86', 'Scabies', 'الجرب'),
  // Neoplasms (biopsy results)
  icd('D22.9', 'Melanocytic naevus', 'وحمة صباغية (شامة)', ['mole', 'nevus', 'شامة']),
  icd('D22.5', 'Melanocytic naevus of trunk', 'وحمة صباغية في الجذع'),
  icd('D23.9', 'Benign neoplasm of skin', 'ورم حميد في الجلد'),
  icd('D18.01', 'Haemangioma of skin', 'ورم وعائي دموي في الجلد'),
  icd('D17.9', 'Lipoma', 'الورم الشحمي'),
  icd('D48.5', 'Neoplasm of uncertain behaviour of skin', 'ورم جلدي غير مؤكد السلوك'),
  icd('D03.9', 'Melanoma in situ', 'الورم الميلانيني الموضعي'),
  icd('D04.9', 'Carcinoma in situ of skin', 'سرطانة موضعية في الجلد'),
  icd('C43.9', 'Malignant melanoma of skin', 'الورم الميلانيني الخبيث في الجلد'),
  icd('C44.91', 'Basal cell carcinoma of skin', 'سرطان الخلايا القاعدية في الجلد', ['BCC']),
  icd('C44.92', 'Squamous cell carcinoma of skin', 'سرطان الخلايا الحرشفية في الجلد', ['SCC']),
  // Symptoms
  local('symptom', 'itching', 'Itching', 'حكة', ['pruritus']),
  local('symptom', 'burning', 'Burning sensation', 'إحساس بالحرقان'),
  local('symptom', 'skin-pain', 'Skin pain or tenderness', 'ألم أو إيلام في الجلد'),
  local('symptom', 'bleeding-lesion', 'Bleeding lesion', 'آفة تنزف'),
  local('symptom', 'changing-mole', 'Changing mole', 'شامة متغيرة'),
  local('symptom', 'hair-loss', 'Hair loss', 'تساقط الشعر'),
  local('symptom', 'rash', 'Rash', 'طفح جلدي'),
  // Signs
  local('sign', 'erythema', 'Erythema', 'احمرار'),
  local('sign', 'scaling', 'Scaling', 'تقشر'),
  local('sign', 'lichenification', 'Lichenification', 'تحزز'),
  local('sign', 'excoriation', 'Excoriations', 'سحجات'),
  local('sign', 'crusting', 'Crusting', 'قشرة (جلبة)'),
  local('sign', 'hypopigmentation', 'Hypopigmentation', 'نقص التصبغ'),
  local('sign', 'hyperpigmentation', 'Hyperpigmentation', 'فرط التصبغ'),
  local('sign', 'koebner', 'Koebner phenomenon', 'ظاهرة كوبنر'),
  local('sign', 'nikolsky', 'Positive Nikolsky sign', 'علامة نيكولسكي إيجابية'),
  local('sign', 'dermographism', 'Dermographism', 'الكتابة الجلدية'),
]);

const service = (name: string, name_ar: string, duration: number): ServiceSeed => ({ name, name_ar, duration, default_price: 0, specialty: DERM_SPECIALTY });

/** DM3 / FR-016: priced 0 until the clinic sets a price; the `specialty` column marks them (DM8 settings section). */
export const DERM_SERVICES: readonly ServiceSeed[] = Object.freeze([
  service('Dermatology consultation', 'استشارة جلدية', 20),
  service('Dermoscopy', 'تنظير الجلد', 15),
  service('Cryotherapy', 'العلاج بالتبريد', 15),
  service('Wart removal', 'إزالة الثآليل', 15),
  service('Shave biopsy', 'خزعة بالحلاقة', 20),
  service('Punch biopsy', 'خزعة ثاقبة', 20),
  service('Excision of skin lesion', 'استئصال آفة جلدية', 45),
  service('Electrocautery', 'الكي الكهربائي', 20),
  service('Intralesional injection', 'حقن داخل الآفة', 15),
  service('Chemical peel', 'التقشير الكيميائي', 30),
  service('Laser hair removal session', 'جلسة إزالة الشعر بالليزر', 45),
  service('Laser skin session', 'جلسة ليزر للبشرة', 45),
  service('Phototherapy session', 'جلسة علاج ضوئي', 15),
  service('Botulinum toxin injection', 'حقن البوتولينوم', 30),
  service('Dermal filler injection', 'حقن الفيلر', 45),
  service('Patch test', 'اختبار الرقعة', 30),
]);

/** DM3: the specialty's starter content for one organisation (both helpers are insert-only and run as the organisation). */
export const seedDermatology = async (organizationId: string): Promise<void> => {
  await clinicalCatalogService.seedEntries(organizationId, DERM_CATALOG_SEED);
  await serviceService.seedOrganizationServiceList(organizationId, DERM_SERVICES);
};

registerSpecialtySeeder(DERM_SPECIALTY, seedDermatology);
