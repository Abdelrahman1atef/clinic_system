import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, loginAs, bearer } from '../setup/auth';
import { buildSearchText } from '../../src/modules/clinical-catalog/clinical-catalog.service';

/** 017 SC-003: results for a query in under half a second with 1,000 catalogue entries. */
describe('clinical catalogue: search performance', () => {
  let token: string;
  const timings: number[] = [];

  beforeAll(async () => {
    await resetDb();
    const ctx = await seedOrgBranchAdmin();
    token = await loginAs(app);
    const words = ['caries', 'pulpitis', 'abscess', 'gingivitis', 'fracture', 'erosion', 'calculus', 'impaction', 'cyst', 'lesion'];
    const arabic = ['تسوس', 'التهاب اللب', 'خراج', 'التهاب اللثة', 'كسر', 'تآكل', 'جير', 'انطمار', 'كيس', 'آفة'];
    const rows = Array.from({ length: 1000 }, (_, i) => {
      const name = `${words[i % 10]} of tooth type ${i}`;
      const name_ar = `${arabic[i % 10]} في السن رقم ${i}`;
      const code = `T${String(i).padStart(4, '0')}`;
      return {
        organization_id: ctx.organizationId, kind: 'diagnosis' as const, code_system: 'local' as const, code, name, name_ar,
        synonyms: [words[(i + 3) % 10]], search_text: buildSearchText({ code, name, name_ar, synonyms: [words[(i + 3) % 10]] }),
      };
    });
    await prisma.clinicalCatalogItem.createMany({ data: rows });
    await prisma.$executeRawUnsafe('ANALYZE clinical_catalog_items');
  });
  afterAll(disconnectDb);

  it.each(['caries', 'car', 'T00', 'pulpitis tooth', encodeURIComponent('التهاب'), encodeURIComponent('اسنان'), 'tooth type 99', 'zzz'])(
    'answers %s in under 500 ms',
    async (q) => {
      const started = Date.now();
      const res = await request(app).get(`/api/v1/clinical-catalog?q=${q}`).set(bearer(token));
      const elapsed = Date.now() - started;
      timings.push(elapsed);
      expect(res.status).toBe(200);
      expect(res.body.data.items.length).toBeLessThanOrEqual(20);
      expect(elapsed).toBeLessThan(500);
    },
  );

  it('reports the slowest query of the run', () => {
    console.info(`clinical-catalog search, 1,000 rows: max ${Math.max(...timings)} ms over ${timings.length} queries`);
    expect(timings.length).toBeGreaterThan(0);
  });
});
