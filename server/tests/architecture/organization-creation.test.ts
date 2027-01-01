export {};

import fs from 'fs';
import path from 'path';
import { ORGANIZATION_CREATE_FIELDS, ORGANIZATION_UPDATABLE_FIELDS } from '../../src/modules/organization/organization.constants';
import { createOrganization } from '../../src/modules/organization/organization.service';

/**
 * #250: an organisation is created with a currency and a country, always.
 *
 * Neither column has a database default any more, so a creation path that forgets one fails at the database - in front of whoever is using it, at the moment the
 * clinic is being set up. This is a source scan rather than a behavioural test, and deliberately: the property is about every call site in the tree, and the only
 * behavioural equivalent would be a database case per site. It is the same shape as the token scan - a rule about the code, checked over the code.
 */
const ROOT = path.resolve(__dirname, '../..');
const SKIP = new Set(['node_modules', 'dist', 'build', '.git']);

const files = (dir: string, out: string[] = []): string[] => {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (SKIP.has(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) files(full, out);
    else if (/\.ts$/.test(entry.name)) out.push(full);
  }
  return out;
};

const dataObject = (source: string, from: number): string => {
  let depth = 0;
  let i = from;
  for (; i < source.length; i += 1) {
    if (source[i] === '{') depth += 1;
    else if (source[i] === '}') {
      depth -= 1;
      if (depth === 0) break;
    }
  }
  return source.slice(from, i + 1);
};

