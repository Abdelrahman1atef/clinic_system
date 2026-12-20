import { describe, it, expect } from 'vitest';
import { sidebarTiers, viewerTier, visibleSections } from '../../layout/navigation';

/**
 * 050 (MVP v1.48 §20, §12 rule 37; owner decisions 2026-10-28, D1/D4): the *Billing* section per system role. The Receptionist
 * sees two entries — *Invoices* and *My collections* — and never the doctors' income, the receivables, the payment list or the
 * cash summary; Owner, Admin and Accountant keep their five; a doctor keeps Invoices, Receivables and Provider income (their own).
 */
type Scope = 'all' | 'own' | 'summary' | 'financial';

/** `canAny` / `canFullyAny` as `usePermissions` builds them from a login payload's grants and scopes. */
const grantsOf = (scopes: Record<string, Scope>) => {
  const canAny = (pairs: string[]) => pairs.some((p) => p in scopes);
  const canFullyAny = (pairs: string[]) => pairs.some((p) => scopes[p] === 'all');
  return { canAny, canFullyAny };
};

const billingOf = (scopes: Record<string, Scope>): string[] => {
  const { canAny, canFullyAny } = grantsOf(scopes);
  return visibleSections(canAny, canFullyAny).find((s) => s.labelKey === 'nav.billing')?.items.map((i) => i.to)
    .filter((to) => !to.startsWith('/billing/accounting')) ?? [];
};
const accountingLinksOf = (scopes: Record<string, Scope>): string[] => {
  const { canAny, canFullyAny } = grantsOf(scopes);
  return visibleSections(canAny, canFullyAny).find((s) => s.labelKey === 'nav.billing')?.items
    .map((item) => item.to).filter((to) => to.startsWith('/billing/accounting')) ?? [];
};

// The §20 cells of the billing rows (config/permissions.ts) for each system role.
const RECEPTIONIST: Record<string, Scope> = { 'invoices:read': 'all', 'invoices:create': 'all', 'payments:read': 'own', 'payments:create': 'all' };
const ACCOUNTANT: Record<string, Scope> = {
  'invoices:read': 'all', 'invoices:create': 'all', 'invoices:update': 'all', 'payments:read': 'all', 'payments:create': 'all', 'payments:refund': 'all', 'income:read': 'all',
};
const DOCTOR: Record<string, Scope> = { 'invoices:read': 'summary', 'income:read': 'own' };
const ADMIN: Record<string, Scope> = { ...ACCOUNTANT, 'services:write': 'all' };

