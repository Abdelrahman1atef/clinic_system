import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, loginAs, bearer, SeededContext } from '../setup/auth';
import { seedBranchCalendar } from '../setup/scheduling';
import { buildSearchText } from '../../src/modules/clinical-catalog/clinical-catalog.service';
import type { ClinicalFindingKind } from '@prisma/client';

const DAY = 24 * 60 * 60 * 1000;

/** 017 research R5: no query → the organisation's ten most used entries of the last 90 days, per kind. */
describe('clinical catalogue: most used', () => {
  let ctx: SeededContext;
  let token: string;
  let patientId: string;
  let encounterId: string;

  const item = (name: string, kind: ClinicalFindingKind = 'diagnosis') =>
    prisma.clinicalCatalogItem.create({
      data: { organization_id: ctx.organizationId, kind, code_system: 'local', name, name_ar: `${name} ع`, search_text: buildSearchText({ name, name_ar: `${name} ع` }) },
    });

  const use = async (catalog_item_id: string | null, times: number, opts: { ageDays?: number; deleted?: boolean; kind?: ClinicalFindingKind } = {}) => {
    for (let i = 0; i < times; i += 1) {
      await prisma.diagnosis.create({
        data: {
          encounter_id: encounterId, patient_id: patientId, catalog_item_id, kind: opts.kind ?? 'diagnosis', name: 'snapshot',
          created_at: new Date(Date.now() - (opts.ageDays ?? 1) * DAY), deleted_at: opts.deleted ? new Date() : null,
        },
      });
    }
  };

  const mostUsed = async (query = 'kind=diagnosis') => {
    const res = await request(app).get(`/api/v1/clinical-catalog?${query}`).set(bearer(token));
    expect(res.status).toBe(200);
    return res.body.data as { items: { name: string }[]; mode?: string };
  };

  beforeAll(async () => {
    await resetDb();
    ctx = await seedOrgBranchAdmin();
    token = await loginAs(app);
    const seeded = await seedBranchCalendar(ctx);
    patientId = seeded.patient.id;
    const encounter = await prisma.encounter.create({
      data: { branch_id: ctx.branchId, patient_id: patientId, provider_id: ctx.userId, created_by: ctx.userId, encounter_number: 'ENC-MU', encounter_date: new Date() },
    });
    encounterId = encounter.id;
  });
  afterAll(disconnectDb);

  it('answers an empty list when nothing was recorded yet', async () => {
    const body = await mostUsed();
    expect(body.items).toEqual([]);
    expect(body.mode).toBe('most_used');
  });

  it('orders by count over 90 days, ignoring older, deleted and free-text findings', async () => {
    const a = await item('Alpha');
    const b = await item('Bravo');
    const c = await item('Charlie');
    const old = await item('Old only');
    const gone = await item('Deleted only');
    await use(a.id, 3);
    await use(b.id, 2);
    await use(c.id, 1);
    await use(old.id, 4, { ageDays: 100 });
    await use(gone.id, 4, { deleted: true });
    await use(null, 5);
    expect((await mostUsed()).items.map((i) => i.name)).toEqual(['Alpha', 'Bravo', 'Charlie']);
  });

  it('is per kind', async () => {
    const s = await item('Toothache', 'symptom');
    await use(s.id, 1, { kind: 'symptom' });
    expect((await mostUsed('kind=symptom')).items.map((i) => i.name)).toEqual(['Toothache']);
  });

  it('skips deactivated entries and caps the list at ten', async () => {
    const extra = [];
    for (let i = 1; i <= 12; i += 1) extra.push(await item(`Extra ${String(i).padStart(2, '0')}`));
    for (const e of extra) await use(e.id, 1);
    await prisma.clinicalCatalogItem.update({ where: { id: extra[0].id }, data: { is_active: false } });
    const names = (await mostUsed()).items.map((i) => i.name);
    expect(names).toHaveLength(10);
    expect(names).not.toContain('Extra 01');
    expect(names.slice(0, 3)).toEqual(['Alpha', 'Bravo', 'Charlie']);
  });
});
