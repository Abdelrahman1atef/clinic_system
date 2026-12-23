/**
 * The permission catalogue and the default role grants — a literal transcription of the MVP
 * specification §20 "Permission Matrix" (rows) and §6 "Default Roles" (columns).
 *
 * This file is the single source of truth: the database catalogue is synchronised from it at boot
 * and by `npm run seed`, validators accept only pairs listed here, and the RBAC matrix test replays
 * it against every guarded route. Adding a resource for a new module means adding rows here.
 */

export const PERMISSION_SCOPES = ['all', 'own', 'summary', 'financial'] as const;
export type PermissionScope = (typeof PERMISSION_SCOPES)[number];

export const SYSTEM_ROLE_SLUGS = ['owner', 'admin', 'doctor', 'assistant', 'receptionist', 'accountant'] as const;
export type SystemRoleSlug = (typeof SYSTEM_ROLE_SLUGS)[number];

/** Display names for the six system roles (spec §6). */
export const SYSTEM_ROLES: ReadonlyArray<{ slug: SystemRoleSlug; name: string; description: string }> = [
  { slug: 'owner', name: 'Owner', description: 'Full access to everything' },
  { slug: 'admin', name: 'Admin', description: 'Full access except organization-level settings' },
  { slug: 'doctor', name: 'Doctor', description: 'Clinical work, treatment plans, own schedule' },
  { slug: 'assistant', name: 'Assistant', description: 'Read patients and clinical data, assist' },
  { slug: 'receptionist', name: 'Receptionist', description: 'Patients, appointments, front-desk billing' },
  { slug: 'accountant', name: 'Accountant', description: 'Billing and financial reports' },
];

/**
 * A matrix cell: `true` = granted with scope `all`, `false` = not granted, or a qualifier
 * ((a) own, (b) summary, (c) financial) = granted with that scope.
 */
type Cell = boolean | Exclude<PermissionScope, 'all'>;

interface MatrixRow {
  resource: string;
  action: string;
  cells: Record<SystemRoleSlug, Cell>;
}

const row = (resource: string, action: string, ...cells: Cell[]): MatrixRow => ({
  resource,
  action,
  cells: {
    owner: cells[0], admin: cells[1], doctor: cells[2], assistant: cells[3], receptionist: cells[4], accountant: cells[5],
  },
});

