import {
  checkRequiredName, checkOptionalString, checkEmail, checkNationality, checkGender, checkBloodType,
  checkPreferredLanguage, checkReferralSource, checkDateOfBirth, checkPhoneFormat, canonicalPhoneOf,
} from '../../src/modules/patient/patient.rules';

/** 026 (R31): pure field checks extracted from patient.validator.ts, reused by the patient-import row checker. */
describe('patient.rules (R31)', () => {
  describe('checkRequiredName', () => {
    it('accepts a short name', () => expect(checkRequiredName('Alice', 'first_name')).toBeNull());
    it('refuses empty', () => expect(checkRequiredName('', 'first_name')?.key).toBe('validation.required'));
    it('refuses whitespace only', () => expect(checkRequiredName('   ', 'first_name')?.key).toBe('validation.required'));
    it('refuses too long', () => expect(checkRequiredName('x'.repeat(101), 'first_name', 100)?.key).toBe('validation.max_length'));
  });

  describe('checkOptionalString', () => {
    it('accepts absent, null and empty', () => {
      expect(checkOptionalString(undefined, 'city', 100)).toBeNull();
      expect(checkOptionalString(null, 'city', 100)).toBeNull();
      expect(checkOptionalString('', 'city', 100)).toBeNull();
    });
    it('refuses too long', () => expect(checkOptionalString('x'.repeat(101), 'city', 100)?.key).toBe('validation.max_length'));
  });

  describe('checkEmail', () => {
    it('accepts a valid address and an absent one', () => {
      expect(checkEmail('a@b.com')).toBeNull();
      expect(checkEmail(undefined)).toBeNull();
    });
    it('refuses a malformed address', () => expect(checkEmail('not-an-email')?.key).toBe('validation.invalid_email'));
  });

  describe('checkNationality', () => {
    it('accepts a known ISO-2 code, case-insensitively, and an absent value', () => {
      expect(checkNationality('sa')).toBeNull();
      expect(checkNationality('SA')).toBeNull();
      expect(checkNationality(undefined)).toBeNull();
    });
    it('refuses an unknown code', () => expect(checkNationality('ZZ')?.key).toBe('patient.nationality_unknown'));
  });

  describe('checkGender', () => {
    it('accepts a known value', () => expect(checkGender('male')).toBeNull());
    it('refuses an unknown or missing value', () => {
      expect(checkGender('unspecified')?.key).toBe('validation.invalid_value');
      expect(checkGender(undefined)?.key).toBe('validation.invalid_value');
    });
  });

  describe('checkBloodType', () => {
    it('accepts a known literal and an absent value', () => {
      expect(checkBloodType('O+')).toBeNull();
      expect(checkBloodType(undefined)).toBeNull();
    });
    it('refuses an unknown literal', () => expect(checkBloodType('Z+')?.key).toBe('validation.invalid_value'));
  });

  describe('checkPreferredLanguage', () => {
    it('accepts en/ar and an absent value', () => {
      expect(checkPreferredLanguage('en')).toBeNull();
      expect(checkPreferredLanguage('ar')).toBeNull();
      expect(checkPreferredLanguage(undefined)).toBeNull();
    });
    it('refuses anything else', () => expect(checkPreferredLanguage('fr')?.key).toBe('validation.invalid_value'));
  });

  describe('checkReferralSource', () => {
    it('accepts an absent value', () => expect(checkReferralSource(undefined)).toBeNull());
    it('refuses an unknown literal', () => expect(checkReferralSource('not-a-source')?.key).toBe('validation.invalid_value'));
  });

  // 048 (MVP v1.46 §7 `date_of_birth` row): compared with the clinic's own day (`today`), never the server's clock.
  describe('checkDateOfBirth', () => {
    const today = '2099-01-01';
    it('accepts a valid past date', () => expect(checkDateOfBirth('1990-01-01', 'date_of_birth', true, today)).toBeNull());
    it("accepts the clinic's today itself", () => {
      expect(checkDateOfBirth('2099-01-01', 'date_of_birth', true, today)).toBeNull();
      expect(checkDateOfBirth(new Date('2099-01-01T00:00:00.000Z'), 'date_of_birth', true, today)).toBeNull();
    });
    it("refuses the day after the clinic's today", () => {
      expect(checkDateOfBirth('2099-01-02', 'date_of_birth', true, today)).toEqual({ key: 'validation.future_date', params: { field: 'date_of_birth' } });
      expect(checkDateOfBirth('2099-01-02T00:00:00.000Z', 'date_of_birth', true, today)?.key).toBe('validation.future_date');
    });
    it('has no lower limit (D3)', () => expect(checkDateOfBirth('1890-01-01', 'date_of_birth', true, today)).toBeNull());
    it('refuses an invalid date', () => expect(checkDateOfBirth('not-a-date', 'date_of_birth', true, today)?.key).toBe('validation.invalid_date'));
    it('required — missing fails', () => expect(checkDateOfBirth(undefined, 'date_of_birth', true, today)?.key).toBe('validation.required'));
    it('not required — missing passes (import incomplete rows, D21)', () => expect(checkDateOfBirth(undefined, 'date_of_birth', false, today)).toBeNull());
  });

  describe('checkPhoneFormat', () => {
    it('accepts digits with separators and an optional +', () => {
      expect(checkPhoneFormat('+966 50 123 4567', 'phone')).toBeNull();
      expect(checkPhoneFormat('0501234567', 'phone')).toBeNull();
    });
    it('refuses too short / too long / non-numeric', () => {
      expect(checkPhoneFormat('123', 'phone')?.key).toBe('validation.phone_format');
      expect(checkPhoneFormat('abcdefghij', 'phone')?.key).toBe('validation.phone_format');
    });
    it('required by default — missing fails; optional passes', () => {
      expect(checkPhoneFormat(undefined, 'phone')?.key).toBe('validation.required');
      expect(checkPhoneFormat(undefined, 'phone', false)).toBeNull();
    });
  });

  describe('canonicalPhoneOf', () => {
    it('matches shared/phone.ts canonicalPhone', () => {
      expect(canonicalPhoneOf('0501234567', 'SA')).toBe('+966501234567');
    });
  });
});
