import { anonymise, randomDateShiftDays, randomPatientToken, shiftDateText } from '../../src/modules/clinical-exchange/anonymise';

/**
 * 021 US14 (clinical_exchange) T129 — FR-089, X1, SC-010: `anonymise` (research R29) is a pure function that
 * strips every direct identifier from a patient (and the records carried alongside it) before an export leaves
 * the server, and gives the export a fresh random token instead of the real patient id.
 *
 * The implementation does not exist yet (T134 builds `server/src/modules/clinical-exchange/anonymise.ts`) — this
 * suite is written first and is expected to fail to compile/run until then.
 */
describe('clinical-exchange anonymise (FR-089, X1, SC-010)', () => {
  const patient = {
    id: 'patient-uuid-1',
    patient_number: 'P-0042',
    first_name: 'Sara',
    last_name: 'Alotaibi',
    first_name_ar: 'سارة',
    last_name_ar: 'العتيبي',
    national_id: '1029384756',
    nationality: 'SA',
    phone: '+966500001234',
    phone_secondary: '+966500005678',
    whatsapp_number: '+966500001234',
    email: 'sara@example.com',
    address: '123 King Fahd Road, Riyadh',
    emergency_contact_name: 'Ahmed Alotaibi',
    emergency_contact_phone: '+966500009999',
    notes: 'Anxious patient, prefers morning appointments',
    date_of_birth: '1990-05-12T00:00:00.000Z',
    gender: 'female',
  };

  const forbiddenNeedles = [
    'Sara', 'Alotaibi', 'سارة', 'العتيبي',
    'P-0042', '1029384756', '+966500001234', '+966500005678', '+966500009999',
    'sara@example.com', 'King Fahd Road', 'Ahmed Alotaibi', 'Anxious patient',
  ];

  it('removes every direct identifier: name, patient number, national ID, phones, email, address, emergency contact and notes', () => {
    const result = anonymise(patient);
    const serialised = JSON.stringify(result);
    for (const needle of forbiddenNeedles) {
      expect(serialised).not.toContain(needle);
    }
  });

  it('reduces the birth date to the year only, with no month or day', () => {
    const result = anonymise(patient);
    const serialised = JSON.stringify(result);
    expect(serialised).not.toMatch(/1990-05-12/);
    expect(serialised).not.toMatch(/-05-|-12T/);
    expect(result.birth_year).toBe(1990);
  });

  it('gives a patient with no birth date a null/absent birth year, never a fabricated one', () => {
    const result = anonymise({ ...patient, date_of_birth: null });
    expect(result.birth_year == null).toBe(true);
  });

  it('replaces the real patient id with a token and never leaks the id itself', () => {
    const result = anonymise(patient);
    expect(result.patient_token).toBeTruthy();
    expect(typeof result.patient_token).toBe('string');
    expect(JSON.stringify(result)).not.toContain(patient.id);
  });

  it('gives a different random token on every call, even for the same patient (SC-010)', () => {
    const tokens = new Set([anonymise(patient).patient_token, anonymise(patient).patient_token, anonymise(patient).patient_token]);
    expect(tokens.size).toBe(3);
  });

  it('exposes a standalone token generator producing distinct values', () => {
    const a = randomPatientToken();
    const b = randomPatientToken();
    expect(typeof a).toBe('string');
    expect(a.length).toBeGreaterThan(0);
    expect(a).not.toBe(b);
  });

  it('keeps clinically relevant, non-identifying fields (gender, nationality) intact', () => {
    const result = anonymise(patient);
    expect(result.gender).toBe('female');
  });

  /** Audit C4-20: the identifier list also covers the file number of the old system, tags and occupation, and the shift never leaves a date where it was. */
  it('also drops the previous file number, tags and occupation', () => {
    const result = anonymise({ ...patient, previous_file_number: 'OLD-77', tags: ['vip'], occupation: 'Teacher' });
    expect(JSON.stringify(result)).not.toMatch(/OLD-77|vip|Teacher/);
  });

  it('shifts a day or an instant by whole days, in the shape it came in, and a date shift is never zero', () => {
    expect(shiftDateText('2026-03-01', 10)).toBe('2026-03-11');
    expect(shiftDateText('2026-03-01', -1)).toBe('2026-02-28');
    expect(shiftDateText('2026-01-15T00:00:00.000Z', 10)).toBe('2026-01-25T00:00:00.000Z');
    expect(shiftDateText('not a date', 10)).toBe('not a date');
    for (let i = 0; i < 200; i += 1) {
      const days = randomDateShiftDays();
      expect(Math.abs(days)).toBeGreaterThanOrEqual(1);
      expect(Math.abs(days)).toBeLessThanOrEqual(180);
    }
  });
});
