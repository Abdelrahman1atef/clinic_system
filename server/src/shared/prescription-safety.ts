import { foldSearchText } from './arabic';

/**
 * 053 (MVP v1.51 §28 RX9–RX10): the prescription safety table — pure functions, mirrored line by line in
 * `client/src/components/prescriptions/safety.ts` and pinned by `tests/fixtures/prescription-safety-reference.json`
 * (both sides run it). It only ever **warns** (D5): a *high* warning needs one recorded *Issue anyway*; *caution* and *info*
 * need nothing. Refusals (controlled or inactive entries, no items, an inactive patient) are the service's, never here.
 * Phase 1b adds the allergy status (RX21: *unknown* → caution), the dated pregnancy flag (stale after 42 weeks → info) and the
 * child's weight checks (RX14: no or old weight → caution; mg/kg outside the entry's range, above its daily maximum or a dose
 * above the adult single dose → high).
 *
 * The patient's lists are free text, usually "English / العربية" pairs (`medical-options.ts`): an entry matches a group
 * when one of the group's terms occurs in it, both folded (`foldSearchText` — case, alef forms, ta marbuta, diacritics).
 * The rule content is a draft for clinical review (owner item, `docs/todo-later.md` *053*); the module flag
 * `core.prescriptions` keeps prescribing off until it is signed.
 */

export const SAFETY_CLASSES = [
  'penicillin', 'beta_lactam', 'cephalosporin', 'macrolide', 'lincosamide', 'nitroimidazole', 'tetracycline', 'nsaid', 'paracetamol',
  'azole', 'antiviral', 'chlorhexidine', 'corticosteroid', 'local_anaesthetic', 'fluoride',
] as const;
export type SafetyClass = (typeof SAFETY_CLASSES)[number];

export const SEVERITIES = ['info', 'caution', 'high'] as const;
export type Severity = (typeof SEVERITIES)[number];

export type PregnancyAdvice = 'none' | 'caution' | 'avoid';

/**
 * `no_allergies` was phase 1a's info on an empty list (no "none known" then); phase 1b reads the allergy status instead
 * (`allergy_unknown`) — the rule stays named for prescriptions issued before it.
 */
export type WarningRule =
  | 'allergy_class' | 'allergy_cross' | 'interaction' | 'condition' | 'pregnancy' | 'breastfeeding' | 'duplicate_class' | 'duplicate_course'
  | 'max_daily' | 'max_unknown' | 'min_age' | 'not_checked' | 'no_allergies' | 'heart_valve' | 'insurance_no_diagnosis' | 'insurance_card_expired'
  | 'allergy_unknown' | 'pregnancy_confirm' | 'weight_missing' | 'weight_stale' | 'paed_dose_range' | 'paed_daily_max' | 'paed_single_max';

/** §7 Patient.allergy_status (RX21). */
export type AllergyStatus = 'unknown' | 'none_known' | 'listed';
/** §7 Patient.pregnancy_status (RX21). */
export type PregnancyFlag = 'pregnant' | 'breastfeeding';

export interface SafetyItem {
  /** The line's position in the prescription (1–10). */
  position: number;
  generic_name: string;
  safety_classes: readonly string[];
  /** Typed by hand (no catalogue entry): the class checks cannot run (info "not checked"). */
  free_text: boolean;
  /** The daily total in mg (`shared/dose.ts dailyMg`), or `null` when the strength does not tell it. */
  daily_mg: number | null;
  /** Phase 1b: mg in one dose (`shared/dose.ts mgPerDose`), or `null` when the strength does not tell it. */
  single_mg: number | null;
  max_daily_mg_adult: number | null;
  min_age_years: number | null;
  pregnancy: PregnancyAdvice;
  /** Phase 1b (RX14): the entry's paediatric limits — mg/kg a dose (range), mg/kg a day, the adult single dose in mg. */
  paed_mg_per_kg_dose_min: number | null;
  paed_mg_per_kg_dose_max: number | null;
  paed_max_mg_per_kg_day: number | null;
  paed_max_single_mg: number | null;
}

/** An issued, not cancelled course of the patient still running today (RX9). */
export interface RunningCourse {
  number: string;
  generic_name: string;
  safety_classes: readonly string[];
  /** Last day of the course, `YYYY-MM-DD`. */
  ends_on: string;
}

