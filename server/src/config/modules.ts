/**
 * 028 (MVP v1.23 §25 *Module registry*, rules P31–P33, research R2): every permission resource belongs to exactly one
 * module; a plan, an override, an organisation's specialties and a global flag decide which modules an organisation is
 * entitled to. This file is the single source of truth — `tests/architecture/modules.test.ts` fails on a catalogued
 * resource without a module and on a module key unknown to the plan, flag and specialty seeds.
 *
 * Kinds: `essential` — always on, nothing can switch it off; `records` — holds clinical / financial records, so when it
 * is not entitled its existing records stay readable and every other action is refused; `tool` — refused entirely and
 * hidden when not entitled.
 */
export type ModuleKind = 'essential' | 'records' | 'tool';

/** `core` modules need only the plan; a specialty module also needs the organisation to hold that specialty. */
export type ModuleSpecialty = 'core' | 'dentistry' | 'dermatology';

export interface ModuleDefinition {
  key: string;
  kind: ModuleKind;
  specialty: ModuleSpecialty;
  /** The permission resources the module owns (a resource may be split by action — see `ACTION_MODULE`). */
  resources: readonly string[];
  /** Locale key of the module's name (`modules.<key>.name` in en / ar). */
  name_key: string;
}

const mod = (key: string, kind: ModuleKind, specialty: ModuleSpecialty, resources: readonly string[] = []): ModuleDefinition => ({
  key, kind, specialty, resources, name_key: `modules.${key}.name`,
});

export const MODULES: readonly ModuleDefinition[] = [
  mod('core.patients', 'essential', 'core', ['patients']),
  mod('core.scheduling', 'essential', 'core', ['appointments', 'care_episodes']),
  // 040 (MVP v1.36 §3 S10): text suggestions are a writing aid of every screen — essential, never plan-gated.
  mod('core.encounters', 'essential', 'core', ['encounters', 'clinical_catalog', 'text_suggestions', 'visit_documents']),
  // 065 (§20): access to staff chat is controlled by the clinic and individual opt-in.
  mod('core.admin', 'essential', 'core', ['organization', 'branches', 'users', 'roles', 'audit_logs', 'support_access', 'plan', 'subscription', 'tenant_data', 'data_requests', 'domains', 'staff_chat']),
  mod('core.intake', 'records', 'core'),
  mod('core.followups', 'tool', 'core', ['follow_ups']),
  mod('core.documents', 'records', 'core', ['documents']),
  mod('core.plans', 'records', 'core', ['treatment_plans', 'additional_costs']),
  // 053 (MVP v1.51 §28 RX1, D8): prescriptions and the clinic's drug list — on every plan; when not entitled the prescriptions
  // stay readable and every other action is refused (P33).
  mod('core.prescriptions', 'records', 'core', ['prescriptions', 'drug_catalog']),
  // 050 (MVP v1.48 §20): Income Read — provider income, insurer receivables and the insurer-payment list.
  mod('core.billing', 'records', 'core', ['services', 'billing_settings', 'invoices', 'payments', 'income', 'einvoicing', 'cash_counts']),
  mod('core.billing.insurance', 'records', 'core', ['insurance_companies']),
  mod('core.accounting', 'records', 'core', ['accounting', 'accounting_payroll']),
  // 079 WP-15 T098 (master §13.2, §13.3): inventory, procurement and equipment are capabilities of their own, so a clinic
  // can run operational stock without buying full accounting. `records` kind: when one is withheld its existing records stay
  // readable and every other action is refused (P33). The stock and supplier routes accept either pair, by `requireAnyPermission`
  // on the route itself (accounting.routes.ts:53-60), so a clinic that already bought accounting is unchanged - and the stock
  // services no longer require an activated book (costs.service.ts `stockBook`), which is what makes the capability real (#623).
  mod('core.inventory', 'records', 'core', ['inventory']),
  mod('core.procurement', 'records', 'core', ['procurement']),
  mod('core.equipment', 'records', 'core', ['equipment']),
  mod('core.communication.manual', 'records', 'core', ['messages', 'message_templates']),
  mod('core.communication.automations.basic', 'tool', 'core'),
  mod('core.communication.automations.all', 'tool', 'core'),
  mod('core.segmentation', 'tool', 'core', ['segmentation']),
  mod('core.reports', 'tool', 'core', ['reports']),
  mod('dental.chart', 'records', 'dentistry', ['dental_chart']),
  mod('dental.perio', 'records', 'dentistry', ['perio_chart', 'microbiology']),
  mod('dental.perio.research', 'tool', 'dentistry'),
  // 038 (MVP v1.34 §27.1 DM1): the dermatology module — the second specialty, in beta.
  mod('derm.chart', 'records', 'dermatology', ['derm_chart']),
  mod('clinical.exchange', 'tool', 'core', ['clinical_data']),
  mod('org.multibranch', 'tool', 'core'),
  // 034 (MVP v1.30 §25 L17): custom domains — the plans that include it decide (D9; the Enterprise placeholder plan).
  mod('org.custom_domains', 'tool', 'core'),
];

/** Sub-features: guarded by `requireFeature(key)` / `hasFeature`, switchable by a flag or an override, never a permission pair. */
export const SUB_FEATURES = ['dental.perio.3d'] as const;

export const MODULE_KEYS: readonly string[] = MODULES.map((m) => m.key);
export const FEATURE_KEYS: readonly string[] = [...MODULE_KEYS, ...SUB_FEATURES];
export const ESSENTIAL_MODULE_KEYS: readonly string[] = MODULES.filter((m) => m.kind === 'essential').map((m) => m.key);

export const moduleByKey = (key: string): ModuleDefinition | undefined => MODULES.find((m) => m.key === key);
export const isModuleKey = (key: string): boolean => MODULE_KEYS.includes(key);
export const isFeatureKey = (key: string): boolean => FEATURE_KEYS.includes(key);

/** The module owning each permission resource (every resource of `PERMISSION_MATRIX`). */
export const RESOURCE_MODULE: Readonly<Record<string, string>> = Object.fromEntries(
  MODULES.flatMap((m) => m.resources.map((resource) => [resource, m.key] as const)),
);

/** A few pairs belong to another module than their resource (P31): `resource:action` → module key. */
export const ACTION_MODULE: Readonly<Record<string, string>> = {
  'encounters:record_intake': 'core.intake',
  'perio_chart:analyze': 'dental.perio.research',
  'clinical_data:export_cohort': 'dental.perio.research',
};

/** What stays allowed on a record-holding module that is not entitled (P33): viewing existing records. */
export const READ_ACTIONS: readonly string[] = ['read'];

/** The module a permission pair belongs to, or undefined for an unknown resource. */
export const moduleOf = (resource: string, action: string): string | undefined =>
  ACTION_MODULE[`${resource}:${action}`] ?? RESOURCE_MODULE[resource];
