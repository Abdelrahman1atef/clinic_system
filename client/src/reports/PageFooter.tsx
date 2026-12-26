import { Text, StyleSheet } from '@react-pdf/renderer';
import { FONT_FAMILY } from './fonts';
import { PRINT } from './printStandard';
import { getPrintContext, type PrintName } from './printContext';
import { keepSpaceBeforeFi } from './arabicText';
import { dateLocale } from '../utils/date';

/**
 * 062 FR-001: the one page footer of every PDF with a page count - the clinic, "printed on" (long date and the reader's time format) and the printing user, then
 * "page x of y". One centred paragraph on every page, so the right-to-left mechanism has nothing to place; digits follow the document language (Arabic-Indic in Arabic).
 * The 80 mm ticket has its own one-line `TicketFooter` below (a ticket is one page).
 */
const s = StyleSheet.create({
  // the print standard (docs/design/pdf-print-standard.md): the footer sits inside the page margins, 14 pt off the foot, in the secondary size
  footer: { position: 'absolute' as const, left: 36, right: 36, bottom: 14, textAlign: 'center' as const, fontFamily: FONT_FAMILY, fontSize: 7.5, color: '#555555' },
  rtl: { direction: 'rtl' as const },
  ticket: { marginTop: 6, textAlign: 'center' as const, fontFamily: FONT_FAMILY, fontSize: PRINT.roll.footer, color: '#555555' },
});

/** The room a page leaves under its content for the footer; it is defined in `footerRoom.ts` so `pdf.ts` can read it without importing this file's styles. */
export { FOOTER_ROOM } from './footerRoom';

const nameOf = (n: PrintName | null | undefined, language: string) => (n ? (language === 'ar' && n.name_ar ? n.name_ar : n.name) : '');

/** The numbering system of a document: the language's own, or Western digits (the prescription prints Western digits throughout - planner decision of 2026-11-08, spec Amendment A11). */
const localeOf = (language: string, latinDigits: boolean): string => (latinDigits && language === 'ar' ? new Intl.Locale(dateLocale(language), { numberingSystem: 'latn' }).toString() : dateLocale(language));

const whenText = (language: string, latinDigits: boolean): string => {
  const ctx = getPrintContext();
  if (!ctx) return '';
  const now = ctx.now ? ctx.now() : new Date();
  // date and time are formatted apart and joined with a space: the combined long pattern carries a word ("في") whose leading space Arabic text drops in react-pdf (062 A8, FR-072)
  const zone = ctx.timeZone ? { timeZone: ctx.timeZone } : {};
  const date = new Intl.DateTimeFormat(localeOf(language, latinDigits), { dateStyle: 'long', ...zone }).format(now);
  const time = new Intl.DateTimeFormat(localeOf(language, latinDigits), { timeStyle: 'short', hour12: ctx.timeFormat === '12h', ...zone }).format(now);
  return `${date} ${time}`;
};

const numberText = (value: number, language: string, latinDigits: boolean) => new Intl.NumberFormat(localeOf(language, latinDigits)).format(value);

/** `clinic` replaces the session's clinic in the footer (the platform's own invoice to a clinic is the platform's document, not the clinic's). */
export const PageFooter = ({ language, clinic, latinDigits = false }: { language: string; clinic?: PrintName | null; latinDigits?: boolean }) => {
  const ctx = getPrintContext();
  if (!ctx) return null;
  const { t } = ctx;
  const lead = [nameOf(clinic ?? ctx.clinic, language), t('reports.footer.printed_on', { when: whenText(language, latinDigits) }) + (ctx.user ? ` ${t('reports.footer.printed_by', { name: nameOf(ctx.user, language) })}` : '')]
    .filter(Boolean)
    .join(' · ');
  return (
    <Text
      fixed
      style={language === 'ar' ? [s.footer, s.rtl] : s.footer}
      render={({ pageNumber, totalPages }) => keepSpaceBeforeFi(`${lead} · ${t('reports.footer.page_of', { page: numberText(pageNumber, language, latinDigits), total: numberText(totalPages, language, latinDigits) })}`)}
    />
  );
};

/** The ticket's one short line: the clinic and when it was printed, no page count. */
export const TicketFooter = ({ language }: { language: string }) => {
  const ctx = getPrintContext();
  if (!ctx) return null;
  const line = [nameOf(ctx.clinic, language), ctx.t('reports.footer.printed_on', { when: whenText(language, false) })].filter(Boolean).join(' · ');
  return <Text style={language === 'ar' ? [s.ticket, s.rtl] : s.ticket}>{line}</Text>;
};
