/**
 * 026 (R29, D19, FR-054/FR-055): non-text metadata for every help topic — which roles it is for (an empty array
 * means every signed-in role) and which screens open it first. The text itself (`title`, `summary`, `steps`,
 * `related`) lives in the `help` i18next namespace (`public/locales/{en,ar}/help.json`), loaded on demand —
 * never in the default bundle. `screens` entries are the exact relative route strings `App.tsx` gives its nested
 * `<Route path="…">` elements (no leading slash; `:param` segments match anything), so `content.test.ts` can
 * verify every one of them is a route that really exists, and `topicForScreen` can find "the current screen's
 * topic" from `window.location.pathname`.
 */
export interface HelpTopic {
  id: string;
  /** System role slugs this topic is for (`config/permissions.ts` `SYSTEM_ROLE_SLUGS`); empty = every role. */
  roles: string[];
  /** Route patterns (relative, as in `App.tsx`) whose screen opens this topic first. May be empty for a topic
   * with no single screen of its own (e.g. *Change your password*, *Report a problem*). */
  screens: string[];
}

export const HELP_TOPICS: HelpTopic[] = [
  // 049 (MVP v1.47 §5 SR1–SR7): the *Finish setup* list — opened first from Billing settings, where most of it is done.
  { id: 'finish_setup', roles: ['owner', 'admin'], screens: ['admin/billing'] },
  // 054 (MVP v1.54 §9 rule 23): the owner's follow-up policy card on Billing settings.
  { id: 'follow_up_policy', roles: ['owner', 'admin'], screens: [] },
  // 056 (MVP v1.56 §11): treatment sessions of a plan.
  // 057 (MVP v1.57 §11): pricing a plan - per session or one fixed price.
  { id: 'plan_agreement', roles: ['doctor', 'receptionist', 'accountant', 'owner', 'admin'], screens: [] },
  { id: 'treatment_sessions', roles: ['doctor', 'receptionist', 'owner', 'admin'], screens: [] },
  { id: 'setup_rooms_hours', roles: ['owner', 'admin'], screens: ['admin/branch'] },
  { id: 'setup_users_roles', roles: ['owner', 'admin'], screens: ['admin/users', 'admin/roles'] },
  { id: 'staff_chat', roles: [], screens: ['staff-chat', 'admin/staff-chat'] },
  { id: 'setup_services', roles: ['owner', 'admin'], screens: ['admin/services'] },
  { id: 'read_dashboard', roles: ['owner', 'admin'], screens: ['dashboard'] },
  { id: 'review_audit_log', roles: ['owner', 'admin'], screens: ['admin/audit-logs'] },

  { id: 'register_patient', roles: ['receptionist', 'owner', 'admin'], screens: ['patients/new'] },
  { id: 'book_appointment', roles: ['receptionist', 'owner', 'admin'], screens: ['appointments', 'today'] },
  { id: 'confirm_remind', roles: ['receptionist', 'owner', 'admin'], screens: ['messages'] },
  { id: 'check_in_patient', roles: ['receptionist', 'owner', 'admin'], screens: ['today'] },
  { id: 'book_follow_up', roles: ['receptionist', 'doctor', 'owner', 'admin'], screens: ['follow-ups'] },
  { id: 'issue_invoice', roles: ['receptionist', 'accountant', 'owner', 'admin'], screens: ['billing/invoices', 'billing/invoices/:id'] },
  { id: 'take_payment', roles: ['receptionist', 'accountant', 'owner', 'admin'], screens: ['billing/payments'] },
  { id: 'post_payment_settlement', roles: ['accountant', 'owner', 'admin'], screens: [] },
  { id: 'send_payment_reminder', roles: ['receptionist', 'accountant', 'owner', 'admin'], screens: [] },

  { id: 'open_visit', roles: ['doctor', 'owner', 'admin'], screens: ['encounters'] },
  // 051 (MVP v1.49 §9 rule 16): the complaint, notes and findings are one *Diagnosis* section — one topic.
  { id: 'record_diagnosis', roles: ['doctor', 'owner', 'admin'], screens: ['encounters/:id'] },
  { id: 'update_dental_chart', roles: ['doctor', 'assistant', 'owner', 'admin'], screens: [] },
  { id: 'create_treatment_plan', roles: ['doctor', 'owner', 'admin'], screens: ['treatment-plans', 'treatment-plans/:id'] },
  { id: 'record_procedures', roles: ['doctor', 'owner', 'admin'], screens: [] },
  { id: 'upload_xray', roles: ['doctor', 'assistant', 'owner', 'admin'], screens: [] },
  { id: 'complete_visit', roles: ['doctor', 'owner', 'admin'], screens: [] },
  // 060 (MVP v1.60 §12 rule 40): the desk's bills to collect.
  { id: 'bills_to_collect', roles: ['receptionist', 'accountant', 'owner', 'admin'], screens: [] },

  // 053 (MVP v1.51 §28): prescribing in the visit (the visit's own screen opens *Record the diagnosis* first) and the drug list.
  { id: 'prescriptions', roles: ['doctor', 'assistant', 'owner', 'admin'], screens: [] },
  { id: 'manage_drugs', roles: ['owner', 'admin'], screens: ['admin/drugs'] },
  // 053 phase 1b (§28 RX16–RX18): the clinic's prescription sets, and the front desk's hand-over of today's prescription.
  { id: 'prescription_sets', roles: ['owner', 'admin', 'doctor'], screens: ['admin/prescription-sets'] },
  // 058 (MVP v1.58 §11): additional costs - the doctor asks, the desk records the consent, finance approves.
  { id: 'additional_costs', roles: ['doctor', 'receptionist', 'accountant', 'owner', 'admin'], screens: ['billing/approvals'] },
  // v1.63.8 (§12 rule 44): a billed service is locked - the way out is a return request the accounts desk approves.
  { id: 'billed_service_return', roles: ['doctor', 'receptionist', 'accountant', 'owner', 'admin'], screens: ['billing/returns'] },
  { id: 'hand_over_prescription', roles: ['receptionist', 'owner', 'admin'], screens: ['today'] },

  { id: 'record_intake', roles: ['assistant', 'doctor', 'owner', 'admin'], screens: [] },
  { id: 'record_symptoms_signs', roles: ['assistant', 'doctor', 'owner', 'admin'], screens: [] },

  { id: 'cash_summary', roles: ['accountant', 'owner', 'admin'], screens: ['billing/cash-summary'] },
  // 050 (MVP v1.48 §12 rule 37): the front desk's own collections and the hand-over slip; the accounts desk opens one
  // person's from the cash summary.
  { id: 'my_collections', roles: ['receptionist', 'accountant', 'owner', 'admin'], screens: ['billing/collections'] },
  // Audit C5-17 (owner decision D15): an insurer payment is corrected by reversing it and recording it again.
  { id: 'insurer_payments', roles: ['accountant', 'owner', 'admin'], screens: ['billing/receivables'] },
  { id: 'read_reports', roles: ['accountant', 'doctor', 'owner', 'admin'], screens: ['reports'] },

  { id: 'change_password', roles: [], screens: [] },
  { id: 'import_patients', roles: ['owner', 'admin'], screens: ['patients/import'] },
  // 040 (MVP v1.36 §3): every role inserts suggestions; Owners and Admins keep the clinic's list on its own page.
  { id: 'use_text_suggestions', roles: [], screens: ['admin/text-suggestions'] },
  { id: 'report_a_problem', roles: [], screens: [] },
];

