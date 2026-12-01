import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Coins, Inbox, Printer } from 'lucide-react';
import * as billingApi from '../api/billing';
import * as branchesApi from '../api/branches';
import { isApiError } from '../api/client';
import { recordReportEvent } from '../api/report-events';
import { useAuth } from '../context/AuthContext';
import { usePermissions } from '../hooks/usePermissions';
import { localToday } from '../utils/date';
import { exportErrorMessage } from '../utils/exportError';
import { formatMoney } from '../utils/money';
import { loadOrganizationHeader, printPdf } from '../components/billing/reportHeaders';
import { invoicePath, personName } from '../components/billing/status';
import { CashCountDialog } from '../components/billing/CashCountDialog';
import {
  Alert, Button, Card, FilterBar, FilterBarItem, Input, PageHeader, Select, Skeleton, StatCard, StatsGrid, Table, TableBody, TableCard, TableCell, TableEmpty, TableHead, TableHeaderCell, TableRow,
} from '../components/ui';

/** `?date=` when it is a real calendar day (`YYYY-MM-DD`), else nothing. */
const validDay = (value: string | null): string | null => {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const day = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(day.getTime()) && day.toISOString().slice(0, 10) === value ? value : null;
};

/** `?branch_id=` when it is an id (the server answers 404 for a branch of another organisation). */
const validId = (value: string | null): string | null =>
  value && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value) ? value : null;

/**
 * 022 US9 (contracts/ui.md *CashSummary*; MVP v1.17 §12 rule 23): the day's cash - received, refunded and net - by method and
 * by receiver, with the refunds listed apart. Payments Read. *Print* builds the PDF directly (no patient, so no report event).
 * 025 (FR-015): `?date=` and `?branch_id=` open it on a revenue report's day and branch.
 * 050 (MVP v1.48 §12 rules 25, 37): Payments Read at full scope (the Receptionist's (a) has *My collections* instead); each name
 * in *By receiver* opens that person's collections of the day, where their hand-over slip prints.
 */
export default function CashSummary() {
  const { t, i18n } = useTranslation();
  const { user } = useAuth();
  const { can, roles } = usePermissions();
  // 025 (FR-015): a revenue report's day row opens this page on that day — and on the report's branch when it had one.
  const [params] = useSearchParams();
  const [date, setDate] = useState(() => validDay(params.get('date')) ?? localToday());
  const [branchId, setBranchId] = useState(() => validId(params.get('branch_id')) ?? user?.branch_id ?? '');
  const [branches, setBranches] = useState<branchesApi.Branch[]>([]);
  const [data, setData] = useState<billingApi.CashSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [printing, setPrinting] = useState(false);
  // v1.63.13 (§12 rule 47): the person whose cash is being counted (Cash Counts Record holders only).
  const [counting, setCounting] = useState<{ id: string; name: string } | null>(null);

  useEffect(() => {
    if (can('branches', 'read')) branchesApi.list().then(setBranches).catch(() => undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setData(await billingApi.cashSummary({ date: date || undefined, branch_id: branchId || undefined }));
      setError(null);
    } catch (err) {
      setError(isApiError(err) ? err.message : t('errors.unexpected'));
    } finally {
      setLoading(false);
    }
  }, [date, branchId, t]);

  useEffect(() => {
    void load();
  }, [load]);

  const currency = data?.currency ?? user?.organization?.currency ?? 'SAR';
  const money = (v: string) => formatMoney(v, currency, i18n.language);
  const rtl = i18n.language === 'ar';

  const print = async () => {
    if (!data) return;
    setPrinting(true);
    try {
      // 062 (FR-052): not about a patient - the event first, never blocking the print.
      void recordReportEvent({ kind: 'cash_summary', format: 'pdf' }).catch(() => undefined);
      await printPdf(async () => {
        const [{ buildCashSummaryReportBlob }, organization] = await Promise.all([
          import('../reports/CashSummaryReport'),
          loadOrganizationHeader(user?.organization, t('reports.tax_number')),
        ]);
        return buildCashSummaryReportBlob({ summary: data, organization, rtl, language: i18n.language, t });
      });
    } catch (err) {
      setError(exportErrorMessage(err, t));
    } finally {
      setPrinting(false);
    }
  };

  const rows = data ? [...data.payments, ...data.refunds] : [];

  return (
    <div>
      <PageHeader
        title={t('cashSummary.title')}
        icon={<Coins />}
        subtitle={t('cashSummary.subtitle')}
        actions={
          <Button size="sm" variant="secondary" disabled={!data || printing} onClick={() => void print()}>
            <Printer className="h-4 w-4" aria-hidden="true" />
            {t('cashSummary.print')}
          </Button>
        }
      />
      {error && <Alert variant="error" className="mb-ds-4">{error}</Alert>}

      <FilterBar>
        <FilterBarItem>
          <Input name="cash-date" type="date" dir="ltr" aria-label={t('cashSummary.date')} value={date} onChange={(e) => setDate(e.target.value)} />
        </FilterBarItem>
        {branches.length > 1 && (
          <FilterBarItem>
            <Select
              name="cash-branch"
              aria-label={t('cashSummary.branch')}
              value={branchId}
              onChange={(e) => setBranchId(e.target.value)}
              options={branches.map((b) => ({ value: b.id, label: b.name }))}
            />
          </FilterBarItem>
        )}
      </FilterBar>

      {loading && !data ? (
        <Skeleton />
      ) : (
        data && (
          <>
            <StatsGrid>
              <StatCard label={t('cashSummary.received')} value={money(data.total_received)} />
              <StatCard label={t('cashSummary.refunded')} value={money(data.total_refunded)} />
              <StatCard label={t('cashSummary.net')} value={money(data.net)} />
            </StatsGrid>

            <div className="mb-ds-4 grid grid-cols-1 gap-ds-4 md:grid-cols-2">
              <Card title={t('cashSummary.by_method')}>
                <FiguresTable
                  empty={t('cashSummary.empty')}
                  head={t('cashSummary.method')}
                  rows={data.by_method.map((m) => ({ key: m.method, label: t(`payment.method.${m.method}`), ...m }))}
                  money={money}
                  t={t}
                />
              </Card>
              <Card title={t('cashSummary.by_receiver')}>
                <FiguresTable
                  empty={t('cashSummary.empty')}
                  head={t('cashSummary.receiver')}
                  rows={data.by_receiver.map((r) => ({ key: r.receiver.id, label: personName(r.receiver, i18n.language), to: collectionsPath(r.receiver.id, data), ...r }))}
                  money={money}
                  t={t}
                  action={
                    can('cash_counts', 'record')
                      ? (r) =>
                          // Nobody counts their own cash, the Owner excepted (rule 47): no button on the reader's own row.
                          r.key === user?.id && !roles.includes('owner') ? null : (
                          <Button size="sm" variant="ghost" aria-label={t('cashCounts.count_cash_named', { name: r.label })} onClick={() => setCounting({ id: r.key, name: r.label })}>
                            {t('cashCounts.count_cash')}
                          </Button>
                        )
                      : undefined
                  }
                />
              </Card>
            </div>

            <TableCard>
              <Table>
                <TableHead>
                  <TableRow>
                    <TableHeaderCell>{t('cashSummary.number')}</TableHeaderCell>
                    <TableHeaderCell>{t('cashSummary.invoice')}</TableHeaderCell>
                    <TableHeaderCell>{t('invoice.patient')}</TableHeaderCell>
                    <TableHeaderCell>{t('cashSummary.method')}</TableHeaderCell>
                    <TableHeaderCell>{t('cashSummary.receiver')}</TableHeaderCell>
                    <TableHeaderCell>{t('cashSummary.amount')}</TableHeaderCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {rows.length === 0 ? (
                    <TableEmpty message={t('cashSummary.empty')} colSpan={6} icon={<Inbox />} />
                  ) : (
                    rows.map((r) => (
                      <TableRow openOnClick key={r.id}>
                        <TableCell><span dir="ltr">{r.payment_number}</span></TableCell>
                        <TableCell>
                          <Link data-row-details className="text-primary underline-offset-2 hover:underline" to={invoicePath(r.invoice.id)}><span dir="ltr">{r.invoice.invoice_number ?? '—'}</span></Link>
                        </TableCell>
                        <TableCell>{personName(r.patient, i18n.language)}</TableCell>
                        <TableCell>{t(`payment.method.${r.payment_method}`)}</TableCell>
                        <TableCell>{personName(r.receiver, i18n.language)}</TableCell>
                        <TableCell>{r.kind === 'refund' ? `-${money(r.amount)}` : money(r.amount)}</TableCell>
                      </TableRow>
                    ))
                  )}
                </TableBody>
              </Table>
            </TableCard>
          </>
        )
      )}
      {can('cash_counts', 'record') && (
        <CashCountDialog open={!!counting} cashier={counting} branchId={data?.branch_id ?? branchId} onClose={() => setCounting(null)} />
      )}
    </div>
  );
}

