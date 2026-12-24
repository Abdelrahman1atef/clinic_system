import fs from 'fs';
import path from 'path';
import { PERMISSION_MATRIX } from '../../src/config/permissions';
import { ACTION_MODULE, ESSENTIAL_MODULE_KEYS, FEATURE_KEYS, MODULES, MODULE_KEYS, moduleOf, SUB_FEATURES } from '../../src/config/modules';

/**
 * 028 T011 (MVP v1.23 §25 P31, research R2): every catalogued permission resource belongs to exactly one module, and
 * every module / sub-feature key written into the plan, feature-flag and specialty seeds of the migration is known.
 */
// Every migration after 028's commerce step (034 org.custom_domains, 038 derm.chart, …), read in order.
const MIGRATIONS_DIR = path.resolve(__dirname, '../../prisma/migrations');
const LATER_MIGRATIONS = fs
  .readdirSync(MIGRATIONS_DIR)
  .filter((dir) => dir > '20261014100100_commerce_growth' && fs.existsSync(path.join(MIGRATIONS_DIR, dir, 'migration.sql')))
  .sort()
  .map((dir) => fs.readFileSync(path.join(MIGRATIONS_DIR, dir, 'migration.sql'), 'utf8'))
  .join('\n');
const MIGRATION = fs.readFileSync(
  path.resolve(__dirname, '../../prisma/migrations/20261014100100_commerce_growth/migration.sql'),
  'utf8',
);

const keysIn = (sql: string): string[] => [...sql.matchAll(/'([a-z]+(?:\.[a-z0-9]+)+)'/g)].map((m) => m[1]);

/** The text between `ARRAY[` and its matching `]` — every array literal of the migration. */
const arrays = (sql: string): string[] => [...sql.matchAll(/ARRAY\[([^\]]*)\]/g)].map((m) => m[1]);

// A module's name is translated in TWO trees, and the plan screens read the server's: `plan-usage.service.ts` returns
// `t(m.name_key)`, `PlanUsage.tsx` draws it, and `plan.service.ts` does the same for the operator editor. The client's tree is read
// by one component (`NotInPlanNotice.tsx`). Both are guarded here, because a name missing from the server tree renders as the raw
// key on the clinic's plan screen - `fallbackLng: 'en'` with no `parseMissingKeyHandler` resolves a missing key to itself.
const TREES = {
  client: path.resolve(__dirname, '../../../client/public/locales'),
  server: path.resolve(__dirname, '../../src/config/locales'),
} as const;
const localeTree = (tree: keyof typeof TREES, lang: 'en' | 'ar'): unknown =>
  JSON.parse(fs.readFileSync(path.join(TREES[tree], lang, 'translation.json'), 'utf8')) as unknown;
/** `modules.core.inventory.name` read out of a nested locale file. */
const atPath = (tree: unknown, dotted: string): unknown =>
  dotted.split('.').reduce<unknown>((node, part) => (node && typeof node === 'object' ? (node as Record<string, unknown>)[part] : undefined), tree);

