import {
  DELETE, EXCLUDED_COLUMNS, KEEP, NOT_EXPORTED, deletionOrder, exportedColumns, exportedModels, keptReferencesToClear,
  modelInfo, optionalLinksToClear, organisationModels,
} from '../../src/shared/tenant-tables';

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
    const publicValues = new Set(['einvoice_hash']);
    for (const name of exportedModels()) {
      const leaked = exportedColumns(name).filter((column) => secretish.test(column) && !publicValues.has(column));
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
});
