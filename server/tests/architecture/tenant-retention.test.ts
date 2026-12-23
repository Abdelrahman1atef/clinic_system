import fs from 'fs';
import path from 'path';
import {
  DELETE, EXPIRING, KEEP, RETENTION_CLASSES, delegateOf, organisationModels, retentionOf, retentionTable, tableOf,
} from '../../src/shared/tenant-tables';

/**
 * 079 (WP-02 T118; G66 "all tenant models classified", SEC-05): every organisation model is classified for retention,
 * the classification agrees with the export and deletion registries instead of restating them, and no model claims an
 * expiry that nothing implements. A table nobody can falsify is a table that drifts, so each of these four checks can
 * fail on a real mistake rather than on a missing import.
 */
describe('tenant retention classification', () => {
  const all = organisationModels();
  const root = path.resolve(__dirname, '../..');

  it('classifies every organisation model once, in a class the registry knows, with a stated basis', () => {
    const table = retentionTable();
    expect(table.map((row) => row.model).sort()).toEqual([...all].sort());
    for (const row of table) {
      expect(RETENTION_CLASSES).toContain(row.class);
      // A basis is the reason a row is kept; an empty or one-word one is a placeholder, not a classification.
      expect(row.basis.trim().length).toBeGreaterThan(20);
    }
  });

  it('agrees with the deletion registry in both directions', () => {
    const kept = new Set<string>(KEEP);
    const deleted = new Set<string>(DELETE);
    for (const model of all) {
      const rule = retentionOf(model);
      // A row kept past the clinic's deletion is platform history; anything else leaves with the clinic, whether it
      // expires first or not.
      if (rule.class === 'platform_record') expect(kept.has(model)).toBe(true);
      else expect(deleted.has(model)).toBe(true);
    }
    for (const model of KEEP) expect(retentionOf(model).class).toBe('platform_record');
  });

  it('does not let one model be both clock-pruned and platform history', () => {
    for (const model of Object.keys(EXPIRING)) {
      expect((KEEP as readonly string[]).includes(model)).toBe(false);
    }
  });

  it('proves every claimed expiry against the code that does the pruning', () => {
    for (const [model, rule] of Object.entries(EXPIRING)) {
      expect(rule.class).toBe('expiring');
      expect(rule.days ?? 0).toBeGreaterThan(0);
      expect((rule.applies_to ?? '').trim()).not.toBe('');

      const file = path.resolve(root, rule.pruned_by as string);
      expect(fs.existsSync(file)).toBe(true);
      const source = fs.readFileSync(file, 'utf8');
      // The pruning module has to name the rows it removes, by delegate, table or model.
      const names = [delegateOf(model), tableOf(model), model];
      expect(names.some((name) => source.includes(name))).toBe(true);

      // And the period this registry states has to be the period the code uses. The number normally lives in a
      // constants file beside the pruner rather than in the delete itself, so the whole module directory is read:
      // the claim is checked against the module, not against one file's spelling of it.
      const dir = path.dirname(file);
      const module = fs.readdirSync(dir).filter((entry) => entry.endsWith('.ts')).map((entry) => fs.readFileSync(path.join(dir, entry), 'utf8'));
      expect(module.some((text) => text.includes(String(rule.days)))).toBe(true);
    }
  });
});
