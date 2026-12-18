import fs from 'fs';
import path from 'path';
import {
  PERMANENT_MODEL_TABLES,
  PERMANENT_TABLES,
  permanentTableRefusal,
} from '../../src/shared/permanent-tables';

/**
 * #218: the owner's rule, as one list and one refusal.
 *
 * The rule is not "these rows can never be deleted" - the clinic's own deletion removes a signed e-invoice document, and the demo reset is refused
 * outright when the care histories exist. It is that no delete path may touch one **by accident**: a path declares the permanent table it means to
 * touch, beside the check and with a reason, and anything else is refused by name. These cases are the two halves of that: the refusal fires on what
 * was not declared, and it does not fire on what was.
 */
const repoRoot = path.resolve(__dirname, '../../..');
const read = (file: string): string => fs.readFileSync(path.join(repoRoot, file), 'utf8');

describe('permanentTableRefusal (#218)', () => {
  it('refuses a path that would touch a permanent table without declaring it, and names the table', () => {
    expect(permanentTableRefusal(['patients', 'audit_logs'])).toContain('audit_logs');
    expect(permanentTableRefusal(['patients', 'audit_logs'])).toMatch(/refused/);
    expect(permanentTableRefusal(['care_episode_assignment_history', 'einvoice_documents'])).toContain('care_episode_assignment_history');
    // Both of them, in the order they appear, so a path that trips two does not learn about one at a time.
    expect(permanentTableRefusal(['einvoice_documents', 'audit_logs'])).toMatch(/audit_logs, einvoice_documents/);
  });

  it('passes a path that declared what it means to touch, in either naming', () => {
    expect(permanentTableRefusal(['patients', 'einvoice_documents'], ['einvoice_documents'])).toBeNull();
    // A caller working in Prisma models declares the model and is understood the same way.
    expect(permanentTableRefusal(['EInvoiceDocument', 'patients'], ['EInvoiceDocument'])).toBeNull();
    expect(permanentTableRefusal(['AuditLog'], ['audit_logs'])).toBeNull();
    // Declaring one does not declare the others.
    expect(permanentTableRefusal(['einvoice_documents', 'audit_logs'], ['EInvoiceDocument'])).toContain('audit_logs');
  });

  it('is quiet about a path that touches none of them', () => {
    expect(permanentTableRefusal(['patients', 'appointments', 'invoices'])).toBeNull();
    expect(permanentTableRefusal([])).toBeNull();
  });
});

describe('the list itself (#218)', () => {
  it('names tables the schema really has, so a rename cannot leave a dead entry guarding nothing', () => {
    const schema = read('server/prisma/schema.prisma');
    const mapped = new Set([...schema.matchAll(/@@map\("([a-z0-9_]+)"\)/g)].map((match) => match[1]));
    expect([...PERMANENT_TABLES].filter((table) => !mapped.has(table))).toEqual([]);
  });

  it('maps every permanent table to a model, and every model to a table', () => {
    const mapped = new Set(Object.values(PERMANENT_MODEL_TABLES));
    expect([...PERMANENT_TABLES].filter((table) => !mapped.has(table))).toEqual([]);
    const schema = read('server/prisma/schema.prisma');
    for (const [model, table] of Object.entries(PERMANENT_MODEL_TABLES)) {
      expect(schema).toMatch(new RegExp(`model ${model} \\{[\\s\\S]*?@@map\\("${table}"\\)`));
    }
  });
});

describe('every delete path that can reach one of them (#218)', () => {
  /**
   * A source assertion, and the only shape that can test a script's first statement: there is no unit of a `#!/usr/bin/env tsx` script to call. It
   * asserts position - the guard is imported, called, and called before the first delete - because a guard that runs after the first `deleteMany` is
   * a guard that has already lost.
   */
  const guarded = (file: string, guard: string, before: string[]) => {
    const source = read(file);
    // The whole call, not its first line: `assertNoPermanentTables(clearOrder()` alone would still pass with the declared list changed to anything,
    // and the declared list is exactly the judgement a reviewer has to read. A change to it has to show up as a change to this test.
    expect(source).toContain(guard);
    const at = source.indexOf(guard);
    for (const needle of before) {
      const first = source.indexOf(needle);
      expect(first).toBeGreaterThan(-1);
      expect(at).toBeLessThan(first);
    }
  };

  it('clear-patient-records refuses a permanent table it did not declare, before it deletes anything', () => {
    guarded('server/scripts/clear-patient-records.ts', "assertNoPermanentTables(clearOrder(), ['EInvoiceDocument']);", ['deleteMany']);
  });

  it('orphan-files refuses a production deployment before it removes a file', () => {
    guarded('server/src/cli/orphan-files.ts', "assertNotProduction('orphan-files --delete');", ['store.remove(']);
  });

  it('the demo reset cannot reach the histories at all: it refuses when they exist, before the first delete', () => {
    // Stronger than the list for this path - the reset refuses a demo that carries either history rather than declaring it, which is why the guard
    // here is a count and not a declaration.
    guarded('server/src/cli/demo-clinic.ts', 'const financialRequests = await prisma.careFinancialRequest.count({ where: { organization_id: organizationId } });', ['tx.campaignRecipient.deleteMany']);
    guarded('server/src/cli/demo-clinic.ts', 'const assignmentHistory = await prisma.careEpisodeAssignmentHistory.count({ where: { organization_id: organizationId } });', ['tx.campaignRecipient.deleteMany']);
  });

  it('the automated sweep is refused outside a test database, which is the other half of the rule', () => {
    guarded('server/src/cli/demo-clinic.ts', "assertTestDatabaseOnly('demo:clinic --reset');", ['await resetDemoContent(']);
  });
});
