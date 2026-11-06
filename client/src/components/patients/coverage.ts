import type { TFunction } from 'i18next';
import type { CoverageStatus, FileType } from '../../api/coverage';
import { dateLocale } from '../../utils/date';

/**
 * 021 US19 (FR-118–FR-121): how a coverage reads wherever it appears — the hub header's chip, the coverage dialog and,
 * later, the pre-visit box (US18). The status comes from the server (`status`); this file only words and colours it.
 */

export const FILE_TYPES: readonly FileType[] = ['cash', 'discount', 'insurance'];

/** The insurance company in the reader's language (the English name when there is no Arabic one). */
export const companyName = (company: { name: string; name_ar: string | null } | null | undefined, arabic: boolean) =>
  company ? (arabic && company.name_ar ? company.name_ar : company.name) : '';

/** A `YYYY-MM-DD` day as the hub header shows dates. */
export const formatDay = (date: string, arabic: boolean) => new Date(`${date.slice(0, 10)}T00:00:00`).toLocaleDateString(dateLocale(arabic ? 'ar' : 'en'));

/** FR-121: an expired card is red everywhere; an expiring one is flagged (tokens only). */
export const STATUS_TEXT: Record<CoverageStatus, string> = { expired: 'text-danger', expiring: 'text-warning-text', valid: 'text-text' };

/** The kit Chip's tone for a card's status (an expired card is red, an expiring one amber; a valid one is a plain chip) - the colours come from the tone, never from classes passed in. */
export const STATUS_TONE: Record<CoverageStatus, 'danger' | 'warning' | undefined> = { expired: 'danger', expiring: 'warning', valid: undefined };

interface Readable {
  file_type: FileType;
  discount_pct?: number | null;
  company: { name: string; name_ar: string | null } | null;
  card_expiry?: string | null;
  status: CoverageStatus;
}

/** "Cash", "Discount 12.5%", "Insurance · Gulf Health". */
export const fileTypeLabel = (coverage: Readable | null, t: TFunction, arabic: boolean) => {
  if (!coverage || coverage.file_type === 'cash') return t('coverage.file_type.cash');
  if (coverage.file_type === 'discount') return t('coverage.chip.discount', { pct: coverage.discount_pct ?? 0 });
  const name = companyName(coverage.company, arabic);
  return name ? t('coverage.chip.insurance', { company: name }) : t('coverage.file_type.insurance');
};

/** The card's status in words, or `null` when there is nothing to flag. */
export const expiryNote = (coverage: Readable | null, t: TFunction, arabic: boolean) => {
  if (!coverage?.card_expiry || coverage.status === 'valid') return null;
  const date = formatDay(coverage.card_expiry, arabic);
  return coverage.status === 'expired' ? t('coverage.chip.expired', { date }) : t('coverage.chip.expiring', { date });
};
