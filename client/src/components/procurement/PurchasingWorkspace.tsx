import { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Alert, Badge, Button, Card, EmptyState, Input, PageHeader, Select, Skeleton,
  Table, TableBody, TableCell, TableHead, TableHeaderCell, TableRow,
} from '../ui';
import * as procurement from '../../api/procurement';
import * as accounting from '../../api/accounting';
import { usePermissions } from '../../hooks/usePermissions';
import { useCurrency } from '../../hooks/useCurrency';
import { formatPlainAmount } from '../../utils/money';
import { fromMinor, toMinor } from '../../utils/currencyUnits';
import { QUANTITY_DIGITS, formatQuantity, toMilli } from '../../utils/quantityUnits';
import { parseDecimal } from '../../utils/numberInput';
import { NotInPlanNotice } from '../plan/NotInPlanNotice';

/**
 * 079 WP-18: purchasing, from a request to a committed order.
 *
 * Why the screen exists at all: the lifecycle merged in #737 with routes and no reader, so a clinic could create a purchase
 * order and never see it again. This is the screen that reads it - the request with its lines, the quotes ranked on what they
 * land at, the order with every revision and every decision, and the two actions that move it (approve the current revision,
 * then commit it).
 *
 * What it deliberately does not do: nothing here receives stock or posts money. Receiving is T110 (it waits on the register's
 * storage controls) and the bill is accounting's; an order committed here is a commitment to a supplier and nothing else, which
 * is exactly what the API says it records.
 *
 * The grants are the API's own: `procurement:read` opens the screen and `procurement:prepare` shows the buttons. A button
 * hidden here is a courtesy - the server refuses the write either way.
 */
const STATUS_VARIANT: Record<string, 'neutral' | 'info' | 'success' | 'warning' | 'danger'> = {
  draft: 'neutral', submitted: 'info', converted: 'success', cancelled: 'danger',
  approved: 'info', committed: 'success',
};

type DraftLine = { description: string; quantity: string; unit: string };
const emptyLine = (): DraftLine => ({ description: '', quantity: '', unit: '' });

const today = () => new Date().toISOString().slice(0, 10);

