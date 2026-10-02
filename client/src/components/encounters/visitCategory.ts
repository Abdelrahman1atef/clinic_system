import type { TFunction } from 'i18next';
import type { AppointmentType, VisitCategory, VisitCategoryInfo } from '../../api/appointments';
import type { BadgeVariant } from '../ui';

/**
 * 021 US20 (FR-123–FR-127; MVP v1.16 §9 rule 23, §8 rule 20): how a visit category reads — the badge, the booking type
 * it pre-fills and the booking dialog's hint. The category always comes from the server (fixed on a visit, or the
 * rule's answer from `GET /appointments/visit-category`); the client has no copy of the rule.
 */
export const CATEGORY_BADGE: Record<VisitCategory, BadgeVariant> = { new_consultation: 'primary', follow_up: 'info' };

/** FR-126: the appointment type the rule pre-fills — follow-up, or new. */
export const bookingTypeOf = (category: VisitCategory): AppointmentType => (category === 'follow_up' ? 'follow_up' : 'new');

/** A `YYYY-MM-DD` day, short ("3 Oct"). */
export const shortDay = (date: string, arabic: boolean) =>
  new Date(`${date.slice(0, 10)}T00:00:00`).toLocaleDateString(arabic ? 'ar-SA' : 'en-GB', { day: 'numeric', month: 'short' });

/** The booked visit's place in the series ("2nd"): the completed follow-ups so far, plus this one. */
export const nextFollowUpOrdinal = (info: VisitCategoryInfo, t: TFunction) => t('visitCategory.nth', { count: info.follow_ups_since + 1, ordinal: true });

/** The booking dialog's hint: "Follow-up — 2nd since 3 Oct", or why it is a new consultation. */
export const bookingHint = (info: VisitCategoryInfo, t: TFunction, arabic: boolean) =>
  info.category === 'follow_up' && info.anchor
    ? t('visitCategory.booking_hint_follow_up', { ordinal: nextFollowUpOrdinal(info, t), date: shortDay(info.anchor.date, arabic) })
    : t('visitCategory.booking_hint_new', { days: info.window_days });
