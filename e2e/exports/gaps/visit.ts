import type { Gap } from '../known-gaps';

/** Gaps of the visit documents and the prescription. */
export const gaps: Gap[] = [
  // Amendment A4 FR-001: no PDF has a footer yet - one shared page footer (page x of y, clinic, printed-on, the printing user) for every page shell.
  { id: '*', check: 'footer', tranche: 3, reason: 'no PDF has a footer: page x of y, the clinic, the printed-on date and the printing user (FR-001)' },
  // Found by the first run of the harness (2026-11-06): a one-medicine A5 prescription runs onto a second page that holds the prescriber, the signature and the stamp.
  { id: 'prescription', lang: 'en', check: 'layout', tranche: 4, reason: 'the prescriber, signature and stamp block runs onto a second A5 page' },
  { id: 'prescription', lang: 'ar', check: 'layout', tranche: 4, reason: 'the prescriber, signature and stamp block runs onto a second A5 page' },
  // The Arabic prescription's medicine lines and title are set against the left margin while the headings sit against the right.
  { id: 'prescription', lang: 'ar', check: 'direction', tranche: 4, reason: 'the medicine and instruction lines are left-aligned in an Arabic prescription' },
  // One digit system per document (FR-003): the date is Arabic-Indic while the age is Western.
  { id: 'prescription', lang: 'ar', check: 'digits', tranche: 3, reason: 'Arabic-Indic date next to a Western age (FR-003)' },

  // ---- Arabic text engine (tranche 3b, Amendment A8)
  ...(['en', 'ar'] as const).map((lang): Gap => ({ id: 'detailed-report', lang, check: 'spaces', tranche: '3b', reason: 'the space before "في" is dropped on the page: "تسوس في" is drawn and read as "تسوسفي" (react-pdf RTL run with Cairo)' })),
];
