import en from '../../src/config/locales/en/translation.json';
import ar from '../../src/config/locales/ar/translation.json';

const flatten = (obj: Record<string, unknown>, prefix = ''): string[] =>
  Object.entries(obj).flatMap(([k, v]) =>
    v && typeof v === 'object' ? flatten(v as Record<string, unknown>, `${prefix}${k}.`) : [`${prefix}${k}`]
  );

/**
 * i18next plural keys (`key_one`, `key_other`): a family is a base with its `_other` form. Each language needs the
 * forms its plural rules use (Intl.PluralRules — English one/other, Arabic zero/one/two/few/many/other), so the two
 * catalogues are compared by family, not key by key (as the client's locale test does).
 */
const PLURAL = /^(.*)_(zero|one|two|few|many|other)$/;

const catalogueOf = (keys: string[]) => {
  const all = new Set(keys);
  const families = new Map<string, Set<string>>();
  const plain: string[] = [];
  for (const key of keys) {
    const m = PLURAL.exec(key);
    if (m && all.has(`${m[1]}_other`)) {
      if (!families.has(m[1])) families.set(m[1], new Set());
      families.get(m[1])!.add(m[2]);
    } else plain.push(key);
  }
  return { plain: new Set(plain), families };
};

const valueAt = (obj: unknown, dotted: string) =>
  dotted.split('.').reduce<unknown>((acc, part) => (acc && typeof acc === 'object' ? (acc as Record<string, unknown>)[part] : undefined), obj);

/** FR-019 / FR-021: the server catalogues must stay in lock-step. */
describe('server locale parity (en ⇄ ar)', () => {
  const enCatalogue = catalogueOf(flatten(en));
  const arCatalogue = catalogueOf(flatten(ar));

  it('has every English key in Arabic', () => {
    expect([...enCatalogue.plain].filter((k) => !arCatalogue.plain.has(k))).toEqual([]);
    expect([...enCatalogue.families.keys()].filter((k) => !arCatalogue.families.has(k))).toEqual([]);
  });

  it('has every Arabic key in English', () => {
    expect([...arCatalogue.plain].filter((k) => !enCatalogue.plain.has(k))).toEqual([]);
    expect([...arCatalogue.families.keys()].filter((k) => !enCatalogue.families.has(k))).toEqual([]);
  });

  // 023: the daily failed-messages notification is the first counted server text.
  it('gives every plural text all the forms of its language (Arabic: zero, one, two, few, many, other)', () => {
    const missing = (language: string, families: Map<string, Set<string>>) =>
      [...families].flatMap(([base, forms]) =>
        new Intl.PluralRules(language).resolvedOptions().pluralCategories.filter((form) => !forms.has(form)).map((form) => `${language}: ${base}_${form}`)
      );
    expect([...missing('en', enCatalogue.families), ...missing('ar', arCatalogue.families)]).toEqual([]);
    expect(arCatalogue.families.get('notification.failed_summary.body')).toEqual(new Set(['zero', 'one', 'two', 'few', 'many', 'other']));
    expect(enCatalogue.families.get('notification.failed_summary.body')).toEqual(new Set(['one', 'other']));
  });

  // A namespace left empty is invisible to every check above: flattening it yields no keys, so parity, blanks and references all pass over it. It is still a
  // dead key a later reader has to check, so it is named here rather than tolerated - #730 left one behind by moving a key out of it.
  it('has no empty namespace in either catalogue', () => {
    const empty = (catalogue: Record<string, unknown>, prefix = ''): string[] =>
      Object.entries(catalogue).flatMap(([k, v]) =>
        v && typeof v === 'object'
          ? (Object.keys(v as Record<string, unknown>).length === 0 ? [`${prefix}${k}`] : empty(v as Record<string, unknown>, `${prefix}${k}.`))
          : []
      );
    expect([...empty(en), ...empty(ar)]).toEqual([]);
  });

  it('has no empty translations, at any depth', () => {
    const blank = (catalogue: unknown) => (k: string) => {
      const value = valueAt(catalogue, k);
      return typeof value !== 'string' || !value.trim();
    };
    expect([...flatten(en).filter(blank(en)), ...flatten(ar).filter(blank(ar))]).toEqual([]);
  });

  it('nests only keys that exist (every $t(...) reference resolves in both languages)', () => {
    const nested = (catalogue: Record<string, unknown>) =>
      flatten(catalogue).flatMap((k) => {
        const value = String(valueAt(catalogue, k));
        return [...value.matchAll(/\$t\(([^)]+)\)/g)].map((m) => m[1]);
      });
    for (const catalogue of [en, ar] as Record<string, unknown>[]) {
      for (const ref of nested(catalogue)) {
        // A reference may end in an interpolated part (`message.channels.{{channel}}`): its parent must be an object.
        const [fixed] = ref.split('{{');
        const target = fixed.endsWith('.') ? valueAt(catalogue, fixed.slice(0, -1)) : valueAt(catalogue, fixed);
        expect(target === undefined ? ref : 'ok').toBe('ok');
      }
    }
  });
});
