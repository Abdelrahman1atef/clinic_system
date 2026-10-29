/**
 * 026 US5 (R31, T051): pure functions — no Express, no Prisma — that turn a raw uploaded sheet (`header: string[]`,
 * `rows: string[][]`) into checked rows ready to store on `patient_imports.rows`. Heading recognition (EN/AR),
 * normalisation (Arabic-Indic digits, `;` lists, two date formats) and the row's field checks (reusing
 * `patient.rules.ts` — the same rules `POST /patients` enforces) all live here so `patient-import.rows.unit.test.ts`
 * can exercise every case without a database.
 */
import { IMPORT_COLUMNS, LIST_IMPORT_COLUMNS, DATE_IMPORT_COLUMNS, PHONE_IMPORT_COLUMNS, type ImportColumn } from './patient-import.constants';
import * as rules from '../patient/patient.rules';
import { canonicalPhoneOf } from '../patient/patient.rules';
import type { DuplicateCandidate } from './patient-import.repository';

export interface RuleFailure {
  key: string;
  params?: Record<string, string | number>;
}

export interface HeaderRecognition {
  /** One entry per header cell — the column key it was recognised as, or `null` (ignored). */
  columns: (string | null)[];
  /** Headings the file carried that were not recognised. */
  ignored: string[];
  /** Required columns (`first_name`, `last_name`, `phone`) missing from the file. */
  missing: string[];
}

const ARABIC_INDIC = '٠١٢٣٤٥٦٧٨٩';

/** Arabic-Indic digits (٠-٩) become ASCII digits; every other character is untouched. */
export const normalizeDigits = (value: string): string => value.replace(/[٠-٩]/g, (d) => String(ARABIC_INDIC.indexOf(d)));

const fold = (value: string): string => value.trim().toLowerCase();

const COLUMN_BY_HEADING = (() => {
  const map = new Map<string, string>();
  for (const col of IMPORT_COLUMNS) {
    map.set(fold(col.heading_en), col.key);
    map.set(col.heading_ar.trim(), col.key);
    for (const alias of col.aliases ?? []) map.set(fold(alias), col.key);
  }
  return map;
})();

/** EN/AR heading recognition (case-insensitive for Latin headings; Arabic headings compared as given). */
export const recognizeHeader = (header: readonly string[]): HeaderRecognition => {
  const columns: (string | null)[] = [];
  const ignored: string[] = [];
  const seen = new Set<string>();
  for (const cell of header) {
    const key = COLUMN_BY_HEADING.get(fold(cell)) ?? COLUMN_BY_HEADING.get(cell.trim()) ?? null;
    // A heading recognised twice counts as ignored the second time (its column was already taken).
    if (key && !seen.has(key)) {
      seen.add(key);
      columns.push(key);
    } else {
      columns.push(null);
      ignored.push(cell);
    }
  }
  const missing = IMPORT_COLUMNS.filter((c) => c.required && !seen.has(c.key)).map((c) => c.key);
  return { columns, ignored, missing };
};

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const DMY_DATE = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/;

/** `YYYY-MM-DD` or `DD/MM/YYYY` (Arabic-Indic digits already normalised) → ISO, or `null` when unparseable. */
export const normalizeDate = (raw: string): string | null => {
  const value = raw.trim();
  const iso = ISO_DATE.exec(value);
  if (iso) return value;
  const dmy = DMY_DATE.exec(value);
  if (dmy) {
    const [, d, m, y] = dmy;
    return `${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`;
  }
  return null;
};

/** `;`-separated list cell → trimmed non-empty items. */
export const parseList = (raw: string): string[] => raw.split(';').map((v) => v.trim()).filter(Boolean);

