import { ToothConditionType, ToothStatus } from '@prisma/client';
import { CLINICAL_CATALOG_SEED } from '../../src/modules/clinical-catalog/clinical-catalog.seed';

const validConditions = new Set<string>(Object.values(ToothConditionType));
const validStatuses = new Set<string>(Object.values(ToothStatus));
const ofKind = (kind: string) => CLINICAL_CATALOG_SEED.filter((e) => e.kind === kind);

describe('clinical catalogue seed data', () => {
  it('has unique seed keys', () => {
    const keys = CLINICAL_CATALOG_SEED.map((e) => e.seed_key);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it('is frozen', () => {
    expect(Object.isFrozen(CLINICAL_CATALOG_SEED)).toBe(true);
  });

  it('has both names on every entry, within column limits', () => {
    for (const e of CLINICAL_CATALOG_SEED) {
      expect(e.name.trim()).not.toBe('');
      expect(e.name_ar.trim()).not.toBe('');
      expect(e.name.length).toBeLessThanOrEqual(255);
      expect(e.name_ar.length).toBeLessThanOrEqual(255);
      expect(e.seed_key.length).toBeLessThanOrEqual(64);
      expect((e.code ?? '').length).toBeLessThanOrEqual(32);
    }
  });

  it('gives every entry Arabic and English synonyms within limits', () => {
    for (const e of CLINICAL_CATALOG_SEED) {
      expect(e.synonyms.length).toBeGreaterThan(0);
      expect(e.synonyms.length).toBeLessThanOrEqual(20);
      expect(new Set(e.synonyms).size).toBe(e.synonyms.length);
      for (const s of e.synonyms) {
        expect(s.trim()).toBe(s);
        expect(s.length).toBeGreaterThan(0);
        expect(s.length).toBeLessThanOrEqual(100);
      }
      expect(e.synonyms.some((s) => /[؀-ۿ]/.test(s))).toBe(true);
      expect(e.name_ar).toMatch(/[؀-ۿ]/);
    }
  });

  it('uses only K00–K14 ICD-10-CM codes for diagnoses', () => {
    const dx = ofKind('diagnosis');
    expect(dx.length).toBeGreaterThanOrEqual(200);
    for (const e of dx) {
      expect(e.code_system).toBe('icd10_cm');
      expect(e.code).toMatch(/^K(0\d|1[0-4])\.\d{1,3}$/);
    }
  });

  it('keys ICD entries by their code and local entries by a slug', () => {
    for (const e of CLINICAL_CATALOG_SEED) {
      if (e.code_system === 'icd10_cm') {
        expect(e.code).toBe(e.seed_key);
      } else {
        expect(e.code).toBeNull();
        expect(e.seed_key).toMatch(/^local:[a-z0-9]+(-[a-z0-9]+)*$/);
      }
    }
  });

  it('keeps symptoms and signs local and uncoded', () => {
    for (const e of [...ofKind('symptom'), ...ofKind('sign')]) {
      expect(e.code_system).toBe('local');
      expect(e.code).toBeNull();
    }
    expect(ofKind('symptom').length).toBeGreaterThanOrEqual(25);
    expect(ofKind('sign').length).toBeGreaterThanOrEqual(25);
  });

  it('includes the chronic conditions the clinic expects', () => {
    const chronic = ofKind('chronic_condition');
    expect(chronic.length).toBeGreaterThanOrEqual(25);
    const codes = new Set(chronic.map((e) => e.code));
    for (const c of ['E11.9', 'I10', 'D68.9', 'J45.909', 'I25.10', 'N18.9', 'E03.9', 'K21.9', 'M81.0', 'B20']) {
      expect(codes.has(c)).toBe(true);
    }
    expect(chronic.find((e) => e.code === 'E11.9')?.name).toBe('Type 2 diabetes mellitus without complications');
  });

  it('#534: carries the sixteen allergies the patient form suggests, in both languages, uncoded and with no chart mapping', () => {
    const allergies = ofKind('allergy');
    expect(allergies).toHaveLength(16);
    // the sixteen the client's ALLERGY_OPTIONS held, in its order and word for word: nothing added, removed or re-worded
    expect(allergies.map((e) => e.name)).toEqual([
      'Penicillin', 'Amoxicillin', 'Sulfa drugs', 'Aspirin', 'Ibuprofen', 'Codeine', 'Local anesthetic (lidocaine)',
      'Latex', 'Iodine', 'Nickel', 'Acrylic / methacrylate', 'Eugenol', 'Nuts', 'Seafood', 'Eggs', 'Pollen / dust',
    ]);
    for (const e of allergies) {
      expect(e.code_system).toBe('local');
      expect(e.code).toBeNull();
      expect(e.dental_condition).toBeUndefined();
      expect(e.tooth_status).toBeUndefined();
      expect(e.name_ar).toMatch(/[؀-ۿ]/);
      expect(e.seed_key).toMatch(/^local:[a-z0-9-]+$/);
    }
    // the Arabic names the client already carried
    expect(allergies.find((e) => e.name === 'Penicillin')?.name_ar).toBe('البنسلين');
    expect(allergies.find((e) => e.name === 'Local anesthetic (lidocaine)')?.name_ar).toBe('المخدر الموضعي (ليدوكايين)');
    expect(allergies.find((e) => e.name === 'Pollen / dust')?.name_ar).toBe('حبوب اللقاح / الغبار');
  });

  it('maps to the chart only on diagnoses, never both, and only to valid enum values', () => {
    for (const e of CLINICAL_CATALOG_SEED) {
      const hasCondition = e.dental_condition !== undefined;
      const hasStatus = e.tooth_status !== undefined;
      expect(hasCondition && hasStatus).toBe(false);
      if (hasCondition || hasStatus) expect(e.kind).toBe('diagnosis');
      if (hasCondition) expect(validConditions.has(e.dental_condition as string)).toBe(true);
      if (hasStatus) expect(validStatuses.has(e.tooth_status as string)).toBe(true);
    }
  });

  it('follows the research R6 chart mapping table', () => {
    const map = new Map(CLINICAL_CATALOG_SEED.map((e) => [e.seed_key, e.dental_condition ?? e.tooth_status ?? null]));
    const cond = (prefix: string) =>
      CLINICAL_CATALOG_SEED.filter((e) => e.kind === 'diagnosis' && e.code!.startsWith(prefix));

    for (const e of cond('K02.')) {
      if (e.code === 'K02.4') expect(e.dental_condition).toBeUndefined();
      else expect(e.dental_condition).toBe(e.code === 'K02.7' ? 'root_caries' : 'caries');
    }
    for (const [code, expected] of [
      ['K03.0', 'attrition'], ['K03.1', 'abrasion'], ['K03.2', 'erosion'], ['K03.3', 'resorption'], ['K03.6', 'calculus'],
      ['K03.7', 'discoloration'], ['K03.81', 'fracture'], ['K04.01', 'pulpitis'], ['K04.02', 'pulpitis'],
      ['K04.1', 'pulp_necrosis'], ['K04.4', 'periapical_lesion'], ['K04.5', 'periapical_lesion'],
      ['K04.8', 'periapical_lesion'], ['K04.90', 'periapical_lesion'], ['K04.99', 'periapical_lesion'],
      ['K04.6', 'abscess'], ['K04.7', 'abscess'], ['K08.3', 'retained_root'], ['K01.1', 'impacted'], ['K00.6', null],
    ] as const) {
      expect(map.get(code)).toBe(expected);
    }
    for (const e of [...cond('K05.2'), ...cond('K05.3')]) expect(e.dental_condition).toBe('periodontitis');
    for (const e of [...cond('K08.1'), ...cond('K08.4')]) expect(e.tooth_status).toBe('missing');
  });

  it('includes the base ICD-10 K02 caries codes alongside ICD-10-CM detail codes', () => {
    const k02 = new Map(ofKind('diagnosis').filter((e) => e.code?.startsWith('K02.')).map((e) => [e.code, e]));
    for (const code of ['K02.0', 'K02.1', 'K02.2', 'K02.3', 'K02.4', 'K02.8', 'K02.9']) {
      expect(k02.has(code)).toBe(true);
    }
    expect(k02.get('K02.0')).toMatchObject({ name: 'Caries limited to enamel', name_ar: 'تسوس محدود بالمينا' });
    expect(k02.get('K02.1')).toMatchObject({ name: 'Caries of dentine', name_ar: 'تسوس العاج' });
    expect(k02.get('K02.2')).toMatchObject({ name: 'Caries of cementum', name_ar: 'تسوس الملاط' });
    expect(k02.get('K02.4')).toMatchObject({ name: 'Odontoclasia', name_ar: 'تخرّب الأسنان' });
    expect(k02.get('K02.8')).toMatchObject({ name: 'Other dental caries', name_ar: 'أنواع أخرى من تسوس الأسنان' });
  });

  it('finds the everyday terms by name or synonym', () => {
    const has = (term: string, code: string) =>
      expect(
        CLINICAL_CATALOG_SEED.some(
          (e) => e.code === code && [e.name, e.name_ar, ...e.synonyms].some((s) => s.toLowerCase().includes(term)),
        ),
      ).toBe(true);
    has('تسوس', 'K02.52');
    has('خراج', 'K04.7');
    has('التهاب اللثة', 'K05.10');
    has('pulpitis', 'K04.02');
    has('abscess', 'K04.6');
  });
});
