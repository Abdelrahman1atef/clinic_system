import api from './client';

/**
 * 031 (MVP v1.26 §26 G22; contracts/clinic-api.md *Onboarding*): the clinic's checklist — Organization Read. 049 (MVP v1.47 §5 SR1,
 * SR7): the *Finish setup* list of every clinic — the required steps first (a provider, each provider's consultation fees, the
 * billing settings confirmed, working hours in every branch), then the recommended ones.
 */
export type OnboardingItemKey =
  | 'provider' | 'consultation_fees' | 'billing' | 'hours' | 'branch_providers'
  // 052 (MVP v1.50 §5): `free_follow_ups` — a clinic from before v1.50 chooses its free follow-ups (recommended).
  | 'profile' | 'follow_up_policy' | 'rooms' | 'services' | 'staff' | 'messaging' | 'first_patient' | 'first_appointment'
  // 079 (#132): a recommended step; the screen it links to says draft or active.
  | 'accounting_book';

/** 049: what a required step holds back until it is done. */
export type OnboardingBlock = 'booking' | 'visits' | 'check_in' | 'walk_in' | 'visit_invoice' | 'issue_invoice';

/** 049: a provider the `consultation_fees` step lists — with the categories whose fee is not set. */
export interface MissingProvider {
  kind: 'provider';
  id: string;
  first_name: string;
  last_name: string;
  first_name_ar: string | null;
  last_name_ar: string | null;
  invited: boolean;
  fees: ('new_consultation' | 'follow_up')[];
}

/** 049: a branch the `hours` step lists (no open working day) — §5 SR10: also `branch_providers`, `rooms`, `services` (none yet). */
export interface MissingBranch {
  kind: 'branch';
  id: string;
  name: string;
  name_ar: string | null;
}

/** §5 SR10: a member the `staff` step lists — invited and not joined, or holding the Doctor role without *Is provider*. */
export interface MissingMember {
  kind: 'member';
  id: string;
  first_name: string;
  last_name: string;
  first_name_ar: string | null;
  last_name_ar: string | null;
  reason: 'invited' | 'not_provider';
}

export type MissingEntry = MissingProvider | MissingBranch | MissingMember;

export interface OnboardingItem {
  key: OnboardingItemKey;
  done: boolean;
  required: boolean;
  /** The existing screen where the step is done. */
  path: string;
  /** 049: absent on answers from before v1.47. */
  blocks?: OnboardingBlock[];
  missing?: MissingEntry[];
}

export interface Onboarding {
  /** 049: every required step done (absent on answers from before v1.47). */
  ready?: boolean;
  /** Hidden by an Owner or Admin — 049: only while ready; §5 SR10: and while nothing added since still needs setup. */
  hidden: boolean;
  /** Set for a clinic that signed up on its own. */
  signup_at: string | null;
  first_appointment_at: string | null;
  minutes_to_first_appointment: number | null;
  items: OnboardingItem[];
}

export const onboarding = async (): Promise<Onboarding> => (await api.get<Onboarding>('/onboarding')).data;

export const hideOnboarding = async (): Promise<{ hidden: true }> => (await api.post<{ hidden: true }>('/onboarding/hide', {})).data;