// Columns:                                        owner  admin  doctor      assistant  reception  accountant
export const PERMISSION_MATRIX: readonly MatrixRow[] = [
  // 2026-12 visit responsibility: grants are capability-specific; role membership never implies episode write authority.
  row('care_episodes', 'read_context',       true,  true,  true,       false,     true,      false),
  row('care_episodes', 'transfer',           false, false, true,       false,     false,     false),
  row('care_episodes', 'accept_transfer',    false, false, true,       false,     true,      false),
  row('care_episodes', 'handover_desk',      false, false, false,      false,     true,      false),
  row('care_episodes', 'resolve_assignment', true,  true,  false,      false,     false,     false),
  // 2026-12-23: a manager moves a waiting visit off a doctor who is not there to hand it over, immediately. Owner and Admin
  // only: the doctor keeps `transfer` (his own offer), the desk keeps `handover_desk`, and no role implies another's.
  row('care_episodes', 'reassign_provider',  true,  true,  false,      false,     false,     false),
  row('care_episodes', 'takeover',           false, false, false,      false,     false,     false),
  row('care_episodes', 'financial_request',  false, false, false,      false,     false,     false),
  row('care_episodes', 'financial_decide',   false, false, false,      false,     false,     true),
  // 065 (MVP §20): the two conversation grants come from the clinic and member settings, never from a role.
  row('staff_chat', 'read',                        false, false, false,      false,     false,     false),
  row('staff_chat', 'send',                        false, false, false,      false,     false,     false),
  row('staff_chat', 'manage',                      true,  false, false,      false,     false,     false),
  row('organization', 'read',                     true,  true,  false,      false,     false,     false),
  row('organization', 'write',                    true,  false, false,      false,     false,     false),
  row('branches', 'read',                         true,  true,  true,       true,      true,      true),
  row('branches', 'write',                        true,  true,  false,      false,     false,     false),
  // 047 (MVP v1.45 §6 rule 35): works in every branch of the clinic; everyone else in the branches they are assigned to.
  row('branches', 'access_all',                   true,  true,  false,      false,     false,     true),
  row('users', 'read',                            true,  true,  false,      false,     false,     false),
  row('users', 'write',                           true,  true,  false,      false,     false,     false),
  row('roles', 'read',                            true,  true,  false,      false,     false,     false),
  row('roles', 'write',                           true,  true,  false,      false,     false,     false),
  row('patients', 'read',                         true,  true,  true,       true,      true,      true),
  row('patients', 'create',                       true,  true,  false,      false,     true,      false),
  row('patients', 'update',                       true,  true,  true,       false,     true,      false),
  row('patients', 'delete',                       true,  true,  false,      false,     false,     false),
  // 026 (D21, FR-043): patient import from a spreadsheet — Owner and Admin only.
  row('patients', 'import',                       true,  true,  false,      false,     false,     false),
  row('appointments', 'read',                     true,  true,  'own',      'own',     true,      false),
  row('appointments', 'create',                   true,  true,  true,       false,     true,      false),
  row('appointments', 'update',                   true,  true,  'own',      false,     true,      false),
  row('appointments', 'delete',                   true,  true,  false,      false,     true,      false),
  row('encounters', 'read',                       true,  true,  'own',      'own',     false,     false),
  row('encounters', 'create',                     true,  true,  true,       false,     false,     false),
  row('encounters', 'update',                     true,  true,  'own',      false,     false,     false),
  // 017 (MVP v1.10 §20 note d): symptoms/signs by assistants — `all` reads as "in-progress visits of the user's branch"
  row('encounters', 'record_findings',            true,  true,  'own',      true,      false,     false),
  // 020 (MVP v1.15 §9 rule 18): vital signs and body measures — the receptionist on the appointment only (no
  // `encounters:read`); the assistant's `all` reads as "in-progress visits of the user's branch", as for findings
  row('encounters', 'record_intake',              true,  true,  'own',      true,      true,      false),
  // 020 (MVP v1.15 §9 rule 19): the follow-up list — gives no access to encounters
  row('follow_ups', 'read',                       true,  true,  'own',      false,     true,      false),
  row('dental_chart', 'read',                     true,  true,  true,       true,      false,     false),
  row('dental_chart', 'write',                    true,  true,  true,       false,     false,     false),
  // 019 (MVP v1.12 §20): periodontal charting — assistants record, only Owner/Admin reopen a completed exam
  row('perio_chart', 'read',                      true,  true,  true,       true,      false,     false),
  row('perio_chart', 'write',                     true,  true,  true,       true,      false,     false),
  row('perio_chart', 'reopen',                    true,  true,  false,      false,     false,     false),
  // 021 (MVP v1.16 §20, §10 rules P23/P24): research figures for Owner, Admin and Doctor; microbiology samples for the
  // clinical roles; existing organisations get these grants from the perio_depth migration's data step
  row('perio_chart', 'analyze',                   true,  true,  true,       false,     false,     false),
  row('microbiology', 'read',                     true,  true,  true,       true,      false,     false),
  row('microbiology', 'write',                    true,  true,  true,       true,      false,     false),
  // 038 (MVP v1.34 §27.5): dermatology — the assistant photographs and observes, only doctors (and Owner/Admin) record lesions and biopsies.
  row('derm_chart', 'read',                       true,  true,  true,       true,      false,     false),
  row('derm_chart', 'write',                      true,  true,  true,       false,     false,     false),
  row('derm_chart', 'observe',                    true,  true,  true,       true,      false,     false),
  row('clinical_catalog', 'read',                true,  true,  true,       true,      false,     false),
  row('clinical_catalog', 'write',                true,  true,  false,      false,     false,     false),
  // 040 (MVP v1.36 §3 S10): text suggestions — every role reads the list and keeps its own (personal rows are checked
  // by owner in the service); Owner and Admin maintain the clinic-wide ones. Existing organisations get these grants
  // from the text_suggestions migration's data step.
  row('text_suggestions', 'read',                 true,  true,  true,       true,      true,      true),
  row('text_suggestions', 'write',                true,  true,  false,      false,     false,     false),
  // 021 (MVP v1.16 §20, §7 rule 13): the companies named on patient coverage — read by every role, maintained by
  // Owner, Admin and Accountant; existing organisations get these grants from the hub_cycle migration's data step
  row('insurance_companies', 'read',              true,  true,  true,       true,      true,      true),
  row('insurance_companies', 'write',             true,  true,  false,      false,     false,     true),
  row('treatment_plans', 'read',                  true,  true,  true,       true,      'summary', true),
  row('treatment_plans', 'write',                 true,  true,  true,       false,     false,     false),
  // 058 (MVP v1.58 s11 rules 23-26, s20): additional costs - the Doctor asks (own plans), the patient's consent is recorded by the Doctor
  // (own), the Receptionist or the Owner, the financial approval is the Owner's and the Accountant's (Admin only when a role grants it;
  // the role editor refuses it on the system Doctor and Receptionist). Existing organisations get these from the additional_cost_approval data step.
  row('additional_costs', 'request',              true,  true,  'own',      false,     false,     false),
  row('additional_costs', 'record_consent',       true,  false, 'own',      false,     true,      false),
  row('additional_costs', 'approve',              true,  false, false,      false,     false,     true),
  row('additional_costs', 'read',                 true,  true,  true,       true,      true,      true),
  // 053 (MVP v1.51 §28, §20 note (f)): prescriptions — read clinic-wide (the lists are per patient and per visit), written by the
  // Doctor on the visits they provide (a), printed by the clinical roles; phase 1b (RX16): the Receptionist prints and sends the
  // issued prescriptions of today's visits in her branches (Print without Read — narrowed by the prescription service). The clinic's
  // drug list and clinic-wide sets — Owner and Admin. Existing organisations get these grants from the prescriptions migrations'
  // data steps (the Receptionist's from `…_prescriptions_speed`).
  row('prescriptions', 'read',                    true,  true,  true,       true,      false,     false),
  row('prescriptions', 'write',                   true,  true,  'own',      false,     false,     false),
  row('prescriptions', 'print',                   true,  true,  true,       true,      true,      false),
  // v1.63.14 (MVP §29, §20): visit documents - the medical report, the review notice and the detailed doctor's report (the sick leave is not built). Read: Owner, Admin, Assistant all, Doctor (a);
  // write (issue, cancel, correct): Owner, Admin, Doctor (a); the wording of the templates: Owner and Admin; print an issued one: also the Receptionist (today's, VD3); confirm the wording: Owner only.
  row('visit_documents', 'read',                  true,  true,  'own',      true,      false,     false),
  row('visit_documents', 'write',                 true,  true,  'own',      false,     false,     false),
  row('visit_documents', 'print',                 true,  true,  'own',      true,      true,      false),
  row('visit_documents', 'wording',               true,  true,  false,      false,     false,     false),
  row('visit_documents', 'confirm',               true,  false, false,      false,     false,     false),
  row('drug_catalog', 'read',                     true,  true,  true,       false,     false,     false),
  row('drug_catalog', 'write',                    true,  true,  false,      false,     false,     false),
  row('services', 'read',                         true,  true,  true,       true,      true,      true),
  row('services', 'write',                        true,  true,  false,      false,     false,     false),
  row('billing_settings', 'write',                  true,  true,  false,      false,     false,     false),
  row('invoices', 'read',                         true,  true,  'summary',  false,     true,      true),
  row('invoices', 'create',                       true,  true,  true,       false,     true,      true),
  row('invoices', 'update',                       true,  true,  false,      false,     false,     true),
  // 037 (MVP v1.33 §12 rule 30, §20 (d)): setting a discount on a draft; switchable per role (Receptionist off by default).
  row('invoices', 'discount',                     true,  true,  false,      false,     false,     true),
  // 052 (MVP v1.50 §12 rules 38–39, §20 (a)): *Send cash / insurance bill* — prepares an open visit's draft (or a supplementary
  // draft) with the chosen route for the desk; the doctor their own visits. Existing organisations get it from the bill_handoff
  // migration's data step (system roles only).
  row('invoices', 'send',                         true,  true,  'own',      false,     false,     false),
  // v1.63.8 (spec 12 rule 44): asking for a billed service to be taken back; approving it is Invoices Update (the grant that issues credit notes).
  row('invoices', 'request_return',               true,  true,  'own',      false,     true,      true),
  // 050 (MVP v1.48 §12 rule 37, §20 (a)): the Receptionist reads the payments and refunds she recorded in the work lists
  // (the payment list, the cash summary, *My collections*); a patient's or an invoice's payments stay whole.
  row('payments', 'read',                         true,  true,  'own',      false,     'own',     true),
  row('payments', 'create',                       true,  true,  true,       false,     true,      true),
  row('payments', 'refund',                       true,  true,  false,      false,     false,     true),
  // 050 (MVP v1.48 §12 rules 22, 25, §20): the doctors' income, the insurer receivables and the insurer-payment list — never
  // the Receptionist or the Assistant; a doctor (a) their own. Existing organisations get it from the reception_money migration.
  row('income', 'read',                           true,  true,  'own',      false,     false,     true),
  // 063 (MVP v1.63 §12 rule 43, §20): clinic e-invoicing - the status, documents and signed XML are read by the Owner, Admin and Accountant; onboarding, the
  // certificate, the switch and the emergency switch are the Owner's alone. Existing organisations get these from the clinic_einvoicing migration's data step.
  // v1.63.13 (MVP §12 rule 47, §20): the cash count. Everyone who collects cash reads their own counts (a); the Owner and the Accountant count; the Owner and Admin
  // review a shortage (a reviewer is never the cashier or the counter, the Owner excepted); only the Owner voids. Existing organisations get these from the cash_counts migration.
  row('cash_counts', 'read',                      true,  true,  'own',      'own',     'own',     true),
  row('cash_counts', 'record',                    true,  false, false,      false,     false,     true),
  row('cash_counts', 'review',                    true,  true,  false,      false,     false,     false),
  row('cash_counts', 'void',                      true,  false, false,      false,     false,     false),
  // 078: finance rights outside the Owner role require explicit delegation.
  row('accounting', 'read',                       true,  false, false,      false,     false,     false),
  row('accounting', 'setup',                      true,  false, false,      false,     false,     false),
  row('accounting', 'prepare',                    true,  false, false,      false,     false,     false),
  row('accounting', 'reconcile',                  true,  false, false,      false,     false,     false),
  row('accounting', 'approve',                    true,  false, false,      false,     false,     false),
  row('accounting', 'disburse',                   true,  false, false,      false,     false,     false),
  row('accounting', 'close',                      true,  false, false,      false,     false,     false),
  row('accounting', 'reopen',                     true,  false, false,      false,     false,     false),
  row('accounting', 'export',                     true,  false, false,      false,     false,     false),
  row('accounting_payroll', 'read',               true,  false, false,      false,     false,     false),
  row('accounting_payroll', 'prepare',            true,  false, false,      false,     false,     false),
  // 079 WP-15 T098 (master §13.2, §13.3): the inventory, procurement and equipment capabilities. Stock, suppliers and fixed
  // assets are no longer reachable only through `accounting`: an inventory-only clinic holds these, and a clinic that already
  // bought accounting keeps its own pair on the same routes. Owner and Admin hold them; nothing here confers posting, payroll
  // or general-ledger access.
  // Owner ruling of 2026-12-23 (after T098 merged): the Accountant reads inventory and purchasing - quantities, what was
  // ordered and what it cost - and changes neither. `prepare` stays with the Owner and Admin, so every write path still
  // refuses the Accountant; the stock and purchasing read routes accept either the accounting pair or this one. Equipment
  // is not part of the ruling and stays with the Owner and Admin.
  row('inventory', 'read',                        true,  true,  false,      false,     false,     true),
  row('inventory', 'prepare',                     true,  true,  false,      false,     false,     false),
  row('procurement', 'read',                      true,  true,  false,      false,     false,     true),
  row('procurement', 'prepare',                   true,  true,  false,      false,     false,     false),
  row('equipment', 'read',                        true,  true,  false,      false,     false,     false),
  row('equipment', 'prepare',                     true,  true,  false,      false,     false,     false),
  row('equipment', 'approve',                     true,  false, false,      false,     false,     false),
  row('einvoicing', 'read',                       true,  true,  false,      false,     false,     true),
  row('einvoicing', 'manage',                     true,  false, false,      false,     false,     false),
  row('documents', 'read',                        true,  true,  true,       true,      false,     false),
  row('documents', 'upload',                      true,  true,  true,       true,      true,      false),
  row('messages', 'read',                         true,  true,  'summary',  false,     true,      false),
  row('messages', 'send',                         true,  true,  true,       false,     true,      false),
  // 023 (MVP v1.18 §20, §13 rules 10/14): the clinic's message templates and automation settings — Owner and Admin;
  // existing organisations get this grant from the communication migration's data step
  row('message_templates', 'write',               true,  true,  false,      false,     false,     false),
  row('segmentation', 'read',                     true,  true,  false,      false,     false,     false),
  row('segmentation', 'write',                    true,  true,  false,      false,     false,     false),
  row('reports', 'read',                          true,  true,  'summary',  false,     false,     'financial'),
  row('audit_logs', 'read',                       true,  true,  false,      false,     false,     false),
  // 021 US14 (MVP v1.16 §13 Module 14, §20): clinical exchange — export/import of clinical data between systems.
  // `export_anonymised` for the doctor reads as "own patients only"; existing organisations get these grants from
  // the clinical_exchange migration's data step.
  row('clinical_data', 'export',                  true,  true,  false,      false,     false,     false),
  row('clinical_data', 'export_anonymised',       true,  true,  'own',      false,     false,     false),
  row('clinical_data', 'export_cohort',            true,  true,  false,      false,     false,     false),
  row('clinical_data', 'import',                   true,  true,  false,      false,     false,     false),
  // 028 (MVP v1.23 §20, §25 P45-P52): the clinic's support-access setting and the sessions of platform staff — Owner only;
  // the plan and usage page — Owner and Admin. Existing organisations get these grants from the commerce_growth migration.
  row('support_access', 'read',                    true,  false, false,      false,     false,     false),
  row('support_access', 'manage',                  true,  false, false,      false,     false,     false),
  // 032 (MVP v1.27 §25 rule B1): the clinic's subscription, invoices and card — the Owner only.
  row('subscription', 'read',                      true,  false, false,      false,     false,     false),
  row('subscription', 'manage',                    true,  false, false,      false,     false,     false),
  // 034 (MVP v1.30 §25 L2, L6, L11, L12, L17): the whole-clinic export and the deletion confirmation (Owner only), patients'
  // data-subject requests (Owner, Admin), the clinic's address and custom domains (Owner writes, Admin reads).
  row('tenant_data', 'export',                     true,  false, false,      false,     false,     false),
  row('tenant_data', 'delete_confirm',             true,  false, false,      false,     false,     false),
  row('data_requests', 'read',                     true,  true,  false,      false,     false,     false),
  row('data_requests', 'write',                    true,  true,  false,      false,     false,     false),
  row('domains', 'read',                           true,  true,  false,      false,     false,     false),
  row('domains', 'write',                          true,  false, false,      false,     false,     false),
  row('plan', 'read',                              true,  true,  false,      false,     false,     false),
];

