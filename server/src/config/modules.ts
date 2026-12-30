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
  /**
   * 079 WP-07 T066-01 (G10, FR-027): the modules that must be entitled before this one can be. `dental.perio` needs the chart it annotates;
   * `core.procurement` needs somewhere to receive into. A key here is a module key, never a capability name from master §9.3 - the mapping from
   * that table to these keys is `specs/079-hybrid-local-first/work-packages/wp-07/spec.md` §3.2.
   */
  requires: readonly string[];
}

const mod = (key: string, kind: ModuleKind, specialty: ModuleSpecialty, resources: readonly string[] = [], requires: readonly string[] = []): ModuleDefinition => ({
  key, kind, specialty, resources, requires, name_key: `modules.${key}.name`,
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
  // §9.3: insurance is billed through billing, so the bill it is claimed against has to be there.
  mod('core.billing.insurance', 'records', 'core', ['insurance_companies'], ['core.billing']),
  mod('core.accounting', 'records', 'core', ['accounting', 'accounting_payroll']),
  // 079 WP-15 T098 (master §13.2, §13.3): inventory, procurement and equipment are capabilities of their own, so a clinic
  // can run operational stock without buying full accounting. `records` kind: when one is withheld its existing records stay
  // readable and every other action is refused (P33). The stock and supplier routes accept either pair, by `requireAnyPermission`
  // on the route itself (accounting.routes.ts:53-60), so a clinic that already bought accounting is unchanged - and the stock
  // services no longer require an activated book (costs.service.ts `stockBook`), which is what makes the capability real (#623).
  mod('core.inventory', 'records', 'core', ['inventory']),
  // §9.3's "supplier and receiving foundation": a purchase is received into stock, so stock has to be entitled.
  mod('core.procurement', 'records', 'core', ['procurement'], ['core.inventory']),
  mod('core.equipment', 'records', 'core', ['equipment']),
  mod('core.communication.manual', 'records', 'core', ['messages', 'message_templates']),
  // Automation is built on the manual send it automates, and the "all" tier on the basic one: a clinic cannot automate a channel it cannot send on.
  mod('core.communication.automations.basic', 'tool', 'core', [], ['core.communication.manual']),
  mod('core.communication.automations.all', 'tool', 'core', [], ['core.communication.automations.basic']),
  mod('core.segmentation', 'tool', 'core', ['segmentation'], ['core.communication.manual']),
  mod('core.reports', 'tool', 'core', ['reports']),
  mod('dental.chart', 'records', 'dentistry', ['dental_chart']),
  // The periodontal chart annotates a chart, so it needs one: §9.3's "Dental capability".
  mod('dental.perio', 'records', 'dentistry', ['perio_chart', 'microbiology'], ['dental.chart']),
  mod('dental.perio.research', 'tool', 'dentistry', [], ['dental.perio']),
  // 038 (MVP v1.34 §27.1 DM1): the dermatology module — the second specialty, in beta.
  mod('derm.chart', 'records', 'dermatology', ['derm_chart']),
  mod('clinical.exchange', 'tool', 'core', ['clinical_data']),
  mod('org.multibranch', 'tool', 'core'),
  // 034 (MVP v1.30 §25 L17): custom domains — the plans that include it decide (D9; the Enterprise placeholder plan).
  mod('org.custom_domains', 'tool', 'core'),
];

/** Sub-features: guarded by `requireFeature(key)` / `hasFeature`, switchable by a flag or an override, never a permission pair. */
export const SUB_FEATURES = ['dental.perio.3d'] as const;

/**
 * 079 WP-07 T066-01 (G10, FR-027): the dependency graph, checked as data rather than trusted as prose.
 *
 * Three things are refused here, and each of them is a way a graph like this goes wrong silently: a key that names a module nobody defined, a
 * module that requires itself, and a cycle. All three would otherwise show up as a capability that can never be entitled, or as a resolver that
 * loops. The check runs at import, so a bad graph stops the process rather than a clinic.
 */
export const validateGraph = (defs: readonly ModuleDefinition[]): void => {
  const keys = new Set(defs.map((m) => m.key));
  for (const m of defs) {
    for (const need of m.requires) {
      if (need === m.key) throw new Error(`module ${m.key} requires itself`);
      if (!keys.has(need)) throw new Error(`module ${m.key} requires ${need}, which is not a module`);
    }
  }
  // Depth-first, three colours: a grey node met again is the cycle, and the path is printed so the message names the loop rather than a member.
  const state = new Map<string, 'grey' | 'black'>();
  const byKey = new Map(defs.map((m) => [m.key, m]));
  const visit = (key: string, path: string[]): void => {
    if (state.get(key) === 'black') return;
    if (state.get(key) === 'grey') throw new Error(`module dependency cycle: ${[...path.slice(path.indexOf(key)), key].join(' -> ')}`);
    state.set(key, 'grey');
    for (const need of byKey.get(key)?.requires ?? []) visit(need, [...path, key]);
    state.set(key, 'black');
  };
  for (const m of defs) visit(m.key, []);
};

validateGraph(MODULES);

/** What this module needs before it can be entitled; empty for a module that stands alone. */
export const requiresOf = (key: string): readonly string[] => MODULES.find((m) => m.key === key)?.requires ?? [];

/**
 * 079 WP-07 T066-01 (G10, FR-027): the dependency graph's last word, in one place.
 *
 * A module whose prerequisite is not entitled goes too, and the loop runs to a fixpoint because withholding a module can withhold the one that needed it -
 * the graph is validated acyclic above, so it terminates, but it is written as a fixpoint rather than in graph order so a future edge cannot change the
 * answer by being added in the wrong place.
 *
 * Both resolvers call this: the hosted one starts from a plan and the local one from a specialty list, but once the set of candidates exists the rule is
 * the same rule, and two copies of it would eventually disagree. `entitled` is mutated; the returned map names, for each key taken out, the prerequisite
 * that took it out, which is what the hosted trace records.
 */
export const withholdMissingPrerequisites = (entitled: Set<string>): Map<string, string> => {
  const withheld = new Map<string, string>();
  for (let changed = true; changed; ) {
    changed = false;
    for (const key of [...entitled]) {
      const missing = requiresOf(key).find((need) => !entitled.has(need));
      if (!missing) continue;
      entitled.delete(key);
      withheld.set(key, missing);
      changed = true;
    }
  }
  return withheld;
};

/**
 * The modules among `wanted` whose prerequisites are not all in `entitled`, each with the first one missing. Used by the console before a purchase
 * and by the grant path, so both name the same prerequisite rather than two different ones.
 */
export const missingPrerequisites = (wanted: readonly string[], entitled: ReadonlySet<string>): Array<{ key: string; missing: string }> => {
  const out: Array<{ key: string; missing: string }> = [];
  for (const key of wanted) {
    const missing = requiresOf(key).find((need) => !entitled.has(need));
    if (missing) out.push({ key, missing });
  }
  return out;
};

export const MODULE_KEYS: readonly string[] = MODULES.map((m) => m.key);
export const FEATURE_KEYS: readonly string[] = [...MODULE_KEYS, ...SUB_FEATURES];
export const ESSENTIAL_MODULE_KEYS: readonly string[] = MODULES.filter((m) => m.kind === 'essential').map((m) => m.key);

/**
 * T139: the modules the clinic's Owner may switch on and off from inside the product. Every module except the essential ones - those are what a
 * clinic is (its patients, its schedule, the encounter, its staff and their access), and a switch that can turn them off is a switch that can leave
 * the product unusable while the data is still there. The list is here, beside the kinds it reads, so the route and the screen both ask this
 * question instead of each deciding for itself, and a module added to the registry is toggleable or protected by its own kind rather than by a
 * second list somebody has to remember to edit.
 */
export const TOGGLEABLE_MODULE_KEYS: readonly string[] = MODULES.filter((m) => m.kind !== 'essential').map((m) => m.key);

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
