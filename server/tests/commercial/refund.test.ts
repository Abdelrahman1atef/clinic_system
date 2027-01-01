import fs from 'fs';
import path from 'path';
import { compute } from '../../src/modules/entitlement/entitlement.service';

/**
 * 079 WP-07 T070-01 (COMM-05): a refund, and what it can and cannot take back.
 *
 * **This file records today's behaviour; it does not endorse it.** COMM-05 asks that "a refund revokes only the line it names". Nothing in the tree revokes a
 * capability when money comes back: the refund path (`subscription.service.ts`, `refundUnapplied`) calls the gateway, sets the payment row to `refunded` and
 * logs, and touches no grant and no entitlement. Money is not an input to the resolver at all, so there is nothing a refund could change; and the link that
 * would let it name a line is unwritten - `FeatureGrant` has the columns for it (`origin`, `origin_ref`), the one writer of a grant is `replaceGrant`, and
 * nothing passes `origin_ref`. Filed as #1219, with what closing it needs.
 *
 * So the cases assert what is true and checkable: a capability moves when its *grant* moves, not when a payment is refunded, and nothing in the tree links the
 * two. The day someone writes the link, the tripwire fails, and that failure is the signal to replace it with the real revocation case.
 */
const SERVER = path.resolve(__dirname, '../..');
const source = (relative: string): string => fs.readFileSync(path.join(SERVER, relative), 'utf8');
/** Every server source file: the tripwire below watches the whole tree, not the two files someone happened to think of. */
const sources = (dir: string): string[] =>
  fs.readdirSync(dir, { withFileTypes: true })
    .flatMap((entry) => (entry.isDirectory() ? sources(path.join(dir, entry.name)) : entry.name.endsWith('.ts') ? [path.join(dir, entry.name)] : []));
const SOURCES = sources(path.join(SERVER, 'src'));

const NOW = new Date('2026-10-15T12:00:00Z');
const DENTISTRY = { slug: 'dentistry', module_keys: ['dental.chart', 'dental.perio', 'dental.perio.research'] };
/** A plan that does not sell `dental.chart`, so the only way the key can arrive is a grant. */
const PLAN = ['core.patients', 'core.scheduling', 'core.encounters', 'core.admin', 'core.billing'];

describe('a refund and the capability behind it (T070-01)', () => {
  it('entitles a purchased capability while the grant is live, and withholds it when the grant goes', () => {
    const withGrant = compute({ planKeys: PLAN, overrides: [], specialties: [DENTISTRY], flags: [], grants: [{ key: 'dental.chart', ends_at: null }] }, NOW);
    expect(withGrant.modules).toContain('dental.chart');
    expect(withGrant.sources['dental.chart']?.stage).toBe('grants');

    // The grant is the purchase: take it away and the capability goes with it, whether the plan ever sold it or not.
    const without = compute({ planKeys: PLAN, overrides: [], specialties: [DENTISTRY], flags: [], grants: [] }, NOW);
    expect(without.modules).not.toContain('dental.chart');
  });

  it('has no writer that links a grant to the payment that bought it, which is why a refund cannot name a line', () => {
    // The one writer of a grant in the tree is `replaceGrant`, and the column a purchase would fill is on its input. The check watches that name, not one
    // someone imagined - a tripwire looking for a writer that does not exist cannot fire.
    const writer = source('src/modules/entitlement/entitlement.repository.ts');
    expect(writer).toMatch(/export const replaceGrant/);
    expect(writer).toMatch(/origin_ref\?: string \| null/);

    // Nothing passes it anywhere in `src`. The pattern is word-bounded: `origin_reference` is a different column (the log line's request reference) and must not
    // count as a writer. This is the assertion that fails the day #1219 is implemented: the purchase writes the link, and this case then
    // becomes "a refund revokes only the line it names".
    const mentioning = SOURCES.filter((file) => /\borigin_ref\b/.test(fs.readFileSync(file, 'utf8'))).map((file) => path.relative(SERVER, file));
    expect(mentioning).toEqual(['src/modules/entitlement/entitlement.repository.ts']);

    // And the refund path reaches neither the grant table nor its writer, so a refund has nothing to name even if it wanted to.
    expect(source('src/modules/subscription/subscription.service.ts')).not.toMatch(/replaceGrant|featureGrant|feature_grants/);
  });
});
