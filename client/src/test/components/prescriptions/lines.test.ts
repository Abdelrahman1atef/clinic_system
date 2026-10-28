import { describe, it, expect } from 'vitest';
import { changeLine, inputOfLine, lineOfDrug, lineOfTyped } from '../../../components/prescriptions/lines';
import { amount, directionsOf, doseLine } from '../../../components/prescriptions/labels';
import i18n from '../../../i18n';
import { amoxicillin } from './fixtures';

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