export interface SafetyInput {
  allergies: readonly string[];
  chronic_conditions: readonly string[];
  current_medications: readonly string[];
  /** Whole years at the visit date; `null` when the date of birth is unknown (no age checks). */
  age_years: number | null;
  items: readonly SafetyItem[];
  running_courses: readonly RunningCourse[];
  payment_route: 'cash' | 'insurance';
  /** Diagnoses linked to the prescription (RX5). */
  diagnosis_count: number;
  /** Insurance route: the coverage card expired before today. */
  coverage_expired: boolean;
  /** Phase 1b (RX21): what the patient said about allergies — an empty list is only "none" when `none_known`. */
  allergy_status: AllergyStatus;
  /** Phase 1b (RX21): the dated flag of a female patient, and how many days ago it was recorded (`null` = no date). */
  pregnancy_status: PregnancyFlag | null;
  pregnancy_recorded_days: number | null;
  /** Phase 1b (RX14): the latest intake weight in kg and its age in days (`null` = none recorded). */
  weight_kg: number | null;
  weight_age_days: number | null;
}

export interface Warning {
  /** Stable for one draft: what an *Issue anyway* acknowledges (RX10). */
  key: string;
  severity: Severity;
  /** The line's position, or `null` for the whole prescription. */
  item: number | null;
  rule: WarningRule;
  /** Values for the translated text (`prescriptions.warnings.<rule>`). */
  params: Record<string, string>;
}

/** An adult dose check applies from this age (children are dosed by weight in phase 1b, RX14). */
export const ADULT_FROM_YEARS = 12;
/** No tetracycline under this age (tooth staining). */
export const TETRACYCLINE_MIN_YEARS = 8;
/** Phase 1b (RX21): a pregnancy flag recorded longer ago than 42 weeks is ignored (info "confirm"). */
export const PREGNANCY_FLAG_MAX_DAYS = 42 * 7;
/** Phase 1b (RX14): a child's weight older than this is not dosed by (caution "record weight"). */
export const WEIGHT_MAX_AGE_DAYS = 30;

// ---- term tables (draft content — clinician review pending) ----------------------------------------------------------

interface AllergyGroup {
  terms: readonly string[];
  classes: readonly SafetyClass[];
  /** Classes with a known cross-reactivity: a caution, not a high warning. */
  cross?: readonly SafetyClass[];
}

export const ALLERGY_GROUPS: readonly AllergyGroup[] = [
  { terms: ['penicillin', 'بنسلين', 'amoxicillin', 'اموكسيسيلين', 'amoxil', 'augmentin', 'اوجمنتين', 'co-amoxiclav'], classes: ['penicillin'], cross: ['cephalosporin'] },
  { terms: ['beta-lactam', 'beta lactam', 'بيتا لاكتام'], classes: ['beta_lactam'] },
  { terms: ['cephalosporin', 'سيفالوسبورين', 'cefalexin', 'cephalexin', 'سيفالكسين', 'keflex', 'cefuroxime'], classes: ['cephalosporin'], cross: ['penicillin'] },
  { terms: ['macrolide', 'erythromycin', 'اريثروميسين', 'azithromycin', 'ازيثروميسين', 'zithromax', 'clarithromycin', 'كلاريثروميسين', 'klacid'], classes: ['macrolide'] },
  { terms: ['clindamycin', 'كليندامايسين', 'dalacin'], classes: ['lincosamide'] },
  { terms: ['metronidazole', 'ميترونيدازول', 'flagyl', 'فلاجيل'], classes: ['nitroimidazole'] },
  { terms: ['tetracycline', 'تتراسيكلين', 'doxycycline', 'دوكسيسيكلين', 'minocycline'], classes: ['tetracycline'] },
  {
    terms: ['nsaid', 'ibuprofen', 'ايبوبروفين', 'brufen', 'بروفين', 'aspirin', 'اسبرين', 'diclofenac', 'ديكلوفيناك', 'voltaren', 'فولتارين', 'naproxen', 'نابروكسين', 'مضادات الالتهاب'],
    classes: ['nsaid'],
  },
  { terms: ['paracetamol', 'acetaminophen', 'باراسيتامول', 'panadol', 'بنادول'], classes: ['paracetamol'] },
  { terms: ['fluconazole', 'فلوكونازول', 'miconazole', 'ميكونازول', 'daktarin', 'ketoconazole'], classes: ['azole'] },
  { terms: ['aciclovir', 'acyclovir', 'اسيكلوفير', 'zovirax'], classes: ['antiviral'] },
  { terms: ['chlorhexidine', 'كلورهيكسيدين'], classes: ['chlorhexidine'] },
  { terms: ['corticosteroid', 'cortisone', 'كورتيزون', 'triamcinolone', 'hydrocortisone', 'prednisolone'], classes: ['corticosteroid'] },
  { terms: ['lidocaine', 'lignocaine', 'ليدوكايين', 'benzocaine', 'بنزوكايين', 'articaine', 'local anaesthetic', 'local anesthetic', 'مخدر موضعي'], classes: ['local_anaesthetic'] },
  { terms: ['fluoride', 'فلورايد'], classes: ['fluoride'] },
];