/** One recognised row's values, normalised — `key -> trimmed string` (list/date fields converted; empty cells dropped). */
export const normalizeRow = (header: HeaderRecognition, cells: readonly string[]): Record<string, string> => {
  const values: Record<string, string> = {};
  header.columns.forEach((key, i) => {
    if (!key) return;
    const raw = (cells[i] ?? '').trim();
    if (raw === '') return;
    if (PHONE_IMPORT_COLUMNS.includes(key)) {
      values[key] = normalizeDigits(raw);
    } else if (DATE_IMPORT_COLUMNS.includes(key)) {
      const normalized = normalizeDate(normalizeDigits(raw));
      values[key] = normalized ?? raw; // kept as-is when unparseable — checkRowValues refuses it
    } else if (LIST_IMPORT_COLUMNS.includes(key)) {
      values[key] = parseList(raw).join(';');
    } else {
      values[key] = raw;
    }
  });
  return values;
};

export interface RowCheckOptions {
  /** The branch's dialling country (ISO 3166-1 alpha-2), for canonicalising the phone. */
  country: string | null;
  /**
   * 048 (MVP v1.46 §7 rule 15): the clinic's today (`YYYY-MM-DD`, its organisation's time zone), worked out once per
   * preview — no date of birth or registration date may be after it.
   */
  today: string;
}

export interface RowCheckResult {
  incomplete: boolean;
  reasons: RuleFailure[];
  /** The canonical phone (for duplicate matching), or `null` when the phone could not be canonicalised. */
  canonicalPhone: string | null;
}

const ARABIC_ONLY = /^[؀-ۿ\s]+$/;
const LATIN_LETTER = /[A-Za-z]/;

/** FR-046 (D21): an English first/last name is required — a name with no Latin letters at all is refused. */
const checkEnglishName = (value: string | undefined, field: string): RuleFailure | null => {
  const required = rules.checkRequiredName(value, field, 100);
  if (required) return required;
  if (!LATIN_LETTER.test(value as string) || ARABIC_ONLY.test((value as string).trim())) {
    return { key: 'patient_import.reason.name_not_english', params: { field } };
  }
  return null;
};

/**
 * R31 (D21): every field check `POST /patients` applies, with date of birth and gender relaxed — missing marks the
 * row *Ready — incomplete* instead of refusing it; present-but-invalid values still refuse the row either way.
 */
export const checkRowValues = (values: Record<string, string>, options: RowCheckOptions): RowCheckResult => {
  const reasons: RuleFailure[] = [];
  const push = (failure: RuleFailure | null) => {
    if (failure) reasons.push(failure);
  };

  push(checkEnglishName(values.first_name, 'first_name'));
  push(checkEnglishName(values.last_name, 'last_name'));
  push(rules.checkPhoneFormat(values.phone, 'phone', true));
  push(rules.checkOptionalString(values.first_name_ar, 'first_name_ar', 100));
  push(rules.checkOptionalString(values.last_name_ar, 'last_name_ar', 100));
  push(rules.checkPhoneFormat(values.phone_secondary, 'phone_secondary', false));
  push(rules.checkPhoneFormat(values.whatsapp_number, 'whatsapp_number', false));
  push(rules.checkEmail(values.email, 'email'));
  push(rules.checkNationality(values.nationality, 'nationality'));
  push(rules.checkBloodType(values.blood_type, 'blood_type'));
  push(rules.checkPreferredLanguage(values.preferred_language, 'preferred_language'));
  push(rules.checkReferralSource(values.referral_source, 'referral_source'));
  push(rules.checkPhoneFormat(values.emergency_contact_phone, 'emergency_contact_phone', false));
  push(rules.checkOptionalString(values.previous_file_number, 'previous_file_number', 50));

  // D21: present but invalid still refuses the row; missing marks it incomplete instead.
  const dobFailure = values.date_of_birth ? rules.checkDateOfBirth(values.date_of_birth, 'date_of_birth', true, options.today) : null;
  if (dobFailure) push(dobFailure);
  const genderFailure = values.gender ? rules.checkGender(values.gender, 'gender') : null;
  if (genderFailure) push(genderFailure);
  if (values.registration_date) push(rules.checkDateOfBirth(values.registration_date, 'registration_date', true, options.today));

  const incomplete = reasons.length === 0 && (!values.date_of_birth || !values.gender);
  const canonical = values.phone ? canonicalPhoneOf(values.phone, options.country) : null;
  return { incomplete, reasons, canonicalPhone: canonical };
};

