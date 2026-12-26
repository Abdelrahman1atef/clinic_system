import fs from 'fs';
import path from 'path';
import { EXPIRES_WITH_PARENT,
  DELETE, EXPIRING, KEEP, RETENTION_CLASSES, delegateOf, modelInfo, organisationModels, retentionOf, retentionTable, tableOf,
} from '../../src/shared/tenant-tables';

/**
 * 079 (WP-02 T118; G66 "all tenant models classified", SEC-05): every organisation model is classified for retention,
 * the classification agrees with the export and deletion registries instead of restating them, and no model claims an
 * expiry that nothing implements.
 *
 * Each check here is written against the mutation it exists to catch, and each was replayed against that mutation: a
 * period that disagrees with the constant the code prunes by, a pruner that stops filtering on the rows the registry
 * names, a model name that no longer exists, and a model moved between KEEP and DELETE.
 *
 * The one thing this file cannot check is a model that is in neither KEEP nor DELETE: `retentionTable()` is total over
 * `organisationModels()` by construction, so it would classify such a model anyway. That guard is
 * `tenant-tables.test.ts` ("classifies every organisation table exactly once as kept or deleted"), and this file
 * depends on it rather than repeating it.
 */
describe('tenant retention classification', () => {
  const all = organisationModels();
  // `pruned_by` is a path a person types, so it is written from the repository root: `server/src/...`. This file lives
  // at <repo>/server/tests/architecture, so the repository root is three levels up. One convention, stated here, so the
  // next entry cannot be written the other way and fail on an ENOENT instead of on the rule.
  const root = path.resolve(__dirname, '../../..');
  const prunerFile = (rule: { pruned_by?: string }): { file: string; source: string } => {
    const file = path.resolve(root, rule.pruned_by as string);
    // ENOENT from readFileSync names a path nobody wrote. This names the registry value and what it resolved to.
    if (!fs.existsSync(file)) throw new Error(`the pruner path does not resolve: ${rule.pruned_by} resolved to ${file}`);
    return { file, source: fs.readFileSync(file, 'utf8') };
  };
  const moduleSource = (file: string): string =>
    fs.readdirSync(path.dirname(file)).filter((entry) => entry.endsWith('.ts'))
      .map((entry) => fs.readFileSync(path.join(path.dirname(file), entry), 'utf8')).join('\n');

  it('names models that exist, and gives each of them a basis a reader can act on', () => {
    for (const model of Object.keys(EXPIRING)) expect(() => modelInfo(model)).not.toThrow();
    for (const row of retentionTable()) {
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

  it('states every pruner path from the repository root, and resolves it from there', () => {
    for (const [model, rule] of Object.entries(EXPIRING)) {
      // The convention, asserted as a string so a second convention fails on the rule rather than on an ENOENT:
      // a registry value written from `server/` would be `src/modules/...` and fail here first.
      expect(`${model}: ${rule.pruned_by}`).toMatch(/: server\/src\//);
      expect(fs.existsSync(path.resolve(root, rule.pruned_by as string))).toBe(true);
    }
  });

  it('proves "expires with its parent" against the foreign key that has to cascade', () => {
    // A row classified as a child is removed by the parent's cascade. If the key were RESTRICT the classification would be a claim nobody checked, and the
    // rows would outlive their parent until someone noticed.
    const schema = fs.readFileSync(path.resolve(__dirname, '../../prisma/schema.prisma'), 'utf8');
    for (const [model, rule] of Object.entries(EXPIRES_WITH_PARENT)) {
      expect(RETENTION_CLASSES).toContain(rule.class);
      expect(rule.parent_model).toBeTruthy();
      const block = schema.slice(schema.indexOf(`model ${model} {`));
      const body = block.slice(0, block.indexOf('\n}'));
      const parent = rule.parent_model as string;
      const relation = new RegExp(`${parent.charAt(0).toLowerCase()}${parent.slice(1)}\\s+${parent}\\s+@relation\\([^)]*onDelete:\\s*Cascade`).test(body);
      expect({ model, cascades: relation }).toEqual({ model, cascades: true });
    }
  });

  it('does not let one model be both clock-pruned and platform history', () => {
    for (const model of Object.keys(EXPIRING)) {
      expect((KEEP as readonly string[]).includes(model)).toBe(false);
    }
  });

  it('proves the period against the constant the code prunes by, not against a comment that mentions it', () => {
    for (const [model, rule] of Object.entries(EXPIRING)) {
      const { file, source } = prunerFile(rule);
      // The pruning module has to name the rows it removes, by delegate, table or model.
      const names = [delegateOf(model), tableOf(model), model];
      expect(names.some((name) => source.includes(name))).toBe(true);

      // The period: the exported constant, read out of the module and compared with the number the registry states.
      // Digits anywhere else in the module - a comment, an example, another constant - cannot satisfy this.
      expect(rule.period_constant).toBeTruthy();
      const declared = new RegExp(`export const ${rule.period_constant}\\s*=\\s*(\\d+)`).exec(moduleSource(file));
      expect(declared).not.toBeNull();
      expect(Number(declared?.[1])).toBe(rule.days);
    }
  });

  it('proves which rows the clock takes against the pruner body, not against its file', () => {
    for (const [, rule] of Object.entries(EXPIRING)) {
      const { source } = prunerFile(rule);
      expect(rule.applies_to).toBeTruthy();
      expect(rule.pruner).toBeTruthy();
      // The exported pruner's own body, from its declaration to the next declaration or block comment. A predicate
      // anywhere else in the file does not count: the same column appears in the mark-read paths above it, and a check
      // that accepted those would stay green while the pruner itself stopped filtering on them.
      const at = source.indexOf(`export const ${rule.pruner}`);
      expect(at).toBeGreaterThan(-1);
      const rest = source.slice(at);
      const stop = rest.search(/\n\nexport |\n\n\/\*\*/);
      const body = stop < 0 ? rest : rest.slice(0, stop);
      const { column, value } = rule.applies_to as { column: string; value: string | number | boolean };
      expect(new RegExp(`${column}\\s*:\\s*${String(value)}`).test(body)).toBe(true);
    }
  });
});