/** One path segment either matches exactly or the pattern's segment is a `:param` (matches anything). The
 * pattern and the pathname must have the same number of segments. */
export const screenMatches = (pattern: string, pathname: string): boolean => {
  const patternParts = pattern.split('/').filter(Boolean);
  const pathParts = pathname.split('/').filter(Boolean);
  if (patternParts.length !== pathParts.length) return false;
  return patternParts.every((part, i) => part.startsWith(':') || part === pathParts[i]);
};

/** The topics a role may use — every topic with no `roles` (universal) plus the ones naming that role. */
export const topicsForRole = (role: string): HelpTopic[] => HELP_TOPICS.filter((t) => t.roles.length === 0 || t.roles.includes(role));

/** The topics any of the reader's roles may use, in `HELP_TOPICS` order with no duplicate. */
export const topicsForRoles = (roles: string[]): HelpTopic[] => {
  const seen = new Set<string>();
  const out: HelpTopic[] = [];
  for (const topic of HELP_TOPICS) {
    if (seen.has(topic.id)) continue;
    if (topic.roles.length === 0 || topic.roles.some((r) => roles.includes(r))) {
      seen.add(topic.id);
      out.push(topic);
    }
  }
  return out;
};

/** The first topic whose `screens` matches this pathname, or `undefined` (FR-054: "the current screen's topic
 * first"). */
export const topicForScreen = (pathname: string): HelpTopic | undefined =>
  HELP_TOPICS.find((t) => t.screens.some((pattern) => screenMatches(pattern, pathname)));

export const helpTopicById = (id: string): HelpTopic | undefined => HELP_TOPICS.find((t) => t.id === id);
