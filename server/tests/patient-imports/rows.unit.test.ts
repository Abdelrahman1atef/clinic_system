import {
  recognizeHeader, normalizeRow, checkRowValues, phoneNameKey, nameDobKey, normalizeDigits, normalizeDate, parseList,
} from '../../src/modules/patient-import/patient-import.rows';

/** 026 US5 (T051): the pure heading/row checks, no database. */
describe('patient-import rows (pure)', () => {
  describe('recognizeHeader', () => {
    it('recognises English and Arabic headings', () => {
      const result = recognizeHeader(['First Name', 'Last Name', 'رقم الهاتف', 'Unknown Column']);
      expect(result.columns).toEqual(['first_name', 'last_name', 'phone', null]);
      expect(result.ignored).toEqual(['Unknown Column']);
      expect(result.missing).toEqual([]);
    });

    it('lists required columns missing', () => {
      const result = recognizeHeader(['First Name', 'Email']);
      expect(result.missing).toEqual(expect.arrayContaining(['last_name', 'phone']));
    });

    it('is case-insensitive for English headings and accepts aliases', () => {
      const result = recognizeHeader(['first name', 'LAST NAME', 'mobile number']);
      expect(result.columns).toEqual(['first_name', 'last_name', 'phone']);
    });
  });

  describe('normalizeDigits / normalizeDate / parseList', () => {
    it('converts Arabic-Indic digits', () => {
      expect(normalizeDigits('٠١٢٣٤٥٦٧٨٩')).toBe('0123456789');
    });

    it('parses ISO and DD/MM/YYYY dates', () => {
      expect(normalizeDate('1990-04-02')).toBe('1990-04-02');
      expect(normalizeDate('02/04/1990')).toBe('1990-04-02');
      expect(normalizeDate('not-a-date')).toBeNull();
    });

    it('splits a semicolon list, trimming items', () => {
      expect(parseList(' Penicillin ; Latex ;; ')).toEqual(['Penicillin', 'Latex']);
    });
  });

  describe('normalizeRow', () => {
    const header = recognizeHeader(['First Name', 'Last Name', 'Phone', 'Date of Birth', 'Allergies']);

    it('trims, converts Arabic-Indic digits in dates and joins list cells', () => {
      const values = normalizeRow(header, ['John', 'Smith', '+966500000001', '٠٢/٠٤/١٩٩٠', 'Penicillin; Latex']);
      expect(values).toEqual({ first_name: 'John', last_name: 'Smith', phone: '+966500000001', date_of_birth: '1990-04-02', allergies: 'Penicillin;Latex' });
    });

    it('drops empty cells entirely', () => {
      const values = normalizeRow(header, ['John', 'Smith', '', '', '']);
      expect(values).toEqual({ first_name: 'John', last_name: 'Smith' });
    });
  });

  describe('checkRowValues', () => {
    // 048 (MVP v1.46 §7 rule 15): the clinic's today, worked out once per preview in its time zone.
    const opts = { country: 'SA', today: '2099-01-01' };

    it('passes a complete, valid row as ready and complete', () => {
      const result = checkRowValues({ first_name: 'John', last_name: 'Smith', phone: '+966500000001', date_of_birth: '1990-04-02', gender: 'male' }, opts);
      expect(result.incomplete).toBe(false);
      expect(result.reasons).toEqual([]);
      expect(result.canonicalPhone).toBe('+966500000001');
    });

    it('marks a row with no date of birth or gender as incomplete, not refused', () => {
      const result = checkRowValues({ first_name: 'John', last_name: 'Smith', phone: '+966500000001' }, opts);
      expect(result.incomplete).toBe(true);
      expect(result.reasons).toEqual([]);
    });

    it('refuses a future date of birth', () => {
      const result = checkRowValues({ first_name: 'John', last_name: 'Smith', phone: '+966500000001', date_of_birth: '2999-01-01' }, opts);
      expect(result.reasons.some((r) => r.key === 'validation.future_date')).toBe(true);
    });

    it("048: accepts a date of birth and a registration date of the clinic's today, refuses the day after", () => {
      const row = { first_name: 'John', last_name: 'Smith', phone: '+966500000001', gender: 'male' };
      expect(checkRowValues({ ...row, date_of_birth: '2099-01-01', registration_date: '2099-01-01' }, opts).reasons).toEqual([]);
      const dob = checkRowValues({ ...row, date_of_birth: '2099-01-02' }, opts);
      expect(dob.reasons).toEqual([{ key: 'validation.future_date', params: { field: 'date_of_birth' } }]);
      const registered = checkRowValues({ ...row, date_of_birth: '1990-04-02', registration_date: '2099-01-02' }, opts);
      expect(registered.reasons).toEqual([{ key: 'validation.future_date', params: { field: 'registration_date' } }]);
    });

    it('refuses an unknown gender value', () => {
      const result = checkRowValues({ first_name: 'John', last_name: 'Smith', phone: '+966500000001', gender: 'unknown' }, opts);
      expect(result.reasons.some((r) => r.key === 'validation.invalid_value')).toBe(true);
    });

    it('refuses a bad phone number', () => {
      const result = checkRowValues({ first_name: 'John', last_name: 'Smith', phone: '123' }, opts);
      expect(result.reasons.some((r) => r.key === 'validation.phone_format')).toBe(true);
    });

    it('refuses an Arabic-only name (English first/last name required)', () => {
      const result = checkRowValues({ first_name: 'جون', last_name: 'Smith', phone: '+966500000001' }, opts);
      expect(result.reasons.some((r) => r.key === 'patient_import.reason.name_not_english')).toBe(true);
    });

    it('refuses a missing required name', () => {
      const result = checkRowValues({ first_name: '', last_name: 'Smith', phone: '+966500000001' }, opts);
      expect(result.reasons.some((r) => r.key === 'validation.required')).toBe(true);
    });

    it('refuses a bad e-mail and unknown nationality', () => {
      const result = checkRowValues({ first_name: 'John', last_name: 'Smith', phone: '+966500000001', email: 'not-an-email', nationality: 'ZZ' }, opts);
      expect(result.reasons.some((r) => r.key === 'validation.invalid_email')).toBe(true);
      expect(result.reasons.some((r) => r.key === 'patient.nationality_unknown')).toBe(true);
    });
  });

  describe('phoneNameKey / nameDobKey', () => {
    it('keys by canonical phone + lower-cased name', () => {
      expect(phoneNameKey('+966500000001', 'John', 'Smith')).toBe('+966500000001|john|smith');
      expect(phoneNameKey(null, 'John', 'Smith')).toBeNull();
    });

    it('keys by lower-cased name + date of birth', () => {
      expect(nameDobKey('John', 'Smith', '1990-04-02')).toBe('john|smith|1990-04-02');
      expect(nameDobKey('John', 'Smith', undefined)).toBeNull();
    });
  });
});
