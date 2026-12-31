import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, loginAs, bearer, SeededContext } from '../setup/auth';

/**
 * #1196 slice 1: the branch's own printed identity. The property is the fallback and the blank: a branch saves these four with or without values, a
 * cleared one is NULL rather than an empty string, and the columns are nullable with nothing backfilled - so a clinic that has filled nothing prints
 * exactly what it prints today.
 */
const COLUMNS = ['license_number', 'tax_id', 'payment_instructions', 'payment_instructions_ar', 'address_ar'] as const;

describe('#1196 branch printed identity', () => {
  let ctx: SeededContext;
  let token: string;

  beforeAll(async () => {
    await resetDb();
    ctx = await seedOrgBranchAdmin();
    token = await loginAs(app);
  });
  afterAll(disconnectDb);

  it('adds the four columns as nullable, with no default', async () => {
    const rows = await prisma.$queryRawUnsafe<Array<{ column_name: string; is_nullable: string; column_default: string | null }>>(
      `SELECT column_name, is_nullable, column_default FROM information_schema.columns WHERE table_name = 'branches' AND column_name = ANY($1)`,
      [...COLUMNS]
    );
    expect(rows.map((r) => r.column_name).sort()).toEqual([...COLUMNS].sort());
    for (const row of rows) {
      expect(row.is_nullable).toBe('YES');
      expect(row.column_default).toBeNull();
    }
  });

  it('leaves the branches that already existed untouched: nothing backfilled', async () => {
    const branch = await prisma.branch.findUniqueOrThrow({ where: { id: ctx.branchId } });
    for (const column of COLUMNS) expect(branch[column]).toBeNull();
  });

  it('saves a branch with all four, and reads them back', async () => {
    const created = await request(app).post('/api/v1/branches').set(bearer(token)).send({
      name: 'North', code: 'NTH-1196', status: 'inactive',
      license_number: 'LIC-1196', tax_id: '3001196', payment_instructions: 'Pay at the desk', payment_instructions_ar: 'ادفع في الاستقبال',
      address_ar: 'شارع الشمال',
    });
    expect(created.status).toBe(201);
    expect(created.body.data).toMatchObject({
      license_number: 'LIC-1196', tax_id: '3001196', payment_instructions: 'Pay at the desk', payment_instructions_ar: 'ادفع في الاستقبال',
      address_ar: 'شارع الشمال',
    });
    const row = await prisma.branch.findUniqueOrThrow({ where: { id: created.body.data.id } });
    expect(row.license_number).toBe('LIC-1196');
  });

  it('saves a branch with none of them, and prints nothing of its own', async () => {
    const created = await request(app).post('/api/v1/branches').set(bearer(token)).send({ name: 'South', code: 'STH-1196', status: 'inactive' });
    expect(created.status).toBe(201);
    const row = await prisma.branch.findUniqueOrThrow({ where: { id: created.body.data.id } });
    for (const column of COLUMNS) expect(row[column]).toBeNull();
  });

  it('clears a field to NULL whether the screen sends null, an empty string or whitespace', async () => {
    const created = await request(app).post('/api/v1/branches').set(bearer(token)).send({
      name: 'East', code: 'EST-1196', status: 'inactive', license_number: 'LIC-1', tax_id: 'TAX-1',
    });
    const id = created.body.data.id as string;

    const clearedWithNull = await request(app).put(`/api/v1/branches/${id}`).set(bearer(token)).send({ license_number: null });
    expect(clearedWithNull.status).toBe(200);
    expect((await prisma.branch.findUniqueOrThrow({ where: { id } })).license_number).toBeNull();

    // `optionalText` turns a blank into NULL at the validator, so neither an empty string nor whitespace can reach the column and make "is this set?"
    // a lie on the row.
    const clearedWithEmpty = await request(app).put(`/api/v1/branches/${id}`).set(bearer(token)).send({ tax_id: '' });
    expect(clearedWithEmpty.status).toBe(200);
    expect((await prisma.branch.findUniqueOrThrow({ where: { id } })).tax_id).toBeNull();
    const clearedWithSpace = await request(app).put(`/api/v1/branches/${id}`).set(bearer(token)).send({ address_ar: '   ' });
    expect(clearedWithSpace.status).toBe(200);
    expect((await prisma.branch.findUniqueOrThrow({ where: { id } })).address_ar).toBeNull();
  });

  it('keeps the phone optional and still refuses a bad one', async () => {
    // The three cases the `.optional()` on the sanitizer chain must not blur: omitted saves, empty clears, and a non-number is still a 400 rather than
    // being waved through because the field became optional.
    const withoutPhone = await request(app).post('/api/v1/branches').set(bearer(token)).send({ name: 'NoPhone', code: 'NPH-1196', status: 'inactive' });
    expect(withoutPhone.status).toBe(201);

    const bad = await request(app).post('/api/v1/branches').set(bearer(token)).send({ name: 'BadPhone', code: 'BPH-1196', status: 'inactive', phone: 123 });
    expect(bad.status).toBe(400);
    expect(bad.body.error.map((e: { field: string }) => e.field)).toContain('phone');

    const badUpdate = await request(app).put(`/api/v1/branches/${ctx.branchId}`).set(bearer(token)).send({ phone: 123 });
    expect(badUpdate.status).toBe(400);
  });

  it('normalises an empty-string phone to NULL, so both ways of clearing it print the clinic number', async () => {
    // #1196: the screen sends null and a direct caller may send ''. Without this the two paths disagreed - `??` does not fall back on '', so the second
    // printed a letterhead with no phone line at all.
    const created = await request(app).post('/api/v1/branches').set(bearer(token)).send({ name: 'Phone', code: 'PHN-1196', status: 'inactive', phone: '0112223333' });
    const id = created.body.data.id as string;
    const cleared = await request(app).put(`/api/v1/branches/${id}`).set(bearer(token)).send({ phone: '' });
    expect(cleared.status).toBe(200);
    expect((await prisma.branch.findUniqueOrThrow({ where: { id } })).phone).toBeNull();
  });

  it('keeps a field it was not sent, so editing the phone does not wipe a licence', async () => {
    const created = await request(app).post('/api/v1/branches').set(bearer(token)).send({
      name: 'West', code: 'WST-1196', status: 'inactive', license_number: 'LIC-KEEP', payment_instructions: 'Pay at the desk',
    });
    const id = created.body.data.id as string;
    const updated = await request(app).put(`/api/v1/branches/${id}`).set(bearer(token)).send({ phone: '0112223333' });
    expect(updated.status).toBe(200);
    const row = await prisma.branch.findUniqueOrThrow({ where: { id } });
    expect(row.license_number).toBe('LIC-KEEP');
    expect(row.payment_instructions).toBe('Pay at the desk');
  });
});
