/**
 * 026 US5 (D21, FR-044, FR-045, R31): the column catalogue a patient-import file is checked against — the same
 * source of truth the client reads (`GET /patient-imports`) to build the downloadable template and to label a row's
 * values in the preview. `key` is one of `patient.constants.ts` `PATIENT_CREATE_FIELDS` (plus `previous_file_number`,
 * 026's own addition) so a ready row's `values` can be passed to `patientRepository.create` almost unchanged.
 */
export interface ImportColumn {
  key: string;
  heading_en: string;
  heading_ar: string;
  required: boolean;
  example: string;
  format?: 'date' | 'list' | 'phone' | 'enum';
  /** For `format: 'enum'` — the accepted values (the client shows them as a hint). */
  values?: readonly string[];
  /** Extra headings (any language/casing) accepted besides `heading_en` / `heading_ar`. */
  aliases?: readonly string[];
}

export const IMPORT_COLUMNS: readonly ImportColumn[] = [
  { key: 'first_name', heading_en: 'First Name', heading_ar: 'الاسم الأول', required: true, example: 'John', aliases: ['name', 'first'] },
  { key: 'last_name', heading_en: 'Last Name', heading_ar: 'اسم العائلة', required: true, example: 'Smith', aliases: ['surname', 'last', 'family name'] },
  { key: 'first_name_ar', heading_en: 'First Name (Arabic)', heading_ar: 'الاسم الأول (عربي)', required: false, example: 'جون' },
  { key: 'last_name_ar', heading_en: 'Last Name (Arabic)', heading_ar: 'اسم العائلة (عربي)', required: false, example: 'سميث' },
  { key: 'middle_name', heading_en: 'Middle Name', heading_ar: 'الاسم الأوسط', required: false, example: 'Michael' },
  { key: 'middle_name_ar', heading_en: 'Middle Name (Arabic)', heading_ar: 'الاسم الأوسط (عربي)', required: false, example: 'مايكل' },
  { key: 'phone', heading_en: 'Phone', heading_ar: 'رقم الهاتف', required: true, example: '+966500000001', format: 'phone', aliases: ['mobile', 'mobile number', 'cell phone'] },
  { key: 'phone_secondary', heading_en: 'Secondary Phone', heading_ar: 'رقم هاتف إضافي', required: false, example: '+966500000002', format: 'phone' },
  { key: 'whatsapp_number', heading_en: 'WhatsApp Number', heading_ar: 'رقم واتساب', required: false, example: '+966500000003', format: 'phone' },
  { key: 'email', heading_en: 'Email', heading_ar: 'البريد الإلكتروني', required: false, example: 'john@example.com', aliases: ['e-mail'] },
  { key: 'date_of_birth', heading_en: 'Date of Birth', heading_ar: 'تاريخ الميلاد', required: false, example: '1990-04-02', format: 'date', aliases: ['dob', 'birth date'] },
  { key: 'gender', heading_en: 'Gender', heading_ar: 'الجنس', required: false, example: 'male', format: 'enum', values: ['male', 'female', 'other'], aliases: ['sex'] },
  { key: 'national_id', heading_en: 'National ID', heading_ar: 'الهوية الوطنية', required: false, example: '1234567890', aliases: ['id number'] },
  { key: 'nationality', heading_en: 'Nationality', heading_ar: 'الجنسية', required: false, example: 'SA' },
  { key: 'address', heading_en: 'Address', heading_ar: 'العنوان', required: false, example: '123 Main St' },
  { key: 'city', heading_en: 'City', heading_ar: 'المدينة', required: false, example: 'Riyadh' },
  { key: 'blood_type', heading_en: 'Blood Type', heading_ar: 'فصيلة الدم', required: false, example: 'O+', format: 'enum', values: ['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'] },
  { key: 'emergency_contact_name', heading_en: 'Emergency Contact Name', heading_ar: 'اسم جهة الاتصال في الطوارئ', required: false, example: 'Jane Smith' },
  { key: 'emergency_contact_phone', heading_en: 'Emergency Contact Phone', heading_ar: 'هاتف جهة الاتصال في الطوارئ', required: false, example: '+966500000004', format: 'phone' },
  { key: 'emergency_contact_relation', heading_en: 'Emergency Contact Relation', heading_ar: 'صلة جهة الاتصال', required: false, example: 'Spouse' },
  { key: 'preferred_language', heading_en: 'Preferred Language', heading_ar: 'اللغة المفضلة', required: false, example: 'en', format: 'enum', values: ['en', 'ar'] },
  { key: 'occupation', heading_en: 'Occupation', heading_ar: 'المهنة', required: false, example: 'Teacher' },
  {
    key: 'referral_source', heading_en: 'Referral Source', heading_ar: 'مصدر الإحالة', required: false, example: 'walk_in', format: 'enum',
    values: ['walk_in', 'social_media', 'referral', 'insurance', 'advertising', 'other'],
  },
  { key: 'medical_notes', heading_en: 'Medical Notes', heading_ar: 'ملاحظات طبية', required: false, example: 'None' },
  { key: 'allergies', heading_en: 'Allergies', heading_ar: 'الحساسية', required: false, example: 'Penicillin; Latex', format: 'list' },
  { key: 'chronic_conditions', heading_en: 'Chronic Conditions', heading_ar: 'الأمراض المزمنة', required: false, example: 'Diabetes', format: 'list' },
  { key: 'current_medications', heading_en: 'Current Medications', heading_ar: 'الأدوية الحالية', required: false, example: 'Metformin', format: 'list' },
  { key: 'previous_file_number', heading_en: 'Previous File Number', heading_ar: 'رقم الملف السابق', required: false, example: 'F-00123' },
  { key: 'registration_date', heading_en: 'Registration Date', heading_ar: 'تاريخ التسجيل', required: false, example: '2024-01-15', format: 'date' },
];

