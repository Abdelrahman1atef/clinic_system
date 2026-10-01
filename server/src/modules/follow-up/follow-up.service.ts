import type { Actor, FollowUpRow, Scope } from './follow-up.sources';

/** Spec §9 rule 19 (v1.15) — the read-only follow-up list (020 research R7). */

export type { Actor, Scope };

export interface ListQuery {
  provider_id?: string;
  not_booked?: boolean;
  older?: boolean;
  skip?: number;
  take?: number;
}

export interface FollowUpPage {
  items: FollowUpRow[];
  total: number;
  skip: number;
  take: number;
}

export const DEFAULT_TAKE = 20;