export type ConditionId = 'kidney' | 'peptic_ulcer' | 'bleeding' | 'asthma' | 'liver' | 'heart_valve' | 'pregnancy' | 'breastfeeding';

export const CONDITION_TERMS: Readonly<Record<ConditionId, readonly string[]>> = {
  kidney: ['kidney', 'renal', 'ckd', 'dialysis', 'الكلى', 'كلوي'],
  peptic_ulcer: ['peptic', 'gastric ulcer', 'stomach ulcer', 'duodenal', 'قرحة'],
  bleeding: ['bleeding disorder', 'haemophilia', 'hemophilia', 'von willebrand', 'نزف', 'هيموفيليا', 'سيولة الدم'],
  asthma: ['asthma', 'ربو'],
  liver: ['liver', 'hepat', 'cirrhosis', 'الكبد', 'كبدي'],
  heart_valve: ['heart valve', 'valve', 'prosthetic', 'endocarditis', 'صمام', 'شغاف'],
  pregnancy: ['pregnan', 'حامل', 'الحمل'],
  breastfeeding: ['breastfeed', 'breast-feed', 'lactat', 'رضاعة', 'مرضع'],
};

export type MedicationId = 'anticoagulant' | 'antiplatelet' | 'methotrexate' | 'lithium' | 'ace_arb_diuretic' | 'statin';

export const MEDICATION_TERMS: Readonly<Record<MedicationId, readonly string[]>> = {
  anticoagulant: [
    'warfarin', 'وارفارين', 'marevan', 'coumadin', 'apixaban', 'eliquis', 'rivaroxaban', 'xarelto', 'dabigatran', 'pradaxa', 'edoxaban', 'heparin',
    'enoxaparin', 'anticoagul', 'مميع', 'ابيكسابان', 'ريفاروكسابان',
  ],
  antiplatelet: ['clopidogrel', 'كلوبيدوجريل', 'plavix', 'بلافيكس', 'ticagrelor', 'brilinta', 'prasugrel', 'aspirin', 'اسبرين', 'antiplatelet'],
  methotrexate: ['methotrexate', 'ميثوتريكسات'],
  lithium: ['lithium', 'ليثيوم'],
  ace_arb_diuretic: [
    'lisinopril', 'enalapril', 'ramipril', 'captopril', 'perindopril', 'losartan', 'valsartan', 'candesartan', 'irbesartan', 'telmisartan', 'furosemide',
    'lasix', 'hydrochlorothiazide', 'thiazide', 'spironolactone', 'diuretic', 'مدر للبول', 'ليزينوبريل', 'لوسارتان', 'فالسارتان',
  ],
  statin: ['simvastatin', 'سيمفاستاتين', 'atorvastatin', 'اتورفاستاتين', 'lipitor', 'ليبيتور', 'zocor'],
};

interface InteractionRule {
  medication: MedicationId;
  classes: readonly SafetyClass[];
  severity: Severity;
  /** Only these drugs of the class (folded generic name contains one), e.g. clarithromycin, not azithromycin. */
  names?: readonly string[];
}

export const INTERACTIONS: readonly InteractionRule[] = [
  { medication: 'anticoagulant', classes: ['nitroimidazole', 'azole', 'nsaid'], severity: 'high' },
  { medication: 'antiplatelet', classes: ['nsaid'], severity: 'high' },
  { medication: 'methotrexate', classes: ['nsaid'], severity: 'high' },
  { medication: 'lithium', classes: ['nsaid'], severity: 'high' },
  { medication: 'lithium', classes: ['nitroimidazole'], severity: 'caution' },
  { medication: 'ace_arb_diuretic', classes: ['nsaid'], severity: 'caution' },
  { medication: 'statin', classes: ['macrolide'], severity: 'high', names: ['clarithromycin', 'erythromycin'] },
];