export const REQUIRED_IMPORT_COLUMNS = IMPORT_COLUMNS.filter((c) => c.required).map((c) => c.key);
export const LIST_IMPORT_COLUMNS = IMPORT_COLUMNS.filter((c) => c.format === 'list').map((c) => c.key);
export const DATE_IMPORT_COLUMNS = IMPORT_COLUMNS.filter((c) => c.format === 'date').map((c) => c.key);
export const PHONE_IMPORT_COLUMNS = IMPORT_COLUMNS.filter((c) => c.format === 'phone').map((c) => c.key);

/**
 * 026 US5: how long an `applying` import may go without progress before it is *considered* orphaned. On its own this
 * is not evidence of anything - a run waiting its turn behind other imports, or between two retry attempts, ages just
 * the same while a healthy worker holds it - so it is only ever read together with the facts that do establish it: see
 * `orphanReasonOf`.
 */
export const APPLY_IDLE_MINUTES = 15;

/**
 * The codes stored in `patient_imports.failure_reason` and shown to the holder (`patient_import.failure.<code>`).
 * A code, not a sentence: the client owns the wording, in both languages.
 */
export const FAILURE_JOB_FAILED = 'job_failed';
export const FAILURE_QUEUE_UNAVAILABLE = 'queue_unavailable';
/** The queue holds no job for this import at all, so nothing was ever going to run it. */
export const FAILURE_NO_JOB = 'no_job';
/**
 * The job is queued but no process owns the import queue, so nothing was going to pick it up. Said only when the
 * ownership claim says so - never inferred from a timestamp, because a timestamp cannot tell a busy worker from an
 * absent one.
 */
export const FAILURE_NO_WORKER = 'no_worker';

/** FR-045, §7 rules 15–16: hard limits on the uploaded file (checked by the request validator). */
export const IMPORT_MAX_ROWS = 10_000;
export const IMPORT_MAX_COLUMNS = 60;
export const IMPORT_MAX_CELL_LENGTH = 1_000;
export const IMPORT_MAX_FILE_NAME_LENGTH = 255;

/** R32: a chunk's size when applying — each in its own transaction. */
export const APPLY_CHUNK_SIZE = 250;

/** FR-050: a preview not applied within this many hours is discarded automatically. */
export const PREVIEW_EXPIRY_HOURS = 24;

/** FR-049: an applied/failed import may be undone within this many days, once. */
export const UNDO_WINDOW_DAYS = 30;

/** R32: apply retries this many times before the import is marked `failed`. */
export const APPLY_MAX_ATTEMPTS = 3;

/** FR-045: a holder may preview at most this many files an hour (the `import-preview` rate-limit bucket). */
export const IMPORT_PREVIEW_RATE_LIMIT = 10;
export const IMPORT_PREVIEW_RATE_WINDOW_SECONDS = 3600;

export const IMPORT_ROWS_PAGE_SIZE = 50;
