/**
 * 031 (research R3): writes `landing/src/data/snapshot.fallback.json` — the public site's built-in copy of the starter
 * registry and the placeholder plans (decision D4), in the shape of `GET /api/public/specialties` and `/plans`. The site
 * build uses it only when the API cannot be reached. Run after changing the starter registry:
 *   npx tsx scripts/export-public-fallback.ts
 */
import fs from 'fs';
import path from 'path';
import { REGIONS, SPECIALTIES } from '../src/modules/specialty/specialty.seed';

const PLANS = [
  { code: 'starter', name: 'Starter', name_ar: 'المبتدئ', price_monthly: '249.00', price_yearly: '2988.00', currency: 'SAR', limits: { users: 3, providers: 2, branches: 1, messages_per_month: 500, storage_bytes: 2147483648 }, module_keys: ['core.patients', 'core.scheduling', 'core.encounters', 'core.billing', 'core.reports', 'dental.chart'], sort_order: 10 },
  { code: 'clinic', name: 'Clinic', name_ar: 'العيادة', price_monthly: '549.00', price_yearly: '6588.00', currency: 'SAR', limits: { users: 10, providers: 5, branches: 1, messages_per_month: 3000, storage_bytes: 10737418240 }, module_keys: ['core.patients', 'core.scheduling', 'core.encounters', 'core.billing', 'core.billing.insurance', 'core.segmentation', 'core.reports', 'dental.chart', 'dental.perio'], sort_order: 20 },
  { code: 'multi_branch', name: 'Multi-branch', name_ar: 'متعدد الفروع', price_monthly: '1199.00', price_yearly: '14388.00', currency: 'SAR', limits: { users: 40, providers: 20, branches: 5, messages_per_month: 15000, storage_bytes: 53687091200 }, module_keys: ['core.patients', 'core.scheduling', 'core.encounters', 'core.billing', 'core.billing.insurance', 'core.segmentation', 'core.reports', 'dental.chart', 'dental.perio', 'dental.perio.research', 'org.multibranch'], sort_order: 30 },
];

const visible = SPECIALTIES.filter((s) => s.status !== 'declined');
const snapshot = {
  version: 'fallback',
  specialties: {
    regions: REGIONS.map((r) => ({
      slug: r.slug, name: r.name, name_ar: r.name_ar, anchor_key: null, parent: r.parent ?? null, sort_order: r.sort,
      specialties: visible.filter((s) => s.region === r.slug).map((s) => s.slug),
    })),
    specialties: visible.map((s) => ({
      slug: s.slug, name: s.name, name_ar: s.name_ar, status: s.status, parent: s.parent ?? null,
      children: visible.filter((c) => c.parent === s.slug).map((c) => c.slug),
      summary: s.summary, summary_ar: s.summary_ar, coverage: s.coverage ?? [], is_featured: s.featured === true, sort_order: s.sort,
      request_count: null,
    })),
  },
  plans: { plans: PLANS },
};

const target = path.resolve(__dirname, '../../landing/src/data/snapshot.fallback.json');
fs.writeFileSync(target, `${JSON.stringify(snapshot, null, 2)}\n`);
console.log(`export-public-fallback: wrote ${path.relative(process.cwd(), target)} (${visible.length} specialties, ${PLANS.length} plans)`);
