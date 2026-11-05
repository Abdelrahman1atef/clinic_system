import { toFhirBundle } from '../../src/modules/clinical-exchange/fhir';

/**
 * 021 US14 (clinical_exchange) T130 — FR-088, research R29: `toFhirBundle` turns one patient's chart/perio data
 * into an HL7 FHIR R4 `Bundle` (type `collection`). Teeth are coded in both the ADA Universal system and ISO 3950
 * (FDI, including deciduous teeth); perio readings become `Observation`s with LOINC codes grouped under the
 * periodontal panel 86603-8; an anonymised bundle carries a reduced (or no) `Patient` resource.
 *
 * The implementation does not exist yet (T134 builds `server/src/modules/clinical-exchange/fhir.ts`) — this
 * suite is written first and is expected to fail to compile/run until then.
 */
describe('clinical-exchange toFhirBundle (FR-088, R29)', () => {
  const ADA_SYSTEM = 'http://terminology.hl7.org/CodeSystem/ADAUniversalToothDesignationSystem';
  const ISO_3950_SYSTEM = 'urn:iso:std:iso:3950';

  const patient = {
    id: 'patient-1',
    first_name: 'Sara',
    last_name: 'Alotaibi',
    patient_number: 'P-0042',
    phone: '+966500001234',
    date_of_birth: '1990-05-12T00:00:00.000Z',
    gender: 'female',
  };

  const condition = {
    id: 'cond-1',
    tooth_number: 14, // permanent, Universal numbering
    condition: 'caries',
    severity: 'moderate',
    surfaces: ['O', 'M'],
    diagnosed_at: '2026-01-15T00:00:00.000Z',
    status: 'active',
  };

  const deciduousCondition = {
    id: 'cond-2',
    tooth_number: 55, // deciduous (FDI 51-85 in the repo's own notation) — upper right second primary molar
    condition: 'caries',
    severity: 'mild',
    surfaces: ['O'],
    diagnosed_at: '2026-02-01T00:00:00.000Z',
    status: 'active',
  };

  const procedure = {
    id: 'proc-1',
    tooth_number: 14,
    kind: 'filling',
    surfaces: ['O', 'M'],
    performed_at: '2026-01-20T00:00:00.000Z',
  };

  const perioExam = {
    id: 'exam-1',
    exam_date: '2026-03-01',
    teeth: [
      {
        tooth_number: 14,
        sites: {
          mb: { probing_depth: 3, recession: 0, bleeding: true },
          b: { probing_depth: 2, recession: 1, bleeding: false },
        },
        mobility: 1,
        furcation_b: 0,
      },
    ],
  };

  const input = (over: Partial<{ anonymise: boolean }> = {}) => ({
    patient,
    conditions: [condition, deciduousCondition],
    procedures: [procedure],
    perioExams: [perioExam],
    anonymise: false,
    ...over,
  });

  it('builds a Bundle of type collection', () => {
    const bundle = toFhirBundle(input());
    expect(bundle.resourceType).toBe('Bundle');
    expect(bundle.type).toBe('collection');
    expect(Array.isArray(bundle.entry)).toBe(true);
  });

  it('emits one Condition resource per tooth condition and one Procedure resource per tooth procedure', () => {
    const bundle = toFhirBundle(input());
    const resources = bundle.entry.map((e: { resource: { resourceType: string } }) => e.resource);
    const conditions = resources.filter((r: { resourceType: string }) => r.resourceType === 'Condition');
    const procedures = resources.filter((r: { resourceType: string }) => r.resourceType === 'Procedure');
    expect(conditions).toHaveLength(2);
    expect(procedures).toHaveLength(1);
  });

  it('codes body site with both the ADA Universal system and ISO 3950 (FDI) for a permanent tooth', () => {
    const bundle = toFhirBundle(input());
    const resources = bundle.entry.map((e: { resource: any }) => e.resource);
    const conditionResource = resources.find((r: any) => r.resourceType === 'Condition' && r.id?.includes('cond-1'));
    // Condition.bodySite is 0..* per FHIR R4.
    const codings = conditionResource.bodySite[0].coding as Array<{ system: string; code: string }>;
    const systems = codings.map((c) => c.system);
    expect(systems).toContain(ADA_SYSTEM);
    expect(systems).toContain(ISO_3950_SYSTEM);
    const adaCode = codings.find((c) => c.system === ADA_SYSTEM)!.code;
    expect(adaCode).toBe('14');
  });

  it('represents a deciduous tooth correctly in both numbering systems', () => {
    const bundle = toFhirBundle(input());
    const resources = bundle.entry.map((e: { resource: any }) => e.resource);
    const deciduous = resources.find((r: any) => r.resourceType === 'Condition' && r.id?.includes('cond-2'));
    const codings = deciduous.bodySite[0].coding as Array<{ system: string; code: string }>;
    const iso = codings.find((c) => c.system === ISO_3950_SYSTEM)!.code;
    // FDI deciduous codes run 51-55 / 61-65 / 71-75 / 81-85.
    expect(iso).toMatch(/^[5-8][1-5]$/);
    const ada = codings.find((c) => c.system === ADA_SYSTEM)!.code;
    expect(ada).not.toBe('55'); // ADA Universal uses letters A-T for deciduous teeth, not the repo's internal number
  });

  it('builds perio Observations with LOINC codes, grouped under panel 86603-8', () => {
    const bundle = toFhirBundle(input());
    const resources = bundle.entry.map((e: { resource: any }) => e.resource);
    const observations = resources.filter((r: any) => r.resourceType === 'Observation');
    expect(observations.length).toBeGreaterThan(0);

    const loincCodes = observations.flatMap((o: any) => o.code.coding.map((c: any) => c.code));
    // 32910-2 probing depth, 85272-3 bleeding, 34005-9 mobility (research R29).
    expect(loincCodes).toContain('32910-2');
    expect(loincCodes).toContain('85272-3');
    expect(loincCodes).toContain('34005-9');

    const panel = resources.find((r: any) => r.resourceType === 'Observation' && r.code?.coding?.some((c: any) => c.code === '86603-8'));
    expect(panel).toBeTruthy();
    expect(panel.hasMember?.length).toBeGreaterThan(0);
  });

  it('tags each perio site observation with an extension for the site (mb/b/db/ml/l/dl)', () => {
    const bundle = toFhirBundle(input());
    const resources = bundle.entry.map((e: { resource: any }) => e.resource);
    const siteObservation = resources.find(
      (r: any) => r.resourceType === 'Observation' && r.extension?.some((e: any) => typeof e.valueCode === 'string' && ['mb', 'b', 'db', 'ml', 'l', 'dl'].includes(e.valueCode))
    );
    expect(siteObservation).toBeTruthy();
  });

  it('includes a full Patient resource when not anonymised', () => {
    const bundle = toFhirBundle(input({ anonymise: false }));
    const resources = bundle.entry.map((e: { resource: any }) => e.resource);
    const patientResource = resources.find((r: any) => r.resourceType === 'Patient');
    expect(patientResource).toBeTruthy();
    expect(JSON.stringify(patientResource)).toContain('Sara');
  });

  it('omits or reduces the Patient resource when anonymised, with no direct identifier anywhere in the bundle', () => {
    const bundle = toFhirBundle(input({ anonymise: true }));
    const serialised = JSON.stringify(bundle);
    expect(serialised).not.toContain('Sara');
    expect(serialised).not.toContain('Alotaibi');
    expect(serialised).not.toContain('P-0042');
    expect(serialised).not.toContain('+966500001234');
    const patientResource = bundle.entry.map((e: { resource: any }) => e.resource).find((r: any) => r.resourceType === 'Patient');
    if (patientResource) {
      expect(patientResource.name).toBeUndefined();
      expect(patientResource.birthDate).toMatch(/^\d{4}$|^\d{4}-01-01$/);
    }
  });

  /** Audit C4-20: an anonymised file is pseudonymised - it says so, and every date moves by the same days. */
  it('moves every date of an anonymised export by the same number of days and tags the bundle as pseudonymised', () => {
    const bundle = toFhirBundle({ ...input({ anonymise: true }), dateShiftDays: 10 });
    const resources = bundle.entry.map((e: { resource: any }) => e.resource);
    expect(bundle.meta?.security?.[0]).toMatchObject({ code: 'PSEUDED' });
    expect(resources.find((r: any) => r.id === 'condition-cond-1').onsetDateTime).toBe('2026-01-25T00:00:00.000Z');
    expect(resources.find((r: any) => r.id === 'procedure-proc-1').performedDateTime).toBe('2026-01-30T00:00:00.000Z');
    const exam = resources.find((r: any) => r.resourceType === 'Observation' && r.code?.coding?.[0]?.code === '86603-8');
    expect(exam.effectiveDate).toBe('2026-03-11');
    // the interval between the condition (15 Jan) and the procedure (20 Jan) is still five days
    expect(Date.parse('2026-01-30T00:00:00.000Z') - Date.parse('2026-01-25T00:00:00.000Z')).toBe(5 * 86_400_000);
  });

  it('shifts by a random non-zero number of days when none is fixed, and leaves an identified export exactly as it was', () => {
    const shifted = toFhirBundle(input({ anonymise: true }));
    const onset = shifted.entry.map((e: { resource: any }) => e.resource).find((r: any) => r.id === 'condition-cond-1').onsetDateTime;
    expect(onset).not.toBe('2026-01-15T00:00:00.000Z');
    const identified = toFhirBundle(input({ anonymise: false }));
    expect(identified).not.toHaveProperty('meta');
    expect(identified.entry.map((e: { resource: any }) => e.resource).find((r: any) => r.id === 'condition-cond-1').onsetDateTime).toBe('2026-01-15T00:00:00.000Z');
  });
});
