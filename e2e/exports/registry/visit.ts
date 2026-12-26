import type { ExportSpec } from '../lib/spec';
import { CLINIC, PRINTING_USER, both } from './common';

/** The visit documents (§29) and the prescription (§28). */
const FIXED_EN = 'This is a medical report. It is not a sick leave and does not grant leave from work.';
const FIXED_AR = 'هذا تقرير طبي وليس إجازة مرضية ولا يمنح إجازة من العمل';

const medicalBase: Omit<ExportSpec, 'id' | 'title'> = {
  size: 'A4',
  direction: 'bilingual',
  required: both('Medical report', 'تقرير طبي', 'MR-2026-00001', 'Sara Ali', 'سارة علي', 'Dina Doctor', 'SCFHS-12345', 'The patient attended today.', 'راجعت المريضة اليوم', FIXED_EN, FIXED_AR),
  identifiers: ['MR-2026-00001', 'P-00001', 'SCFHS-12345'],
  samples: {
    en: [{ text: 'The patient attended today.', side: 'left' }, { text: 'راجعت المريضة اليوم', side: 'right' }],
    ar: [{ text: 'The patient attended today.', side: 'left' }, { text: 'راجعت المريضة اليوم', side: 'right' }],
  },
  footer: 'full',
  clinic: CLINIC,
  user: PRINTING_USER,
  letterhead: true,
  pages: 1,
  forbidden: ['QR', 'verification code', 'رمز التحقق', 'rest days', 'أيام الراحة'],
};

export const registry: ExportSpec[] = [
  { ...medicalBase, id: 'medical-report', title: 'Medical report (§29)' },
  { ...medicalBase, id: 'medical-report-sample', title: 'Medical report, wording not confirmed', marks: { sample: true } },
  {
    ...medicalBase,
    id: 'medical-report-cancelled',
    title: 'Medical report, cancelled',
    marks: { cancelled: true },
    required: both('Medical report', 'MR-2026-00001', 'Sara Ali', 'Issued on the wrong visit', FIXED_EN, FIXED_AR),
    pages: undefined,
    allowShortLastPage: true,
  },
  {
    id: 'review-notice',
    title: 'Review notice (§29)',
    size: 'A4',
    direction: 'bilingual',
    required: both('Review notice', 'إشعار مراجعة', 'Sara Ali', 'سارة علي', 'Dina Doctor', 'Please return for a review on 19 November 2026.', 'Check the filling'),
    samples: { en: [{ text: 'Please return for a review on 19 November 2026.', side: 'left' }], ar: [{ text: 'Please return for a review on 19 November 2026.', side: 'left' }] },
    footer: 'full',
    clinic: CLINIC,
    user: PRINTING_USER,
    letterhead: true,
    pages: 1,
    forbidden: ['QR', 'verification code'],
  },
  {
    id: 'detailed-report',
    // measured on the rendered document: it is two sheets (three for the statement), and the page-2/3 snapshots
    // below hold the pages the suite used to ignore
    pages: 2,
    title: "Detailed doctor's report (§29)",
    size: 'A4',
    direction: 'bilingual',
    required: both('Detailed doctor', 'Sara Ali', 'سارة علي', 'ENC-00001', 'Dina Doctor', 'Pain on the upper right side', 'Deep caries.', 'K02.1', 'Composite filling', 'RX-2026-00001', 'Amoxicillin', 'Lab result'),
    tables: [
      { name: 'diagnoses', headers: { en: ['Code', 'Name', 'Certainty', 'Teeth'], ar: ['Code', 'Name', 'Certainty', 'Teeth'] } },
    ],
    footer: 'full',
    clinic: CLINIC,
    user: PRINTING_USER,
    letterhead: true,
    allowShortLastPage: true,
    forbidden: ['unit_price', 'balance'],
  },
  {
    id: 'prescription',
    title: 'Prescription (§28)',
    size: 'A5',
    direction: 'language',
    // planner decision of 2026-11-08: Western digits on every line of a prescription, the footer and the dates included (Latin drug names and doses, read by a pharmacist; one digit system, FR-003)
    digits: 'latin',
    required: {
      en: ['RX-2026-00001', 'Sara Ali', 'Amoxicillin 500 mg', 'Dina Doctor', 'SCFHS-12345', 'Complete the full course.'],
      ar: ['RX-2026-00001', 'سارة علي', 'Amoxicillin 500 mg', 'دينا', 'SCFHS-12345', 'أكمل الكورس كاملًا.'],
    },
    identifiers: ['RX-2026-00001', 'SCFHS-12345'],
    samples: { en: [{ text: 'Complete the full course.', side: 'left' }], ar: [{ text: 'أكمل الكورس كاملًا.', side: 'right' }] },
    footer: 'full',
    clinic: CLINIC,
    user: PRINTING_USER,
    letterhead: true,
    pages: 1,
  },
  {
    id: 'prescription-long',
    // measured on the rendered document: it is two sheets (three for the statement), and the page-2/3 snapshots
    // below hold the pages the suite used to ignore
    pages: 2,
    title: 'Prescription, the longest note and direction, a PRN reason, three diagnoses (§28, A5 fit)',
    size: 'A5',
    direction: 'language',
    // planner decision of 2026-11-08: Western digits on every line of a prescription, the footer and the dates included (Latin drug names and doses, read by a pharmacist; one digit system, FR-003)
    digits: 'latin',
    required: {
      en: ['RX-2026-00001', 'Sara Ali', 'Amoxicillin 500 mg', 'Dina Doctor', 'SCFHS-12345', 'Paracetamol 500 mg'],
      ar: ['RX-2026-00001', 'سارة علي', 'Amoxicillin 500 mg', 'دينا', 'SCFHS-12345', 'Paracetamol 500 mg'],
    },
    identifiers: ['RX-2026-00001', 'SCFHS-12345'],
    footer: 'full',
    clinic: CLINIC,
    user: PRINTING_USER,
    letterhead: true,
  },
  {
    id: 'prescription-many',
    // measured on the rendered document: it is two sheets (three for the statement), and the page-2/3 snapshots
    // below hold the pages the suite used to ignore
    pages: 2,
    title: 'Prescription, six medicines (§28, A5 fit)',
    size: 'A5',
    direction: 'language',
    // planner decision of 2026-11-08: Western digits on every line of a prescription, the footer and the dates included (Latin drug names and doses, read by a pharmacist; one digit system, FR-003)
    digits: 'latin',
    required: {
      en: ['RX-2026-00001', 'Sara Ali', 'Amoxicillin 500 mg', 'Dina Doctor', 'SCFHS-12345'],
      ar: ['RX-2026-00001', 'سارة علي', 'Amoxicillin 500 mg', 'دينا', 'SCFHS-12345'],
    },
    identifiers: ['RX-2026-00001', 'SCFHS-12345'],
    footer: 'full',
    clinic: CLINIC,
    user: PRINTING_USER,
    letterhead: true,
  },
];