export interface CataloguePermission {
  resource: string;
  action: string;
  /** Qualifiers a grant of this pair may carry besides `all`. */
  qualifiers: Exclude<PermissionScope, 'all'>[];
}

/** Every resource × action pair of §20 with the qualifiers the matrix uses for it. */
export const PERMISSION_CATALOGUE: readonly CataloguePermission[] = PERMISSION_MATRIX.map((r) => ({
  resource: r.resource,
  action: r.action,
  qualifiers: [...new Set(Object.values(r.cells).filter((c): c is Exclude<PermissionScope, 'all'> => typeof c === 'string'))],
}));

export interface Grant {
  resource: string;
  action: string;
  scope: PermissionScope;
}

/** The §20 matrix column for each system role, as grants. */
const grantsFor = (slug: SystemRoleSlug): readonly Grant[] =>
  PERMISSION_MATRIX.filter((r) => r.cells[slug] !== false).map((r) => ({
    resource: r.resource,
    action: r.action,
    scope: r.cells[slug] === true ? 'all' : (r.cells[slug] as PermissionScope),
  }));

/** The §20 matrix column for each system role, as grants. */
export const DEFAULT_ROLE_GRANTS: Readonly<Record<SystemRoleSlug, readonly Grant[]>> = {
  owner: grantsFor('owner'),
  admin: grantsFor('admin'),
  doctor: grantsFor('doctor'),
  assistant: grantsFor('assistant'),
  receptionist: grantsFor('receptionist'),
  accountant: grantsFor('accountant'),
};