interface ConditionRule {
  condition: ConditionId;
  classes: readonly SafetyClass[];
  severity: Severity;
}

export const CONDITION_RULES: readonly ConditionRule[] = [
  { condition: 'kidney', classes: ['nsaid'], severity: 'high' },
  { condition: 'peptic_ulcer', classes: ['nsaid'], severity: 'high' },
  { condition: 'bleeding', classes: ['nsaid'], severity: 'high' },
  { condition: 'asthma', classes: ['nsaid'], severity: 'caution' },
  { condition: 'liver', classes: ['paracetamol'], severity: 'caution' },
];

/** Two lines (or a line and a running course) of one of these classes are a duplicate (RX9). */
export const DUPLICATE_CLASSES: readonly SafetyClass[] = [
  'penicillin', 'cephalosporin', 'macrolide', 'lincosamide', 'nitroimidazole', 'tetracycline', 'nsaid', 'paracetamol', 'azole', 'antiviral', 'chlorhexidine',
];

// ---- evaluation --------------------------------------------------------------------------------------------------------

const folded = (terms: readonly string[]) => terms.map((t) => foldSearchText(t));
const FOLDED_ALLERGIES = ALLERGY_GROUPS.map((g) => ({ ...g, terms: folded(g.terms) }));
const FOLDED_CONDITIONS = Object.fromEntries(Object.entries(CONDITION_TERMS).map(([id, terms]) => [id, folded(terms)])) as Record<ConditionId, string[]>;
const FOLDED_MEDICATIONS = Object.fromEntries(Object.entries(MEDICATION_TERMS).map(([id, terms]) => [id, folded(terms)])) as Record<MedicationId, string[]>;

const mentions = (entry: string, terms: readonly string[]): boolean => {
  const text = foldSearchText(entry);
  return terms.some((term) => term !== '' && text.includes(term));
};

/** The first entry of a list naming one of the terms, or `undefined`. */
const entryNaming = (entries: readonly string[], terms: readonly string[]): string | undefined => entries.find((e) => mentions(e, terms));

const SEVERITY_RANK: Readonly<Record<Severity, number>> = { high: 0, caution: 1, info: 2 };

/** High first, then by line (the whole prescription first), then by key — one fixed order on both sides. */
export const sortWarnings = (warnings: readonly Warning[]): Warning[] =>
  [...warnings].sort(
    (a, b) => SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity] || (a.item ?? 0) - (b.item ?? 0) || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0),
  );

const sharedClass = (classes: readonly string[], wanted: readonly string[]): string | undefined => wanted.find((c) => classes.includes(c));

const formatNumber = (value: number): string => String(Math.round(value * 100) / 100);

