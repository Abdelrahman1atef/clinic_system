import type { Drug } from '../../api/drug-catalog';
import type { DoseLimits, Dosing, DrugRoute, ItemInput, PrescriptionItem } from '../../api/prescriptions';
import type { SetItemInput } from '../../api/prescription-sets';
import {
  defaultMgPerKg, doseFromWeight, dosedByWeight, quantityFor, type DoseFrequency, type DoseUnit, type DrugForm, type QuantityUnit, type WeightDose,
} from './dose';

/**
 * 053 (MVP v1.51 §28 RX6): a line as the editor holds it — text for the number fields, the catalogue entry it came from (or none
 * for a typed drug), and whether the quantity was changed by hand (otherwise it follows `quantityFor` as the dose, frequency or
 * days change). Phase 1b (RX14): a child's weight dose (`mg_per_kg`) and the entry's limits the hint computes with.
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
  /** Phase 1b (RX14): a child's weight dose in mg/kg ('' = not dosed by weight). */
  mg_per_kg: string;
  /** Phase 1b (RX14): the catalogue entry's strength and paediatric limits — what the child-dose hint computes with. */
  limits: DoseLimits | null;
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
  mg_per_kg: text(item.mg_per_kg),
  limits: item.limits ?? null,
});

/** RX14: an entry's strength and paediatric limits, as a line keeps them. */
export const limitsOfDrug = (drug: Drug): DoseLimits => ({
  strength_mg: drug.strength_mg,
  strength_per_ml: drug.strength_per_ml,
  paed_mg_per_kg_dose_min: drug.paed_mg_per_kg_dose_min,
  paed_mg_per_kg_dose_max: drug.paed_mg_per_kg_dose_max,
  paed_max_mg_per_kg_day: drug.paed_max_mg_per_kg_day,
  paed_max_single_mg: drug.paed_max_single_mg,
});

/**
 * RX14: a child's dose of a line from the weight — its mg/kg (else the entry's starting one), mL rounded to 0.5 for a liquid,
 * capped at the adult single dose; `null` for an adult, without a weight of the last 30 days, or for an entry not dosed by weight.
 */
export const weightDoseOf = (
  line: Pick<LineDraft, 'limits' | 'form' | 'frequency' | 'mg_per_kg'>,
  dosing: Dosing | null | undefined,
): (WeightDose & { mg_per_kg: number }) | null => {
  if (!dosing?.child || !dosing.weight_fresh || dosing.weight_kg === null || !line.limits || !line.form || !line.frequency || !dosedByWeight(line.limits)) {
    return null;
  }
  const perKg = numberOf(line.mg_per_kg) ?? defaultMgPerKg(line.limits, line.frequency);
  if (perKg === null) return null;
  const dose = doseFromWeight({
    weight_kg: dosing.weight_kg,
    mg_per_kg: perKg,
    form: line.form,
    strength_mg: line.limits.strength_mg,
    strength_per_ml: line.limits.strength_per_ml,
    max_single_mg: line.limits.paed_max_single_mg,
  });
  return dose ? { ...dose, mg_per_kg: perKg } : null;
};

/** RX6: a catalogue entry picked — its defaults fill the line; RX14: a child weighed in the last 30 days gets the weight dose. */
export const lineOfDrug = (drug: Drug, dosing?: Dosing | null): LineDraft => {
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
    mg_per_kg: '',
    limits: limitsOfDrug(drug),
  };
  const weighed = weightDoseOf(line, dosing);
  const dosed: LineDraft = weighed ? { ...line, dose: String(weighed.dose), dose_unit: weighed.dose_unit, mg_per_kg: String(weighed.mg_per_kg) } : line;
  return { ...dosed, ...computedQuantity(dosed) };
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
  mg_per_kg: '',
  limits: null,
});

const orNull = (value: string) => (value.trim() === '' ? null : value.trim());

/** The request shape of a line (the server copies a catalogue entry's identity again, RX6). */
export const inputOfLine = (line: LineDraft): ItemInput => ({
  ...(line.drug_catalog_item_id
    ? { drug_catalog_item_id: line.drug_catalog_item_id, mg_per_kg: numberOf(line.mg_per_kg) }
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

/**
 * Phase 1b (RX18): a line as a set keeps it — the catalogue entry by id (or the typed drug) and its regimen; no quantity (it
 * follows the regimen when the set is used) and a child's mg/kg so the dose is worked out again from the next child's weight.
 */
export const setItemOfLine = (line: LineDraft): SetItemInput => ({
  ...(line.drug_catalog_item_id
    ? { drug_catalog_item_id: line.drug_catalog_item_id, ...(numberOf(line.mg_per_kg) !== null ? { mg_per_kg: numberOf(line.mg_per_kg) } : {}) }
    : { generic_name: orNull(line.generic_name), form: line.form || null, strength: orNull(line.strength), route: line.route }),
  dose: numberOf(line.dose),
  dose_unit: line.dose_unit || null,
  frequency: line.frequency || null,
  duration_days: line.frequency === 'stat' ? null : numberOf(line.duration_days),
  ...(line.prn ? { prn: true, prn_reason: orNull(line.prn_reason) } : {}),
  instructions_en: orNull(line.instructions_en),
  instructions_ar: orNull(line.instructions_ar),
});
