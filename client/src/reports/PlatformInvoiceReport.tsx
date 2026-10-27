import { Path, Svg, Text, View } from '@react-pdf/renderer';
import { ReportDocument, ReportSection, styles } from './ReportDocument';
import { renderPdfBlob } from './pdf';
import type { Party, PlatformInvoice } from '../api/subscription';
import { formatMoney } from '../utils/money';
import { dateLocale } from '../utils/date';

type Translate = (key: string, options?: Record<string, unknown>) => string;

export interface PlatformInvoiceReportProps {
  invoice: PlatformInvoice;
  rtl: boolean;
  language: string;
  t: Translate;
}

interface QrPath {
  d: string;
  size: number;
}

const partyLines = (party: Party, rtl: boolean, t: Translate) =>
  [
    { label: t('reports.platform_invoice.name'), value: (rtl && party.name_ar) || party.name || '—' },
    { label: t('reports.platform_invoice.vat_number'), value: party.vat_number || '—' },
    ...(party.cr_number ? [{ label: t('reports.platform_invoice.cr_number'), value: party.cr_number }] : []),
    { label: t('reports.platform_invoice.address'), value: [party.address, party.city].filter(Boolean).join('، ') || '—' },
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
  const date = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString(dateLocale(language)) : '—');
  const title = invoice.einvoice.sandbox
    ? t('reports.platform_invoice.title_sandbox')
    : invoice.einvoice.type === 'standard'
      ? t('reports.platform_invoice.title_standard')
      : t('reports.platform_invoice.title_simplified');
  return (
    <ReportDocument title={`${title} ${invoice.number ?? ''}`.trim()} rtl={rtl}>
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
              <Text style={styles.cell}>{line.quantity}</Text>
              <Text style={styles.cell}>{money(line.unit_amount)}</Text>
              <Text style={styles.cell}>{money(line.amount)}</Text>
            </View>
          ))}
        </View>
      </View>
      <ReportSection
        title={t('reports.platform_invoice.totals')}
        rtl={rtl}
        lines={[
          { label: t('reports.platform_invoice.subtotal'), value: money(invoice.subtotal) },
          { label: t('reports.platform_invoice.vat', { rate: invoice.vat_rate }), value: money(invoice.vat_amount) },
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
    </ReportDocument>
  );
};

/** The QR code's dark modules as one vector path (the e-invoice QR text is base64 TLV made by the server). */
const qrPathOf = async (value: string | null): Promise<QrPath | null> => {
  if (!value) return null;
  const qrcode = (await import('qrcode-generator')).default;
  const qr = qrcode(0, 'M');
  qr.addData(value);
  qr.make();
  const count = qr.getModuleCount();
  const margin = 2;
  let d = '';
  for (let r = 0; r < count; r += 1) for (let c = 0; c < count; c += 1) if (qr.isDark(r, c)) d += `M${c + margin} ${r + margin}h1v1h-1z`;
  return { d, size: count + margin * 2 };
};

export const buildPlatformInvoiceBlob = async (props: PlatformInvoiceReportProps) =>
  renderPdfBlob(<PlatformInvoiceReport {...props} qr={await qrPathOf(props.invoice.einvoice.qr)} />);
