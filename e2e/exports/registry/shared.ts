import type { ExportSpec } from '../lib/spec';
import { CLINIC, PRINTING_USER } from './common';

/**
 * The shared report primitives with the cases of FR-003 / A4: identifiers keep their digits and their order in both languages (the numeric file number, the previous file number,
 * an 8-digit mobile, a spaced international phone, tooth codes), a drug with its dose is never half converted, free text keeps what it holds, and a count opts in to local digits.
 */
export const registry: ExportSpec[] = [
  {
    id: 'shared-primitives',
    title: 'Shared primitives: identifiers, doses and free text (FR-003)',
    size: 'A4',
    direction: 'language',
    footer: 'full',
    clinic: CLINIC,
    user: PRINTING_USER,
    letterhead: false,
    pages: 1,
    required: {
      en: ['Digits and identifiers', 'File number', 'Previous file number', 'Phone', 'Mobile', 'Teeth', 'Medicine', 'Dose', 'Complaint', 'Visits this year', 'Pain for 3 days'],
      ar: ['اختبار الأرقام والمعرفات', 'رقم الملف', 'رقم الملف السابق', 'الهاتف', 'الجوال', 'الأسنان', 'الدواء', 'الجرعة', 'الشكوى', 'زيارات هذا العام'],
    },
    // the identifiers and verbatim fields: Western digits, whole, in order, in every language (the checks count them out of the digit rule)
    identifiers: {
      en: ['20260001', '1045', '+966 50 123 4567', '55123456', '16, 26', 'Amoxicillin 500 mg', 'Amoxicillin 500 mg · 3 times a day', '3 times a day', 'Pain for 3 days'],
      ar: ['20260001', '1045', '+966 50 123 4567', '55123456', '16, 26', 'Amoxicillin 500 mg', 'Amoxicillin 500 mg · 3 times a day', '3 times a day', 'ألم منذ 3 أيام'],
    },
    samples: {
      en: [{ text: 'Digits and identifiers', side: 'left' }],
      ar: [{ text: 'اختبار الأرقام والمعرفات', side: 'right' }],
    },
  },
];
