import fs from 'fs';
import path from 'path';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, type SeededContext } from '../setup/auth';

/**
 * Tester note 2026-11-05: the `patient_tags_lower` migration - the trigger that fills `tags_lower` (lower-cased, trimmed, de-duplicated, blanks dropped, NULL
 * safe), its data step replayed on patients that predate it, and its rollback file (run inside a transaction that is undone).
 */
const dir = path.join(__dirname, '../../prisma');
const migration = (): string => {
  const folder = fs.readdirSync(path.join(dir, 'migrations')).find((f) => f.endsWith('_patient_tags_lower'));
  if (!folder) throw new Error('patient_tags_lower migration not found');
  return fs.readFileSync(path.join(dir, 'migrations', folder, 'migration.sql'), 'utf8');
};
const rollback = (): string => fs.readFileSync(path.join(dir, 'rollback', fs.readdirSync(path.join(dir, 'rollback')).find((f) => f.endsWith('_patient_tags_lower.sql')) as string), 'utf8');
/** The statements of a SQL file: comments dropped, `$$` bodies kept whole. */
const statements = (sql: string): string[] => {
  const out: string[] = [];
  let current = '';
  let inBlock = false;
  for (const line of sql.split('\n').filter((l) => !l.trimStart().startsWith('--'))) {
    current += `${line}\n`;
    if ((line.match(/\$\$/g) ?? []).length % 2 === 1) inBlock = !inBlock;
    if (!inBlock && line.trimEnd().endsWith(';')) {
      if (current.trim()) out.push(current.trim());
      current = '';
    }
  }
  return out;
};

describe('patient_tags_lower migration', () => {
  let ctx: SeededContext;
  let n = 0;
  const patient = async (tags: string[] | null) => {
    n += 1;
    return (
      await prisma.patient.create({
        data: { branch_id: ctx.branchId, patient_number: `P-TL-${n}`, first_name: 'Tag', last_name: `Lower${n}`, phone: `+9665001${String(10_000 + n)}`, ...(tags === null ? {} : { tags }) },
      })
    ).id;
  };
  const lowerOf = async (id: string) => (await prisma.patient.findUniqueOrThrow({ where: { id } })).tags_lower;

  beforeAll(async () => {
    await resetDb();
    ctx = await seedOrgBranchAdmin();
  });
  afterAll(disconnectDb);

  it('fills tags_lower on insert and on a change of tags: lower-cased, trimmed, de-duplicated, blanks dropped', async () => {
    const id = await patient(['Vip', ' VIP ', 'vip', '  ', '', 'Ortho']);
    expect((await lowerOf(id)).sort()).toEqual(['ortho', 'vip']);
    await prisma.patient.update({ where: { id }, data: { tags: ['Gold  Card'] } });
    expect(await lowerOf(id)).toEqual(['gold  card']);
    await prisma.patient.update({ where: { id }, data: { first_name: 'Renamed' } }); // a write that does not name tags leaves it alone
    expect(await lowerOf(id)).toEqual(['gold  card']);
    await prisma.patient.update({ where: { id }, data: { tags: [] } });
    expect(await lowerOf(id)).toEqual([]);
  });

  it('is safe for a patient with no tags at all (NULL or empty)', async () => {
    const id = await patient(null);
    expect(await lowerOf(id)).toEqual([]);
    await prisma.$executeRawUnsafe(`UPDATE patients SET tags = NULL WHERE id = '${id}'::uuid`);
    expect(await lowerOf(id)).toEqual([]);
  });

  it('the data step fills the patients that predate the column (replayed on rows the trigger did not see)', async () => {
    const id = await patient(['Legacy Tag']);
    await prisma.$executeRawUnsafe('ALTER TABLE patients DISABLE TRIGGER patients_tags_lower_fill');
    try {
      await prisma.$executeRawUnsafe(`UPDATE patients SET tags = ARRAY['Old', 'AGE'], tags_lower = ARRAY[]::text[] WHERE id = '${id}'::uuid`);
      expect(await lowerOf(id)).toEqual([]);
    } finally {
      await prisma.$executeRawUnsafe('ALTER TABLE patients ENABLE TRIGGER patients_tags_lower_fill');
    }
    const step = statements(migration()).find((s) => s.startsWith('UPDATE "patients" SET "tags" = "tags"'));
    expect(step).toBeTruthy();
    await prisma.$executeRawUnsafe(step as string);
    expect((await lowerOf(id)).sort()).toEqual(['age', 'old']);
  });

  it('the rollback file removes the trigger, the function, the index and the column (undone afterwards)', async () => {
    class Undo extends Error {}
    await expect(
      prisma.$transaction(async (tx) => {
        for (const statement of statements(rollback())) await tx.$executeRawUnsafe(statement);
        const left = await tx.$queryRawUnsafe<{ n: bigint }[]>(
          `SELECT (SELECT count(*) FROM pg_trigger WHERE tgname = 'patients_tags_lower_fill') + (SELECT count(*) FROM pg_proc WHERE proname = 'patients_tags_lower_fill')
                + (SELECT count(*) FROM pg_indexes WHERE indexname = 'patients_tags_lower_idx')
                + (SELECT count(*) FROM information_schema.columns WHERE table_name = 'patients' AND column_name = 'tags_lower') AS n`
        );
        expect(Number(left[0].n)).toBe(0);
        throw new Undo('roll back');
      })
    ).rejects.toBeInstanceOf(Undo);
    expect((await prisma.$queryRawUnsafe<{ n: bigint }[]>(`SELECT count(*) AS n FROM pg_trigger WHERE tgname = 'patients_tags_lower_fill'`))[0].n).toBe(1n);
  });
});
