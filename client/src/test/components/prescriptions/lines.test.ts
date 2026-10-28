import { describe, it, expect } from 'vitest';
import { changeLine, inputOfLine, lineOfDrug, lineOfTyped, setItemOfLine, weightDoseOf } from '../../../components/prescriptions/lines';
import { amount, directionsOf, doseLine } from '../../../components/prescriptions/labels';
import i18n from '../../../i18n';
import { adultDosing, amoxicillin, amoxicillinSuspension, childDosing } from './fixtures';

/** 053 (MVP v1.51 §28 RX6): a line as the editor holds it — catalogue defaults, the following quantity, the request shape. */
describe('prescription lines', () => {
  it('fills a picked drug from its catalogue entry, quantity included (RX6)', () => {
    const line = lineOfDrug(amoxicillin);
    expect(line).toMatchObject({ drug_catalog_item_id: 'drug-amox', dose: '1', dose_unit: 'capsule', frequency: 'tid', duration_days: '5', quantity: '15', quantity_unit: 'capsule' });
    expect(line.instructions_ar).toBe('أكمل الكورس كاملًا.');
  });

  it('keeps the quantity on the regimen until it is changed by hand', () => {
    const line = changeLine(lineOfDrug(amoxicillin), { duration_days: '7' });
    expect(line.quantity).toBe('21');
    const touched = changeLine(line, { quantity: '20' });
    expect(changeLine(touched, { duration_days: '3' }).quantity).toBe('20');
  });

  it('sends a catalogue line by its id and a typed line by its name and form', () => {
    expect(inputOfLine(lineOfDrug(amoxicillin))).toMatchObject({ drug_catalog_item_id: 'drug-amox', dose: 1, frequency: 'tid', duration_days: 5, quantity: 15 });
    expect(inputOfLine(lineOfDrug(amoxicillin))).not.toHaveProperty('generic_name');
    const typed = changeLine(lineOfTyped('Salt rinse'), { form: 'mouthwash', dose: '10', dose_unit: 'ml', frequency: 'stat' });
    expect(inputOfLine(typed)).toMatchObject({ generic_name: 'Salt rinse', form: 'mouthwash', dose: 10, dose_unit: 'ml', frequency: 'stat', duration_days: null });
  });

  it('reads a line in words, the directions in the print language', async () => {
    await i18n.changeLanguage('en');
    const t = i18n.t.bind(i18n);
    expect(doseLine({ dose: 1, dose_unit: 'capsule', frequency: 'tid', duration_days: 5, quantity: 15, quantity_unit: 'capsule', prn: false, prn_reason: null }, t)).toBe(
      '1 capsule · three times a day · 5 days · Quantity: 15 capsules',
    );
    expect(amount(0.5)).toBe('0.5');
    expect(directionsOf({ instructions_en: 'After food.', instructions_ar: null }, 'ar')).toBe('After food.');
    expect(directionsOf({ instructions_en: 'After food.', instructions_ar: 'بعد الأكل.' }, 'ar')).toBe('بعد الأكل.');
  });
});

/**
 * 053 phase 1b (MVP v1.51 §28 RX14, RX18): a picked drug starts at a weighed child's weight dose, and a line kept in a set keeps
 * its regimen and its mg/kg — never a quantity (it follows the regimen when the set is used).
 */
describe('prescription lines — child dose and sets', () => {
  it('starts a weighed child on the weight dose: 20 kg × 30 mg/kg = 600 mg = 12 mL of 250 mg/5 mL (RX14)', () => {
    const line = lineOfDrug(amoxicillinSuspension, childDosing());
    expect(line).toMatchObject({ dose: '12', dose_unit: 'ml', mg_per_kg: '30' });
    expect(inputOfLine(line)).toMatchObject({ drug_catalog_item_id: 'drug-amox-susp', dose: 12, dose_unit: 'ml', mg_per_kg: 30 });
  });

  it('keeps the catalogue default for an adult, a child without a recent weight, or a drug not dosed by weight', () => {
    expect(lineOfDrug(amoxicillinSuspension, adultDosing)).toMatchObject({ dose: '5', dose_unit: 'ml', mg_per_kg: '' });
    expect(lineOfDrug(amoxicillinSuspension, childDosing({ weight_fresh: false, weight_age_days: 45 }))).toMatchObject({ dose: '5', mg_per_kg: '' });
    expect(lineOfDrug(amoxicillinSuspension, childDosing({ weight_kg: null, weight_on: null, weight_age_days: null, weight_fresh: false }))).toMatchObject({ dose: '5' });
    expect(lineOfDrug(amoxicillin, childDosing())).toMatchObject({ dose: '1', dose_unit: 'capsule', mg_per_kg: '' });
  });

  it('caps a heavy child at the single maximum and says so (RX14)', () => {
    const heavy = childDosing({ weight_kg: 50 });
    const dose = weightDoseOf(lineOfDrug(amoxicillinSuspension, heavy), heavy);
    expect(dose).toMatchObject({ capped: true, dose_unit: 'ml' });
    expect(dose!.mg).toBeLessThanOrEqual(1000);
  });

  it('works the dose again from a changed mg/kg, and gives none for an adult', () => {
    const line = { ...lineOfDrug(amoxicillinSuspension, childDosing()), mg_per_kg: '15' };
    expect(weightDoseOf(line, childDosing())).toMatchObject({ mg: 300, dose: 6, dose_unit: 'ml', mg_per_kg: 15, capped: false });
    expect(weightDoseOf(line, adultDosing)).toBeNull();
  });

  it('keeps a line in a set without its quantity, with its mg/kg (RX18)', () => {
    const child = setItemOfLine(lineOfDrug(amoxicillinSuspension, childDosing()));
    expect(child).toMatchObject({ drug_catalog_item_id: 'drug-amox-susp', dose: 12, dose_unit: 'ml', frequency: 'tid', duration_days: 5, mg_per_kg: 30 });
    expect(child).not.toHaveProperty('quantity');
    const adult = setItemOfLine(lineOfDrug(amoxicillin, adultDosing));
    expect(adult).not.toHaveProperty('mg_per_kg');
    expect(adult).toMatchObject({ drug_catalog_item_id: 'drug-amox', dose: 1, dose_unit: 'capsule', instructions_en: 'Complete the full course.' });
  });

  it('keeps a typed drug in a set by its name, form and strength', () => {
    const typed = changeLine(lineOfTyped('Salt rinse'), { form: 'mouthwash', strength: '1 tsp', dose: '10', dose_unit: 'ml', frequency: 'tid', duration_days: '7' });
    expect(setItemOfLine(typed)).toMatchObject({ generic_name: 'Salt rinse', form: 'mouthwash', strength: '1 tsp', route: 'oral', dose: 10, duration_days: 7 });
    expect(setItemOfLine(typed)).not.toHaveProperty('drug_catalog_item_id');
  });
});