export const permissionKey = (resource: string, action: string) => `${resource}:${action}`;

export const findCatalogueEntry = (resource: string, action: string) =>
  PERMISSION_CATALOGUE.find((p) => p.resource === resource && p.action === action);

/**
 * MVP v1.29 §6 rule 26 (project audit AUD-19): resources whose grants belong to the Owner role only (§20: Subscription
 * B1, Support Access §5 rule 15). No other role may be given them — directly or by copying a role — and such a grant
 * found on another role (made before this rule) is ignored when permissions are resolved. 034 (v1.30): Clinic data
 * (whole-clinic export, deletion confirmation — §25 L2, L6).
 */
export const OWNER_ONLY_RESOURCES: readonly string[] = ['subscription', 'support_access', 'tenant_data', 'staff_chat'];
export const isOwnerOnlyResource = (resource: string): boolean => OWNER_ONLY_RESOURCES.includes(resource);

/**
 * Audit SEC-02 / G8 (finish plan B1, 2026-10-31): single pairs only the Owner role may hold — the clinic's own settings (`organization:write`
 * changes `mfa_required_for_all`, the Owner-only toggles) and its custom domains (`domains:write`: an active domain becomes the base of every
 * reset and invitation link). An Admin has neither (§20), so it must not be able to give them to itself through a role.
 */
