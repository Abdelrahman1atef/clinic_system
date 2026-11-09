import type { TFunction } from 'i18next';
import type { PrescriptionItem, PrintLanguage, SkippedLine } from '../../api/prescriptions';
import type { AllergyStatus, Warning } from './safety';

/**
 * 053 (MVP v1.51 §28): how a prescription line and a warning read — on screen in the reader's language, on the print in the
 * prescription's (`t` fixed to it). Generic names stay Latin on the print (D6, MOH 2017); the Arabic name is shown on screen
 * next to it.
 */

/** A decimal without trailing zeros ("0.5", "15"), in Latin digits (doses are read by the pharmacy). */
export const amount = (value: number | null | undefined): string => (value === null || value === undefined ? '' : String(Math.round(value * 100) / 100));

/** "Amoxicillin 500 mg · Capsule". */
export const drugLine = (item: Pick<PrescriptionItem, 'generic_name' | 'strength' | 'form'>, t: TFunction): string =>
  [item.strength ? `${item.generic_name} ${item.strength}` : item.generic_name, t(`prescriptions.forms.${item.form}`)].join(' · ');

/**
 * The parts of a dose line, in reading order: "1 capsule", "three times a day", "5 days", "quantity: 15 capsules", and "when needed: ..." for a PRN line. The print sets each part
 * as its own text (so a right-to-left run can never carry the first number to the far end), the screen joins them with " · ".
 */
export const doseParts = (
  item: Pick<PrescriptionItem, 'dose' | 'dose_unit' | 'frequency' | 'duration_days' | 'quantity' | 'quantity_unit' | 'prn' | 'prn_reason'>,
  t: TFunction,
): string[] => [
  `${amount(item.dose)} ${t(`prescriptions.units.${item.dose_unit}`)}`,
  t(`prescriptions.frequencies.${item.frequency}`),
  ...(item.frequency !== 'stat' && item.duration_days ? [t('prescriptions.item.days', { count: item.duration_days })] : []),
  ...(item.quantity !== null && item.quantity_unit ? [`${t('prescriptions.item.quantity')}: ${amount(item.quantity)} ${t(`prescriptions.quantity_units.${item.quantity_unit}`)}`] : []),
  ...(item.prn ? [t('prescriptions.item.when_needed', { reason: item.prn_reason ?? '' })] : []),
];

/** "1 capsule · three times a day · 5 days · 15 capsules" (PRN and single doses say so). */
export const doseLine = (
  item: Pick<PrescriptionItem, 'dose' | 'dose_unit' | 'frequency' | 'duration_days' | 'quantity' | 'quantity_unit' | 'prn' | 'prn_reason'>,
  t: TFunction,
): string => doseParts(item, t).join(' · ');

/** The directions in the print language, the other language when that one is empty. */
export const directionsOf = (item: Pick<PrescriptionItem, 'instructions_en' | 'instructions_ar'>, language: PrintLanguage): string | null =>
  (language === 'ar' ? item.instructions_ar || item.instructions_en : item.instructions_en || item.instructions_ar) || null;

/**
 * One warning as a sentence: the rule's text with the drug, the class (translated) and the patient's entry. Phase 1b (RX21): a
 * pregnancy or breastfeeding warning raised by the dated flag (no condition text to quote) has its own wording (`<rule>_flag`).
 */
export const warningText = (warning: Warning, t: TFunction): string =>
  t(`prescriptions.warnings.${warning.rule}${warning.params.flag ? '_flag' : ''}`, {
    ...warning.params,
    class: warning.params.class ? t(`prescriptions.classes.${warning.params.class}`) : '',
  });

/**
 * The allergies line of the panel and the print: the list, or — phase 1b (RX21) — "None known" when the patient said so, else
 * "Not recorded".
 */
export const allergiesLine = (allergies: readonly string[], t: TFunction, status?: AllergyStatus | null): string =>
  allergies.length > 0 ? allergies.join(' · ') : t(status === 'none_known' ? 'prescriptions.panel.allergies_none_known' : 'prescriptions.panel.allergies_none');

/** Phase 1b (RX18, RX19): the lines of a set or a repeat that could not go on the new draft, as one sentence. */
export const skippedText = (skipped: readonly SkippedLine[], t: TFunction): string =>
  t('prescriptions.sets.skipped', {
    count: skipped.length,
    drugs: skipped.map((s) => `${s.generic_name} (${t(`prescriptions.sets.skip_reasons.${s.reason}`)})`).join(', '),
  });
