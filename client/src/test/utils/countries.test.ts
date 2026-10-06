import { describe, it, expect } from 'vitest';
import fixture from '../fixtures/countries-reference.json';
import { COUNTRIES, countryName, countryOf, isCountryCode, searchCountries } from '../../utils/countries';

/** 021 US18 (FR-115): the client mirror of server/src/shared/countries.ts, checked against the same fixture. */
describe('countries (utils/countries.ts)', () => {
  it('is the shared list of 249 ISO 3166-1 alpha-2 codes with English and Arabic names', () => {
    expect(fixture.count).toBe(249);
    expect(COUNTRIES).toEqual(fixture.countries);
    expect(isCountryCode('SA')).toBe(true);
    expect(isCountryCode('sa')).toBe(false);
    expect(countryOf('EG')?.name).toBe('Egypt');
  });

  it('names a country in the reader’s language; an unknown code stays as it is', () => {
    expect(countryName('SA', false)).toBe('Saudi Arabia');
    expect(countryName('SA', true)).toBe('المملكة العربية السعودية');
    expect(countryName('QQ', true)).toBe('QQ');
  });

  it('finds countries by code or by English or Arabic name, folding accents and Arabic letter forms', () => {
    expect(searchCountries('saud', false).map((c) => c.code)).toEqual(['SA']);
    expect(searchCountries('السعوديه', true).map((c) => c.code)).toEqual(['SA']);
    expect(searchCountries('cote', false).map((c) => c.code)).toContain('CI');
    expect(searchCountries('jo', false).map((c) => c.code)).toContain('JO');
    expect(searchCountries('', false)).toHaveLength(249);
    // Sorted by the name in the reader's language.
    const names = searchCountries('', false).map((c) => c.name);
    expect(names.slice(0, 2)).toEqual(['Afghanistan', 'Åland Islands']);
  });
});
