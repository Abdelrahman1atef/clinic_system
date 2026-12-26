import type { ExportSpec } from '../lib/spec';
import { CLINIC, PRINTING_USER } from './common';

/**
 * The clinical documents: the dental chart, the periodontal exam, the stability report, the visit summary, the skin lesion summary and the photo consent form.
 * The text lists are the fixture's own values (`fixtures/clinical.ts`): the patient Sara Ali / سارة علي (P-00001), the visit and exam of 5 November 2026, the recall of 5 February 2027.
 * Where a line asks for what the document does not print yet (the exam / visit date, a long date, a letterhead), it is the spec that is right: the gap is in gaps/clinical.ts.
 */
const SARA = { en: 'Sara Ali', ar: 'سارة علي' };

const base = {
  size: 'A4' as const,
  direction: 'language' as const,
  footer: 'full' as const,
  clinic: CLINIC,
  user: PRINTING_USER,
  letterhead: true,
  identifiers: ['P-00001'],
};

export const registry: ExportSpec[] = [
  {
    ...base,
    id: 'chart-report',
    title: 'Dental chart report (FR-020)',
    // the per-tooth table's tooth codes (Universal) are identifiers: Western digits by FR-003
    identifiers: ['P-00001', '3', '14', '15', '19', '30'],
    required: {
      en: ['Dental chart report', SARA.en, 'P-00001', 'Tooth numbering: Universal', 'Conditions', 'Caries', 'Fracture', 'Pulpitis', 'Existing work', 'Filling', 'Crown', 'Root canal', 'Planned work', 'Scaling and polishing'],
      ar: ['تقرير مخطط الأسنان', SARA.ar, 'P-00001', 'ترقيم الأسنان: عالمي', 'الحالات', 'تسوس', 'كسر', 'التهاب اللب', 'الأعمال الحالية', 'حشوة', 'تاج', 'علاج العصب', 'الأعمال المخطط لها', 'Scaling and polishing'],
    },
    samples: {
      en: [{ text: 'Dental chart report', side: 'left' }, { text: 'Tooth numbering', side: 'left' }, { text: 'Planned work', side: 'left' }],
      ar: [{ text: 'تقرير مخطط الأسنان', side: 'right' }, { text: 'ترقيم الأسنان', side: 'right' }, { text: 'الأعمال المخطط لها', side: 'right' }],
    },
    // FR-020: a table of the teeth with their conditions, existing and planned work, not counts of teeth per condition (the header wording is provisional: the check needs a table to read)
    tables: [
      {
        name: 'teeth',
        headers: { en: ['Tooth number', 'Condition', 'Existing work', 'Planned work'], ar: ['رقم السن', 'الحالة', 'الأعمال الحالية', 'الأعمال المخطط لها'] },
      },
    ],
    pages: 1,
    forbidden: ['#'],
  },
  {
    ...base,
    id: 'perio-report',
    // measured on the rendered document: it is two sheets (three for the statement), and the page-2/3 snapshots
    // below hold the pages the suite used to ignore
    pages: 2,
    title: 'Periodontal exam report (FR-021)',
    // the readings table's tooth codes (the fixture's 22 teeth, Universal) are identifiers: Western digits by FR-003
    identifiers: ['P-00001', '2', '3', '4', '5', '6', '7', '8', '9', '10', '11', '12', '13', '14', '15', '18', '19', '20', '21', '28', '29', '30', '31'],
    required: {
      en: [
        'Periodontal exam report', SARA.en, 'P-00001', 'Tooth numbering: Universal', '5 November 2026', 'Readings', 'Summary', 'Bleeding on probing', '24%', 'Mean probing depth', '3.2 mm', 'Staging and grading',
        'Periodontitis', 'Stage II', 'Generalised', 'Grade B', 'Recall', '3 months', '5 February 2027',
      ],
      ar: [
        'تقرير فحص دواعم السن', SARA.ar, 'P-00001', 'ترقيم الأسنان: عالمي', '٥ نوفمبر ٢٠٢٦', 'القراءات', 'الملخص', 'النزف عند الجسّ', 'متوسط عمق الجسّ', 'المرحلة والدرجة', 'التهاب دواعم السن',
        'المرحلة الثانية', 'عام', 'الدرجة B', 'الموعد التالي', 'أشهر', '٥ فبراير ٢٠٢٧',
      ],
    },
    samples: {
      en: [{ text: 'Periodontal exam report', side: 'left' }, { text: 'Readings', side: 'left' }, { text: 'Staging and grading', side: 'left' }],
      ar: [{ text: 'تقرير فحص دواعم السن', side: 'right' }, { text: 'القراءات', side: 'right' }, { text: 'المرحلة والدرجة', side: 'right' }],
    },
    // FR-021: the readings as a table with units (mm), not one count of sites per tooth (provisional header wording)
    tables: [
      {
        name: 'readings',
        headers: { en: ['Tooth number', 'Probing depth (mm)', 'Attachment loss (mm)'], ar: ['رقم السن', 'عمق الجسّ (مم)', 'فقد الارتباط (مم)'] },
      },
    ],
    forbidden: ['#'],
  },
  {
    ...base,
    id: 'stability-report',
    title: 'Stability report (FR-023)',
    required: {
      en: ['Stability report', SARA.en, 'P-00001', '5 November 2026', 'Staging and grading', 'Periodontitis', 'Stage II', 'Targets', 'Plaque < 20%', 'Bleeding on probing < 20%', 'No site ≥ 6 mm', 'Not met'],
      ar: ['تقرير الاستقرار', SARA.ar, 'P-00001', '٥ نوفمبر ٢٠٢٦', 'المرحلة والدرجة', 'التهاب دواعم السن', 'المرحلة الثانية', 'الأهداف', 'اللويحة أقل من ٢٠%', 'النزيف عند السبر أقل من ٢٠%', 'لم يتحقق'],
    },
    samples: {
      en: [{ text: 'Stability report', side: 'left' }, { text: 'Staging and grading', side: 'left' }, { text: 'Targets', side: 'left' }],
      ar: [{ text: 'تقرير الاستقرار', side: 'right' }, { text: 'المرحلة والدرجة', side: 'right' }, { text: 'الأهداف', side: 'right' }],
    },
    pages: 1,
  },
  {
    ...base,
    id: 'visit-summary',
    title: 'Visit summary report (FR-022)',
    required: {
      en: [
        'Visit summary report', SARA.en, 'P-00001', 'Tooth numbering: Universal', 'Dina Doctor', '5 November 2026', 'Chief complaint', 'Pain on the upper right side when chewing', 'Findings', 'Deep caries',
        'Irreversible pulpitis', 'Pain on biting', 'Procedures', 'Composite filling', 'Root canal treatment', 'SAR', 'Treatment plan', 'Follow-up', '19 November 2026', 'Prescriptions', 'RX-2026-00001',
        'Amoxicillin 500 mg',
      ],
      ar: [
        'تقرير ملخص الزيارة', SARA.ar, 'P-00001', 'ترقيم الأسنان: عالمي', 'دينا', '٥ نوفمبر ٢٠٢٦', 'الشكوى الرئيسية', 'ألم في الجهة العلوية اليمنى عند المضغ', 'النتائج السريرية', 'تسوس عميق',
        'التهاب اللب غير العكوس', 'ألم عند العض', 'الإجراءات', 'Composite filling', 'Root canal treatment', 'ر.س', 'خطة العلاج', 'المتابعة', '١٩ نوفمبر ٢٠٢٦', 'الوصفات', 'RX-2026-00001',
        'Amoxicillin 500 mg',
      ],
    },
    // the tooth codes (3, 14: Universal) are identifiers, and the prescription lines keep the prescription's Western digits (planner decision of 2026-11-08: the dose, the days and the quantity are read by a pharmacist)
    identifiers: ['P-00001', 'RX-2026-00001', '3', '14', '1', '5', '15', '500'],
    samples: {
      en: [{ text: 'Visit summary report', side: 'left' }, { text: 'Pain on the upper right side when chewing', side: 'left' }, { text: 'Findings', side: 'left' }],
      ar: [{ text: 'تقرير ملخص الزيارة', side: 'right' }, { text: 'ألم في الجهة العلوية اليمنى عند المضغ', side: 'right' }, { text: 'النتائج السريرية', side: 'right' }],
    },
    pages: 1,
    forbidden: ['#'],
  },
  {
    ...base,
    id: 'skin-summary',
    title: 'Skin lesion summary (038 DM10)',
    required: {
      en: ['Skin lesion summary', SARA.en, 'P-00001', 'Smile Clinic', 'Lesions', 'Trunk', 'Naevus (mole)', 'Papule', 'Plaque', 'Active', 'Resolved', 'Warning signs', 'No observation', 'Biopsies', 'Melanocytic naevus of trunk', '1 November 2026'],
      ar: ['ملخص الآفات الجلدية', SARA.ar, 'P-00001', 'عيادة الابتسامة', 'الآفات', 'الجذع', 'وحمة (شامة)', 'حطاطة', 'لويحة', 'قائمة', 'زالت', 'علامات خطر', 'لا توجد ملاحظة', 'الخزعات', 'وحمة صبغية في الجذع', '١ نوفمبر ٢٠٢٦'],
    },
    samples: {
      en: [{ text: 'Skin lesion summary', side: 'left' }, { text: 'Lesions', side: 'left' }, { text: 'Biopsies', side: 'left' }],
      ar: [{ text: 'ملخص الآفات الجلدية', side: 'right' }, { text: 'الآفات', side: 'right' }, { text: 'الخزعات', side: 'right' }],
    },
    // the header cells wrap in the narrow columns: the first word of each is what is found
    tables: [
      {
        name: 'lesions',
        headers: {
          en: ['No.', 'Body site', 'Type', 'Size (mm)', 'Status', 'Latest'],
          ar: ['الرقم', 'موضع الجسم', 'النوع', 'الحجم (مم)', 'الحالة', 'آخر'],
        },
      },
    ],
    pages: 1,
  },
  {
    ...base,
    id: 'photo-consent',
    title: 'Photo consent form (038 DM10)',
    required: {
      en: [
        'Consent to clinical photographs', SARA.en, 'P-00001', 'Smile Clinic', 'About this form', 'Your choices', 'Photographs for my medical record', 'Photographs for teaching', 'Photographs for publication',
        'Changing your mind', 'Signatures', 'Patient (or guardian)', 'Clinician', 'Date',
      ],
      ar: [
        'الموافقة على التصوير السريري', SARA.ar, 'P-00001', 'عيادة الابتسامة', 'عن هذا النموذج', 'اختياراتك', 'صور لملفي الطبي', 'صور للتعليم', 'صور للنشر', 'تغيير رأيك', 'التوقيعات',
        'المريض (أو وليّ الأمر)', 'الطبيب', 'التاريخ',
      ],
    },
    samples: {
      en: [
        { text: 'Consent to clinical photographs', side: 'left' }, { text: 'Used by the clinic for my care only.', side: 'left' }, { text: 'Shown to doctors and students, without my name where possible.', side: 'left' },
        { text: 'Signatures', side: 'left' },
      ],
      ar: [
        { text: 'الموافقة على التصوير السريري', side: 'right' }, { text: 'تستخدمها العيادة لرعايتي فقط', side: 'right' }, { text: 'تُعرض على الأطباء والطلاب، دون اسمي متى أمكن', side: 'right' },
        { text: 'التوقيعات', side: 'right' },
      ],
    },
    pages: 1,
    forbidden: ['QR'],
  },
  {
    ...base,
    id: 'plan-per-session',
    title: 'Treatment plan, per session, a cancelled item and a discount (FR-030)',
    required: {
      en: ['Treatment plan', SARA.en, 'P-00001', 'TP-2026-00007', 'Upper right rehabilitation', 'Crown', 'Composite filling', 'Root canal treatment', 'Scaling and polishing', 'Totals', 'Signatures'],
      ar: ['خطة العلاج', SARA.ar, 'P-00001', 'TP-2026-00007', 'Upper right rehabilitation', 'Crown', 'Composite filling', 'Root canal treatment', 'Scaling and polishing', 'الإجماليات', 'التوقيعات'],
    },
    identifiers: ['P-00001', 'TP-2026-00007', '14', '3', '15'],
    // not a cancelled document: the status column's word for the cancelled item is the word the cancelled mark uses, so the check is told to expect it
    marks: { cancelled: true },
    forbidden: ['#'],
  },
  {
    ...base,
    id: 'plan-fixed',
    title: 'Treatment plan, fixed price with phase amounts (FR-030)',
    required: {
      en: ['Treatment plan', SARA.en, 'P-00001', 'TP-2026-00008', 'Full mouth rehabilitation', 'Extraction', 'Implant', 'Agreed price', 'Amount by phase', 'Signatures'],
      ar: ['خطة العلاج', SARA.ar, 'P-00001', 'TP-2026-00008', 'Full mouth rehabilitation', 'Extraction', 'Implant', 'السعر المتفق عليه', 'المبلغ حسب المرحلة', 'التوقيعات'],
    },
    identifiers: ['P-00001', 'TP-2026-00008', '18', '19'],
    forbidden: ['#'],
  },
];
