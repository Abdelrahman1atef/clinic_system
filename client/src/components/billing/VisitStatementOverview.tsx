import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { statement, type Statement } from '../../api/invoices';
import { usePermissions } from '../../hooks/usePermissions';
import type { ReportPatientHeader } from '../../reports/builders';
import { formatDay } from '../../utils/date';
import { formatMoney } from '../../utils/money';
import { Alert, Card, Skeleton, StatCard, StatsGrid, Table, TableBody, TableCell, TableHead, TableHeaderCell, TableRow } from '../ui';
import { invoicePath } from './status';
import { VisitStatementButton } from './VisitStatementButton';

export function VisitStatementOverview({ patient, encounterId, cancelled }: {
  patient: ReportPatientHeader;
  encounterId: string;
  cancelled: boolean;
}) {
  const { t, i18n } = useTranslation();
  const { can } = usePermissions();
  const allowed = can('invoices', 'read');
  const [data, setData] = useState<Statement>();
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!allowed) return;
    let current = true;
    void statement(patient.id).then(
      (result) => { if (current) setData(result); },
      () => { if (current) setFailed(true); },
    );
    return () => { current = false; };
  }, [allowed, patient.id]);

  if (!allowed) return null;
  const current = data?.patient.id === patient.id ? data : undefined;
  const money = (value: string) => formatMoney(value, current?.currency ?? '', i18n.language);
  const totals = current?.totals;
  const rows = current?.tables.flatMap((table) => table.rows) ?? [];

  return (
    <Card
      title={t('billing.patient_statement')}
      actions={<VisitStatementButton patient={patient} encounterId={encounterId} cancelled={cancelled} />}
    >
      {failed ? <Alert variant="error">{t('errors.unexpected')}</Alert> : !totals ? <Skeleton /> : (
        <div className="space-y-ds-3">
          <StatsGrid className="mb-0">
            <StatCard label={t('billing.billed')} value={money(totals.billed)} />
            {totals.paid !== null && <StatCard label={t('billing.paid')} value={money(totals.paid)} />}
            {totals.credited !== null && <StatCard label={t('billing.credits')} value={money(totals.credited)} />}
            <StatCard label={t('billing.outstanding')} value={money(totals.owing)} />
          </StatsGrid>
          {current?.truncated && <Alert variant="warning">{t('reports.statement.truncated', { limit: current.limit })}</Alert>}
          {rows.length === 0 ? <p className="text-sm text-text-secondary">{t('invoice.empty')}</p> : (
            <Table>
              <TableHead>
                <TableRow>
                  <TableHeaderCell>{t('invoice.number')}</TableHeaderCell>
                  <TableHeaderCell>{t('invoice.date')}</TableHeaderCell>
                  <TableHeaderCell>{t('billing.billed')}</TableHeaderCell>
                  {totals.paid !== null && <TableHeaderCell>{t('billing.paid')}</TableHeaderCell>}
                  {totals.credited !== null && <TableHeaderCell>{t('billing.credits')}</TableHeaderCell>}
                  <TableHeaderCell>{t('billing.outstanding')}</TableHeaderCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {rows.map((row) => (
                  <TableRow key={row.invoice_id} data-current={row.visit?.id === encounterId ? 'true' : undefined}>
                    <TableCell className="whitespace-nowrap">
                      <Link to={invoicePath(row.invoice_id)} className="font-semibold text-primary hover:underline">{row.invoice_number ?? '—'}</Link>
                    </TableCell>
                    <TableCell className="whitespace-nowrap"><span dir="ltr">{formatDay(row.date, i18n.language)}</span></TableCell>
                    <TableCell>{money(row.billed)}</TableCell>
                    {totals.paid !== null && <TableCell>{row.paid === null ? '—' : money(row.paid)}</TableCell>}
                    {totals.credited !== null && <TableCell>{row.credited === null ? '—' : money(row.credited)}</TableCell>}
                    <TableCell>{money(row.owing)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </div>
      )}
    </Card>
  );
}