describe('navigation — 050 reception money', () => {
  it('the Receptionist: Invoices and My collections only', () => {
    expect(billingOf(RECEPTIONIST)).toEqual(['/billing/invoices', '/billing/collections']);
  });

  it('the Accountant, the Admin and the Owner keep their five (no My collections — they open anyone\'s from the cash summary)', () => {
    // v1.63.8 (§12 rule 44): + Return requests for whoever holds Invoices Update.
    const five = ['/billing/invoices', '/billing/payments', '/billing/receivables', '/billing/cash-summary', '/billing/income', '/billing/returns'];
    expect(billingOf(ACCOUNTANT)).toEqual(five);
    expect(billingOf(ADMIN)).toEqual(five);
  });

  it('a doctor: Invoices, Receivables and Provider income (their own)', () => {
    expect(billingOf(DOCTOR)).toEqual(['/billing/invoices', '/billing/receivables', '/billing/income']);
  });

  it('Invoices Read alone never shows an income view; Payments Read (a) never shows everyone\'s payments', () => {
    expect(billingOf({ 'invoices:read': 'all' })).toEqual(['/billing/invoices']);
    expect(billingOf({ 'payments:read': 'own' })).toEqual(['/billing/collections']);
  });

  it('the Assistant has no billing section at all', () => {
    const { canAny, canFullyAny } = grantsOf({ 'patients:read': 'all' });
    expect(visibleSections(canAny, canFullyAny).some((s) => s.labelKey === 'nav.billing')).toBe(false);
  });

  it('puts every destination in exactly one tier, and orders the working day by the role the grants describe (#138)', () => {
    const grants = (pairs: string[]) => (held: string[]) => pairs.some((pair) => held.includes(pair));
    const owner = ['patients:read', 'invoices:read', 'payments:read', 'income:read', 'accounting:read', 'accounting:setup', 'reports:read',
      'organization:read', 'users:read', 'segmentation:read', 'cash_counts:read', 'accounting_payroll:read', 'additional_costs:approve', 'invoices:update'];
    const canAny = grants(owner);
    const tiers = sidebarTiers(canAny, canAny);
    const visible = visibleSections(canAny, canAny).flatMap((section) => section.items);
    // Nothing lost, nothing doubled: the two tiers are exactly the visible items.
    const tiered = [...tiers.daily, ...tiers.occasional].map((item) => item.to);
    expect(tiered.sort()).toEqual(visible.map((item) => item.to).sort());
    expect(new Set(tiered).size).toBe(tiered.length);
    // The working day holds the things a desk touches; the second tier holds what is monthly or setup.
    expect(tiers.daily.map((item) => item.to)).toEqual(expect.arrayContaining(['/patients', '/billing/invoices', '/billing/payments', '/billing/cash-summary']));
    expect(tiers.occasional.map((item) => item.to)).toEqual(expect.arrayContaining(['/reports', '/billing/accounting', '/marketing/segments', '/admin/users']));
    expect(tiers.daily.map((item) => item.to)).not.toContain('/admin/users');
  });

  it('orders the working day differently for a clinician and a money desk (#138)', () => {
    const withGrants = (held: string[]) => (pairs: string[]) => pairs.some((pair) => held.includes(pair));
    // The dashboard opens the app, so it is the first item for every viewer; what follows is the viewer's own day.
    const clinician = sidebarTiers(withGrants(['patients:read', 'encounters:read', 'invoices:read', 'treatment_plans:read']));
    expect(clinician.daily.slice(0, 2).map((item) => item.to)).toEqual(['/dashboard', '/patients']);
    const money = sidebarTiers(withGrants(['invoices:read', 'payments:read', 'patients:read']));
    expect(money.daily[0].to).toBe('/dashboard');
    expect(money.daily[1].to).toBe('/billing/invoices');
    expect(money.daily.findIndex((item) => item.to === '/billing/invoices')).toBeLessThan(money.daily.findIndex((item) => item.to === '/patients'));
    // And the month settles below the line, whatever grants the viewer holds.
    for (const tiers of [clinician, money]) {
      expect(tiers.daily.map((item) => item.to)).not.toEqual(expect.arrayContaining(['/billing/receivables', '/billing/income', '/billing/accounting/advances']));
    }
  });

  it('orders an owner as an owner, not as the clinician the owner also is (#138)', () => {
    // The owner column of §20 carries `encounters:read` (config/permissions.ts), so asking the clinical question first answered
    // "clinician" for every owner and DAILY_RANK.owner never ran. The owner is the holder of `organization:write`, an Owner-only
    // pair no other role may carry, and the two orders differ where the days differ: an owner reads messages before the treatment
    // plans, a clinician the other way round. Asserting the whole list is the point - "dashboard first" is true of all three.
    const withGrants = (held: string[]) => (pairs: string[]) => pairs.some((pair) => held.includes(pair));
    const ownerGrants = ['patients:read', 'encounters:read', 'invoices:read', 'payments:read', 'cash_counts:read', 'treatment_plans:read', 'messages:read'];
    expect(viewerTier(withGrants([...ownerGrants, 'organization:write']))).toBe('owner');
    expect(viewerTier(withGrants(ownerGrants))).toBe('clinician');
    const order = (held: string[]) => sidebarTiers(withGrants(held)).daily.map((item) => item.to);
    expect(order([...ownerGrants, 'organization:write'])).toEqual([
      '/dashboard', '/patients', '/billing/invoices', '/billing/payments', '/billing/cash-summary', '/billing/cash-counts', '/messages', '/treatment-plans',
    ]);
    expect(order(ownerGrants)).toEqual([
      '/dashboard', '/patients', '/billing/invoices', '/billing/payments', '/billing/cash-summary', '/billing/cash-counts', '/treatment-plans', '/messages',
    ]);
  });

  it('shows accounting workspaces only under their read/setup/payroll grants', () => {
    // #136 added a fifth workspace under the same grant: the cost allocations the monthly close counts, so the Owner can see what is holding
    // the month instead of only reading the number on the close checklist. It sits after the reports, where the other repair-and-review
    // screens are, and it is granted by `accounting:read` like the three beside it.
    expect(accountingLinksOf({ 'accounting:read': 'financial' })).toEqual([
      '/billing/accounting/review', '/billing/accounting/allocations', '/billing/accounting/operations', '/billing/accounting/reports',
      '/billing/accounting/cost-allocations',
    ]);
    expect(accountingLinksOf({ 'accounting:setup': 'all' })).toEqual(['/billing/accounting']);
    expect(accountingLinksOf({ 'accounting_payroll:read': 'financial' })).toEqual(['/billing/accounting/payroll']);
  });
});