/** RX9: every warning of a draft, sorted (`sortWarnings`). */
export const evaluate = (input: SafetyInput): Warning[] => {
  const found = new Map<string, Warning>();
  const add = (warning: Warning) => {
    if (!found.has(warning.key)) found.set(warning.key, warning);
  };
  const conditionEntry = (id: ConditionId) => entryNaming(input.chronic_conditions, FOLDED_CONDITIONS[id]);
  // Pregnancy and breastfeeding: the chronic-condition text (1a), or the dated flag (1b) — a pregnancy flag older than 42 weeks
  // is ignored and said once ("confirm").
  const flagStale = input.pregnancy_status === 'pregnant' && input.pregnancy_recorded_days !== null && input.pregnancy_recorded_days > PREGNANCY_FLAG_MAX_DAYS;
  const pregnantEntry = conditionEntry('pregnancy');
  const breastfeedingEntry = conditionEntry('breastfeeding');
  const pregnant = pregnantEntry !== undefined || (input.pregnancy_status === 'pregnant' && !flagStale);
  const breastfeeding = breastfeedingEntry !== undefined || input.pregnancy_status === 'breastfeeding';
  /** The text entry named in the warning, or the flag when only the flag tells it. */
  const pregnancyParams = (entry: string | undefined, flag: PregnancyFlag): Record<string, string> => (entry !== undefined ? { with: entry } : { with: '', flag });
  const adult = input.age_years === null || input.age_years >= ADULT_FROM_YEARS;
  // RX14: a child (under 12) is dosed by weight — the intake weight of the last 30 days.
  const child = !adult;
  const weight = input.weight_kg !== null && input.weight_kg > 0 && input.weight_age_days !== null && input.weight_age_days <= WEIGHT_MAX_AGE_DAYS ? input.weight_kg : null;
  const byWeight = (item: SafetyItem) => item.paed_mg_per_kg_dose_min !== null || item.paed_mg_per_kg_dose_max !== null;

  input.items.forEach((item, index) => {
    const pos = item.position;
    const drug = item.generic_name;
    if (item.free_text) {
      add({ key: `not_checked:${pos}`, severity: 'info', item: pos, rule: 'not_checked', params: { drug } });
      return;
    }
    const classes = item.safety_classes;

    // Allergies: a class match is high; a known cross-reactivity a caution.
    for (const entry of input.allergies) {
      for (const group of FOLDED_ALLERGIES) {
        if (!mentions(entry, group.terms)) continue;
        const hit = sharedClass(classes, group.classes);
        if (hit) {
          add({ key: `allergy_class:${pos}:${hit}`, severity: 'high', item: pos, rule: 'allergy_class', params: { drug, class: hit, with: entry } });
          continue;
        }
        const cross = sharedClass(classes, group.cross ?? []);
        if (cross) add({ key: `allergy_cross:${pos}:${cross}`, severity: 'caution', item: pos, rule: 'allergy_cross', params: { drug, class: cross, with: entry } });
      }
    }

    // Current medications.
    const name = foldSearchText(drug);
    for (const rule of INTERACTIONS) {
      const hit = sharedClass(classes, rule.classes);
      if (!hit || (rule.names && !rule.names.some((n) => name.includes(n)))) continue;
      const entry = entryNaming(input.current_medications, FOLDED_MEDICATIONS[rule.medication]);
      if (entry) add({ key: `interaction:${pos}:${rule.medication}`, severity: rule.severity, item: pos, rule: 'interaction', params: { drug, class: hit, with: entry } });
    }

    // Chronic conditions.
    for (const rule of CONDITION_RULES) {
      const hit = sharedClass(classes, rule.classes);
      if (!hit) continue;
      const entry = conditionEntry(rule.condition);
      if (entry) add({ key: `condition:${pos}:${rule.condition}`, severity: rule.severity, item: pos, rule: 'condition', params: { drug, class: hit, with: entry } });
    }

    // Pregnancy and breastfeeding (the chronic-condition text, or the dated flag of phase 1b).
    if (pregnant && (classes.includes('tetracycline') || item.pregnancy !== 'none')) {
      const severity: Severity = classes.includes('tetracycline') || item.pregnancy === 'avoid' ? 'high' : 'caution';
      add({ key: `pregnancy:${pos}`, severity, item: pos, rule: 'pregnancy', params: { drug, ...pregnancyParams(pregnantEntry, 'pregnant') } });
    }
    if (breastfeeding && item.pregnancy === 'avoid') {
      add({ key: `breastfeeding:${pos}`, severity: 'caution', item: pos, rule: 'breastfeeding', params: { drug, ...pregnancyParams(breastfeedingEntry, 'breastfeeding') } });
    }

    // Age: the entry's minimum, and no tetracycline under 8.
    const minAge = Math.max(item.min_age_years ?? 0, classes.includes('tetracycline') ? TETRACYCLINE_MIN_YEARS : 0);
    if (input.age_years !== null && minAge > 0 && input.age_years < minAge) {
      add({ key: `min_age:${pos}`, severity: 'high', item: pos, rule: 'min_age', params: { drug, min: formatNumber(minAge) } });
    }

    // Adult daily maximum (a missing maximum is said, never guessed).
    if (adult && item.daily_mg !== null) {
      if (item.max_daily_mg_adult === null) add({ key: `max_unknown:${pos}`, severity: 'info', item: pos, rule: 'max_unknown', params: { drug } });
      else if (item.daily_mg > item.max_daily_mg_adult) {
        add({
          key: `max_daily:${pos}`, severity: 'high', item: pos, rule: 'max_daily',
          params: { drug, daily: formatNumber(item.daily_mg), max: formatNumber(item.max_daily_mg_adult) },
        });
      }
    }

    // RX14: a child's dose — never above the adult single dose; with a recent weight, mg/kg inside the entry's range and its
    // daily maximum (without one, the whole prescription says so once, below).
    if (child && item.single_mg !== null && item.paed_max_single_mg !== null && item.single_mg > item.paed_max_single_mg) {
      add({
        key: `paed_single_max:${pos}`, severity: 'high', item: pos, rule: 'paed_single_max',
        params: { drug, mg: formatNumber(item.single_mg), max: formatNumber(item.paed_max_single_mg) },
      });
    }
    if (child && weight !== null && byWeight(item) && item.single_mg !== null) {
      const perKg = item.single_mg / weight;
      const min = item.paed_mg_per_kg_dose_min;
      const max = item.paed_mg_per_kg_dose_max;
      if ((min !== null && perKg < min) || (max !== null && perKg > max)) {
        add({
          key: `paed_dose_range:${pos}`, severity: 'high', item: pos, rule: 'paed_dose_range',
          params: { drug, mg_per_kg: formatNumber(perKg), min: min === null ? '' : formatNumber(min), max: max === null ? '' : formatNumber(max) },
        });
      }
    }
    if (child && weight !== null && item.daily_mg !== null && item.paed_max_mg_per_kg_day !== null && item.daily_mg / weight > item.paed_max_mg_per_kg_day) {
      add({
        key: `paed_daily_max:${pos}`, severity: 'high', item: pos, rule: 'paed_daily_max',
        params: { drug, mg_per_kg: formatNumber(item.daily_mg / weight), max: formatNumber(item.paed_max_mg_per_kg_day) },
      });
    }

    // Duplicates: an earlier line of the same class, then a course still running.
    for (const earlier of input.items.slice(0, index)) {
      if (earlier.free_text) continue;
      const hit = sharedClass(classes, DUPLICATE_CLASSES.filter((c) => earlier.safety_classes.includes(c)));
      if (hit) add({ key: `duplicate_class:${pos}:${hit}`, severity: 'high', item: pos, rule: 'duplicate_class', params: { drug, class: hit, with: earlier.generic_name } });
    }
    for (const course of input.running_courses) {
      const hit = sharedClass(classes, DUPLICATE_CLASSES.filter((c) => course.safety_classes.includes(c)));
      if (hit) {
        add({
          key: `duplicate_course:${pos}:${hit}`, severity: 'high', item: pos, rule: 'duplicate_course',
          params: { drug, class: hit, with: course.generic_name, until: course.ends_on, number: course.number },
        });
      }
    }
  });

  const valve = conditionEntry('heart_valve');
  if (valve) add({ key: 'heart_valve', severity: 'info', item: null, rule: 'heart_valve', params: { with: valve } });
  // RX21: an empty list means "none" only when the patient said so (`none_known`); otherwise nobody asked yet.
  if (input.allergies.length === 0 && input.allergy_status !== 'none_known') {
    add({ key: 'allergy_unknown', severity: 'caution', item: null, rule: 'allergy_unknown', params: {} });
  }
  if (flagStale) add({ key: 'pregnancy_confirm', severity: 'info', item: null, rule: 'pregnancy_confirm', params: { days: String(input.pregnancy_recorded_days) } });
  // RX14: a child with a weight-dosed line and no weight of the last 30 days — *Record weight*.
  if (child && input.items.some((item) => !item.free_text && byWeight(item)) && weight === null) {
    if (input.weight_kg === null || input.weight_age_days === null) add({ key: 'weight_missing', severity: 'caution', item: null, rule: 'weight_missing', params: {} });
    else add({ key: 'weight_stale', severity: 'caution', item: null, rule: 'weight_stale', params: { days: String(input.weight_age_days) } });
  }
  if (input.payment_route === 'insurance') {
    if (input.diagnosis_count === 0) add({ key: 'insurance_no_diagnosis', severity: 'caution', item: null, rule: 'insurance_no_diagnosis', params: {} });
    if (input.coverage_expired) add({ key: 'insurance_card_expired', severity: 'caution', item: null, rule: 'insurance_card_expired', params: {} });
  }

  return sortWarnings([...found.values()]);
};

/** RX10: the high warnings' keys — what *Issue anyway* must acknowledge. */
export const highKeys = (warnings: readonly Warning[]): string[] => warnings.filter((w) => w.severity === 'high').map((w) => w.key);

/** RX10: the high warnings not acknowledged (an empty list lets the prescription be issued). */
export const unacknowledged = (warnings: readonly Warning[], acknowledged: readonly string[]): Warning[] =>
  warnings.filter((w) => w.severity === 'high' && !acknowledged.includes(w.key));