describe('every organisation is created with a currency and a country (#250)', () => {
  it('has no client\'s organization.create call that omits either', () => {
    const offenders: string[] = [];
    for (const file of files(ROOT)) {
      const source = fs.readFileSync(file, 'utf8');
      // Name-agnostic on purpose (#908): `bypassPrisma.organization.create` creates a clinic too, and the rule is about the call, not about
      // which client makes it. Naming `prisma.` here was a guard narrower than its own title.
      for (const match of source.matchAll(/[A-Za-z_$][\w$]*\.organization\.create\(\{\s*data:\s*\{/g)) {
        const body = dataObject(source, match.index! + match[0].length - 1);
        if (!/\bcurrency\s*:/.test(body) || !/\bcountry\s*:/.test(body)) offenders.push(`${path.relative(ROOT, file)}: ${body.slice(0, 80)}`);
      }
    }
    expect(offenders).toEqual([]);
  });

  it('has no createOrganization call that omits either, which the type system cannot see', () => {
    // `organizationService.createOrganization` takes `Record<string, unknown>`, so a missing currency compiles. Until it takes the Prisma input type (#250's
    // follow-up), this scan is the only thing standing between a new call site and a NOT NULL failure at setup.
    const offenders: string[] = [];
    for (const file of files(ROOT)) {
      const source = fs.readFileSync(file, 'utf8');
      for (const match of source.matchAll(/createOrganization\(\{/g)) {
        const body = dataObject(source, match.index! + match[0].length - 1);
        if (!/\bcurrency\s*:/.test(body) || !/\bcountry\s*:/.test(body)) offenders.push(`${path.relative(ROOT, file)}: ${body.slice(0, 80)}`);
      }
    }
    expect(offenders).toEqual([]);
  });

  it('judges the exact set of files it found, so a partial rename cannot slip through', () => {
    // The rule the sweep follows, and the reason this file can stay small: the currency a test names is the currency that test is about; where a test is about
    // nothing currency-specific it names the value the column default used to supply (SA/SAR), because a sweep that changes a test's inputs for no reason is worse
    // than one that fails loudly.
    //
    // Pinned, not a floor: `> 100` lets a rename of sixty files through while six still match, and a guard that reports on a subset of its subject is the defect
    // this file exists to catch. When a call site is added or removed on purpose, this number changes with it and the reviewer sees that.
    const sources = files(ROOT).map((file) => fs.readFileSync(file, 'utf8'));
    // 128 -> 129: 079 WP-02 #553 adds one call site, `tests/accounting/local-book.test.ts`, which creates the organisation its book is opened for.
    // 129 -> 130: 079 WP-15 T098-02 adds `tests/accounting/stock-without-book.test.ts`, which creates a clinic with no book row at all.
    // 130 -> 131: 079 WP-15 T122-02 adds `tests/accounting/stock-opening.test.ts`, which creates clinics that hold stock before they open.
    // 131 -> 132: #446's ticket case adds `tests/billing/payment-ticket.test.ts`, the only way to ask whether a payment in another
    // organisation is refused.
    // 132 -> 133: 079 WP-15 T098-04 adds `tests/entitlements/transition-switch.test.ts`, which creates the clinic its access switches are applied to.
    // 133 -> 134: 079 WP-15 T098-05 adds `tests/entitlements/access-boundary.test.ts`, which creates two clinics to prove the boundary between them.
    // 134 -> 135: 079 WP-15 T122-01 adds `tests/accounting/stock-cutover-mapping.test.ts`, which creates the clinic whose book it maps.
    // 135 -> 136: 079 WP-15 T122-02 adds `tests/accounting/stock-cutover-opening.test.ts`, which creates the clinic whose opening it builds.
    // 136 -> 137: 079 WP-15 T122-03 adds `tests/accounting/stock-closed-period.test.ts`, which creates the clinics whose closed periods it reconciles.
    // 137 -> 138: 079 WP-15 T122-04 adds `tests/accounting/stock-cutover-runner.test.ts`, which creates the clinics whose cutovers it runs.
    // 138 -> 139: 079 WP-16 T099-01 adds `tests/catalog/catalog-items.test.ts`, which creates the clinics whose catalogues it isolates.
    // 139 -> 141: 079 WP-18 T108/T109 adds `tests/procurement/quote-units.test.ts` and `tests/procurement/order-creation.test.ts`, which
    // create the clinics whose purchase requests, quotes and orders they exercise. Two files, so the pinned count moves by two.
    // 141 -> 142: 079 WP-12 T078-01 adds `tests/branches/second-branch.test.ts`, which creates the clinics whose branches it grows.
    // 142 -> 143: 079 WP-12 T080-01 adds `tests/departments/departments.test.ts`, which creates the clinics whose departments it scopes.
    // 143 -> 144: 079 WP-12 T079-01 adds `tests/branches/branch-specialties.test.ts`, which creates the clinics whose branches it scopes.
    // 144 -> 145: 079 WP-16 T100-01 adds `tests/warehouses/warehouses.test.ts`, which creates the clinic a warehouse and its locations belong to.
    // 145 -> 146: 079 WP-21 T041 adds `tests/integration/external-operations.test.ts`, which creates the clinics an operation is opened for. The count
    // is files, not call sites: that file creates two organisations - the caller's and one whose operation must not be found - and moves the number by one.
    // 146 -> 147: 079 WP-04 T031-03 adds `tests/platform/installations.test.ts`, whose `clinic()` helper creates the clinics a registration names. It
    // passes `currency` and `country`, which is what this case is for - the count moves because a new call site exists, not because one broke the rule.
    // 154 -> 155: the count is name-agnostic now, which moved it for two reasons rather than one - the bypass rename made two files visible again
    // (`bypassPrisma.organization.create` in the seed scripts), and the pattern had been blind to `tests/rls/managed-owner.test.ts` since before it.
    // 155 -> 156: 079 WP-04 T031-05 adds `tests/installation/ops-05-registration.test.ts`, whose `clinic()` helper creates the clinics a registration
    // names. It passes `currency` and `country`, which is what this case is for - the count moves because a new call site exists, not because one broke the rule.
    // 156 -> 157: 079 WP-07 T067-01 adds `tests/entitlements/feature-grants.test.ts`, which creates the second clinic its "a grant is invisible to another
    // clinic" case needs. One file, so the count moves by one.
    // 157 -> 158: #990 adds `tests/accounting/receipts-pending-bill.test.ts`, whose `makeClinic` helper creates the clinic it bills in two halves. One file,
    // so the count moves by one - and it passes `currency` and `country`, which is what this case is for.
    // 158 -> 159: 079 WP-16 T102-01 adds `tests/accounting/stock-hold-availability.test.ts`, which creates the clinic whose balance, shelf and holds it
    // reads. One file, so the count moves by one - and it passes `currency` and `country`, which is what this case is for.
    // 159 -> 160: 079 WP-16 T102-02 adds `tests/accounting/stock-quarantine.test.ts`, which creates the clinics whose held stock it refuses to issue. One
    // file, so the count moves by one - and it passes `currency` and `country`, which is what this case is for.
    // 160 -> 161: 079 WP-07 T069-01 adds `tests/subscriptions/fulfilment-attempts.test.ts`, which creates the clinic whose fulfilment attempts it resumes and
    // the second one it must not see. One file, so the count moves by one - and it passes `currency` and `country`, which is what this case is for.
    // 161 -> 162: 079 WP-16 T103-01 adds `tests/accounting/stock-lots-schema.test.ts`, which creates the clinics whose lots, lot allocations and untracked
    // stock it reads. One file, so the count moves by one - and it passes `currency` and `country`, which is what this case is for.
    // 162 -> 163: 079 WP-16 T103-01 (#1225) adds `tests/accounting/stock-lot-movements.test.ts`, which creates the clinics whose movements record the lots
    // they take and whose reversals restore them. One file, so the count moves by one - and it passes `currency` and `country`, which is what this case is for.
    // 163 -> 164: 079 WP-16 T103-01 (#1226) adds `tests/accounting/stock-lots-behaviour.test.ts`, which creates the clinics whose tracked receipts, expired
    // lots and untracked stock it reads. One file, so the count moves by one - and it passes `currency` and `country`, which is what this case is for.
    // 164 -> 166: 079 WP-16 T103-02 (#1052) adds two - `tests/accounting/fefo-versus-fifo.test.ts`, which creates the clinics whose FIFO books cost one batch
    // while the shelf issues another, and `tests/accounting/minimum-shelf-life.test.ts`, which creates the clinics whose items carry a minimum shelf life.
    // 166 -> 167: 079 WP-16 T137-01 (#1232) adds `tests/accounting/stock-lot-trace.test.ts`, which creates the clinics whose lots are split, consumed and asked
    // for across an organisation boundary. One file, so the count moves by one - and it passes `currency` and `country`, which is what this case is for.
    // 167 -> 168: 079 WP-16 T137-01 (#1232) adds `tests/accounting/lot-tracking-choice.test.ts`, which creates the clinics whose items are decided on, defaulted
    // and overruled by a supplier's delivery. One file, so the count moves by one - and it passes `currency` and `country`, which is what this case is for.
    expect(sources.filter((source) => /[A-Za-z_$][\w$]*\.organization\.create\(\{\s*data:/.test(source)).length).toBe(168);
    // 147 -> 148: 079 WP-16 T100-02 adds `tests/accounting/stock-allocations.test.ts`, which creates the clinics whose shelves hold the stock it
    // reconciles. One file, so the count moves by one - it counts files, not call sites, and this file creates several clinics.
    // 148 -> 149: 079 WP-14 T092-03 adds `tests/notifications/preferences.test.ts`, which creates the clinics whose preferences must not leak into
    // each other. One file, so the count moves by one.
    // 149 -> 150: 079 WP-04 T031-05 adds `tests/installation/ops-05.test.ts`, which creates the clinic each install registers and the one it must not.
    // 152 -> 153: 079 WP-18 adds `tests/procurement/procurement.http.test.ts`, which creates the clinics whose purchasing lifecycle it walks
    // 153 -> 154: 079 WP-13 T082-02 adds `tests/reports/isolation.test.ts`, which creates the second clinic its isolation cases need
    // through the routes a screen calls. One file, so the count moves by one.
    expect(sources.filter((source) => /createOrganization\(\{/.test(source)).length).toBe(11);
  });

  it('lets a new organisation be created with its country, and keeps it out of what an update may change', () => {
    // The defect this catches: `createOrganization` picks from an allow-list, so a field missing from it is silently dropped and the insert fails on the column
    // the schema now requires. It is how the demo clinic's `country` vanished in `backup-restore` while every unit test was green.
    expect(ORGANIZATION_CREATE_FIELDS).toContain('country');
    expect(ORGANIZATION_CREATE_FIELDS).toContain('currency');
    // And an update still cannot move a clinic between countries: that decides its VAT defaults and its currency, both written once at setup.
    expect(ORGANIZATION_UPDATABLE_FIELDS).not.toContain('country');
  });

  it('will not compile a create that forgets the currency or the country', () => {
    // The compile-time half of the guard: `lint-types` runs tsc over this file, so if `CreateOrganizationInput` widens back to a record these directives become
    // unused and the build fails. That is the assertion - it is not executed, it is compiled.
    // Written as named objects rather than inline literals so this file's own scan does not read them as call sites - they are deliberately invalid.
    const noCountry = { name: 'No country', currency: 'EGP' };
    const noCurrency = { name: 'No currency', country: 'EG' };
    const noName = { currency: 'EGP', country: 'EG' };
    const compiles = () => {
      // @ts-expect-error a create with no country must not compile (#250)
      void createOrganization(noCountry);
      // @ts-expect-error a create with no currency must not compile (#250)
      void createOrganization(noCurrency);
      // @ts-expect-error a create with no name must not compile (#250)
      void createOrganization(noName);
    };
    expect(typeof compiles).toBe('function');
  });
});
