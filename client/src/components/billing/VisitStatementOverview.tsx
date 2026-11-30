import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { statement, type Statement } from '../../api/invoices';
import { usePermissions } from '../../hooks/usePermissions';
import type { ReportPatientHeader } from '../../reports/builders';
import { formatDay } from '../../utils/date';
import { formatPlainAmount } from '../../utils/money';
import { ACTIVITY_POLL_MS, BILLING_ACTIVITY_EVENT } from '../appointments/clinicActivity';
import { Alert, Badge, Button, Modal, Skeleton, StatCard, StatsGrid, Table, TableBody, TableCell, TableHead, TableHeaderCell, TableRow } from '../ui';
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
  const [open, setOpen] = useState(false);
  const [data, setData] = useState<Statement>();
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!allowed || !open) return;
    let current = true;
    let sequence = 0;
    const load = () => {
      const request = ++sequence;
      void statement(patient.id).then(
        (result) => { if (current && request === sequence) { setData(result); setFailed(false); } },
        () => { if (current && request === sequence) setFailed(true); },
      );
    };
    load();
    const timer = window.setInterval(() => {
      if (document.visibilityState !== 'hidden') load();
    }, ACTIVITY_POLL_MS);
    window.addEventListener(BILLING_ACTIVITY_EVENT, load);
    return () => {
      current = false;
      window.clearInterval(timer);
      window.removeEventListener(BILLING_ACTIVITY_EVENT, load);
    };
  }, [allowed, open, patient.id]);

  if (!allowed || cancelled) return null;
  const current = data?.patient.id === patient.id ? data : undefined;
  const currency = current?.currency ?? '';
  const money = (value: string) => formatPlainAmount(value, currency, i18n.language);
  const summaryMoney = (value: string) => (
    <span className="flex min-w-0 flex-wrap items-baseline gap-x-1" dir="ltr">
      <span className="min-w-0 break-all">{money(value)}</span>
      <span className="shrink-0 text-base font-semibold">{currency || 'SAR'}</span>
    </span>
  );
  const totals = current?.totals;
  const rows = current?.tables.flatMap((table) => table.rows) ?? [];

  return (
    <>
      <Button size="sm" variant="secondary" onClick={() => {
        setData(undefined);
        setFailed(false);
        setOpen(true);
      }}>
        {t('billing.patient_statement')}
      </Button>
      {open && <Modal
        open
        size="lg"
        onClose={() => setOpen(false)}
        title={t('billing.patient_statement')}
        footer={<VisitStatementButton patient={patient} encounterId={encounterId} />}
      >
        {failed ? <Alert variant="error">{t('errors.unexpected')}</Alert> : !totals ? <Skeleton /> : (
          <div className="space-y-ds-3">
            <StatsGrid className="mb-0 grid-cols-1 gap-ds-2 sm:grid-cols-2 xl:grid-cols-4">
              <StatCard className="min-w-0 px-ds-3 py-ds-3 [&_div[dir=ltr]]:text-xl sm:[&_div[dir=ltr]]:text-2xl" label={t('billing.billed')} value={summaryMoney(totals.billed)} />
              {totals.paid !== null && <StatCard className="min-w-0 px-ds-3 py-ds-3 [&_div[dir=ltr]]:text-xl sm:[&_div[dir=ltr]]:text-2xl" label={t('billing.paid')} value={summaryMoney(totals.paid)} />}
              {totals.credited !== null && <StatCard className="min-w-0 px-ds-3 py-ds-3 [&_div[dir=ltr]]:text-xl sm:[&_div[dir=ltr]]:text-2xl" label={t('billing.credits')} value={summaryMoney(totals.credited)} />}
              <StatCard className="min-w-0 px-ds-3 py-ds-3 [&_div[dir=ltr]]:text-xl sm:[&_div[dir=ltr]]:text-2xl" label={t('billing.outstanding')} value={summaryMoney(totals.owing)} />
              {Number(totals.credit_due) > 0 && <StatCard className="min-w-0 px-ds-3 py-ds-3 [&_div[dir=ltr]]:text-xl sm:[&_div[dir=ltr]]:text-2xl" label={t('billing.credit_due')} value={summaryMoney(totals.credit_due)} />}
            </StatsGrid>
            {current?.truncated && <Alert variant="warning">{t('reports.statement.truncated', { limit: current.limit })}</Alert>}
            {rows.length === 0 ? <p className="text-sm text-text-secondary">{t('invoice.empty')}</p> : (
              <Table className="min-w-[620px]">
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
                        <div className="flex flex-wrap gap-ds-1">
                          {row.status === 'refunded' && <Badge variant="neutral">{t('invoice.status.refunded')}</Badge>}
                          {row.credited === row.billed && Number(row.billed) > 0 && (
                            <Badge variant="neutral">{t('billing.statement_fully_credited')}</Badge>
                          )}
                        </div>
                        {row.credit_notes.map((note) => (
                          <div key={note.id} className="text-sm text-text-secondary">
                            <span dir="ltr">{note.credit_number}</span> · {money(note.amount)}
                          </div>
                        ))}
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
      </Modal>}
    </>
  );
}
