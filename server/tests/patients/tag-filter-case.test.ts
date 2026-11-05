import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, loginAs, bearer, type SeededContext } from '../setup/auth';
import { startAudit, waitForAudit } from '../setup/audit';

/**
 * Clinic tester note, 2026-11-05: a patient tagged `Vip` was not found when the list was filtered by `VIP` - the list's tag filter was an exact match. It now
 * matches whatever the case or the spaces around the tag (as the segments' tag condition always did: `lower(btrim(tag))`), through `tags_lower` - the database's
 * lower-cased, trimmed copy of `tags` (a trigger fills it, a GIN index serves the filter). The tags are stored as typed, and `tags_lower` is not an API field.
 */
describe('the patient list filters by tag without regard to case (tester note 2026-11-05)', () => {
  let ctx: SeededContext;
  let token: string;
  let n = 0;

  const register = async (tags: string[] | undefined, name: string) => {
    n += 1;
    const res = await request(app)
      .post('/api/v1/patients')
      .set(bearer(token))
      .send({ branch_id: ctx.branchId, first_name: name, last_name: 'Tag', phone: `+9665000${String(80_000 + n)}`, date_of_birth: '1990-01-01', gender: 'female', ...(tags ? { tags } : {}) });
    expect(res.status).toBe(201);
    return res.body.data as { id: string; tags: string[] };
  };
  const search = async (body: Record<string, unknown>) => {
    const res = await request(app).post('/api/v1/patients/search').set(bearer(token)).send({ take: 100, ...body });
    expect(res.status).toBe(200);
    return (res.body.data.items as { first_name: string }[]).map((p) => p.first_name).sort();
  };

  beforeAll(async () => {
    await resetDb();
    ctx = await seedOrgBranchAdmin();
    token = await loginAs(app);
    await startAudit();
    await register(['Vip'], 'Typed');
    await register([' VIP '], 'Spaced');
    await register(['vip', 'Ortho'], 'Lower');
    await register(['VIPER'], 'Longer');
    await register(['Ortho'], 'Other');
    await register(undefined, 'Untagged');
  });
  afterAll(disconnectDb);

  it('finds `Vip`, ` VIP ` and `vip` by `VIP`, `vip` or ` Vip ` - and not `VIPER`', async () => {
    for (const asked of ['VIP', 'vip', ' Vip ']) {
      expect(await search({ tags: [asked] })).toEqual(['Lower', 'Spaced', 'Typed']);
    }
  });

  it('any of several tags, each compared the same way; an empty or blank tag matches nothing; no tags filter = everyone', async () => {
    expect(await search({ tags: ['VIP', 'ORTHO'] })).toEqual(['Lower', 'Other', 'Spaced', 'Typed']);
    expect(await search({ tags: ['ORTHO'] })).toEqual(['Lower', 'Other']);
    expect(await search({ tags: ['   '] })).toEqual([]);
    expect((await search({})).length).toBe(6);
  });

  it('combines with the other filters', async () => {
    expect(await search({ tags: ['VIP'], q: 'Typed' })).toEqual(['Typed']);
    expect(await search({ tags: ['VIP'], gender: 'male' })).toEqual([]);
  });

  it('keeps the tags as typed, and does not put tags_lower in an answer', async () => {
    const res = await request(app).post('/api/v1/patients/search').set(bearer(token)).send({ tags: ['vip'], take: 100 });
    const items = res.body.data.items as Record<string, unknown>[];
    expect(items.find((p) => p.first_name === 'Typed')?.tags).toEqual(['Vip']);
    expect(items.find((p) => p.first_name === 'Spaced')?.tags).toEqual([' VIP ']);
    for (const item of items) expect(item).not.toHaveProperty('tags_lower');
    const created = await register(['Mixed Case'], 'Created');
    expect(created).not.toHaveProperty('tags_lower');
    expect(created.tags).toEqual(['Mixed Case']);
  });

  it('follows an edit of the tags (the database fills tags_lower on every write)', async () => {
    const patient = await register(['Gold'], 'Edited');
    expect(await search({ tags: ['GOLD'] })).toContain('Edited');
    expect((await request(app).put(`/api/v1/patients/${patient.id}`).set(bearer(token)).send({ tags: ['Platinum'] })).status).toBe(200);
    expect(await search({ tags: ['gold'] })).not.toContain('Edited');
    expect(await search({ tags: ['PLATINUM'] })).toContain('Edited');
    const row = await prisma.patient.findUniqueOrThrow({ where: { id: patient.id } });
    expect(row.tags).toEqual(['Platinum']);
    expect(row.tags_lower).toEqual(['platinum']);
    await prisma.patient.update({ where: { id: patient.id }, data: { tags: [] } });
    expect((await prisma.patient.findUniqueOrThrow({ where: { id: patient.id } })).tags_lower).toEqual([]);
  });

  it('keeps tags_lower out of the audit diff of a tag edit', async () => {
    const patient = await register(['Silver'], 'Audited');
    await request(app).put(`/api/v1/patients/${patient.id}`).set(bearer(token)).send({ tags: ['Bronze'] });
    await waitForAudit();
    const entry = await prisma.auditLog.findFirst({ where: { entity_id: patient.id, action: 'update' }, orderBy: { created_at: 'desc' } });
    const changes = (entry?.changes ?? {}) as Record<string, unknown>;
    expect(Object.keys(changes)).toContain('tags');
    expect(Object.keys(changes)).not.toContain('tags_lower');
  });

  it('is the same reading as the segments\' tag condition (they were already case-insensitive)', async () => {
    const preview = await request(app)
      .post('/api/v1/segments/preview')
      .set(bearer(token))
      .send({ filters: { logic: 'AND', conditions: [{ field: 'tags', operator: 'contains', value: 'VIP' }] } });
    expect(preview.status).toBe(200);
    expect(preview.body.data.count).toBe((await search({ tags: ['VIP'] })).length);
  });

  it('uses the index for the filter (an index scan on tags_lower, not a scan of every patient\'s tags)', async () => {
    const plan = await prisma.$transaction(async (tx) => {
      await tx.$executeRawUnsafe('SET LOCAL enable_seqscan = off');
      return tx.$queryRawUnsafe<{ 'QUERY PLAN': string }[]>(`EXPLAIN SELECT id FROM patients WHERE tags_lower && ARRAY['vip']::text[]`);
    });
    expect(plan.map((r) => r['QUERY PLAN']).join('\n')).toMatch(/patients_tags_lower_idx/);
  });
});