/**
 * 050 (MVP v1.48 §12 rule 37, US5): one receiver's collections of the summary's day and branch — what that person recorded,
 * by the time it was recorded, with their hand-over slip.
 */
const collectionsPath = (receiverId: string, summary: Pick<billingApi.CashSummary, 'date' | 'branch_id'>) =>
  `/billing/collections?${new URLSearchParams({ received_by: receiverId, date: summary.date, branch_id: summary.branch_id }).toString()}`;

interface FiguresRow {
  key: string;
  label: string;
  /** 050: the row's label opens this page (a receiver's collections). */
  to?: string;
  received: string;
  refunded: string;
  net: string;
}

interface FiguresTableProps {
  rows: FiguresRow[];
  head: string;
  empty: string;
  money: (v: string) => string;
  t: (key: string) => string;
  /** v1.63.13: an extra cell at the end of each row (*Count cash*); no column without it. */
  action?: (row: FiguresRow) => ReactNode;
}

const FiguresTable = ({ rows, head, empty, money, t, action }: FiguresTableProps) => (
  <Table>
    <TableHead>
      <TableRow>
        <TableHeaderCell>{head}</TableHeaderCell>
        <TableHeaderCell>{t('cashSummary.received')}</TableHeaderCell>
        <TableHeaderCell>{t('cashSummary.refunded')}</TableHeaderCell>
        <TableHeaderCell>{t('cashSummary.net')}</TableHeaderCell>
        {action && <TableHeaderCell>{t('common.actions')}</TableHeaderCell>}
      </TableRow>
    </TableHead>
    <TableBody>
      {rows.length === 0 ? (
        <TableEmpty message={empty} colSpan={action ? 5 : 4} icon={<Inbox />} />
      ) : (
        rows.map((r) => (
          <TableRow openOnClick key={r.key}>
            <TableCell>
              {r.to ? (
                <Link data-row-details className="text-primary underline-offset-2 hover:underline" to={r.to}>
                  {r.label}
                </Link>
              ) : (
                r.label
              )}
            </TableCell>
            <TableCell>{money(r.received)}</TableCell>
            <TableCell>{money(r.refunded)}</TableCell>
            <TableCell>{money(r.net)}</TableCell>
            {action && <TableCell>{action(r)}</TableCell>}
          </TableRow>
        ))
      )}
    </TableBody>
  </Table>
);
