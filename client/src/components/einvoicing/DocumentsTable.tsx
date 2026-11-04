import { Download, RefreshCw } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Badge, Button, EmptyState, Table, TableBody, TableCard, TableCell, TableHead, TableHeaderCell, TableRow, type BadgeVariant } from '../ui';
import { issueTimeText } from '../../reports/einvoiceLines';
import type { EInvoiceDocStatus, EInvoiceDocumentRow } from '../../api/einvoicing';

export const STATUS_BADGE: Record<EInvoiceDocStatus, BadgeVariant> = { pending: 'warning', reported: 'success', cleared: 'success', rejected: 'danger' };

/** 063 (spec FR-017..FR-019, FR-023): the clinic's e-invoice documents - state, place in the chain, ZATCA's last word, retry and the signed XML. */
interface Props {
  items: EInvoiceDocumentRow[];
  canManage: boolean;
  busyId: string | null;
  onRetry: (id: string) => void;
  onDownload: (row: EInvoiceDocumentRow) => void;
}

export default function DocumentsTable({ items, canManage, busyId, onRetry, onDownload }: Props) {
  const { t, i18n } = useTranslation();
  if (items.length === 0) return <EmptyState title={t('einvoicing.documents_none')} />;
  // Saudi time, the value the signed document carries (research R11), whatever this device's clock says.
  const when = (iso: string) => issueTimeText(iso, i18n.language);
  return (
    <TableCard>
      <Table>
        <TableHead>
          <TableRow>
            <TableHeaderCell>{t('einvoicing.col.place')}</TableHeaderCell>
            <TableHeaderCell>{t('einvoicing.col.kind')}</TableHeaderCell>
            <TableHeaderCell>{t('einvoicing.col.issued')}</TableHeaderCell>
            <TableHeaderCell>{t('einvoicing.col.total')}</TableHeaderCell>
            <TableHeaderCell>{t('einvoicing.col.status')}</TableHeaderCell>
            <TableHeaderCell>{t('einvoicing.col.message')}</TableHeaderCell>
            <TableHeaderCell>{t('common.actions')}</TableHeaderCell>
          </TableRow>
        </TableHead>
        <TableBody>
          {items.map((d) => (
            <TableRow key={d.id}>
              <TableCell dir="ltr">{d.icv}</TableCell>
              <TableCell>{t(`einvoicing.kinds.${d.kind}`)}{d.environment === 'sandbox' ? ` · ${t('einvoicing.test_document')}` : ''}</TableCell>
              <TableCell>{when(d.issued_at)}</TableCell>
              <TableCell dir="ltr">{d.total}</TableCell>
              <TableCell>
                <Badge variant={STATUS_BADGE[d.status]}>{t(`einvoicing.statuses.${d.status}`)}</Badge>
              </TableCell>
              <TableCell>{d.zatca_message ?? '—'}</TableCell>
              <TableCell>
                <div className="flex gap-ds-2">
                  {canManage && d.status === 'pending' && (
                    <Button size="sm" variant="secondary" isLoading={busyId === d.id} onClick={() => onRetry(d.id)}>
                      <RefreshCw aria-hidden />
                      {t('einvoicing.retry')}
                    </Button>
                  )}
                  <Button size="sm" variant="ghost" onClick={() => onDownload(d)}>
                    <Download aria-hidden />
                    {t('einvoicing.xml')}
                  </Button>
                </div>
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </TableCard>
  );
}
