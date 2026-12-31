import { describe, it, expect } from 'vitest';
import { NAV_SECTIONS, sidebarTiers, viewerTier, visibleSections } from '../../layout/navigation';

/**
 * 050 (MVP v1.48 §20, §12 rule 37; owner decisions 2026-10-28, D1/D4): the *Billing* section per system role. The Receptionist
 * sees two entries — *Invoices* and *My collections* — and never the doctors' income, the receivables, the payment list or the
 * cash summary; Owner, Admin and Accountant keep their five; a doctor keeps Invoices, Receivables and Provider income (their own).
 *
 * Owner request 2026-12-25: the one long billing column was cut into four sections — the desk's bills (`nav.billing`), the cash and
 * the month-end money (`nav.cash`), the accounting book (`nav.accounting`) and inventory and purchasing (`nav.stock`). The
 * destinations and the grants are exactly the ones above; only the section that carries a row changed, so the assertions below ask
 * the money sections together for what a role reaches and each section for where it sits.
 */
type Scope = 'all' | 'own' | 'summary' | 'financial';

/** `canAny` / `canFullyAny` as `usePermissions` builds them from a login payload's grants and scopes. */
const grantsOf = (scopes: Record<string, Scope>) => {
  const canAny = (pairs: string[]) => pairs.some((p) => p in scopes);
  const canFullyAny = (pairs: string[]) => pairs.some((p) => scopes[p] === 'all');
  return { canAny, canFullyAny };
};

/** The money sections, in the order the sidebar renders them: the desk's bills, the cash, the book, the stock. */
const MONEY_SECTIONS = ['nav.billing', 'nav.cash', 'nav.accounting', 'nav.stock'] as const;

/** One section's destinations for the grants, in the order the sidebar renders them. */
const sectionOf = (scopes: Record<string, Scope>, labelKey: string): string[] => {
  const { canAny, canFullyAny } = grantsOf(scopes);
  return visibleSections(canAny, canFullyAny).find((s) => s.labelKey === labelKey)?.items.map((i) => i.to) ?? [];
};
/** Every money destination a role reaches, whichever of the four sections carries it. */
const moneyOf = (scopes: Record<string, Scope>): string[] => MONEY_SECTIONS.flatMap((labelKey) => sectionOf(scopes, labelKey));
const billsOf = (scopes: Record<string, Scope>): string[] => sectionOf(scopes, 'nav.billing');
const cashOf = (scopes: Record<string, Scope>): string[] => sectionOf(scopes, 'nav.cash');
const accountingLinksOf = (scopes: Record<string, Scope>): string[] => moneyOf(scopes).filter((to) => to.startsWith('/billing/accounting'));

// The §20 cells of the billing rows (config/permissions.ts) for each system role.
const RECEPTIONIST: Record<string, Scope> = { 'invoices:read': 'all', 'invoices:create': 'all', 'payments:read': 'own', 'payments:create': 'all' };
const ACCOUNTANT: Record<string, Scope> = {
  'invoices:read': 'all', 'invoices:create': 'all', 'invoices:update': 'all', 'payments:read': 'all', 'payments:create': 'all', 'payments:refund': 'all', 'income:read': 'all',
};
const DOCTOR: Record<string, Scope> = { 'invoices:read': 'summary', 'income:read': 'own' };
const ADMIN: Record<string, Scope> = { ...ACCOUNTANT, 'services:write': 'all' };

