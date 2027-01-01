// A local installation answers one clinic on one machine, and the API keeps a ceiling while it does (`RATE_LIMIT_API`, 1200 requests a minute per
// client address - `server/src/app.ts`). The ceiling is there to refuse a runaway loop, never a person: a receptionist who registers a patient
// must not be the one who reaches it, and the sentence she gets when she does ("this installation is receiving requests faster than it can answer")
// is a true sentence about a fault she did not cause.
//
// This file is that promise, driven the way the screen is driven: sign in, open *Add patient*, leave the form open the way a receptionist does
// while she types a name and a phone number, then register. It fails on either half:
//
//   - the form read the clinical catalogue more than once per kind while it sat there. It used to read it once per *render* - the fallback list
//     it was given was a new array every render and it was one of the load's dependencies - which measured 22 reads in a quarter of a second in
//     the jsdom case (`PatientForm.catalog-burst.test.tsx`) and hundreds here;
//   - any request of the flow came back 429.
//
// The e2e stack raises the ceiling (`e2e/global-setup.ts` sets RATE_LIMIT_API=10000000) so the suite's one address can do a whole run's work, and
// that is why this reached a clinic: no browser case had ever seen a refusal. The request budget below is the assertion that holds whatever the
// ceiling is; the 429 watch is the assertion that holds at any ceiling.
import { test, expect } from './helpers/fixtures';
import { signIn } from './helpers/sign-in';
import { registerPatient } from './helpers/walk-in';

const CATALOGUE = '/api/v1/clinical-catalog/patient-options';

/** The two kinds the form offers (allergies, chronic conditions), allowing for the form mounting twice on a route change. */
const READS_ALLOWED = 4;

test('registering a patient never spends the installation\'s request ceiling', async ({ page, bootstrapInfo }) => {
  test.setTimeout(180_000);
  // A retry runs against the database the failed attempt left; a phone of its own keeps the duplicate warning off the form.
  const attempt = test.info().retry;
  const patient = { first: 'Nadia', last: `Throttle${attempt === 0 ? '' : ` ${attempt + 1}`}`, phone: `050555679${attempt}` };

  const reads: string[] = [];
  const throttled: string[] = [];
  page.on('request', (request) => {
    if (request.url().includes(CATALOGUE)) reads.push(request.url());
  });
  page.on('response', (response) => {
    if (response.status() === 429) throttled.push(`${response.request().method()} ${new URL(response.url()).pathname}`);
  });

  await signIn(page, bootstrapInfo.ownerEmail, bootstrapInfo.ownerPassword, 'en');

  await test.step('the form sits open the way a receptionist leaves it', async () => {
    await page.goto('/patients/new');
    await expect(page.locator('input[name="first_name"]')).toBeVisible();
    // The window is the dwell itself: a burst is a rate, so the only way to see one is to leave the screen alone and count. Three seconds is
    // many round trips on a local installation and a fraction of one on a hosted stack, and the count is reported either way.
    await page.waitForTimeout(3_000);
    expect(reads.length, `the patient form read the catalogue ${reads.length} times in three seconds, standing still`).toBeLessThanOrEqual(READS_ALLOWED);
  });

  await test.step('and the registration that follows is answered, not refused', async () => {
    reads.length = 0;
    await registerPatient(page, patient, 'Register Patient');
    expect(reads.length, `the registration read the catalogue ${reads.length} times`).toBeLessThanOrEqual(READS_ALLOWED);
    expect(throttled, 'a request of the registration was throttled').toEqual([]);
  });
});