/** The in-file duplicate key (phone + lower-cased first/last name) — two rows of the same file sharing it are
 * each other's duplicate (FR-046). `null` when the row has no canonical phone to key on. */
export const phoneNameKey = (canonicalPhone: string | null, first_name: string, last_name: string): string | null =>
  canonicalPhone ? `${canonicalPhone}|${first_name.trim().toLowerCase()}|${last_name.trim().toLowerCase()}` : null;

export const nameDobKey = (first_name: string, last_name: string, date_of_birth: string | undefined): string | null =>
  date_of_birth ? `${first_name.trim().toLowerCase()}|${last_name.trim().toLowerCase()}|${date_of_birth}` : null;

export type { ImportColumn };

// ---- duplicate matching against the database (R31, R32) --------------------------------------------------------

export interface RowMatch {
  kind: 'existing' | 'row';
  patient_id?: string;
  patient_number?: string;
  name?: string;
  row?: number;
  by: 'phone_name' | 'national_id' | 'name_dob';
}

export interface MatchIndex {
  byPhone: Map<string, DuplicateCandidate[]>;
  byNationalId: Map<string, DuplicateCandidate>;
  byNameDob: Map<string, DuplicateCandidate>;
}

/** An index of candidate patients (the repository's bounded `IN`/tuple query) for fast per-row lookup. */
export const buildIndex = (candidates: readonly DuplicateCandidate[]): MatchIndex => {
  const byPhone = new Map<string, DuplicateCandidate[]>();
  const byNationalId = new Map<string, DuplicateCandidate>();
  const byNameDob = new Map<string, DuplicateCandidate>();
  for (const c of candidates) {
    if (c.phone_normalized) byPhone.set(c.phone_normalized, [...(byPhone.get(c.phone_normalized) ?? []), c]);
    if (c.national_id) byNationalId.set(c.national_id, c);
    if (c.date_of_birth) byNameDob.set(`${c.first_name.trim().toLowerCase()}|${c.last_name.trim().toLowerCase()}|${c.date_of_birth.toISOString().slice(0, 10)}`, c);
  }
  return { byPhone, byNationalId, byNameDob };
};

/** FR-046: the existing patient one row matches, by national id, then canonical phone + name, then name + DOB. */
export const findExistingMatch = (values: Record<string, string>, canonicalPhone: string | null, index: MatchIndex): RowMatch | null => {
  if (values.national_id) {
    const c = index.byNationalId.get(values.national_id);
    if (c) return { kind: 'existing', patient_id: c.id, patient_number: c.patient_number, name: `${c.first_name} ${c.last_name}`, by: 'national_id' };
  }
  if (canonicalPhone) {
    const matches = index.byPhone.get(canonicalPhone) ?? [];
    const c = matches.find(
      (m) => m.first_name.trim().toLowerCase() === values.first_name.trim().toLowerCase() && m.last_name.trim().toLowerCase() === values.last_name.trim().toLowerCase()
    );
    if (c) return { kind: 'existing', patient_id: c.id, patient_number: c.patient_number, name: `${c.first_name} ${c.last_name}`, by: 'phone_name' };
  }
  if (values.date_of_birth) {
    const key = `${values.first_name.trim().toLowerCase()}|${values.last_name.trim().toLowerCase()}|${values.date_of_birth}`;
    const c = index.byNameDob.get(key);
    if (c) return { kind: 'existing', patient_id: c.id, patient_number: c.patient_number, name: `${c.first_name} ${c.last_name}`, by: 'name_dob' };
  }
  return null;
};
