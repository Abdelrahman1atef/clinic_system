import en from '../../src/config/locales/en/translation.json';
import ar from '../../src/config/locales/ar/translation.json';

const flatten = (obj: Record<string, unknown>, prefix = ''): string[] =>
  Object.entries(obj).flatMap(([k, v]) =>
    v && typeof v === 'object' ? flatten(v as Record<string, unknown>, `${prefix}${k}.`) : [`${prefix}${k}`]
  );

/** FR-019 / FR-021: the server catalogues must stay in lock-step. */
describe('server locale parity (en ⇄ ar)', () => {
  const enKeys = new Set(flatten(en));
  const arKeys = new Set(flatten(ar));

  it('has every English key in Arabic', () => {
    expect([...enKeys].filter((k) => !arKeys.has(k))).toEqual([]);
  });

  it('has every Arabic key in English', () => {
    expect([...arKeys].filter((k) => !enKeys.has(k))).toEqual([]);
  });

  it('has no empty translations', () => {
    const empty = [...flatten(en), ...flatten(ar)].filter((k) => {
      const [g, n] = k.split('.');
      return !(en as any)[g]?.[n]?.trim() || !(ar as any)[g]?.[n]?.trim();
    });
    expect(empty).toEqual([]);
  });
});
