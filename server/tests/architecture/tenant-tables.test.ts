import fs from 'fs';
import path from 'path';
import {
  DELETE, EXCLUDED_COLUMNS, KEEP, NOT_EXPORTED, deletionOrder, exportedColumns, exportedModels, keptReferencesToClear,
  modelInfo, optionalLinksToClear, organisationModels, tableOf,
} from '../../src/shared/tenant-tables';

/** `table → columns` of every "one of these must be set" CHECK (`"a" IS NOT NULL OR "b" IS NOT NULL …`) in the migrations. */
const oneOfChecks = (): Array<{ table: string; columns: string[] }> => {
  const dir = path.resolve(__dirname, '../../prisma/migrations');
  const found: Array<{ table: string; columns: string[] }> = [];
  for (const migration of fs.readdirSync(dir)) {
    const file = path.join(dir, migration, 'migration.sql');
    if (!fs.existsSync(file)) continue;
    const sql = fs.readFileSync(file, 'utf8');
    for (const m of sql.matchAll(/ALTER TABLE "(\w+)" ADD CONSTRAINT "\w+"\s+CHECK \(([^;]+)\);/g)) {
      const parts = m[2].split(/\s+OR\s+/);
      const columns = parts.map((part) => /^\(?"(\w+)" IS NOT NULL\)?$/.exec(part.trim())?.[1]);
      if (columns.every((c): c is string => !!c)) found.push({ table: m[1], columns });
    }
  }
  return found;
};

/**
 * 034 (T005; MVP v1.30 §25 L1, L9): every table carrying an organisation is classified for export and deletion, the
 * deletion order is children-first, and no secret leaves in an export.
 */
describe('tenant table classification', () => {
  const all = organisationModels();

  it('classifies every organisation table exactly once as kept or deleted', () => {
    const keep = new Set<string>(KEEP);
    const del = new Set<string>(DELETE);
    const unclassified = all.filter((name) => !keep.has(name) && !del.has(name));
    const both = all.filter((name) => keep.has(name) && del.has(name));
    expect(unclassified).toEqual([]);
    expect(both).toEqual([]);
    expect([...KEEP, ...DELETE].filter((name) => !all.includes(name))).toEqual([]);
  });

  it('exports every organisation table except the operator-side ones', () => {
    expect(NOT_EXPORTED.filter((name) => !all.includes(name))).toEqual([]);
    expect(exportedModels().length).toBe(all.length - NOT_EXPORTED.length);
    expect(exportedModels()).toEqual(expect.arrayContaining(['Patient', 'Encounter', 'Invoice', 'AuditLog', 'Document']));
  });

  it('never exports a secret-looking column', () => {
    const secretish = /secret|password|hash|token|sealed|credential|recovery/i;
    // The e-invoice hash (032) is printed in the invoice's own QR code — a public chain value, not a secret.
    // 063: a clinic document's `hash` is the same public value (QR tag 6, the next document's previous hash), exported with its signed XML.
    const publicValues = new Set(['einvoice_hash', 'EInvoiceDocument.hash']);
    for (const name of exportedModels()) {
      const leaked = exportedColumns(name).filter((column) => secretish.test(column) && !publicValues.has(column) && !publicValues.has(`${name}.${column}`));
      expect({ model: name, leaked }).toEqual({ model: name, leaked: [] });
    }
    for (const [model, columns] of Object.entries(EXCLUDED_COLUMNS)) {
      for (const column of columns) expect(modelInfo(model).fields.some((f) => f.name === column)).toBe(true);
    }
  });

  it('orders the deletion children first and lists the links to empty', () => {
    const order = deletionOrder();
    expect(order).toHaveLength(DELETE.length);
    const at = (name: string) => order.indexOf(name);
    expect(at('InvoiceItem')).toBeLessThan(at('Invoice'));
    expect(at('PerioSite')).toBeLessThan(at('PerioToothReading'));
    expect(at('ToothCondition')).toBeLessThan(at('ToothRecord'));
    expect(at('Encounter')).toBeLessThan(at('Patient'));
    expect(at('UserRole')).toBeLessThan(at('Role'));
    expect(keptReferencesToClear()).toEqual(
      expect.arrayContaining([
        { model: 'User', columns: ['default_room_id'] },
        { model: 'Subscription', columns: ['payment_method_id'] },
      ])
    );
    expect(() => optionalLinksToClear()).not.toThrow();
  });

  it('never empties a link that a "one of these must be set" CHECK depends on (the UPDATE would fail)', () => {
    const checks = oneOfChecks();
    expect(checks).toEqual(expect.arrayContaining([{ table: 'tooth_procedures', columns: ['procedure_id', 'clinical_import_id'] }]));
    const offenders = optionalLinksToClear().flatMap(({ model, columns }) =>
      columns
        .filter((column) => checks.some((check) => check.table === tableOf(model) && check.columns.includes(column)))
        .map((column) => `${model}.${column}`)
    );
    expect(offenders).toEqual([]);
  });

  it('removes a row before the rows its optional links point to, whenever no cycle forces otherwise', () => {
    const order = deletionOrder();
    const at = (name: string) => order.indexOf(name);
    expect(at('ToothProcedure')).toBeLessThan(at('Procedure'));
    expect(at('ToothProcedure')).toBeLessThan(at('ClinicalImport'));
    expect(at('VisitIntake')).toBeLessThan(at('Appointment'));
    expect(at('VisitIntake')).toBeLessThan(at('Encounter'));
  });

  it('exports and deletes the drug list and prescriptions with the clinic, lines and links first (053, §28 RX22)', () => {
    for (const model of ['DrugCatalogItem', 'Prescription', 'PrescriptionItem', 'PrescriptionDiagnosis']) {
      expect(DELETE).toContain(model);
      expect(NOT_EXPORTED).not.toContain(model);
      expect(exportedModels()).toContain(model);
    }
    const order = deletionOrder();
    const at = (name: string) => order.indexOf(name);
    expect(at('PrescriptionItem')).toBeLessThan(at('Prescription'));
    expect(at('PrescriptionItem')).toBeLessThan(at('DrugCatalogItem'));
    expect(at('PrescriptionDiagnosis')).toBeLessThan(at('Prescription'));
    expect(at('PrescriptionDiagnosis')).toBeLessThan(at('Diagnosis'));
    expect(at('Prescription')).toBeLessThan(at('Encounter'));
    // *Correct*'s link to the prescription it replaced is emptied first (a link inside the same table).
    expect(optionalLinksToClear()).toEqual(expect.arrayContaining([{ model: 'Prescription', columns: ['supersedes_id'] }]));
  });

  it('exports and deletes the prescription sets with the clinic (053 phase 1b, §28 RX18, RX22)', () => {
    expect(DELETE).toContain('PrescriptionSet');
    expect(NOT_EXPORTED).not.toContain('PrescriptionSet');
    expect(exportedModels()).toContain('PrescriptionSet');
    expect(deletionOrder()).toContain('PrescriptionSet');
  });
});
