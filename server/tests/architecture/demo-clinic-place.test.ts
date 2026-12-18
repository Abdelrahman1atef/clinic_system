export {};

import fs from 'fs';
import path from 'path';
import { DEMO_BRANCH_PHONE, DEMO_COUNTRY } from '../../src/cli/demo-clinic';
import { OPERATING_COUNTRIES } from '../../src/shared/operating-countries';

/**
 * #260: the demo clinic is one place.
 *
 * A branch cut before #254 merged carried the old Saudi branch lines forward, so master ended up creating an Egyptian organisation (EGP, Africa/Cairo, EG) with a
 * Saudi branch (`country: 'SA'`, a `+966` phone, a comment about Riyadh). No test could see it: each line was individually valid, and only the pair was wrong.
 *
 * The assertions are about the pair - the branch country equals the organisation's, and the branch phone's dialling code belongs to that country - because that is
 * the state the product has to be in.
 */
describe('the demo clinic is in one country (#260)', () => {
  it('has a branch in the same country as the organisation', () => {
    const source = fs.readFileSync(path.resolve(__dirname, '../../src/cli/demo-clinic.ts'), 'utf8');
    expect(DEMO_COUNTRY).toBe('EG');
    expect(source).toMatch(/createOrganization\(\{[^}]*country: DEMO_COUNTRY/);
    expect(source).toMatch(/createBranch\(\{[^}]*country: DEMO_COUNTRY/);
    // And nothing in the file still names the country the old lines did.
    expect(source).not.toMatch(/country: 'SA'/);
  });

  it('gives the branch a phone number of that country', () => {
    const dialCode = OPERATING_COUNTRIES[DEMO_COUNTRY].currency === 'EGP' ? '+20' : 'unknown';
    expect(DEMO_BRANCH_PHONE.startsWith(dialCode)).toBe(true);
    // The same property `demoPhone` asserts: `+20` then a national number beginning `0`, which E.164 does not allow - so no such number exists to ring.
    expect(DEMO_BRANCH_PHONE).toMatch(/^\+200\d+$/);
    const source = fs.readFileSync(path.resolve(__dirname, '../../src/cli/demo-clinic.ts'), 'utf8');
    expect(source).not.toMatch(/\+966/);
  });
});