describe('module registry (P31)', () => {
  // 034 added org.custom_domains (the 21st), 038 derm.chart (the 22nd), 053 core.prescriptions (the 23rd),
  // 079 WP-15 T098 added the three independent capabilities (the 25th to 27th).
  it('has 27 modules with unique keys and a locale name key each', () => {
    expect(MODULES).toHaveLength(27);
    expect(new Set(MODULE_KEYS).size).toBe(27);
    expect(MODULES.every((m) => m.name_key === `modules.${m.key}.name`)).toBe(true);
  });

  it('keeps the four essential modules', () => {
    expect([...ESSENTIAL_MODULE_KEYS].sort()).toEqual(['core.admin', 'core.encounters', 'core.patients', 'core.scheduling']);
  });

  // 079 WP-15 T098-01: a module with no name in a locale is a module a clinic sees as `modules.core.inventory.name` on the
  // plan screen. The registry check above proves the key has the right SHAPE; this proves the key EXISTS, in both languages,
  // for every module - including the three independent capabilities T098 added.
  it('names every module in English and in Arabic, in both locale trees, so no screen shows a raw key', () => {
    const trees = {
      client: { en: localeTree('client', 'en'), ar: localeTree('client', 'ar') },
      server: { en: localeTree('server', 'en'), ar: localeTree('server', 'ar') },
    } as const;
    const missing = MODULES.flatMap((m) =>
      (['client', 'server'] as const).flatMap((tree) =>
        (['en', 'ar'] as const)
          .filter((lang) => {
            const value = atPath(trees[tree][lang], m.name_key);
            return typeof value !== 'string' || !String(value).trim();
          })
          .map((lang) => `${tree}/${lang}: ${m.name_key}`),
      ),
    );
    expect(missing).toEqual([]);
  });

  it('gives every catalogued permission pair a module', () => {
    const missing = PERMISSION_MATRIX.filter((r) => !moduleOf(r.resource, r.action)).map((r) => `${r.resource}:${r.action}`);
    expect(missing).toEqual([]);
  });

  it('owns each resource in exactly one module', () => {
    const owners = new Map<string, string[]>();
    for (const m of MODULES) for (const r of m.resources) owners.set(r, [...(owners.get(r) ?? []), m.key]);
    expect([...owners.entries()].filter(([, keys]) => keys.length !== 1)).toEqual([]);
  });

  it('maps every action override onto a real pair and module', () => {
    const pairs = new Set(PERMISSION_MATRIX.map((r) => `${r.resource}:${r.action}`));
    for (const [pair, key] of Object.entries(ACTION_MODULE)) {
      expect(pairs.has(pair)).toBe(true);
      expect(MODULE_KEYS).toContain(key);
    }
  });

  it('puts the 028 rows in core.admin and the research pairs in dental.perio.research', () => {
    expect(moduleOf('support_access', 'manage')).toBe('core.admin');
    expect(moduleOf('plan', 'read')).toBe('core.admin');
    expect(moduleOf('perio_chart', 'analyze')).toBe('dental.perio.research');
    expect(moduleOf('clinical_data', 'export_cohort')).toBe('dental.perio.research');
    expect(moduleOf('encounters', 'record_intake')).toBe('core.intake');
    expect(moduleOf('perio_chart', 'read')).toBe('dental.perio');
    // 040 (MVP v1.36 §3 S10): text suggestions belong to an essential module — never switched off by a plan.
    expect(moduleOf('text_suggestions', 'read')).toBe('core.encounters');
    expect(ESSENTIAL_MODULE_KEYS).toContain(moduleOf('text_suggestions', 'write'));
  });

  it('knows every key used by the plan, flag and specialty seeds (and Enterprise holds every module)', () => {
    const used = new Set(arrays(MIGRATION).flatMap(keysIn));
    expect([...used].filter((key) => !FEATURE_KEYS.includes(key))).toEqual([]);
    // 028's Enterprise row is the longest plan array that includes the multi-branch module.
    const enterprise = arrays(MIGRATION)
      .filter((a) => keysIn(a).includes('org.multibranch'))
      .sort((a, b) => keysIn(b).length - keysIn(a).length)[0];
    expect(enterprise).toBeDefined();
    // Modules added after 028 join the Enterprise plan through their own data step (034: org.custom_domains on
    // Enterprise; 038: derm.chart on every plan that lacks it).
    const later = [
      ...LATER_MIGRATIONS.matchAll(/array_append\("module_keys", '([a-z0-9._]+)'\)\s*WHERE (?:"code" = 'enterprise'|NOT \('\1' = ANY\("module_keys"\)\))/g),
    ].map((m) => m[1]);
    const have = new Set([...keysIn(enterprise!), ...later]);
    // Enterprise = every module (the four essential ones are implicit — P32); sub-feature keys are flags only.
    // 078 accounting rolls out by organization override after the rehearsal.
    expect(have.has('core.accounting')).toBe(false);
    expect(MODULE_KEYS.filter((key) => !have.has(key) && !ESSENTIAL_MODULE_KEYS.includes(key) && !key.startsWith('core.communication.automations'))).toEqual(['core.accounting']);
  });

  it('lists only dentistry-specific modules for the Dentistry specialty seed', () => {
    const dental = MODULES.filter((m) => m.specialty === 'dentistry').map((m) => m.key);
    expect(dental.sort()).toEqual(['dental.chart', 'dental.perio', 'dental.perio.research']);
    expect(SUB_FEATURES).toEqual(['dental.perio.3d']);
  });

  it('lists only the dermatology module for the Dermatology specialty (038)', () => {
    expect(MODULES.filter((m) => m.specialty === 'dermatology').map((m) => m.key)).toEqual(['derm.chart']);
    expect(moduleOf('derm_chart', 'observe')).toBe('derm.chart');
  });

  it('puts prescriptions and the drug list in core.prescriptions, a records module of every plan (053, §28 RX1)', () => {
    for (const action of ['read', 'write', 'print']) expect(moduleOf('prescriptions', action)).toBe('core.prescriptions');
    expect(moduleOf('drug_catalog', 'write')).toBe('core.prescriptions');
    expect(MODULES.find((m) => m.key === 'core.prescriptions')).toMatchObject({ kind: 'records', specialty: 'core' });
    expect(LATER_MIGRATIONS).toMatch(/array_append\("module_keys", 'core\.prescriptions'\)\s*WHERE NOT \('core\.prescriptions' = ANY\("module_keys"\)\)/);
  });
});
