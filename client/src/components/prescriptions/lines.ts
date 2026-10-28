import type { Drug } from '../../api/drug-catalog';
import type { DrugRoute, ItemInput, PrescriptionItem } from '../../api/prescriptions';
import { quantityFor, type DoseFrequency, type DoseUnit, type DrugForm, type QuantityUnit } from './dose';

/**
 * 053 (MVP v1.51 §28 RX6): a line as the editor holds it — text for the number fields, the catalogue entry it came from (or none
 * for a typed drug), and whether the quantity was changed by hand (otherwise it follows `quantityFor` as the dose, frequency or
 * days change).
 */
export interface LineDraft {
  key: string;
  drug_catalog_item_id: string | null;
  generic_name: string;
  generic_name_ar: string | null;
  form: DrugForm | '';
  strength: string;
  route: DrugRoute;
  dose: string;
  dose_unit: DoseUnit | '';
  frequency: DoseFrequency | '';
  prn: boolean;
  prn_reason: string;
  duration_days: string;
  quantity: string;
  quantity_unit: QuantityUnit | '';
  quantity_touched: boolean;
  instructions_en: string;
  instructions_ar: string;
  substitution_allowed: boolean;
}

let counter = 0;
const nextKey = () => {
  counter += 1;
  return `line-${counter}`;
};

const text = (value: number | null | undefined) => (value === null || value === undefined ? '' : String(value));
const numberOf = (value: string): number | null => {
  const n = Number(value.replace(',', '.'));
  return value.trim() === '' || !Number.isFinite(n) ? null : n;
};

/** The default quantity of a line, as text (empty when it cannot be told). */
const computedQuantity = (line: LineDraft): Pick<LineDraft, 'quantity' | 'quantity_unit'> => {
  const dose = numberOf(line.dose);
  if (!line.form || !line.dose_unit || !line.frequency || dose === null) return { quantity: '', quantity_unit: '' };
  const q = quantityFor({ dose, dose_unit: line.dose_unit, frequency: line.frequency, duration_days: numberOf(line.duration_days), form: line.form });
  return q ? { quantity: String(q.quantity), quantity_unit: q.unit } : { quantity: '', quantity_unit: '' };
};

/** A change to a line; the quantity follows the regimen until it is changed by hand. */
export const changeLine = (line: LineDraft, patch: Partial<LineDraft>): LineDraft => {
  const next = { ...line, ...patch };
  if ('quantity' in patch || 'quantity_unit' in patch) return { ...next, quantity_touched: true };
  return next.quantity_touched ? next : { ...next, ...computedQuantity(next) };
};

export const lineOfItem = (item: PrescriptionItem): LineDraft => ({
  key: item.id,
  drug_catalog_item_id: item.drug_catalog_item_id,
  generic_name: item.generic_name,
  generic_name_ar: item.generic_name_ar,
  form: item.form,
  strength: item.strength ?? '',
  route: item.route,
  dose: text(item.dose),
  dose_unit: item.dose_unit,
  frequency: item.frequency,
  prn: item.prn,
  prn_reason: item.prn_reason ?? '',
  duration_days: text(item.duration_days),
  quantity: text(item.quantity),
  quantity_unit: item.quantity_unit ?? '',
  quantity_touched: true,
  instructions_en: item.instructions_en ?? '',
  instructions_ar: item.instructions_ar ?? '',
  substitution_allowed: item.substitution_allowed,
});

/** RX6: a catalogue entry picked — its defaults fill the line. */
export const lineOfDrug = (drug: Drug): LineDraft => {
  const line: LineDraft = {
    key: nextKey(),
    drug_catalog_item_id: drug.id,
    generic_name: drug.generic_name,
    generic_name_ar: drug.generic_name_ar,
    form: drug.form,
    strength: drug.strength,
    route: drug.route,
    dose: text(drug.default_dose),
    dose_unit: drug.dose_unit ?? '',
    frequency: drug.default_frequency ?? '',
    prn: false,
    prn_reason: '',
    duration_days: text(drug.default_duration_days),
    quantity: '',
    quantity_unit: '',
    quantity_touched: false,
    instructions_en: drug.default_instructions_en ?? '',
    instructions_ar: drug.default_instructions_ar ?? '',
    substitution_allowed: true,
  };
  return { ...line, ...computedQuantity(line) };
};

/** A typed drug: the name only — the form, strength and regimen are typed next. */
export const lineOfTyped = (name: string): LineDraft => ({
  key: nextKey(),
  drug_catalog_item_id: null,
  generic_name: name,
  generic_name_ar: null,
  form: '',
  strength: '',
  route: 'oral',
  dose: '',
  dose_unit: '',
  frequency: '',
  prn: false,
  prn_reason: '',
  duration_days: '',
  quantity: '',
  quantity_unit: '',
  quantity_touched: false,
  instructions_en: '',
  instructions_ar: '',
  substitution_allowed: true,
});

const orNull = (value: string) => (value.trim() === '' ? null : value.trim());

/** The request shape of a line (the server copies a catalogue entry's identity again, RX6). */
export const inputOfLine = (line: LineDraft): ItemInput => ({
  ...(line.drug_catalog_item_id
    ? { drug_catalog_item_id: line.drug_catalog_item_id }
    : { generic_name: orNull(line.generic_name), form: line.form || null, strength: orNull(line.strength), route: line.route }),
  dose: numberOf(line.dose),
  dose_unit: line.dose_unit || null,
  frequency: line.frequency || null,
  prn: line.prn,
  prn_reason: line.prn ? orNull(line.prn_reason) : null,
  duration_days: line.frequency === 'stat' ? null : numberOf(line.duration_days),
  quantity: numberOf(line.quantity),
  quantity_unit: line.quantity_unit || null,
  instructions_en: orNull(line.instructions_en),
  instructions_ar: orNull(line.instructions_ar),
  substitution_allowed: line.substitution_allowed,
});