export default function PurchasingWorkspace() {
  const { t, i18n } = useTranslation();
  const { can } = usePermissions();
  const clinic = useCurrency();
  const canPrepare = can('procurement', 'prepare');

  const [requests, setRequests] = useState<procurement.RequestRow[]>([]);
  const [statusFilter, setStatusFilter] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<procurement.RequestDetail | null>(null);
  const [comparison, setComparison] = useState<procurement.RankedQuote[]>([]);
  const [order, setOrder] = useState<procurement.OrderDetail | null>(null);
  const [suppliers, setSuppliers] = useState<accounting.AccountingSupplier[]>([]);
  const [bookId, setBookId] = useState<string | null>(null);

  const [draftLines, setDraftLines] = useState<DraftLine[]>([emptyLine()]);
  const [neededBy, setNeededBy] = useState('');
  const [note, setNote] = useState('');
  const [supplierRef, setSupplierRef] = useState('');
  const [prices, setPrices] = useState<Record<string, string>>({});
  const [freight, setFreight] = useState('0');
  const [discount, setDiscount] = useState('0');

  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const language = i18n.language;
  const digits = clinic.digits;

  /**
   * 079/#927: the screen takes what a person writes and converts once, here and in the two call sites below. Before this,
   * a request line typed as 5 went in as 5000 (right, by luck of a multiplication) while a price typed as 85.50 was
   * rounded to a whole minor unit and the operator was never told. `parseDecimal` refuses what the field cannot hold.
   */
  const money = useCallback(
    (minor: string) => formatPlainAmount(fromMinor(Number(minor), digits), clinic.currency, language),
    [digits, clinic.currency, language],
  );
  const quantity = useCallback((milli: string) => formatQuantity(milli, language), [language]);
  const quantityError = t('procurement.quantity_invalid', { digits: QUANTITY_DIGITS });
  const moneyError = t('procurement.money_invalid', { digits });

  /** One error surface for every call: the API's own sentence when it has one, a generic line when it does not. */
  const run = useCallback(async (work: () => Promise<void>) => {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await work();
    } catch (e) {
      setError(e instanceof Error && e.message ? e.message : t('procurement.load_error'));
    } finally {
      setBusy(false);
    }
  }, [t]);

  const loadRequests = useCallback(async () => {
    setRequests(await procurement.listRequests(statusFilter || undefined));
  }, [statusFilter]);

  const loadRequest = useCallback(async (id: string) => {
    const [nextDetail, nextComparison, orders] = await Promise.all([
      procurement.getRequest(id), procurement.compareQuotes(id), procurement.listOrders(),
    ]);
    setDetail(nextDetail);
    setComparison(nextComparison);
    const own = orders.find((row) => row.request_id === id);
    setOrder(own ? await procurement.getOrder(own.id) : null);
    setPrices(Object.fromEntries(nextDetail.lines.map((line) => [line.id, ''])));
  }, []);

  useEffect(() => {
    void run(async () => { await loadRequests(); setLoading(false); });
  }, [run, loadRequests]);

  useEffect(() => {
    if (!canPrepare) return;
    // The supplier a quote names lives in the clinic's book, so the form needs the book's id as well as its suppliers.
    void run(async () => {
      const [book, list] = await Promise.all([accounting.getBook(), accounting.listAccountingSuppliers()]);
      setBookId(book?.id ?? null);
      setSuppliers(list);
    });
  }, [canPrepare, run]);

  const open = (id: string) => { setSelectedId(id); void run(async () => { await loadRequest(id); }); };

  const refresh = async () => {
    await loadRequests();
    if (selectedId) await loadRequest(selectedId);
  };

  const saveRequest = () => void run(async () => {
    const lines: Array<{ description: string; unit: string; quantity_milli: string }> = [];
    for (const line of draftLines) {
      if (!line.description.trim() || !line.unit.trim() || !line.quantity.trim()) continue;
      const parsed = parseDecimal(line.quantity, QUANTITY_DIGITS);
      if (!parsed.ok) { setError(quantityError); return; }
      const milli = toMilli(parsed.value);
      if (milli <= 0) continue;
      lines.push({ description: line.description.trim(), unit: line.unit.trim(), quantity_milli: String(milli) });
    }
    if (!lines.length) { setError(t('procurement.request_needs_lines')); return; }
    const created = await procurement.createRequest({ currency: clinic.currency, needed_by: neededBy || null, note: note || null, lines });
    setDraftLines([emptyLine()]); setNeededBy(''); setNote('');
    setNotice(t('procurement.request_saved'));
    await refresh();
    open(created.id);
  });

  const submit = (id: string) => void run(async () => { await procurement.submitRequest(id); await refresh(); });

  const cancel = (id: string) => void run(async () => {
    await procurement.cancelRequest(id);
    setNotice(t('procurement.request_cancelled_notice'));
    await refresh();
  });

  const saveQuote = () => void run(async () => {
    if (!detail || !bookId || !supplierRef) { setError(t('procurement.quote_needs_supplier')); return; }
    const supplier = suppliers.find((row) => row.id === supplierRef);
    const lines: Array<{ request_line_id: string; quantity_milli: string; unit_price_minor: string }> = [];
    for (const line of detail.lines) {
      const typed = prices[line.id] ?? '';
      if (typed.trim() === '') continue;
      const parsed = parseDecimal(typed, digits);
      if (!parsed.ok) { setError(moneyError); return; }
      lines.push({ request_line_id: line.id, quantity_milli: line.quantity_milli, unit_price_minor: String(toMinor(parsed.value, digits)) });
    }
    if (!lines.length) { setError(t('procurement.quote_needs_prices')); return; }
    const freightParsed = parseDecimal(freight || '0', digits);
    const discountParsed = parseDecimal(discount || '0', digits);
    if (!freightParsed.ok || !discountParsed.ok) { setError(moneyError); return; }
    await procurement.recordQuote(detail.id, {
      book_id: bookId, supplier_ref: supplierRef, supplier_name: supplier?.name ?? '', currency: detail.currency,
      received_on: today(), freight_minor: String(toMinor(freightParsed.value, digits)),
      discount_minor: String(toMinor(discountParsed.value, digits)), lines,
    });
    setNotice(t('procurement.quote_saved'));
    setPrices({}); setSupplierRef(''); setFreight('0'); setDiscount('0');
    await refresh();
  });

  const award = (quoteId: string) => void run(async () => {
    await procurement.createOrder(detail!.id, quoteId);
    setNotice(t('procurement.order_created_notice'));
    await refresh();
  });

  const decide = (decision: 'approved' | 'rejected') => void run(async () => {
    if (!order) return;
    await procurement.approveRevision(order.id, order.current_revision_no, decision);
    await refresh();
  });

  const commit = () => void run(async () => {
    if (!order) return;
    await procurement.commitOrder(order.id);
    setNotice(t('procurement.order_committed_notice'));
    await refresh();
  });

  const statusOptions = useMemo(
    () => [{ value: '', label: t('procurement.all_statuses') },
      ...(['draft', 'submitted', 'converted', 'cancelled'] as const).map((value) => ({ value, label: t(`procurement.status_${value}`) }))],
    [t],
  );
  const supplierOptions = useMemo(
    () => suppliers.map((row) => ({ value: row.id, label: `${row.code} - ${row.name}` })),
    [suppliers],
  );
  const currentRevision = order?.revisions.find((revision) => revision.revision_no === order.current_revision_no) ?? null;

  return (
    <div className="space-y-4">
      <PageHeader title={t('procurement.title')} subtitle={t('procurement.description')} />
      <NotInPlanNotice module="core.procurement" />
      {error ? <Alert variant="error">{error}</Alert> : null}
      {notice ? <Alert variant="success">{notice}</Alert> : null}
      {loading ? <Skeleton /> : (
        <>
          <Card className="space-y-3 p-4">
            <div className="flex flex-wrap items-end justify-between gap-3">
              <h2 className="font-semibold">{t('procurement.requests')}</h2>
              <div className="w-48">
                <Select aria-label={t('procurement.status')} options={statusOptions} value={statusFilter}
                  onChange={(event) => setStatusFilter(event.target.value)} />
              </div>
            </div>
            {requests.length === 0 ? (
              <EmptyState title={t('procurement.no_requests')} description={t('procurement.no_requests_hint')} />
            ) : (
              <Table>
                <TableHead><TableRow>
                  <TableHeaderCell>{t('procurement.reference')}</TableHeaderCell>
                  <TableHeaderCell>{t('procurement.needed_by')}</TableHeaderCell>
                  <TableHeaderCell>{t('procurement.status')}</TableHeaderCell>
                  <TableHeaderCell>{t('procurement.actions')}</TableHeaderCell>
                </TableRow></TableHead>
                <TableBody>
                  {requests.map((row) => (
                    <TableRow key={row.id}>
                      <TableCell>{row.reference}</TableCell>
                      <TableCell>{row.needed_by ?? ''}</TableCell>
                      <TableCell><Badge variant={STATUS_VARIANT[row.status] ?? 'neutral'}>{t(`procurement.status_${row.status}`)}</Badge></TableCell>
                      <TableCell>
                        <div className="flex gap-2">
                          <Button size="sm" variant="secondary" onClick={() => open(row.id)}>{t('procurement.open')}</Button>
                          {canPrepare && (row.status === 'draft' || row.status === 'submitted') ? (
                            <Button size="sm" variant="ghost" disabled={busy} onClick={() => cancel(row.id)}>{t('procurement.cancel_request')}</Button>
                          ) : null}
                        </div>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </Card>

          {canPrepare ? (
            <Card className="space-y-3 p-4">
              <h2 className="font-semibold">{t('procurement.new_request')}</h2>
              {draftLines.map((line, index) => (
                <div key={index} className="grid gap-2 sm:grid-cols-[2fr_1fr_1fr]">
                  <Input aria-label={t('procurement.line_description')} placeholder={t('procurement.line_description')} value={line.description}
                    onChange={(event) => setDraftLines((rows) => rows.map((row, at) => at === index ? { ...row, description: event.target.value } : row))} />
                  <Input aria-label={t('procurement.quantity')} placeholder={t('procurement.quantity')} inputMode="decimal" value={line.quantity}
                    onChange={(event) => setDraftLines((rows) => rows.map((row, at) => at === index ? { ...row, quantity: event.target.value } : row))} />
                  <Input aria-label={t('procurement.unit')} placeholder={t('procurement.unit')} value={line.unit}
                    onChange={(event) => setDraftLines((rows) => rows.map((row, at) => at === index ? { ...row, unit: event.target.value } : row))} />
                </div>
              ))}
              <div className="grid gap-2 sm:grid-cols-3">
                <Input type="date" label={t('procurement.needed_by')} value={neededBy} onChange={(event) => setNeededBy(event.target.value)} />
                <Input label={t('procurement.note')} value={note} onChange={(event) => setNote(event.target.value)} />
                <div className="flex items-end">
                  <Button variant="secondary" onClick={() => setDraftLines((rows) => [...rows, emptyLine()])}>{t('procurement.add_line')}</Button>
                </div>
              </div>
              <Button disabled={busy} onClick={saveRequest}>{t('procurement.save_request')}</Button>
            </Card>
          ) : null}

          {detail ? (
            <Card className="space-y-3 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="font-semibold">{detail.reference}</h2>
                <Badge variant={STATUS_VARIANT[detail.status] ?? 'neutral'}>{t(`procurement.status_${detail.status}`)}</Badge>
              </div>
              <Table>
                <TableHead><TableRow>
                  <TableHeaderCell>{t('procurement.line_description')}</TableHeaderCell>
                  <TableHeaderCell>{t('procurement.quantity')}</TableHeaderCell>
                  <TableHeaderCell>{t('procurement.unit')}</TableHeaderCell>
                </TableRow></TableHead>
                <TableBody>
                  {detail.lines.map((line) => (
                    <TableRow key={line.id}>
                      <TableCell>{line.description}</TableCell>
                      <TableCell>{quantity(line.quantity_milli)}</TableCell>
                      <TableCell>{line.unit}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>

              {canPrepare && detail.status === 'draft' ? (
                <Button disabled={busy} onClick={() => submit(detail.id)}>{t('procurement.send_request')}</Button>
              ) : null}

              <h3 className="font-semibold">{t('procurement.quotes')}</h3>
              {comparison.length === 0 ? <p className="text-text-secondary">{t('procurement.no_quotes')}</p> : (
                <Table>
                  <TableHead><TableRow>
                    <TableHeaderCell>{t('procurement.rank')}</TableHeaderCell>
                    <TableHeaderCell>{t('procurement.supplier')}</TableHeaderCell>
                    <TableHeaderCell>{t('procurement.total')}</TableHeaderCell>
                    <TableHeaderCell>{t('procurement.actions')}</TableHeaderCell>
                  </TableRow></TableHead>
                  <TableBody>
                    {comparison.map((quote) => (
                      <TableRow key={quote.id}>
                        <TableCell>{quote.rank}</TableCell>
                        <TableCell>{quote.supplier_name}</TableCell>
                        <TableCell>{money(quote.total_minor)} {quote.currency}</TableCell>
                        <TableCell>
                          {canPrepare && detail.status === 'submitted' && !detail.awarded_quote_id ? (
                            <Button size="sm" disabled={busy} onClick={() => award(quote.id)}>{t('procurement.award')}</Button>
                          ) : null}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}

              {canPrepare && (detail.status === 'submitted') && bookId ? (
                <div className="space-y-3 rounded-md border border-border p-3">
                  <h3 className="font-semibold">{t('procurement.record_quote')}</h3>
                  <Select label={t('procurement.supplier')} placeholder={t('procurement.choose_supplier')} options={supplierOptions}
                    value={supplierRef} onChange={(event) => setSupplierRef(event.target.value)} />
                  {detail.lines.map((line) => (
                    <Input key={line.id} label={`${line.description} - ${t('procurement.unit_price')} (${line.unit})`} inputMode="decimal"
                      value={prices[line.id] ?? ''}
                      onChange={(event) => setPrices((rows) => ({ ...rows, [line.id]: event.target.value }))} />
                  ))}
                  <div className="grid gap-2 sm:grid-cols-2">
                    <Input label={t('procurement.freight')} inputMode="decimal" value={freight} onChange={(event) => setFreight(event.target.value)} />
                    <Input label={t('procurement.discount')} inputMode="decimal" value={discount} onChange={(event) => setDiscount(event.target.value)} />
                  </div>
                  <Button disabled={busy} onClick={saveQuote}>{t('procurement.save_quote')}</Button>
                </div>
              ) : null}

              {order ? (
                <div className="space-y-3 rounded-md border border-border p-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="font-semibold">{t('procurement.order')}</h3>
                    <Badge variant={STATUS_VARIANT[order.status] ?? 'neutral'}>{t(`procurement.status_${order.status}`)}</Badge>
                  </div>
                  <p className="text-text-secondary">
                    {t('procurement.order_summary', {
                      supplier: order.supplier_name, revision: order.current_revision_no,
                      total: `${money(currentRevision?.total_minor ?? '0')} ${order.currency}`,
                    })}
                  </p>
                  {currentRevision ? (
                    <Table>
                      <TableHead><TableRow>
                        <TableHeaderCell>{t('procurement.line_description')}</TableHeaderCell>
                        <TableHeaderCell>{t('procurement.quantity')}</TableHeaderCell>
                        <TableHeaderCell>{t('procurement.unit_price')}</TableHeaderCell>
                        <TableHeaderCell>{t('procurement.line_total')}</TableHeaderCell>
                      </TableRow></TableHead>
                      <TableBody>
                        {currentRevision.lines.map((line) => (
                          <TableRow key={line.id}>
                            <TableCell>{line.description}</TableCell>
                            <TableCell>{quantity(line.quantity_milli)} {line.unit}</TableCell>
                            <TableCell>{money(line.unit_price_minor)}</TableCell>
                            <TableCell>{money(line.line_total_minor)}</TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  ) : null}
                  {order.approvals.length > 0 ? (
                    <p className="text-text-secondary">
                      {order.approvals.map((approval) => `${t(`procurement.decision_${approval.decision}`)} ${t('procurement.revision')} ${approval.revision_no}`).join(' · ')}
                    </p>
                  ) : null}
                  {canPrepare && order.status === 'draft' ? (
                    <div className="flex gap-2">
                      <Button disabled={busy} onClick={() => decide('approved')}>{t('procurement.approve')}</Button>
                      <Button variant="secondary" disabled={busy} onClick={() => decide('rejected')}>{t('procurement.reject')}</Button>
                    </div>
                  ) : null}
                  {canPrepare && order.status === 'approved' && order.approved_revision_no === order.current_revision_no ? (
                    <Button disabled={busy} onClick={commit}>{t('procurement.commit')}</Button>
                  ) : null}
                </div>
              ) : null}
            </Card>
          ) : null}
        </>
      )}
    </div>
  );
}
