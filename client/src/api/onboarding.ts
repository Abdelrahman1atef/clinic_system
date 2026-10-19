import api from './client';

/** 031 (MVP v1.26 §26 G22; contracts/clinic-api.md *Onboarding*): the new clinic's checklist — Organization Read. */
export type OnboardingItemKey = 'profile' | 'hours' | 'rooms' | 'services' | 'staff' | 'billing' | 'messaging' | 'first_patient' | 'first_appointment';

export interface OnboardingItem {
  key: OnboardingItemKey;
  done: boolean;
  required: boolean;
  /** The existing screen where the step is done. */
  path: string;
}

export interface Onboarding {
  hidden: boolean;
  /** Set only for a clinic that signed up on its own (the card is shown for those). */
  signup_at: string | null;
  first_appointment_at: string | null;
  minutes_to_first_appointment: number | null;
  items: OnboardingItem[];
}

export const onboarding = async (): Promise<Onboarding> => (await api.get<Onboarding>('/onboarding')).data;

export const hideOnboarding = async (): Promise<{ hidden: true }> => (await api.post<{ hidden: true }>('/onboarding/hide', {})).data;
