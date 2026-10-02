import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import i18n from '../../../i18n';
import { describeMouth } from '../../../components/dental/chartText';
import { switchLanguage } from '../../setup';
import { adultTeeth, conditionFor, workFor } from './fixtures';

/** 1 and 2 missing; caries and a filling on 3; an implant with a crown on 14; pulpitis on 19; a treated caries on 30 (not drawn). */
const mouth = () =>
  adultTeeth({
    1: { status: 'missing' },
    2: { status: 'missing' },
    3: { conditions: [conditionFor({ id: 'c3', condition: 'caries', surfaces: ['O'] })], procedures: [workFor('filling', ['M'])] },
    14: { status: 'implant', procedures: [workFor('crown')] },
    19: { conditions: [conditionFor({ id: 'c19', condition: 'pulpitis' })] },
    30: { conditions: [conditionFor({ id: 'c30', condition: 'caries', status: 'treated' })] },
  });

const lines = (grouping: 'jaw' | 'quadrant' | 'sextant', labelMode?: 'universal' | 'fdi' | 'palmer') =>
  describeMouth(mouth(), grouping, i18n.t.bind(i18n), labelMode).map(({ label, text }) => `${label} — ${text}`);

/**
 * 021 US8 (FR-054, MVP v1.16 §10 rule 22, research R17): a written summary of the mouth by jaw, quadrant or sextant, in
 * the interface language — what is missing or replaced, the open conditions and the existing work, tooth by tooth in the
 * chart's notation and reading order; a group with nothing says so.
 */
describe('chartText.describeMouth', () => {
  beforeEach(async () => {
    await switchLanguage('en');
  });
  afterAll(async () => {
    await switchLanguage('en');
  });

  it('describes each quadrant (English)', () => {
    expect(lines('quadrant')).toEqual([
      'Upper right — Missing: 1, 2; Caries: 3; Filling: 3',
      'Upper left — Implant: 14; Crown: 14',
      'Lower left — Pulpitis: 19',
      'Lower right — Nothing recorded',
    ]);
  });

  it('describes each jaw (English)', () => {
    expect(lines('jaw')).toEqual([
      'Upper jaw — Missing: 1, 2; Implant: 14; Caries: 3; Filling: 3; Crown: 14',
      'Lower jaw — Pulpitis: 19',
    ]);
  });

  it('describes each sextant (English)', () => {
    expect(lines('sextant')).toEqual([
      'Upper right back — Missing: 1, 2; Caries: 3; Filling: 3',
      'Upper front — Nothing recorded',
      'Upper left back — Implant: 14; Crown: 14',
      'Lower left back — Pulpitis: 19',
      'Lower front — Nothing recorded',
      'Lower right back — Nothing recorded',
    ]);
  });

  it('names the teeth in the chart’s notation', () => {
    expect(lines('quadrant', 'fdi')[0]).toBe('Upper right — Missing: 18, 17; Caries: 16; Filling: 16');
  });

  it('lists the teeth of a group in the chart’s reading order (lower left runs from the midline outwards on screen)', () => {
    const teeth = adultTeeth({ 17: { status: 'missing' }, 24: { status: 'missing' } });
    const [, , lowerLeft] = describeMouth(teeth, 'quadrant', i18n.t.bind(i18n));
    expect(lowerLeft.text).toBe('Missing: 24, 17');
  });

  it('describes each quadrant, jaw and sextant in Arabic', async () => {
    await switchLanguage('ar');
    expect(lines('quadrant')).toEqual([
      'العلوي الأيمن — مفقود: 1، 2؛ تسوس: 3؛ حشوة: 3',
      'العلوي الأيسر — زراعة: 14؛ تاج: 14',
      'السفلي الأيسر — التهاب اللب: 19',
      'السفلي الأيمن — لا شيء مسجّل',
    ]);
    expect(lines('jaw')).toEqual([
      'الفك العلوي — مفقود: 1، 2؛ زراعة: 14؛ تسوس: 3؛ حشوة: 3؛ تاج: 14',
      'الفك السفلي — التهاب اللب: 19',
    ]);
    expect(lines('sextant').map((line) => line.split(' — ')[0])).toEqual([
      'الخلفية العلوية اليمنى', 'الأمامية العلوية', 'الخلفية العلوية اليسرى', 'الخلفية السفلية اليسرى', 'الأمامية السفلية', 'الخلفية السفلية اليمنى',
    ]);
  });
});
