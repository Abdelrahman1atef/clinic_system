import { disconnectDb, prisma } from '../setup/db';

const TABLES = ['invoice_settlements', 'invoice_discount_requests', 'patient_credit_applications'];

describe('066 settlement tables', () => {
  afterAll(disconnectDb);

  it('forces tenant row-level security on every settlement table', async () => {
    const tables = await prisma.$queryRaw<{ relname: string; relrowsecurity: boolean; relforcerowsecurity: boolean }[]>`
      SELECT relname, relrowsecurity, relforcerowsecurity
      FROM pg_class
      WHERE relname = ANY(${TABLES}) AND relkind = 'r'
    `;
    expect(tables.map((row) => row.relname).sort()).toEqual([...TABLES].sort());
    expect(tables.every((row) => row.relrowsecurity && row.relforcerowsecurity)).toBe(true);

    const policies = await prisma.$queryRaw<{ tablename: string; policyname: string }[]>`
      SELECT tablename, policyname FROM pg_policies
      WHERE schemaname = 'public' AND tablename = ANY(${TABLES})
    `;
    for (const table of TABLES) {
      expect(policies.filter((row) => row.tablename === table).map((row) => row.policyname).sort())
        .toEqual(['rls_bypass', 'tenant_isolation']);
    }
  });

  it('allows historical refunds to stay unclassified', async () => {
    const rows = await prisma.$queryRaw<{ is_nullable: string; column_default: string | null }[]>`
      SELECT is_nullable, column_default FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'payments' AND column_name = 'refund_kind'
    `;
    expect(rows).toEqual([{ is_nullable: 'YES', column_default: null }]);
  });
});
