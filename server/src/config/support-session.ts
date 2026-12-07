/**
 * 028 (MVP v1.23 section 25 P49, research R6): what a support session may never do, whatever the acted-as user's grants.
 * Paths are relative to `/api/v1` and carry no query string; `methods: null` means every method. The list is data so a
 * test can replay it row by row and a later feature adds its sensitive routes in one place. A read-only session is
 * additionally refused every write (`support-session.middleware.ts`).
 */
export interface DeniedRoute {
  methods: readonly string[] | null;
  pattern: RegExp;
  /** Why the action stays with the clinic's own people (documentation, and the test's description). */
  why: string;
}

const WRITES = ['POST', 'PUT', 'PATCH', 'DELETE'] as const;

export const SUPPORT_SESSION_DENY_LIST: readonly DeniedRoute[] = [
  { methods: null, pattern: /^\/auth\/change-password$/, why: 'password change' },
  { methods: WRITES, pattern: /^\/users(\/|$)/, why: 'user changes' },
  { methods: WRITES, pattern: /^\/roles(\/|$)/, why: 'role and permission changes' },
  { methods: null, pattern: /^\/users\/[^/]+\/factor(\/|$)/, why: 'second factors' },
  { methods: null, pattern: /^\/users\/me\/factor(\/|$)/, why: 'second factors' },
  { methods: null, pattern: /^\/auth\/factor(\/|$)/, why: 'second factors' },
  { methods: WRITES, pattern: /^\/communication\/channels(\/|$)/, why: 'channel connection' },
  { methods: null, pattern: /^\/staff-chat(\/|$)/, why: 'private staff conversations' },
  { methods: null, pattern: /^\/support-access(\/|$)/, why: 'support access approval and setting' },
  // 032 (MVP v1.27 §20 Subscription Manage — Owner only): platform staff never subscribe, pay, change or cancel for a clinic.
  { methods: WRITES, pattern: /^\/subscription(\/|$)/, why: 'subscription and payment' },
  { methods: null, pattern: /^\/clinical-exports(\/|$)/, why: 'data export' },
  { methods: null, pattern: /^\/patients\/[^/]+\/clinical-export(\/|$)/, why: 'data export' },
  { methods: null, pattern: /^\/perio-exams\/[^/]+\/export(\/|$)/, why: 'data export' },
  { methods: null, pattern: /^\/segments\/[^/]+\/export(\/|$)/, why: 'data export' },
  { methods: null, pattern: /^\/patient-imports(\/|$)/, why: 'patient import' },
  { methods: null, pattern: /^\/clinical-imports(\/|$)/, why: 'clinical import' },
  // 078: clinic financial statements and exports are only available to the clinic's authorized finance users.
  { methods: null, pattern: /^\/accounting\/reports(\/|$)/, why: 'financial reports and exports' },
  { methods: WRITES, pattern: /^\/campaigns(\/|$)/, why: 'campaigns' },
  { methods: WRITES, pattern: /^\/segments\/[^/]+\/send-message(\/|$)/, why: 'campaigns' },
  // 053 (MVP v1.51 §28 RX22): support may read prescriptions but never create, issue, cancel or correct one.
  { methods: WRITES, pattern: /^\/prescriptions(\/|$)/, why: 'prescriptions' },
  { methods: WRITES, pattern: /^\/encounters\/[^/]+\/prescriptions(\/|$)/, why: 'prescriptions' },
  // v1.63.14 (MVP §29 VD1): support may read visit documents but never issue, cancel, correct or reword one.
  { methods: WRITES, pattern: /^\/visit-documents(\/|$)/, why: 'visit documents' },
  { methods: WRITES, pattern: /^\/visit-document-templates(\/|$)/, why: 'visit documents' },
  { methods: WRITES, pattern: /^\/encounters\/[^/]+\/visit-documents(\/|$)/, why: 'visit documents' },
  // Audit SEC-12 (finish plan B1, 2026-10-31): the 034 / 035 surfaces — whole-clinic export and deletion, the clinic's address and domains,
  // the PDPL register, and the person's own clinic list and switch — stay with the clinic's people.
  { methods: null, pattern: /^\/tenant-exports(\/|$)/, why: 'clinic data export' },
  { methods: WRITES, pattern: /^\/tenant-deletion(\/|$)/, why: 'clinic deletion' },
  { methods: WRITES, pattern: /^\/domains(\/|$)/, why: 'custom domains' },
  { methods: WRITES, pattern: /^\/organization\/address(\/|$)/, why: 'clinic address' },
  { methods: WRITES, pattern: /^\/data-requests(\/|$)/, why: 'data requests' },
  // Audit CLN-11: a patient's whole record leaves only through the clinic's own people.
  { methods: null, pattern: /^\/data-requests\/[^/]+\/record$/, why: 'a patient\'s full record' },
  { methods: null, pattern: /^\/auth\/(memberships|switch|choose)(\/|$)/, why: 'memberships and clinic switching' },
  // 053 phase 1b (RX17, RX18, RX22): nor send one to the patient (`/prescriptions/:id/send`, covered above), nor keep sets.
  { methods: WRITES, pattern: /^\/prescription-sets(\/|$)/, why: 'prescriptions' },
  // 063 (review finding): onboarding, the certificate, the environment, the switch and the emergency switch stay with the clinic's Owner; and a signed e-invoice
  // document carries the patient's national ID, so even reading its XML is the clinic's own act.
  { methods: WRITES, pattern: /^\/einvoicing(\/|$)/, why: 'e-invoicing' },
  { methods: null, pattern: /^\/einvoicing\/documents\/[^/]+\/xml$/, why: 'signed e-invoice documents' },
];

/** A `?format=csv` read (reports, audit log, lists) is an export wherever it is. */
export const isCsvExport = (query: Record<string, unknown>): boolean => String(query.format ?? '').toLowerCase() === 'csv';

/** The one write a read-only session may make: ending itself. */
export const READ_ONLY_ALLOWED_WRITES: readonly string[] = ['POST /auth/support-session/end'];
