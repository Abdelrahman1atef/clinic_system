/**
 * 079 WP-07 T070-01: the plan catalog as it stands, frozen for the legacy evaluation and for the freeze check.
 *
 * "The seeded plans" are the four rows migration `20261014100100_commerce_growth` inserts. Their limits, `module_keys` and the capabilities they resolve to
 * are copied here on purpose: this file is the frozen answer, so a catalog edit that changes what a plan sells has to change this file and be read by a
 * person, instead of quietly changing what every clinic is entitled to. `catalog-freeze.test.ts` reads the rows back out of the database and fails if they
 * no longer match what is written here; `legacy-evaluation.test.ts` asserts the resolver still produces these answers from these keys.
 */
export interface PlanLimits {
  users: number | null;
  providers: number | null;
  branches: number | null;
  messages_per_month: number | null;
  storage_bytes: number | null;
}

export interface FrozenPlan {
  limits: PlanLimits;
  module_keys: string[];
  /** The capabilities the resolver entitles on this plan, for a dentistry clinic - the answer COMM-05 freezes. */
  modules: string[];
  /** Record-holding modules the plan does not entitle: their records stay readable. */
  read_only: string[];
  features: number;
}

/** The clinic kind used throughout: a dentistry clinic, because that is the one the seeded plans sell dental modules to. */
export const DENTISTRY = { slug: 'dentistry', module_keys: ['dental.chart', 'dental.perio', 'dental.perio.research'] };

export const SEEDED: Record<string, FrozenPlan> = {
  starter: {
    limits: { users: 3, providers: 2, branches: 1, messages_per_month: 500, storage_bytes: 2_147_483_648 },
    module_keys: ['core.patients','core.scheduling','core.encounters','core.admin','core.intake','core.followups','core.documents','core.plans','core.billing','core.communication.manual','core.communication.automations.basic','core.reports','dental.chart','derm.chart','core.prescriptions'],
    modules: ['core.admin','core.billing','core.communication.automations.basic','core.communication.manual','core.documents','core.encounters','core.followups','core.intake','core.patients','core.plans','core.prescriptions','core.reports','core.scheduling','dental.chart'],
    read_only: ['core.accounting','core.billing.insurance','core.equipment','core.inventory','core.procurement','dental.perio','derm.chart'],
    features: 14,
  },
  clinic: {
    limits: { users: 10, providers: 5, branches: 1, messages_per_month: 3_000, storage_bytes: 10_737_418_240 },
    module_keys: ['core.patients','core.scheduling','core.encounters','core.admin','core.intake','core.followups','core.documents','core.plans','core.billing','core.billing.insurance','core.communication.manual','core.communication.automations.basic','core.communication.automations.all','core.segmentation','core.reports','dental.chart','dental.perio','clinical.exchange','derm.chart','core.prescriptions'],
    modules: ['clinical.exchange','core.admin','core.billing','core.billing.insurance','core.communication.automations.all','core.communication.automations.basic','core.communication.manual','core.documents','core.encounters','core.followups','core.intake','core.patients','core.plans','core.prescriptions','core.reports','core.scheduling','core.segmentation','dental.chart','dental.perio'],
    read_only: ['core.accounting','core.equipment','core.inventory','core.procurement','derm.chart'],
    features: 19,
  },
  multi_branch: {
    limits: { users: 40, providers: 20, branches: 5, messages_per_month: 15_000, storage_bytes: 53_687_091_200 },
    module_keys: ['core.patients','core.scheduling','core.encounters','core.admin','core.intake','core.followups','core.documents','core.plans','core.billing','core.billing.insurance','core.communication.manual','core.communication.automations.basic','core.communication.automations.all','core.segmentation','core.reports','dental.chart','dental.perio','dental.perio.research','clinical.exchange','org.multibranch','derm.chart','core.prescriptions'],
    modules: ['clinical.exchange','core.admin','core.billing','core.billing.insurance','core.communication.automations.all','core.communication.automations.basic','core.communication.manual','core.documents','core.encounters','core.followups','core.intake','core.patients','core.plans','core.prescriptions','core.reports','core.scheduling','core.segmentation','dental.chart','dental.perio','dental.perio.research','org.multibranch'],
    read_only: ['core.accounting','core.equipment','core.inventory','core.procurement','derm.chart'],
    features: 21,
  },
  enterprise: {
    limits: { users: null, providers: null, branches: null, messages_per_month: null, storage_bytes: null },
    module_keys: ['core.patients','core.scheduling','core.encounters','core.admin','core.intake','core.followups','core.documents','core.plans','core.billing','core.billing.insurance','core.communication.manual','core.communication.automations.basic','core.communication.automations.all','core.segmentation','core.reports','dental.chart','dental.perio','dental.perio.research','clinical.exchange','org.multibranch','derm.chart','core.prescriptions','org.custom_domains','core.inventory','core.procurement','core.equipment'],
    modules: ['clinical.exchange','core.admin','core.billing','core.billing.insurance','core.communication.automations.all','core.communication.automations.basic','core.communication.manual','core.documents','core.encounters','core.equipment','core.followups','core.intake','core.inventory','core.patients','core.plans','core.prescriptions','core.procurement','core.reports','core.scheduling','core.segmentation','dental.chart','dental.perio','dental.perio.research','org.custom_domains','org.multibranch'],
    read_only: ['core.accounting','derm.chart'],
    features: 25,
  },
};
