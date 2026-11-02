/**
 * 058 (MVP v1.58 §11 rules 23-26, §20): an additional cost on an accepted treatment plan - three separate events: the doctor's request
 * (with the medical reason), the patient's consent (recorded by staff, naming the recorder and the consenter apart) and the financial
 * approval (Owner / Accountant, or a role the Owner granted it to). Consent comes first; nothing is billable before both.
 */
import { $Enums } from '@prisma/client';

export const ADDITIONAL_COST_KINDS = Object.values($Enums.AdditionalCostKind) as readonly $Enums.AdditionalCostKind[];
export const CONSENT_OUTCOMES = Object.values($Enums.ConsentOutcome) as readonly $Enums.ConsentOutcome[];
export const CONSENT_GIVERS = Object.values($Enums.ConsentGivenBy) as readonly $Enums.ConsentGivenBy[];
export const CONSENT_METHODS = Object.values($Enums.ConsentMethod) as readonly $Enums.ConsentMethod[];
export const FINANCIAL_DECISIONS = Object.values($Enums.FinancialDecision) as readonly $Enums.FinancialDecision[];
export const ADDITIONAL_COST_STATUSES = Object.values($Enums.AdditionalCostStatus) as readonly $Enums.AdditionalCostStatus[];

export type AdditionalCostStatus = $Enums.AdditionalCostStatus;

/** The two states a request waits in; every other state is final (FR-002). */
export const PENDING_STATUSES: readonly AdditionalCostStatus[] = ['pending_patient_consent', 'pending_financial_approval'];

/** A request nobody decided within this many days of the patient's consent expires (FR-006, planner decision 1). */
export const EXPIRY_DAYS = 30;

/** A plan takes a request only while it is accepted or in progress (409 `additional_cost.plan_not_open` otherwise). */
export const OPEN_PLAN_STATUSES = ['accepted', 'in_progress'] as const;

export const CLINICAL_REASON_MIN = 3;
export const CLINICAL_REASON_MAX = 1000;
export const DESCRIPTION_MAX = 300;
export const GIVER_NAME_MAX = 120;
export const NOTE_MAX = 500;

export const ENTITY_TYPE = 'additional_cost_request';

/** The phase an approval adds an item to when no phase of the plan is open (research: items live in phases). */
export const ADDITIONAL_PHASE_NAME = 'Additional';

/** The bell (type `alert`): one wording per event, rendered in the reader's language. */
export const NOTICE_KEYS = {
  consent_agreed: { title_key: 'notification.additional_cost_consent.title', body_key: 'notification.additional_cost_consent.body' },
  consent_declined: { title_key: 'notification.additional_cost_declined.title', body_key: 'notification.additional_cost_declined.body' },
  approved: { title_key: 'notification.additional_cost_approved.title', body_key: 'notification.additional_cost_approved.body' },
  rejected: { title_key: 'notification.additional_cost_rejected.title', body_key: 'notification.additional_cost_rejected.body' },
  expired: { title_key: 'notification.additional_cost_expired.title', body_key: 'notification.additional_cost_expired.body' },
} as const;
export type NoticeKind = keyof typeof NOTICE_KEYS;

/** Where a bell item leads: finance to the queue, the requester to the plan. */
export const approvalsUrl = () => '/billing/approvals';
export const planUrl = (plan_id: string) => `/treatment-plans/${plan_id}`;

/** Once per user and event: a retry never repeats a notice. */
export const noticeKey = (request_id: string, kind: NoticeKind) => `additional-cost:${request_id}:${kind}`;
