import { OPERATING_COUNTRIES, OPERATING_COUNTRY_CODES, dialPlanCountries, isOperatingCountry, operatingCountry, vatDefaultsFor } from '../../src/shared/operating-countries';

/** 031 (G21, research R11): sign-up countries and their defaults. */
describe('operating countries', () => {
  it('match the countries the phone rules know', () => {
    expect([...OPERATING_COUNTRY_CODES].sort()).toEqual([...dialPlanCountries()].sort());
  });

  it('give each a three-letter currency and a real time zone', () => {
    for (const country of Object.values(OPERATING_COUNTRIES)) {
      expect(country.currency).toMatch(/^[A-Z]{3}$/);
      expect(() => new Intl.DateTimeFormat('en', { timeZone: country.timezone })).not.toThrow();
    }
  });

  /** Audit FIN-07 (D16): SA 15, AE 5, BH 10, OM 5, EG 14, JO 16, KW 0, QA 0; the citizen exemption is Saudi only. */
  it('carry the VAT a new clinic starts with (decision D16)', () => {
    const rates = Object.fromEntries(OPERATING_COUNTRY_CODES.map((code) => [code, vatDefaultsFor(code)]));
    expect(rates).toEqual({
      SA: { vat_rate: 15, vat_exempt_citizens: true },
      AE: { vat_rate: 5, vat_exempt_citizens: false },
      KW: { vat_rate: 0, vat_exempt_citizens: false },
      QA: { vat_rate: 0, vat_exempt_citizens: false },
      BH: { vat_rate: 10, vat_exempt_citizens: false },
      OM: { vat_rate: 5, vat_exempt_citizens: false },
      EG: { vat_rate: 14, vat_exempt_citizens: false },
      JO: { vat_rate: 16, vat_exempt_citizens: false },
    });
    expect(vatDefaultsFor('sa')).toEqual({ vat_rate: 15, vat_exempt_citizens: true });
    expect(vatDefaultsFor('US')).toEqual({});
  });

  it('accept codes in any case and refuse others', () => {
    expect(isOperatingCountry('sa')).toBe(true);
    expect(isOperatingCountry('US')).toBe(false);
    expect(operatingCountry('ae')?.currency).toBe('AED');
  });
});
