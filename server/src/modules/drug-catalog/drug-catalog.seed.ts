import type { DoseFrequency, DoseUnit, DrugForm, DrugPregnancyAdvice, DrugRoute } from '@prisma/client';
import type { SafetyClass } from '../../shared/prescription-safety';
import { registerSpecialtySeeder } from '../../shared/specialty-seeders';
import { DENTAL_SPECIALTY_SLUGS } from './drug-catalog.constants';
import { seedEntries } from './drug-catalog.service';

/**
 * 053 (MVP v1.51 §28 RX13): the dental starter list — about thirty generics a dental clinic prescribes (antibiotics, pain
 * relief, mouth preparations, two systemic antifungal / antiviral drugs), none controlled (RX12). Inserted once per clinic
 * holding a dental specialty, insert-only by `seed_key` (the clinic's edits are never touched), through the 038 specialty
 * seeders. Built from the SDCEP *Drug Prescribing for Dentistry* guidance, the CGDent antimicrobial synopsis and AAPD *Useful
 * Medications* (research.md R1) — **a draft for review by a named clinician** before release (owner item, docs/todo-later.md
 * *053*); doses, maxima and ages are placeholders that review confirms.
 */
export interface DrugSeed {
  seed_key: string;
  generic_name: string;
  generic_name_ar: string;
  brand_names: readonly string[];
  form: DrugForm;
  route: DrugRoute;
  strength: string;
  strength_mg: number | null;
  strength_per_ml: number | null;
  atc_code: string | null;
  default_dose: number;
  dose_unit: DoseUnit;
  default_frequency: DoseFrequency;
  default_duration_days: number;
  default_instructions_en: string;
  default_instructions_ar: string;
  max_daily_mg_adult: number | null;
  min_age_years: number | null;
  paed_mg_per_kg_dose_min: number | null;
  paed_mg_per_kg_dose_max: number | null;
  paed_max_mg_per_kg_day: number | null;
  paed_max_single_mg: number | null;
  safety_classes: readonly SafetyClass[];
  pregnancy: DrugPregnancyAdvice;
}

type Base = Pick<DrugSeed, 'generic_name' | 'generic_name_ar' | 'form' | 'route' | 'strength' | 'safety_classes'> & Partial<DrugSeed>;

const NO_PAED = { paed_mg_per_kg_dose_min: null, paed_mg_per_kg_dose_max: null, paed_max_mg_per_kg_day: null, paed_max_single_mg: null } as const;

const drug = (slug: string, base: Base, regimen: [dose: number, unit: DoseUnit, frequency: DoseFrequency, days: number], directions: [en: string, ar: string]): DrugSeed => ({
  seed_key: `dental:${slug}`,
  brand_names: [],
  strength_mg: null,
  strength_per_ml: null,
  atc_code: null,
  max_daily_mg_adult: null,
  min_age_years: null,
  pregnancy: 'none',
  ...NO_PAED,
  ...base,
  default_dose: regimen[0],
  dose_unit: regimen[1],
  default_frequency: regimen[2],
  default_duration_days: regimen[3],
  default_instructions_en: directions[0],
  default_instructions_ar: directions[1],
});

const COURSE: [string, string] = ['Complete the full course, even if you feel better.', 'أكمل الكورس كاملًا حتى لو تحسنت.'];
const AFTER_FOOD: [string, string] = ['Take after food.', 'بعد الأكل.'];
const RINSE: [string, string] = [
  'Rinse for 30 seconds, then spit out; do not swallow. Nothing to eat or drink for 30 minutes.',
  'مضمضة لمدة ٣٠ ثانية ثم البصق دون البلع. لا تأكل ولا تشرب لمدة ٣٠ دقيقة.',
];

