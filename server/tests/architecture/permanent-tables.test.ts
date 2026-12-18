import fs from 'fs';
import path from 'path';
import { clearOrder, outsideLinks } from '../../scripts/clear-scope';
import {
  PERMANENT_MODEL_TABLES,
  PERMANENT_TABLES,
  assertNoPermanentTables,
  permanentRecordsRefusal,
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

  it('refuses in both namings, and there is no declaration that gets past it', () => {
    // 079 #218, decided 2026-12-18: the owner removed the per-caller declaration. A path working in Prisma models is refused exactly as a path working
    // in table names, and passing a second argument changes nothing - that argument no longer exists, which the type system enforces.
    expect(permanentTableRefusal(['EInvoiceDocument', 'patients'])).toContain('einvoice_documents');
    expect(permanentTableRefusal(['AuditLog'])).toContain('audit_logs');
    expect(permanentTableRefusal(['einvoice_documents', 'audit_logs'])).toMatch(/audit_logs, einvoice_documents/);
    // The refusal has to say where the rule comes from, or it gets argued with instead of obeyed.
    expect(permanentTableRefusal(['audit_logs'])).toContain('PERMANENT_TABLES');
    expect(permanentTableRefusal(['audit_logs'])).toContain('server/src/shared/permanent-tables.ts');
    expect(permanentTableRefusal(['audit_logs'])).toMatch(/audited tenant erasure/);
  });

  it('is quiet about a path that touches none of them', () => {
    expect(permanentTableRefusal(['patients', 'appointments', 'invoices'])).toBeNull();
    expect(permanentTableRefusal([])).toBeNull();
  });
});

describe('the refusal for a clinic that holds permanent rows (#218)', () => {
  it('says nothing when the clinic holds none, which is the case the list-level guard cannot see', () => {
    // The defect this closes: the list-level guard answers "would this path touch a permanent table", so a clinic with no documents was refused for the
    // schema's sake. This answers "does this clinic hold one", and a database holding a document for clinic A must not stop clinic B being cleared.
    expect(permanentRecordsRefusal([])).toBeNull();
  });

  it('names the table and the count, and says nothing was deleted', () => {
    const refusal = permanentRecordsRefusal([{ table: 'einvoice_documents', count: 2 }]);
    expect(refusal).toContain('einvoice_documents (2)');
    expect(refusal).toMatch(/Nothing was deleted/);
    // And where the rule and the remaining route live, because a refusal that does not say is argued with instead of obeyed.
    expect(refusal).toContain('permanent-tables.ts');
    expect(refusal).toContain('tenant-deletion.service.ts');
  });

  it('names every table it found, not the first one', () => {
    const refusal = permanentRecordsRefusal([
      { table: 'einvoice_documents', count: 1 },
      { table: 'care_episode_assignment_history', count: 3 },
    ]);
    expect(refusal).toContain('einvoice_documents (1)');
    expect(refusal).toContain('care_episode_assignment_history (3)');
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

  it('the cleanup list carries no permanent table, so the tool does its job and leaves them in place', () => {
    // 079 #218 review: the first version of this change left `EInvoiceDocument` in the cleanup's list, so the guard refused for every organisation on
    // every database - including one with no invoices. The fix is to narrow the list, not to soften the guard: the cleanup clears patient records and
    // leaves the signed e-invoice documents, and the guard fires only if someone adds a permanent table back.
    expect(permanentTableRefusal(clearOrder())).toBeNull();
    for (const table of PERMANENT_TABLES) {
      expect(clearOrder().map((model) => model)).not.toContain(table);
    }
    // And the link that made the old version fail is optional, so leaving the document does not block deleting its invoice: `outsideLinks()` reports it
    // as an optional link, which the cleanup nulls before deleting the invoice.
    expect(clearOrder()).toContain('Invoice');
    expect(clearOrder()).not.toContain('EInvoiceDocument');
    expect(outsideLinks().optional).toContainEqual({ model: 'EInvoiceDocument', columns: ['invoice_id'] });
  });

  it('still refuses when a permanent table is put back into a delete path', () => {
    // The property the owner asked for, proven on the real list rather than on a paraphrase: put a permanent table back and the tool's own guard - the
    // fourth statement in `clear-patient-records.ts`, before anything touches the database - refuses by name.
    const widened = [...clearOrder(), 'EInvoiceDocument'];
    const refusal = permanentTableRefusal(widened);
    expect(refusal).toContain('einvoice_documents');
    expect(refusal).toContain('permanent-tables.ts');
    expect(() => assertNoPermanentTables(widened)).toThrow(/refused/);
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
