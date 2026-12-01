import type { TFunction } from 'i18next';
import type { AppointmentType, VisitCategory, VisitCategoryInfo } from '../../api/appointments';
import { dateLocale } from '../../utils/date';

/**
 * 021 US20 (FR-123–FR-127; MVP v1.16 §9 rule 23, §8 rule 20): how a visit category reads — its colours, the booking type
 * it pre-fills and the booking dialog's hint. The category always comes from the server (fixed on a visit, or the
 * rule's answer from `GET /appointments/visit-category`); the client has no copy of the rule.
 */

/**
 * 021 US16 (FR-107): what colours a waiting-list row — the visit category, or *Emergency* for an emergency booking
 * (which outranks the category).
 */
export type RowCategory = VisitCategory | 'emergency';

export const providerVisitCategory = (category: VisitCategory | null | undefined) => {
  if (category === 'new_consultation') return 'new_consultation';
  if (category === 'follow_up' || category === 'treatment_session') return 'follow_up';
  return null;
};

export const ROW_CATEGORIES: readonly RowCategory[] = ['new_consultation', 'follow_up', 'treatment_session', 'pending_classification', 'emergency'];

export const rowCategoryOf = (type: AppointmentType, category: VisitCategory | null | undefined): RowCategory | null =>
  type === 'emergency' ? 'emergency' : (category ?? null);

/** The `--color-visit-*` token classes of each category: the row, the label (text + border) and the legend dot. */
export const CATEGORY_TONE: Record<RowCategory, { row: string; label: string; dot: string }> = {
  new_consultation: { row: 'border-s-4 border-s-visit-new bg-visit-new-bg', label: 'border-visit-new bg-visit-new-bg text-visit-new', dot: 'bg-visit-new' },
  follow_up: {
    row: 'border-s-4 border-s-visit-followup bg-visit-followup-bg',
    label: 'border-visit-followup bg-visit-followup-bg text-visit-followup',
    dot: 'bg-visit-followup',
  },
  // 056 (MVP v1.56): a session of an open treatment plan reads like a follow-up (same tokens), under its own label.
  treatment_session: {
    row: 'border-s-4 border-s-visit-followup bg-visit-followup-bg',
    label: 'border-visit-followup bg-visit-followup-bg text-visit-followup',
    dot: 'bg-visit-followup',
  },
  // Owner review 2026-10-31: waiting for the doctor's classification - the warning tokens, never a colour of its own.
  pending_classification: {
    row: 'border-s-4 border-s-warning bg-warning-bg',
    label: 'border-warning bg-warning-bg text-warning-text',
    dot: 'bg-warning',
  },
  emergency: {
    row: 'border-s-4 border-s-visit-emergency bg-visit-emergency-bg',
    label: 'border-visit-emergency bg-visit-emergency-bg text-visit-emergency',
    dot: 'bg-visit-emergency',
  },
};

/** The booking type a category's label already says (so a card does not name it twice). */
export const typeShownBy = (category: RowCategory): AppointmentType => (category === 'emergency' ? 'emergency' : bookingTypeOf(category));

/** FR-126: the appointment type the rule pre-fills — follow-up, or new. */
export const bookingTypeOf = (category: VisitCategory): AppointmentType => (category === 'new_consultation' ? 'new' : 'follow_up');

/** The types the rule chooses between; any other type (Emergency, Consultation) is never the rule's answer (FR-123). */
export const isRuleType = (type: AppointmentType) => type === 'new' || type === 'follow_up';

/** A `YYYY-MM-DD` day, short ("3 Oct"). */
export const shortDay = (date: string, arabic: boolean) =>
  new Date(`${date.slice(0, 10)}T00:00:00`).toLocaleDateString(dateLocale(arabic ? 'ar' : 'en'), { day: 'numeric', month: 'short' });

/** The booked visit's place in the series ("2nd"): the completed follow-ups so far, plus this one. */
export const nextFollowUpOrdinal = (info: VisitCategoryInfo, t: TFunction) => t('visitCategory.nth', { count: info.follow_ups_since + 1, ordinal: true });

/** The booking dialog's hint: "Follow-up — 2nd since 3 Oct", or why it is a new consultation. */
export const bookingHint = (info: VisitCategoryInfo, t: TFunction, arabic: boolean) =>
  info.category === 'follow_up' && info.anchor
    ? t('visitCategory.booking_hint_follow_up', { ordinal: nextFollowUpOrdinal(info, t), date: shortDay(info.anchor.date, arabic) })
    : t('visitCategory.booking_hint_new', { count: info.window_days });
