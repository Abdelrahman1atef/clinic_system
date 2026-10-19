import { OPERATING_COUNTRIES, OPERATING_COUNTRY_CODES, dialPlanCountries, isOperatingCountry, operatingCountry } from '../../src/shared/operating-countries';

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

  it('accept codes in any case and refuse others', () => {
    expect(isOperatingCountry('sa')).toBe(true);
    expect(isOperatingCountry('US')).toBe(false);
    expect(operatingCountry('ae')?.currency).toBe('AED');
  });
});