export const DENTAL_DRUG_SEED: readonly DrugSeed[] = Object.freeze([
  // ---- antibiotics ----
  drug('amoxicillin-500-capsule', {
    generic_name: 'Amoxicillin', generic_name_ar: 'أموكسيسيلين', brand_names: ['Amoxil', 'Ospamox'], form: 'capsule', route: 'oral', strength: '500 mg', strength_mg: 500,
    atc_code: 'J01CA04', max_daily_mg_adult: 3000, safety_classes: ['penicillin', 'beta_lactam'],
  }, [1, 'capsule', 'tid', 5], COURSE),
  drug('amoxicillin-250-5-suspension', {
    generic_name: 'Amoxicillin', generic_name_ar: 'أموكسيسيلين', brand_names: ['Amoxil'], form: 'suspension', route: 'oral', strength: '250 mg/5 mL', strength_mg: 250, strength_per_ml: 5,
    atc_code: 'J01CA04', max_daily_mg_adult: 3000, safety_classes: ['penicillin', 'beta_lactam'],
    paed_mg_per_kg_dose_min: 10, paed_mg_per_kg_dose_max: 30, paed_max_mg_per_kg_day: 90, paed_max_single_mg: 1000,
  }, [5, 'ml', 'tid', 5], COURSE),
  drug('co-amoxiclav-625-tablet', {
    generic_name: 'Amoxicillin + clavulanic acid', generic_name_ar: 'أموكسيسيلين مع حمض الكلافولانيك', brand_names: ['Augmentin'], form: 'tablet', route: 'oral',
    strength: '500 mg/125 mg', strength_mg: 500, atc_code: 'J01CR02', max_daily_mg_adult: 1500, min_age_years: 12, safety_classes: ['penicillin', 'beta_lactam'],
  }, [1, 'tablet', 'tid', 5], COURSE),
  drug('co-amoxiclav-228-5-suspension', {
    generic_name: 'Amoxicillin + clavulanic acid', generic_name_ar: 'أموكسيسيلين مع حمض الكلافولانيك', brand_names: ['Augmentin'], form: 'suspension', route: 'oral',
    strength: '200 mg/28.5 mg per 5 mL', strength_mg: 200, strength_per_ml: 5, atc_code: 'J01CR02', max_daily_mg_adult: 1750, safety_classes: ['penicillin', 'beta_lactam'],
    paed_mg_per_kg_dose_min: 12.5, paed_mg_per_kg_dose_max: 22.5, paed_max_mg_per_kg_day: 45, paed_max_single_mg: 875,
  }, [5, 'ml', 'bid', 5], COURSE),
  drug('phenoxymethylpenicillin-250-tablet', {
    generic_name: 'Phenoxymethylpenicillin', generic_name_ar: 'فينوكسي ميثيل بنسلين', brand_names: ['Penicillin V'], form: 'tablet', route: 'oral', strength: '250 mg',
    strength_mg: 250, atc_code: 'J01CE02', max_daily_mg_adult: 4000, safety_classes: ['penicillin', 'beta_lactam'],
  }, [2, 'tablet', 'qid', 5], ['Take on an empty stomach, an hour before food. Complete the full course.', 'على معدة فارغة، قبل الأكل بساعة. أكمل الكورس كاملًا.']),
  drug('clindamycin-150-capsule', {
    generic_name: 'Clindamycin', generic_name_ar: 'كليندامايسين', brand_names: ['Dalacin C'], form: 'capsule', route: 'oral', strength: '150 mg', strength_mg: 150,
    atc_code: 'J01FF01', max_daily_mg_adult: 1800, safety_classes: ['lincosamide'], pregnancy: 'caution',
  }, [1, 'capsule', 'qid', 5], ['Take with a full glass of water. Stop and call the clinic if diarrhoea starts.', 'مع كوب ماء كامل. أوقفه واتصل بالعيادة إذا حدث إسهال.']),
  drug('metronidazole-400-tablet', {
    generic_name: 'Metronidazole', generic_name_ar: 'ميترونيدازول', brand_names: ['Flagyl'], form: 'tablet', route: 'oral', strength: '400 mg', strength_mg: 400,
    atc_code: 'P01AB01', max_daily_mg_adult: 4000, safety_classes: ['nitroimidazole'], pregnancy: 'caution',
  }, [1, 'tablet', 'tid', 3], ['After food. No alcohol during the course and for 48 hours after.', 'بعد الأكل. لا كحول أثناء العلاج وحتى ٤٨ ساعة بعده.']),
  drug('metronidazole-200-5-suspension', {
    generic_name: 'Metronidazole', generic_name_ar: 'ميترونيدازول', brand_names: ['Flagyl'], form: 'suspension', route: 'oral', strength: '200 mg/5 mL', strength_mg: 200,
    strength_per_ml: 5, atc_code: 'P01AB01', max_daily_mg_adult: 4000, safety_classes: ['nitroimidazole'], pregnancy: 'caution',
    paed_mg_per_kg_dose_min: 5, paed_mg_per_kg_dose_max: 7.5, paed_max_mg_per_kg_day: 30, paed_max_single_mg: 400,
  }, [5, 'ml', 'tid', 3], ['After food. Complete the full course.', 'بعد الأكل. أكمل الكورس كاملًا.']),
  drug('azithromycin-500-tablet', {
    generic_name: 'Azithromycin', generic_name_ar: 'أزيثروميسين', brand_names: ['Zithromax'], form: 'tablet', route: 'oral', strength: '500 mg', strength_mg: 500,
    atc_code: 'J01FA10', max_daily_mg_adult: 500, min_age_years: 12, safety_classes: ['macrolide'],
  }, [1, 'tablet', 'once_daily', 3], ['Once a day at the same time. Complete the course.', 'مرة يوميًا في نفس الوقت. أكمل الكورس.']),
  drug('clarithromycin-250-tablet', {
    generic_name: 'Clarithromycin', generic_name_ar: 'كلاريثروميسين', brand_names: ['Klacid'], form: 'tablet', route: 'oral', strength: '250 mg', strength_mg: 250,
    atc_code: 'J01FA09', max_daily_mg_adult: 1000, min_age_years: 12, safety_classes: ['macrolide'], pregnancy: 'caution',
  }, [1, 'tablet', 'bid', 7], COURSE),
  drug('cefalexin-500-capsule', {
    generic_name: 'Cefalexin', generic_name_ar: 'سيفالكسين', brand_names: ['Keflex'], form: 'capsule', route: 'oral', strength: '500 mg', strength_mg: 500,
    atc_code: 'J01DB01', max_daily_mg_adult: 4000, safety_classes: ['cephalosporin', 'beta_lactam'],
  }, [1, 'capsule', 'tid', 5], COURSE),
  drug('doxycycline-100-capsule', {
    generic_name: 'Doxycycline', generic_name_ar: 'دوكسيسيكلين', brand_names: ['Vibramycin'], form: 'capsule', route: 'oral', strength: '100 mg', strength_mg: 100,
    atc_code: 'J01AA02', max_daily_mg_adult: 200, min_age_years: 12, safety_classes: ['tetracycline'], pregnancy: 'avoid',
  }, [1, 'capsule', 'once_daily', 7], ['Swallow with a full glass of water, sitting up; not with milk. Avoid strong sun.', 'ابلعه مع كوب ماء كامل وأنت جالس، وليس مع الحليب. تجنب الشمس القوية.']),
  // ---- pain relief ----
  drug('ibuprofen-400-tablet', {
    generic_name: 'Ibuprofen', generic_name_ar: 'إيبوبروفين', brand_names: ['Brufen', 'Advil'], form: 'tablet', route: 'oral', strength: '400 mg', strength_mg: 400,
    atc_code: 'M01AE01', max_daily_mg_adult: 2400, min_age_years: 12, safety_classes: ['nsaid'], pregnancy: 'avoid',
  }, [1, 'tablet', 'tid', 3], AFTER_FOOD),
  drug('ibuprofen-100-5-suspension', {
    generic_name: 'Ibuprofen', generic_name_ar: 'إيبوبروفين', brand_names: ['Brufen', 'Nurofen for Children'], form: 'suspension', route: 'oral', strength: '100 mg/5 mL',
    strength_mg: 100, strength_per_ml: 5, atc_code: 'M01AE01', max_daily_mg_adult: 2400, min_age_years: 0.5, safety_classes: ['nsaid'], pregnancy: 'avoid',
    paed_mg_per_kg_dose_min: 5, paed_mg_per_kg_dose_max: 10, paed_max_mg_per_kg_day: 30, paed_max_single_mg: 400,
  }, [5, 'ml', 'tid', 3], AFTER_FOOD),
  drug('paracetamol-500-tablet', {
    generic_name: 'Paracetamol', generic_name_ar: 'باراسيتامول', brand_names: ['Panadol', 'Adol'], form: 'tablet', route: 'oral', strength: '500 mg', strength_mg: 500,
    atc_code: 'N02BE01', max_daily_mg_adult: 4000, min_age_years: 6, safety_classes: ['paracetamol'],
  }, [2, 'tablet', 'qid', 3], ['At least four hours apart; no more than 8 tablets in 24 hours.', 'بفاصل أربع ساعات على الأقل، ولا تزيد عن ٨ أقراص في ٢٤ ساعة.']),
  drug('paracetamol-120-5-suspension', {
    generic_name: 'Paracetamol', generic_name_ar: 'باراسيتامول', brand_names: ['Panadol Baby', 'Adol'], form: 'suspension', route: 'oral', strength: '120 mg/5 mL',
    strength_mg: 120, strength_per_ml: 5, atc_code: 'N02BE01', max_daily_mg_adult: 4000, safety_classes: ['paracetamol'],
    paed_mg_per_kg_dose_min: 10, paed_mg_per_kg_dose_max: 15, paed_max_mg_per_kg_day: 60, paed_max_single_mg: 1000,
  }, [5, 'ml', 'qid', 3], ['At least four hours apart; no more than four doses in 24 hours.', 'بفاصل أربع ساعات على الأقل، ولا تزيد عن أربع جرعات في ٢٤ ساعة.']),
  drug('diclofenac-potassium-50-tablet', {
    generic_name: 'Diclofenac potassium', generic_name_ar: 'ديكلوفيناك البوتاسيوم', brand_names: ['Cataflam'], form: 'tablet', route: 'oral', strength: '50 mg',
    strength_mg: 50, atc_code: 'M01AB05', max_daily_mg_adult: 150, min_age_years: 14, safety_classes: ['nsaid'], pregnancy: 'avoid',
  }, [1, 'tablet', 'tid', 3], AFTER_FOOD),
  drug('naproxen-250-tablet', {
    generic_name: 'Naproxen', generic_name_ar: 'نابروكسين', brand_names: ['Naprosyn'], form: 'tablet', route: 'oral', strength: '250 mg', strength_mg: 250,
    atc_code: 'M01AE02', max_daily_mg_adult: 1250, min_age_years: 16, safety_classes: ['nsaid'], pregnancy: 'avoid',
  }, [1, 'tablet', 'bid', 3], AFTER_FOOD),
  // ---- mouth preparations ----
  drug('chlorhexidine-012-mouthwash', {
    generic_name: 'Chlorhexidine gluconate 0.12%', generic_name_ar: 'كلورهيكسيدين جلوكونات ٠٫١٢٪', brand_names: ['Peridex'], form: 'mouthwash', route: 'oromucosal',
    strength: '0.12%', atc_code: 'A01AB03', min_age_years: 6, safety_classes: ['chlorhexidine'],
  }, [15, 'ml', 'bid', 7], RINSE),
  drug('chlorhexidine-02-mouthwash', {
    generic_name: 'Chlorhexidine gluconate 0.2%', generic_name_ar: 'كلورهيكسيدين جلوكونات ٠٫٢٪', brand_names: ['Corsodyl'], form: 'mouthwash', route: 'oromucosal',
    strength: '0.2%', atc_code: 'A01AB03', min_age_years: 6, safety_classes: ['chlorhexidine'],
  }, [10, 'ml', 'bid', 7], RINSE),
  drug('chlorhexidine-1-gel', {
    generic_name: 'Chlorhexidine gluconate 1% gel', generic_name_ar: 'جل كلورهيكسيدين جلوكونات ١٪', brand_names: ['Corsodyl gel'], form: 'gel', route: 'oromucosal',
    strength: '1%', atc_code: 'A01AB03', safety_classes: ['chlorhexidine'],
  }, [1, 'application', 'bid', 7], ['Apply to the gums or the socket after brushing.', 'يوضع على اللثة أو مكان الخلع بعد تنظيف الأسنان.']),
  drug('benzydamine-015-mouthwash', {
    generic_name: 'Benzydamine hydrochloride', generic_name_ar: 'بنزيدامين هيدروكلوريد', brand_names: ['Difflam', 'Tantum Verde'], form: 'mouthwash', route: 'oromucosal',
    strength: '0.15%', atc_code: 'A01AD02', min_age_years: 6, safety_classes: [],
  }, [15, 'ml', 'tid', 7], ['Rinse or gargle for 30 seconds, then spit out.', 'مضمضة أو غرغرة لمدة ٣٠ ثانية ثم البصق.']),
  drug('miconazole-2-oral-gel', {
    generic_name: 'Miconazole oral gel', generic_name_ar: 'جل ميكونازول الفموي', brand_names: ['Daktarin'], form: 'gel', route: 'oromucosal', strength: '20 mg/g',
    atc_code: 'A01AB09', safety_classes: ['azole'], pregnancy: 'caution',
  }, [2.5, 'ml', 'qid', 7], ['After meals; keep in the mouth on the sore areas as long as possible before swallowing.', 'بعد الوجبات؛ يبقى في الفم على المناطق المصابة أطول وقت ممكن قبل البلع.']),
  drug('nystatin-100000-suspension', {
    generic_name: 'Nystatin', generic_name_ar: 'نيستاتين', brand_names: ['Mycostatin'], form: 'suspension', route: 'oromucosal', strength: '100,000 units/mL',
    atc_code: 'A07AA02', safety_classes: [],
  }, [1, 'ml', 'qid', 7], ['After meals; rinse around the mouth and hold before swallowing.', 'بعد الوجبات؛ يدار في الفم ويبقى قليلًا قبل البلع.']),
  drug('triamcinolone-01-oral-paste', {
    generic_name: 'Triamcinolone acetonide oral paste', generic_name_ar: 'معجون تريامسينولون الفموي', brand_names: ['Kenalog in Orabase'], form: 'paste', route: 'oromucosal',
    strength: '0.1%', atc_code: 'A01AC01', safety_classes: ['corticosteroid'],
  }, [1, 'application', 'tid', 5], ['Dab a thin layer on the ulcer after meals and at bedtime; do not rub in.', 'ضع طبقة رقيقة على القرحة بعد الوجبات وقبل النوم دون فرك.']),
  drug('lidocaine-2-gel', {
    generic_name: 'Lidocaine 2% gel', generic_name_ar: 'جل ليدوكايين ٢٪', brand_names: ['Xylocaine'], form: 'gel', route: 'oromucosal', strength: '2%',
    atc_code: 'N01BB02', safety_classes: ['local_anaesthetic'],
  }, [1, 'application', 'qid', 3], ['Apply a small amount to the sore area; do not eat until the numbness wears off.', 'ضع كمية صغيرة على المنطقة المؤلمة؛ لا تأكل حتى يزول التخدير.']),
  drug('sodium-fluoride-5000-toothpaste', {
    generic_name: 'Sodium fluoride 1.1% toothpaste (5000 ppm)', generic_name_ar: 'معجون فلورايد الصوديوم ١٫١٪ (٥٠٠٠ جزء في المليون)', brand_names: ['Duraphat 5000'],
    form: 'paste', route: 'topical', strength: '5000 ppm', atc_code: 'A01AA01', min_age_years: 16, safety_classes: ['fluoride'],
  }, [1, 'application', 'at_bedtime', 90], [
    'Brush for two minutes at bedtime, spit out, do not rinse; nothing to eat or drink for 30 minutes.',
    'نظف الأسنان لمدة دقيقتين قبل النوم، ابصق ولا تشطف؛ لا أكل ولا شرب لمدة ٣٠ دقيقة.',
  ]),
  drug('aciclovir-5-cream', {
    generic_name: 'Aciclovir 5% cream', generic_name_ar: 'كريم أسيكلوفير ٥٪', brand_names: ['Zovirax'], form: 'cream', route: 'topical', strength: '5%',
    atc_code: 'D06BB03', safety_classes: ['antiviral'],
  }, [1, 'application', 'q4h', 5], ['Apply to the cold sore while awake, starting at the first tingle.', 'يوضع على قرحة البرد أثناء الاستيقاظ، من أول إحساس بالوخز.']),
  // ---- systemic antifungal / antiviral ----
  drug('fluconazole-50-capsule', {
    generic_name: 'Fluconazole', generic_name_ar: 'فلوكونازول', brand_names: ['Diflucan'], form: 'capsule', route: 'oral', strength: '50 mg', strength_mg: 50,
    atc_code: 'J02AC01', max_daily_mg_adult: 400, safety_classes: ['azole'], pregnancy: 'avoid',
  }, [1, 'capsule', 'once_daily', 7], ['Once a day.', 'مرة يوميًا.']),
  drug('aciclovir-400-tablet', {
    generic_name: 'Aciclovir', generic_name_ar: 'أسيكلوفير', brand_names: ['Zovirax'], form: 'tablet', route: 'oral', strength: '400 mg', strength_mg: 400,
    atc_code: 'J05AB01', max_daily_mg_adult: 4000, safety_classes: ['antiviral'], pregnancy: 'caution',
  }, [1, 'tablet', 'tid', 5], ['Drink plenty of water. Complete the course.', 'اشرب كمية كافية من الماء. أكمل الكورس.']),
]);

/** RX13: the dental list for one organisation (insert-only, as that organisation). */
export const seedDentalDrugs = async (organizationId: string): Promise<void> => {
  await seedEntries(organizationId, DENTAL_DRUG_SEED);
};

// The same seeder for every dental slug — it runs once per organisation however many of them it holds.
for (const slug of DENTAL_SPECIALTY_SLUGS) registerSpecialtySeeder(slug, seedDentalDrugs);
