import { Path, Svg, View } from '@react-pdf/renderer';
import { Text } from './RtlText';
import { ReportDocument, ReportSection, styles } from './ReportDocument';
import { ident, localDigits, verbatim } from './digits';
import { renderPdfBlob } from './pdf';
import { qrPathOf, type QrPath } from './qr';
import type { Party, PlatformInvoice } from '../api/subscription';
import { formatMoney } from '../utils/money';
import { formatLongAny } from '../utils/date';

type Translate = (key: string, options?: Record<string, unknown>) => string;

export interface PlatformInvoiceReportProps {
  invoice: PlatformInvoice;
  rtl: boolean;
  language: string;
  t: Translate;
}

const partyLines = (party: Party, rtl: boolean, t: Translate) =>
  [
    { label: t('reports.platform_invoice.name'), value: (rtl && party.name_ar) || party.name || '—' },
    { label: t('reports.platform_invoice.vat_number'), value: party.vat_number ? ident(party.vat_number, rtl) : '—' },
    ...(party.cr_number ? [{ label: t('reports.platform_invoice.cr_number'), value: ident(party.cr_number, rtl) }] : []),
    { label: t('reports.platform_invoice.address'), value: verbatim([party.address, party.city].filter(Boolean).join(rtl ? '، ' : ', '), rtl) || '—' },
  ];

/**
 * 032 (MVP v1.27 §25 rule B18): the platform's tax invoice to the clinic — seller and buyer, the lines, VAT and totals,
 * and the ZATCA Phase 2 QR code (drawn as vector modules, never an embedded image of outside data). Bilingual, RTL in
 * Arabic; *Simplified tax invoice* or *Tax invoice* by its e-invoice type. 044 (MVP v1.42 rule B18; audit FIN-03): a document
 * of the sandbox provider is *Test document — not a tax invoice*, with a notice — the sandbox reports it cleared without ZATCA.
 */
export const PlatformInvoiceReport = ({ invoice, rtl, language, t, qr }: PlatformInvoiceReportProps & { qr: QrPath | null }) => {
  const money = (v: string) => formatMoney(v, invoice.currency, language);
  const row = rtl ? styles.tableRowRtl : styles.tableRow;
  const date = (iso: string | null) => (iso ? formatLongAny(iso, language) : '—');
  const title = invoice.einvoice.sandbox
    ? t('reports.platform_invoice.title_sandbox')
    : invoice.einvoice.type === 'standard'
      ? t('reports.platform_invoice.title_standard')
      : t('reports.platform_invoice.title_simplified');
  return (
    <ReportDocument title={`${title} ${invoice.number ?? ''}`.trim()} rtl={rtl} footerClinic={{ name: invoice.seller.name ?? '', name_ar: invoice.seller.name_ar }}>
      {invoice.einvoice.sandbox && <Text style={styles.subtitle}>{t('reports.platform_invoice.sandbox_notice')}</Text>}
      <ReportSection
        title={t('reports.platform_invoice.details')}
        rtl={rtl}
        lines={[
          { label: t('reports.platform_invoice.issue_date'), value: date(invoice.issue_date) },
          { label: t('reports.platform_invoice.period'), value: `${date(invoice.period_start)} – ${date(invoice.period_end)}` },
          ...(invoice.due_date ? [{ label: t('reports.platform_invoice.due_date'), value: date(invoice.due_date) }] : []),
          { label: t('reports.platform_invoice.status'), value: t(`subscription.invoice_statuses.${invoice.status}`) },
        ]}
      />
      <ReportSection title={t('reports.platform_invoice.seller')} rtl={rtl} lines={partyLines(invoice.seller, rtl, t)} />
      <ReportSection title={t('reports.platform_invoice.buyer')} rtl={rtl} lines={partyLines(invoice.buyer, rtl, t)} />
      <View style={styles.section}>
        <Text style={styles.sectionTitle}>{t('reports.platform_invoice.lines')}</Text>
        <View style={styles.table}>
          <View style={row}>
            <Text style={styles.cellWideHead}>{t('reports.platform_invoice.description')}</Text>
            <Text style={styles.cellHead}>{t('reports.platform_invoice.quantity')}</Text>
            <Text style={styles.cellHead}>{t('reports.platform_invoice.unit_amount')}</Text>
            <Text style={styles.cellHead}>{t('reports.platform_invoice.amount')}</Text>
          </View>
          {invoice.lines.map((line, i) => (
            <View key={i} style={row}>
              <Text style={styles.cellWide}>{rtl ? line.description_ar || line.description : line.description}</Text>
              <Text style={styles.cell}>{localDigits(String(line.quantity), rtl)}</Text>
              <Text style={styles.cell}>{money(line.unit_amount)}</Text>
              <Text style={styles.cell}>{money(line.amount)}</Text>
            </View>
          ))}
        </View>
      </View>
      {/* the totals and the QR are one block: a page break between them left the QR alone on page 2 */}
      <View wrap={false}>
        <ReportSection
          title={t('reports.platform_invoice.totals')}
          rtl={rtl}
          lines={[
            { label: t('reports.platform_invoice.subtotal'), value: money(invoice.subtotal) },
            { label: t('reports.platform_invoice.vat', { rate: localDigits(invoice.vat_rate, rtl) }), value: money(invoice.vat_amount) },
            { label: t('reports.platform_invoice.total'), value: money(invoice.total) },
            { label: t('reports.platform_invoice.paid'), value: money(invoice.amount_paid) },
          ]}
        />
        {qr && (
          <View style={styles.section}>
            <Text style={styles.sectionTitle}>{t('reports.platform_invoice.qr')}</Text>
            <Svg width={120} height={120} viewBox={`0 0 ${qr.size} ${qr.size}`}>
              <Path d={qr.d} fill="#000000" />
            </Svg>
          </View>
        )}
      </View>
    </ReportDocument>
  );
};

/** The e-invoice QR text is base64 TLV made by the server; `reports/qr.ts` draws it as vector modules. */
export const buildPlatformInvoiceBlob = async (props: PlatformInvoiceReportProps) =>
  renderPdfBlob(<PlatformInvoiceReport {...props} qr={await qrPathOf(props.invoice.einvoice.qr)} />);
