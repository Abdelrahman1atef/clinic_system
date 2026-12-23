import { View } from '@react-pdf/renderer';
import { Text } from './RtlText';
import { styles } from './ReportDocument';
import { localDigits } from './digits';
import type { EInvoicePrint } from '../api/einvoicing';
import { formatMoney } from '../utils/money';
import type { Translate } from '../components/billing/status';

/**
 * 063 hardening (Annex 2 of the E-Invoicing Resolution): the lines of a signed e-invoice - description, quantity, unit price, discount, taxable amount, VAT rate,
 * VAT amount and the line total with VAT. Every figure is the text the signed XML carries (`print`, fixed at issue), so the paper and the document cannot differ.
 */
export function EInvoiceLinesTable({ print, currency, language, rtl, t }: { print: EInvoicePrint; currency: string; language: string; rtl: boolean; t: Translate }) {
  const money = (v: string) => formatMoney(v, currency, language);
  const row = rtl ? styles.tableRowRtl : styles.tableRow;
  return (
    <View style={styles.section}>
      <Text style={styles.sectionTitle}>{t('invoice.lines')}</Text>
      <View style={styles.table}>
        {/* #463: the same repeated header as the plain invoice table, from the same width styles the rows use. */}
        <View style={row} fixed>
          <Text style={styles.cellWideHead}>{t('invoice.description')}</Text>
          <Text style={styles.cellHead}>{t('invoice.quantity')}</Text>
          <Text style={styles.cellHead}>{t('invoice.unit_price')}</Text>
          <Text style={styles.cellHead}>{t('invoice.discount')}</Text>
          <Text style={styles.cellHead}>{t('reports.einvoice.col_taxable')}</Text>
          <Text style={styles.cellHead}>{t('reports.einvoice.col_rate')}</Text>
          <Text style={styles.cellHead}>{t('reports.einvoice.col_vat')}</Text>
          <Text style={styles.cellHead}>{t('reports.einvoice.col_total')}</Text>
        </View>
        {print.lines.map((line) => (
          <View key={line.id} style={row}>
            <Text style={styles.cellWide}>{line.name}</Text>
            <Text style={styles.cell}>{localDigits(String(line.quantity), rtl)}</Text>
            <Text style={styles.cell}>{money(line.unit_price)}</Text>
            <Text style={styles.cell}>{line.discount ? `-${money(line.discount)}` : '—'}</Text>
            <Text style={styles.cell}>{money(line.taxable)}</Text>
            <Text style={styles.cell}>{localDigits(`${line.vat_rate}%`, rtl)}</Text>
            <Text style={styles.cell}>{money(line.vat_amount)}</Text>
            <Text style={styles.cell}>{money(line.total)}</Text>
          </View>
        ))}
      </View>
    </View>
  );
}
