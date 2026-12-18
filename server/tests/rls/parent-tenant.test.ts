import { PrismaClient } from '@prisma/client';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, type SeededContext } from '../setup/auth';

/**
 * Audit C1-08 (closed by migration 20261104200000_parent_tenant_guards; was `it.failing` on the F1 branch while the gap was open): a child row
 * of organisation B must not point at a parent of organisation A. The policy only checks the child's own `organization_id` (and a trigger fills
 * it from its parent), and a foreign key says "the parent exists", not "the parent is mine" - so every single-column foreign key between two
 * clinic tables now has an AFTER ROW guard trigger `ptg_*` (see the migration for why a trigger and not composite keys).
 *
 * Three things are checked: (1) the catalogue - no eligible single-column foreign key lacks its guard (a later migration that adds a foreign key must call
 * `SELECT public.ensure_parent_tenant_guards();` or this fails, naming the key), (2) every composite foreign key carries organization_id on both sides,
 * so it provides the same tenant boundary directly in the database, (3) behaviour - a real insert and a real update that cross organisations are refused, and the same insert inside one organisation succeeds
 * (so a refusal can only come from the parent check).
 */
const app = new PrismaClient({ datasources: { db: { url: process.env.DATABASE_URL } } });
const as = <T>(organizationId: string, fn: (tx: PrismaClient) => Promise<T>): Promise<T> =>
  app.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT set_config('app.organization_id', ${organizationId}, true)`;
    return fn(tx as unknown as PrismaClient);
  });
const REFUSED = /parent_tenant_mismatch|row-level security|violates|foreign key/i;

let a: SeededContext;
let bOrganizationId: string;
let invoiceOfA: string;
let patientOfA: string;

beforeAll(async () => {
  await resetDb();
  a = await seedOrgBranchAdmin();
  bOrganizationId = (await prisma.organization.create({ data: { currency: 'EGP', country: 'EG', name: 'Clinic B', slug: 'clinic-b' } })).id;
  patientOfA = (await prisma.patient.create({ data: { branch_id: a.branchId, patient_number: 'PA-P', first_name: 'A', last_name: 'Patient', phone: '+966500000012' } })).id;
  invoiceOfA = (await prisma.invoice.create({ data: { organization_id: a.organizationId, branch_id: a.branchId, patient_id: patientOfA, created_by: a.userId, invoice_date: new Date(), status: 'draft', subtotal: 0, total: 0 } as never })).id;
});
afterAll(async () => {
  await app.$disconnect();
  await disconnectDb();
});

/** The migration's own filter, read from the live catalogue: single-column keys between two tables that both carry a NOT NULL organization_id. */
const ELIGIBLE = `
  SELECT c.conname, cl.relname AS child, ch.attname AS child_column, pl.relname AS parent,
         'ptg_' || left(cl.relname || '_' || ch.attname, 40) || '_' || left(md5(cl.relname || '.' || c.conname), 8) AS guard
    FROM pg_constraint c
    JOIN pg_class cl ON cl.oid = c.conrelid
    JOIN pg_namespace cn ON cn.oid = cl.relnamespace AND cn.nspname = 'public'
    JOIN pg_class pl ON pl.oid = c.confrelid
    JOIN pg_namespace pn ON pn.oid = pl.relnamespace AND pn.nspname = 'public'
    JOIN pg_attribute ch ON ch.attrelid = c.conrelid AND ch.attnum = c.conkey[1]
   WHERE c.contype = 'f' AND array_length(c.conkey, 1) = 1 AND ch.attname <> 'organization_id'
     AND EXISTS (SELECT 1 FROM pg_attribute x WHERE x.attrelid = c.conrelid AND x.attname = 'organization_id' AND x.attnotnull AND NOT x.attisdropped)
     AND EXISTS (SELECT 1 FROM pg_attribute x WHERE x.attrelid = c.confrelid AND x.attname = 'organization_id' AND x.attnotnull AND NOT x.attisdropped)`;

describe('every foreign key between clinic tables has a parent-tenant guard (C1-08)', () => {
  it('the catalogue holds a good number of eligible keys (the query itself is not matching nothing)', async () => {
    const rows = await prisma.$queryRawUnsafe<{ n: bigint }[]>(`SELECT count(*) AS n FROM (${ELIGIBLE}) e`);
    expect(Number(rows[0].n)).toBeGreaterThan(100);
  });

  it('no eligible foreign key lacks its guard trigger', async () => {
    const missing = await prisma.$queryRawUnsafe<{ child: string; child_column: string; parent: string }[]>(
      `SELECT e.child, e.child_column, e.parent FROM (${ELIGIBLE}) e
        WHERE NOT EXISTS (
          SELECT 1 FROM pg_trigger tg JOIN pg_class cl ON cl.oid = tg.tgrelid
           WHERE NOT tg.tgisinternal AND tg.tgname = e.guard AND cl.relname = e.child)
        ORDER BY e.child, e.child_column`,
    );
    // A non-empty list names each key: add `SELECT public.ensure_parent_tenant_guards();` to the migration that created it.
    expect(missing.map((m) => `${m.child}.${m.child_column} -> ${m.parent}`)).toEqual([]);
  });

  it('no guard is left without its foreign key (a dropped or renamed key, a dropped table)', async () => {
    const stale = await prisma.$queryRawUnsafe<{ tgname: string; child: string }[]>(
      `SELECT tg.tgname, cl.relname AS child FROM pg_trigger tg JOIN pg_class cl ON cl.oid = tg.tgrelid
        WHERE NOT tg.tgisinternal AND tg.tgname LIKE 'ptg\\_%' AND tg.tgname NOT IN (SELECT guard FROM (${ELIGIBLE}) e)
        ORDER BY 2, 1`,
    );
    expect(stale.map((s) => `${s.child}: ${s.tgname}`)).toEqual([]);
    const orphanFunctions = await prisma.$queryRawUnsafe<{ proname: string }[]>(
      `SELECT p.proname FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace AND n.nspname = 'public'
        WHERE p.proname LIKE 'ptg\\_%' AND p.proname NOT IN (SELECT guard FROM (${ELIGIBLE}) e) ORDER BY 1`,
    );
    expect(orphanFunctions.map((f) => f.proname)).toEqual([]);
  });

  it('every composite foreign key between clinic tables includes organization_id on both sides', async () => {
    const rows = await prisma.$queryRawUnsafe<{ conname: string; child: string; parent: string }[]>(
      `SELECT c.conname, cl.relname AS child, pl.relname AS parent FROM pg_constraint c
         JOIN pg_class cl ON cl.oid = c.conrelid JOIN pg_namespace n ON n.oid = cl.relnamespace AND n.nspname = 'public'
         JOIN pg_class pl ON pl.oid = c.confrelid
        WHERE c.contype = 'f' AND array_length(c.conkey, 1) > 1
          AND EXISTS (SELECT 1 FROM pg_attribute x WHERE x.attrelid = c.conrelid AND x.attname = 'organization_id')
          AND EXISTS (SELECT 1 FROM pg_attribute x WHERE x.attrelid = c.confrelid AND x.attname = 'organization_id')
          AND (NOT EXISTS (SELECT 1 FROM unnest(c.conkey) k(attnum) JOIN pg_attribute x ON x.attrelid = c.conrelid AND x.attnum = k.attnum WHERE x.attname = 'organization_id')
            OR NOT EXISTS (SELECT 1 FROM unnest(c.confkey) k(attnum) JOIN pg_attribute x ON x.attrelid = c.confrelid AND x.attnum = k.attnum WHERE x.attname = 'organization_id'))`,
    );
    expect(rows.map((r) => `${r.child}.${r.conname} -> ${r.parent}`)).toEqual([]);
  });
});

/**
 * The rollback files and later migrations call `drop_parent_tenant_guards` before they drop a guarded column (tests/architecture/
 * guarded-column-drops.test.ts reads their text). The text scan cannot see the database, so this does: the helper exists in the migrated
 * database - a database migrated from an earlier revision of the guards migration (no helper) makes every `to_regprocedure` guarded call in a
 * rollback file skip silently and the column drop then fail with 2BP01 - and for EVERY guarded column the helper really removes the guard so
 * the column can be dropped (rolled back afterwards).
 */
describe('the helper a rollback calls works on the real database (C1-08)', () => {
  class Undo extends Error {}

  it('drop_parent_tenant_guards(text, text) exists (else the database holds an old revision of the guards migration: recreate it)', async () => {
    const [{ found }] = await prisma.$queryRawUnsafe<{ found: string | null }[]>(`SELECT to_regprocedure('public.drop_parent_tenant_guards(text,text)')::text AS found`);
    expect(found).not.toBeNull();
  });

  it('for every guarded column, calling it lets the column be dropped (the call matches the guard that depends on it)', async () => {
    const pairs = await prisma.$queryRawUnsafe<{ child: string; child_column: string }[]>(`SELECT DISTINCT e.child, e.child_column FROM (${ELIGIBLE}) e ORDER BY 1, 2`);
    expect(pairs.length).toBeGreaterThan(100);
    // Columns may have domain triggers in addition to the C1-08 guard. The BEFORE INSERT trigger `<table>_organization_from_branch` (migration
    // 20261008120000_tenant_numbering) fills organization_id from the branch, so it reads branch_id and blocks a DROP COLUMN (2BP01) whatever the
    // helper removed. A rollback that drops one of these columns must drop that trigger itself. Each is expected to fail naming exactly that
    // trigger (so a guard left behind, which would name a `ptg_*` trigger, still fails the test) - not a blanket skip.
    const OLDER_DEPENDENT: Record<string, string[]> = {
      'appointments.branch_id': ['appointments_organization_from_branch'],
      'encounters.branch_id': ['encounters_organization_from_branch'],
      'patients.branch_id': ['patients_organization_from_branch'],
      'treatment_plans.branch_id': ['treatment_plans_organization_from_branch'],
      'care_episodes.appointment_id': ['care_episodes_validate_links'],
      'care_episodes.booked_provider_id': ['care_episodes_validate_links'],
      'care_episodes.branch_id': ['care_episodes_validate_links'],
      'care_episodes.encounter_id': ['care_episodes_validate_links'],
      'care_episodes.patient_id': ['care_episodes_validate_links'],
      'care_episodes.responsible_provider_id': ['care_episodes_validate_links'],
      'invoices.financial_provider_id': ['invoices_financial_attribution_guard'],
    };
    const failed: string[] = [];
    for (const { child, child_column } of pairs) {
      const key = `${child}.${child_column}`;
      try {
        await prisma.$transaction(async (tx) => {
          const [{ n }] = await tx.$queryRawUnsafe<{ n: number }[]>(`SELECT public.drop_parent_tenant_guards('${child}', '${child_column}') AS n`);
          if (n < 1) throw new Error('the helper found no guard');
          await tx.$executeRawUnsafe(`ALTER TABLE "${child}" DROP COLUMN "${child_column}"`);
          throw new Undo('roll back');
        });
      } catch (error) {
        if (error instanceof Undo) {
          if (OLDER_DEPENDENT[key]) failed.push(`${key}: dropped although ${OLDER_DEPENDENT[key].join(', ')} should still depend on it (remove it from OLDER_DEPENDENT)`);
          continue;
        }
        // Prisma's message starts with a blank line: keep the database's own text, not the first line.
        const message = (error as Error).message.split('\n').map((line) => line.trim()).filter(Boolean).join(' | ').slice(0, 500);
        const expected = OLDER_DEPENDENT[key];
        const onlyOlderTrigger = expected !== undefined && expected.every((name) => message.includes(`trigger ${name} on table ${child} depends on column ${child_column}`)) && !/ptg_/.test(message);
        if (!onlyOlderTrigger) failed.push(`${key}: ${message}`);
      }
    }
    expect(failed).toEqual([]);
  }, 120_000);
});

describe('ensure_parent_tenant_guards() keeps the guard catalogue true (scratch tables, owner connection)', () => {
  const ensure = async () => (await prisma.$queryRawUnsafe<{ made: number; dropped: number }[]>('SELECT * FROM public.ensure_parent_tenant_guards()'))[0];
  const guardsOn = async (table: string) =>
    (
      await prisma.$queryRawUnsafe<{ tgname: string }[]>(
        `SELECT tg.tgname FROM pg_trigger tg JOIN pg_class cl ON cl.oid = tg.tgrelid
          WHERE NOT tg.tgisinternal AND tg.tgname LIKE 'ptg\\_%' AND cl.relname = '${table}' ORDER BY 1`,
      )
    ).map((r) => r.tgname);
  const functionCount = async (names: string[]) =>
    Number(
      (await prisma.$queryRawUnsafe<{ n: bigint }[]>(`SELECT count(*) AS n FROM pg_proc WHERE proname IN (${names.map((n) => `'${n}'`).join(',') || "''"})`))[0].n,
    );
  const orgOne = '11111111-1111-4111-8111-111111111111';
  const orgTwo = '22222222-2222-4222-8222-222222222222';
  const parentId = '33333333-3333-4333-8333-333333333333';

  beforeEach(async () => {
    await prisma.$executeRawUnsafe('DROP TABLE IF EXISTS scratch_child');
    await prisma.$executeRawUnsafe('DROP TABLE IF EXISTS scratch_parent');
    await prisma.$executeRawUnsafe('CREATE TABLE scratch_parent (id uuid PRIMARY KEY, organization_id uuid NOT NULL)');
    await prisma.$executeRawUnsafe(
      'CREATE TABLE scratch_child (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), organization_id uuid NOT NULL, parent_id uuid, CONSTRAINT scratch_child_parent_id_fkey FOREIGN KEY (parent_id) REFERENCES scratch_parent (id))',
    );
    await prisma.$executeRawUnsafe(`INSERT INTO scratch_parent (id, organization_id) VALUES ('${parentId}', '${orgOne}')`);
  });
  afterEach(async () => {
    await prisma.$executeRawUnsafe('DROP TABLE IF EXISTS scratch_child');
    await prisma.$executeRawUnsafe('DROP TABLE IF EXISTS scratch_parent');
    await ensure(); // the scratch guards' keys are gone: this removes them too
  });

  it('a new key gets its guard: the same organisation passes, another is refused, a NULL parent passes', async () => {
    await ensure();
    expect(await guardsOn('scratch_child')).toHaveLength(1);
    await expect(prisma.$executeRawUnsafe(`INSERT INTO scratch_child (organization_id, parent_id) VALUES ('${orgOne}', '${parentId}')`)).resolves.toBe(1);
    await expect(prisma.$executeRawUnsafe(`INSERT INTO scratch_child (organization_id, parent_id) VALUES ('${orgTwo}', '${parentId}')`)).rejects.toThrow(/parent_tenant_mismatch/);
    await expect(prisma.$executeRawUnsafe(`INSERT INTO scratch_child (organization_id, parent_id) VALUES ('${orgTwo}', NULL)`)).resolves.toBe(1);
  });

  it('runs again without duplicating anything', async () => {
    const first = await ensure();
    const second = await ensure();
    expect(second.made).toBe(first.made);
    expect(Number(second.dropped)).toBe(0);
    expect(await guardsOn('scratch_child')).toHaveLength(1);
  });

  it("a dropped key's guard, trigger and function, is removed by the next run", async () => {
    await ensure();
    const [name] = await guardsOn('scratch_child');
    expect(await functionCount([name])).toBe(1);
    await prisma.$executeRawUnsafe('ALTER TABLE scratch_child DROP CONSTRAINT scratch_child_parent_id_fkey');
    const after = await ensure();
    expect(Number(after.dropped)).toBeGreaterThanOrEqual(1);
    expect(await guardsOn('scratch_child')).toEqual([]);
    expect(await functionCount([name])).toBe(0);
  });

  it('a renamed key leaves exactly one guard, under the new name', async () => {
    await ensure();
    const [before] = await guardsOn('scratch_child');
    await prisma.$executeRawUnsafe('ALTER TABLE scratch_child RENAME CONSTRAINT scratch_child_parent_id_fkey TO scratch_child_parent_renamed_fkey');
    await ensure();
    const after = await guardsOn('scratch_child');
    expect(after).toHaveLength(1);
    expect(after[0]).not.toBe(before);
    expect(await functionCount([before])).toBe(0);
  });

  it('refuses to continue when old data already crosses organisations, naming the key and the count', async () => {
    await prisma.$executeRawUnsafe(`INSERT INTO scratch_child (organization_id, parent_id) VALUES ('${orgTwo}', '${parentId}')`);
    await expect(ensure()).rejects.toThrow(/parent_tenant_existing_data: scratch_child\.parent_id -> scratch_parent holds 1 row/);
    expect(await guardsOn('scratch_child')).toEqual([]);
  });
});

describe('a child of clinic B cannot point at a parent of clinic A (C1-08)', () => {
  const item = (organizationId: string, invoiceId: string) => (tx: PrismaClient) =>
    tx.invoiceItem.create({ data: { organization_id: organizationId, invoice_id: invoiceId, description: 'Smuggled', quantity: 1, unit_price: 1, total: 1 } as never });

  it("control: under A's own organisation the same item is accepted", async () => {
    await expect(as(a.organizationId, item(a.organizationId, invoiceOfA))).resolves.toBeTruthy();
  });

  it("an insert: invoice_items in B pointing at A's invoice is refused", async () => {
    await expect(as(bOrganizationId, item(bOrganizationId, invoiceOfA))).rejects.toThrow(REFUSED);
  });

  it('the owner connection (no row-level security) is refused too: the organisation comparison, not the policy, does it', async () => {
    await expect(
      prisma.invoiceItem.create({ data: { organization_id: bOrganizationId, invoice_id: invoiceOfA, description: 'Smuggled', quantity: 1, unit_price: 1, total: 1 } as never }),
    ).rejects.toMatchObject({ code: 'P2003' }); // Prisma maps SQLSTATE 23503 to P2003 and drops the trigger's own text (the raw-SQL case below keeps it)
  });

  it("an update: moving A's item into B (organization_id) while it points at A's invoice is refused, and the row stays A's", async () => {
    const own = await prisma.invoiceItem.create({ data: { organization_id: a.organizationId, invoice_id: invoiceOfA, description: 'Own', quantity: 1, unit_price: 1, total: 1 } as never });
    await expect(prisma.$executeRaw`UPDATE invoice_items SET organization_id = ${bOrganizationId}::uuid WHERE id = ${own.id}::uuid`).rejects.toThrow(/parent_tenant_mismatch/);
    const after = await prisma.invoiceItem.findUnique({ where: { id: own.id } });
    expect((after as unknown as { organization_id: string }).organization_id).toBe(a.organizationId);
  });
});
