import { readFileSync } from 'fs';
import { join } from 'path';
import request from 'supertest';
import app from '../../src/app';
import { resetDb, disconnectDb } from '../setup/db';
import { PLATFORM_API, createAdmin, platformBearer, platformSignIn } from '../setup/platform';

/**
 * 079 WP-09 T090-04 (ADMIN-04, FR-052, G53): ordinary platform administration cannot reach medical data.
 *
 * The exclusion holds today because the routes do not exist - which is the right way for it to hold and the reason it needs a test: an exclusion
 * that lives only in the absence of code is re-decided by whoever adds the next platform route. So this asserts it over the generated router
 * table (every path the platform API declares), and then at runtime, where a route that slipped through would answer.
 *
 * Three things make this a check rather than a comment:
 *  - the pattern list is exercised against the clinic API, which does carry these resources, so a pattern that matched nothing would fail here
 *    instead of passing there;
 *  - the table has a floor, so a router that lost its mounts cannot pass by being empty;
 *  - the runtime case uses the most privileged role, so a 403 somewhere lower in the chain cannot stand in for the route not existing.
 */
const CLINICAL = /patient|encounter|prescription|diagnos|chart|visit|tooth|perio|clinical|medical|record|document|image|photo|derm|lab|vital|allerg|treatment/i;

/** Every path the API document declares under the platform prefix - the router table, generated from the routers themselves. */
const documentPaths = (): string[] => {
  const document = JSON.parse(readFileSync(join(__dirname, '../../../docs/api/openapi.json'), 'utf8')) as { paths: Record<string, unknown> };
  return Object.keys(document.paths);
};

const platformPaths = (): string[] => documentPaths().filter((path) => path.startsWith(`${PLATFORM_API}/`));

/** The clinical resources the exclusion is about, as a path suffix would spell them. */
const CLINICAL_PROBES = [
  '/patients',
  '/patients/00000000-0000-4000-8000-0000000000aa',
  '/tenants/00000000-0000-4000-8000-0000000000aa/patients',
  '/tenants/00000000-0000-4000-8000-0000000000aa/encounters',
  '/tenants/00000000-0000-4000-8000-0000000000aa/prescriptions',
  '/tenants/00000000-0000-4000-8000-0000000000aa/diagnoses',
  '/tenants/00000000-0000-4000-8000-0000000000aa/dental-charts',
  '/tenants/00000000-0000-4000-8000-0000000000aa/visit-documents',
  '/encounters',
  '/prescriptions',
  '/diagnoses',
  '/dental-charts',
  '/visit-documents',
];

describe('ADMIN-04: the platform API exposes no medical data', () => {
  it('the pattern matches the clinical routes the clinic API does carry', () => {
    // Without this, a typo in the pattern would make the case below pass on an empty set and prove nothing.
    const clinical = documentPaths().filter((path) => CLINICAL.test(path) && !path.startsWith(`${PLATFORM_API}/`));
    expect(clinical.length).toBeGreaterThan(20);
    expect(clinical).toEqual(expect.arrayContaining([expect.stringMatching(/^\/api\/v1\/patients/)]));
  });

  it('no path under the platform prefix names a clinical resource', () => {
    const named = platformPaths().filter((path) => CLINICAL.test(path));
    expect(named).toEqual([]);
  });

  it('the platform table is not empty - a floor, so a router that lost its mounts cannot pass', () => {
    const paths = platformPaths();
    expect(paths.length).toBeGreaterThanOrEqual(100);
    // And the routes the console actually needs are among them, so the floor is not met by announcements alone.
    expect(paths).toEqual(expect.arrayContaining([`${PLATFORM_API}/tenants`, `${PLATFORM_API}/tenants/{id}`, `${PLATFORM_API}/admins`]));
  });

  describe('at runtime, as the most privileged administrator', () => {
    beforeAll(async () => {
      await resetDb();
    });
    afterAll(async () => {
      await disconnectDb();
    });

    it.each(CLINICAL_PROBES)('%s is not there (404, not a refusal from lower in the chain)', async (path) => {
      const bearer = platformBearer(await platformSignIn(app, await createAdmin({ role: 'platform_owner' })));
      const response = await request(app).get(`${PLATFORM_API}${path}`).set('Authorization', bearer);

      // 404 rather than 401/403: the route does not exist. A refusal would mean the resource exists behind a permission check, which is a
      // different claim from the one ADMIN-04 makes and the one this test must hold.
      expect({ path, status: response.status }).toEqual({ path, status: 404 });
    });
  });
});
