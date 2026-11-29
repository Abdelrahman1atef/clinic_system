import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { historicalRefunds } from '../../api/reports';
import { isApiError } from '../../api/client';
import { formatDay } from '../../utils/date';
import { formatMoney } from '../../utils/money';
import { Alert, Input, Modal, Pagination, Select, Table, TableBody, TableCell, TableHead, TableHeaderCell, TableRow } from '../ui';
import type { BranchOption } from './ReportFilters';

const PAGE_SIZE = 25;

export function HistoricalRefunds({ from, to, branches, onClose }: {
  from: string; to: string; branches: BranchOption[]; onClose: () => void;
}) {
  const { t, i18n } = useTranslation();
  const [period, setPeriod] = useState({ from, to });
  const [branch, setBranch] = useState('');
  const [page, setPage] = useState(1);
  const [data, setData] = useState<Awaited<ReturnType<typeof historicalRefunds>> | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!period.from || !period.to || period.from > period.to) return;
    let current = true;
    setError(null);
    setData(null);
    void historicalRefunds({ ...period, branch_id: branch || undefined, skip: (page - 1) * PAGE_SIZE, take: PAGE_SIZE })
      .then((result) => { if (current) setData(result); }, (reason: unknown) => {
        if (current) setError(isApiError(reason) ? reason.message : t('errors.unexpected'));
      });
    return () => { current = false; };
  }, [branch, page, period, t]);

  const money = (value: string | null) => value === null ? '—' : formatMoney(value, data?.currency ?? '', i18n.language);
  const invalidPeriod = !period.from || !period.to || period.from > period.to;
  return (
    <Modal open title={t('settlement.historical_title')} onClose={onClose} size="lg">
      <div className="flex flex-col gap-ds-4">
        <div className="grid grid-cols-1 gap-ds-3 sm:grid-cols-3">
          <Input name="historical_from" type="date" label={t('settlement.from')} value={period.from}
            onChange={(event) => { setPeriod({ ...period, from: event.target.value }); setPage(1); }} />
          <Input name="historical_to" type="date" label={t('settlement.to')} value={period.to}
            onChange={(event) => { setPeriod({ ...period, to: event.target.value }); setPage(1); }} />
          <Select name="historical_branch" label={t('settlement.branch')} value={branch} onChange={(event) => {
            setBranch(event.target.value);
            setPage(1);
          }} options={[{ value: '', label: t('settlement.all_branches') }, ...branches.map((item) => ({
            value: item.id, label: item.name,
          }))]} />
        </div>
        {invalidPeriod ? <Alert variant="error">{t('settlement.invalid_period')}</Alert>
          : error ? <Alert variant="error">{error}</Alert>
            : !data ? <p role="status">{t('common.loading')}</p>
              : data.items.length === 0 ? <p>{t('settlement.no_refunds')}</p>
                : (
                  <>
                    <Table rowOffset={(page - 1) * PAGE_SIZE}>
                      <TableHead>
                        <TableRow>
                          {['invoice', 'refund', 'date', 'finding', 'before', 'after', 'current'].map((column) =>
                            <TableHeaderCell key={column}>{t(`settlement.history_columns.${column}`)}</TableHeaderCell>)}
                        </TableRow>
                      </TableHead>
                      <TableBody>
                        {data.items.map((row) => (
                          <TableRow openOnClick key={row.refund_id}>
                            <TableCell><Link data-row-details className="text-primary underline" to={`/billing/invoices/${row.invoice_id}`}>
                              {row.invoice_number ?? '—'}
                            </Link></TableCell>
                            <TableCell className="whitespace-nowrap">{row.refund_number} · {money(row.amount)}</TableCell>
                            <TableCell className="whitespace-nowrap">{formatDay(row.refund_date, i18n.language)}</TableCell>
                            <TableCell>{t(`settlement.findings.${row.finding}`)}</TableCell>
                            <TableCell className="whitespace-nowrap">{money(row.patient_balance_before)}</TableCell>
                            <TableCell className="whitespace-nowrap">{money(row.patient_balance_after)}</TableCell>
                            <TableCell className="whitespace-nowrap">{money(row.current_outstanding)}</TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                    <Pagination page={page} pageCount={Math.ceil(data.total / PAGE_SIZE)} onChange={setPage} />
                  </>
                )}
      </div>
    </Modal>
  );
}