export const OWNER_ONLY_PAIRS: readonly string[] = ['organization:write', 'domains:write', 'einvoicing:manage', 'cash_counts:void', 'visit_documents:confirm', 'accounting:setup', 'accounting:reopen'];
/** G8: pairs only the system Owner and Admin roles hold (§20) — never a custom role. */
export const SYSTEM_ROLE_ONLY_PAIRS: readonly string[] = ['audit_logs:read'];
/** A grant no role but the Owner may carry: an Owner-only resource or pair. */
export const isOwnerOnlyGrant = (resource: string, action: string): boolean => isOwnerOnlyResource(resource) || OWNER_ONLY_PAIRS.includes(`${resource}:${action}`);
/** A grant a custom role may never carry: Owner-only, or reserved to the system Owner / Admin roles. */
export const isReservedGrant = (resource: string, action: string): boolean => isOwnerOnlyGrant(resource, action) || SYSTEM_ROLE_ONLY_PAIRS.includes(`${resource}:${action}`);
/** Whether a role (by slug) may hold the grant when permissions are resolved. */
export const roleMayHold = (roleSlug: string, resource: string, action: string): boolean => {
  if (resource === 'staff_chat' && action !== 'manage') return false;
  if (isOwnerOnlyGrant(resource, action)) return roleSlug === 'owner';
  if (SYSTEM_ROLE_ONLY_PAIRS.includes(`${resource}:${action}`)) return roleSlug === 'owner' || roleSlug === 'admin';
  return true;
};

/**
 * Rank used to pick the most permissive scope when several roles grant the same pair. 025 (MVP v1.20 §15 rule 3,
 * FR-028): `financial` ranks above `summary`, so a user holding Reports Read (b) and (c) through two roles is (c) —
 * `reports:read` is the only pair whose grants carry both qualifiers, so nothing else changes.
 */
export const SCOPE_RANK: Record<PermissionScope, number> = { all: 3, own: 2, financial: 2, summary: 1 };
