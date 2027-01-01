import { compute } from '../../src/modules/entitlement/entitlement.service';
import { DENTISTRY, SEEDED } from './frozen-plans';

/**
 * 079 WP-07 T070-01 (COMM-05): grandfathering - what happens to a clinic's capabilities when the catalog moves under it.
 *
 * This is the case the task's own rollback line calls a defect report rather than a test to bend. The resolver's stage list has a `legacy` stage and
 * `STAGES_ELSEWHERE.legacy` says "not an input yet: no agreement record exists (T070 is unbuilt), so the plan is the only purchased source".
 *
 * What is true today, stated precisely: a capability the plan no longer sells can still be held - by a grant, which is a right the clinic bought and which the
 * resolver reads at the `grants` stage whatever the catalog sells (`refund.test.ts` grants a key no plan in that file carries), or by an override, which is a
 * switch about this clinic and holds only until its `ends_at`. What no input holds is the *catalog's history*: nothing keeps a capability because a plan used
 * to sell it, so with no grant and no override the capability goes the moment the plan stops carrying it. The legacy stage is still a note, not a record.
 *
 * The day an agreement record exists, the second case here fails first, and the failure is the point: it says "a clinic now keeps something by history, and
 * the legacy stage is no longer a note".
 */
const NOW = new Date('2026-10-15T12:00:00Z');

const evaluate = (planKeys: string[]) => compute({ planKeys, overrides: [], specialties: [DENTISTRY], flags: [], grants: [] }, NOW);

describe('grandfathering, as the tree has it today (T070-01)', () => {
  it('gives a clinic exactly what its plan sells now, and nothing a plan has stopped selling', () => {
    // The same clinic, before and after the catalog drops one module it used to sell.
    const before = evaluate(SEEDED.clinic.module_keys);
    expect(before.modules).toContain('core.segmentation');
    const after = evaluate(SEEDED.clinic.module_keys.filter((key) => key !== 'core.segmentation'));
    expect(after.modules).not.toContain('core.segmentation');
    // Nothing else moved: the capability that went is the only difference, which is what "no grandfathering" means in practice.
    expect(before.modules.filter((key) => key !== 'core.segmentation')).toEqual(after.modules);
  });

  it('holds a capability the plan no longer sells only through a record about this clinic, and lets it go with that record', () => {
    const withoutKey = SEEDED.clinic.module_keys.filter((key) => key !== 'core.segmentation');

    // No record: the plan stopped selling it, so the clinic has it no longer. Nothing keeps it by history.
    expect(evaluate(withoutKey).modules).not.toContain('core.segmentation');

    // A grant holds it, and the resolver says so: the stage is `grants`, not the plan. A grant is a right the clinic bought, so it outlives the catalog's
    // decision to stop selling the key - and it goes when the right goes, which is the whole of what a refund could ever move.
    const granted = compute({ planKeys: withoutKey, overrides: [], specialties: [DENTISTRY], flags: [], grants: [{ key: 'core.segmentation', ends_at: null }] }, NOW);
    expect(granted.modules).toContain('core.segmentation');
    expect(granted.sources['core.segmentation']?.stage).toBe('grants');
    const withoutGrant = compute({ planKeys: withoutKey, overrides: [], specialties: [DENTISTRY], flags: [], grants: [] }, NOW);
    expect(withoutGrant.modules).not.toContain('core.segmentation');

    // An override holds it too, but only while it is live: an expired one is not a record that keeps anything.
    const overridden = compute({ planKeys: withoutKey, overrides: [{ key: 'core.segmentation', enabled: true, ends_at: new Date(NOW.getTime() + 86_400_000) }], specialties: [DENTISTRY], flags: [], grants: [] }, NOW);
    expect(overridden.modules).toContain('core.segmentation');
    const expired = compute({ planKeys: withoutKey, overrides: [{ key: 'core.segmentation', enabled: true, ends_at: new Date(NOW.getTime() - 86_400_000) }], specialties: [DENTISTRY], flags: [], grants: [] }, NOW);
    expect(expired.modules).not.toContain('core.segmentation');
  });

  it('records what a plan change does to a clinic that bought the old one, as the behaviour the legacy stage would have to change', () => {
    // A clinic that moves down a plan loses the capabilities the smaller plan does not sell. This is the observable consequence a grandfathering record
    // would exist to soften, so it is written down here as today's answer: the clinic loses them, immediately, with no grace.
    const bigger = evaluate(SEEDED.multi_branch.module_keys);
    const smaller = evaluate(SEEDED.starter.module_keys);
    const lost = bigger.modules.filter((key) => !smaller.modules.includes(key));
    expect(lost.sort()).toEqual(['clinical.exchange', 'core.billing.insurance', 'core.communication.automations.all', 'core.segmentation', 'dental.perio', 'dental.perio.research', 'org.multibranch'].sort());
    // A record-holding module that is no longer sold goes read-only rather than taking its records with it - that is the product's answer for a downgrade.
    for (const key of ['core.billing.insurance', 'dental.perio']) expect(smaller.readOnlyModules).toContain(key);
    // A tool module holds nothing, so losing it is simply losing it: not entitled, not read-only, and no records to read.
    for (const key of ['clinical.exchange', 'core.segmentation', 'core.communication.automations.all', 'org.multibranch']) {
      expect(smaller.modules).not.toContain(key);
      expect(smaller.readOnlyModules).not.toContain(key);
    }
  });
});