describe('navigation — 050 reception money', () => {
  it('the Receptionist: Invoices and My collections only', () => {
    expect(billsOf(RECEPTIONIST)).toEqual(['/billing/invoices', '/billing/collections']);
    // The patient advances are hers to read (Payments Read (a)) and the insurer denial review rides on Invoices Read; the cash
    // summary is not, because it asks for full scope.
    expect(cashOf(RECEPTIONIST)).toEqual(['/billing/accounting/advances', '/billing/accounting/payers']);
    expect(moneyOf(RECEPTIONIST)).not.toEqual(expect.arrayContaining(['/billing/payments', '/billing/cash-summary', '/billing/receivables']));
  });

  it('the Accountant and the Admin keep their money destinations, now carried by the bills and the cash sections (no My collections — they open anyone\'s from the cash summary)', () => {
    // v1.63.8 (§12 rule 44): + Return requests for whoever holds Invoices Update.
    const bills = ['/billing/invoices', '/billing/payments', '/billing/returns'];
    const cash = ['/billing/accounting/advances', '/billing/accounting/payers', '/billing/receivables', '/billing/cash-summary', '/billing/income'];
    for (const role of [ACCOUNTANT, ADMIN]) {
      expect(billsOf(role)).toEqual(bills);
      expect(cashOf(role)).toEqual(cash);
      expect(moneyOf(role)).not.toContain('/billing/collections');
    }
  });

  it('a doctor: Invoices, Receivables and Provider income (their own)', () => {
    expect(billsOf(DOCTOR)).toEqual(['/billing/invoices']);
    expect(cashOf(DOCTOR)).toEqual(['/billing/accounting/payers', '/billing/receivables', '/billing/income']);
    // The cash summary and the payments ask for full scope, which a doctor's own-records grants are not.
    expect(moneyOf(DOCTOR)).not.toEqual(expect.arrayContaining(['/billing/payments', '/billing/cash-summary', '/billing/cash-counts']));
  });

  it('Invoices Read alone never shows an income view; Payments Read (a) never shows everyone\'s payments', () => {
    // The insurer denial review is the one row Invoices Read opens beyond the invoice list (it is gated by that grant, not by Income Read).
    expect(moneyOf({ 'invoices:read': 'all' })).toEqual(['/billing/invoices', '/billing/accounting/payers']);
    expect(moneyOf({ 'invoices:read': 'all' })).not.toEqual(expect.arrayContaining(['/billing/receivables', '/billing/income', '/billing/cash-summary']));
    expect(billsOf({ 'payments:read': 'own' })).toEqual(['/billing/collections']);
    expect(moneyOf({ 'payments:read': 'own' })).not.toEqual(expect.arrayContaining(['/billing/payments', '/billing/cash-summary', '/billing/cash-counts']));
  });

  it('the Assistant has no money section at all', () => {
    const { canAny, canFullyAny } = grantsOf({ 'patients:read': 'all' });
    const labels = visibleSections(canAny, canFullyAny).map((s) => s.labelKey);
    for (const labelKey of MONEY_SECTIONS) expect(labels).not.toContain(labelKey);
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

  it('cuts the money into four named sections, inventory out of accounting, with nothing removed (owner request 2026-12-25)', () => {
    // The seven sections, in the order the sidebar renders them.
    expect(NAV_SECTIONS.map((section) => section.labelKey)).toEqual([
      'nav.main', 'nav.billing', 'nav.cash', 'nav.accounting', 'nav.stock', 'nav.marketing', 'nav.administration',
    ]);
    // Inventory and purchasing stands alone, and the book no longer carries it.
    // 079 WP-18: the purchasing workspace joins the stock section as the second row it was cut for.
    expect(NAV_SECTIONS.find((s) => s.labelKey === 'nav.stock')?.items.map((item) => item.to)).toEqual(['/billing/accounting/inventory', '/billing/purchasing']);
    expect(NAV_SECTIONS.find((s) => s.labelKey === 'nav.accounting')?.items.map((item) => item.to)).not.toContain('/billing/accounting/inventory');
    // Every destination of the old one-column Billing section is still there, once, with its grants untouched.
    const money = MONEY_SECTIONS.flatMap((labelKey) => NAV_SECTIONS.find((s) => s.labelKey === labelKey)?.items ?? []);
    expect(money.map((item) => item.to).sort()).toEqual([
      '/billing/accounting', '/billing/accounting/advances', '/billing/accounting/allocations', '/billing/accounting/cost-allocations',
      '/billing/accounting/inventory', '/billing/accounting/operations', '/billing/accounting/payers', '/billing/accounting/payroll',
      '/billing/accounting/reports', '/billing/accounting/review', '/billing/approvals', '/billing/cash-counts', '/billing/cash-summary',
      '/billing/collections', '/billing/income', '/billing/invoices', '/billing/payments', '/billing/purchasing', '/billing/receivables', '/billing/returns',
    ]);
    expect(new Set(money.map((item) => item.to)).size).toBe(money.length);
    expect(money.find((item) => item.to === '/billing/invoices')?.permissions).toEqual(['invoices:read']);
    expect(money.find((item) => item.to === '/billing/accounting/inventory')?.permissions).toEqual(['inventory:read', 'procurement:read']);
    // 079 WP-18: the purchasing workspace is its own row and asks for Purchasing Read alone - the write inside it is `prepare`.
    expect(money.find((item) => item.to === '/billing/purchasing')?.permissions).toEqual(['procurement:read']);
    // The other sections are untouched by the split.
    expect(NAV_SECTIONS.find((s) => s.labelKey === 'nav.main')?.items.map((item) => item.to)).toContain('/reports');
    expect(NAV_SECTIONS.find((s) => s.labelKey === 'nav.marketing')?.items.map((item) => item.to)).toEqual(['/marketing/segments', '/marketing/campaigns']);
    // 079 T139: the owner's "What the clinic runs" screen is a new administration row, so the count moves 17 -> 18 and nothing was removed.
    // It carries no `feature` of its own on purpose: the screen that switches modules off cannot be the one that hides itself, so it stays visible to
    // whoever can read the organization, and the server's 403 is what keeps everyone else out.
    const administration = NAV_SECTIONS.find((s) => s.labelKey === 'nav.administration')?.items ?? [];
    expect(administration).toHaveLength(18);
    expect(administration.find((item) => item.to === '/admin/modules')).toMatchObject({ permissions: ['organization:read'] });
    expect(administration.find((item) => item.to === '/admin/modules')?.feature).toBeUndefined();
  });
});
