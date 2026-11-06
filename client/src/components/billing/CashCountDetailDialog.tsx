import { useEffect, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Printer } from 'lucide-react';
import { cashCountsApi, RESOLUTIONS, resultOf, type CashCount, type CashResolution } from '../../api/cash-counts';
import { useAuth } from '../../context/AuthContext';
import { useFieldErrors } from '../../hooks/useFieldErrors';
import { usePermissions } from '../../hooks/usePermissions';
import { formatDay, localToday } from '../../utils/date';
import { formatMoney } from '../../utils/money';
import { useFormatTime } from '../../utils/time';
import { clockTime } from '../reports/format';
import { Alert, Badge, Button, DetailRow, Modal, SegmentedControl, Textarea } from '../ui';
import { differenceText, RESULT_VARIANT, STATE_VARIANT } from './cashCountText';
import { printCashCountSlip } from './cashCountSlipPdf';
import { personName } from './status';

export interface CashCountDetailDialogProps {
  /** The count being read; null = closed. */
  count: CashCount | null;
  currency: string;
  /** False when a later live count of the same cashier and branch is known (only the latest can be voided; the server decides). */
  maybeLatest: boolean;
  onClose: () => void;
  /** A review or a void changed the count: the page reloads its list and keeps the dialog on the new answer. */
  onChanged: (count: CashCount) => void;
}

type Mode = 'view' | 'review' | 'void';

const NOTE_MIN = 3;
const NOTE_MAX = 300;

/**
 * v1.63.13 (MVP §12 rule 47): one cash count with every figure, who counted it, its review and void, and *Print hand-over slip*. *Review* (Cash Counts
 * Review) closes an open difference with a decision and a mandatory note - never the cashier's or the counter's own, the Owner excepted; *Void* (Owner
 * only) cancels the latest live count with a mandatory reason. A refusal from the server (409 / 403) is shown as it is.
 */
export function CashCountDetailDialog({ count, currency, maybeLatest, onClose, onChanged }: CashCountDetailDialogProps) {
  const { t, i18n } = useTranslation();
  const { user } = useAuth();
  const { can } = usePermissions();
  const formatTime = useFormatTime();
  const [mode, setMode] = useState<Mode>('view');
  const [resolution, setResolution] = useState<CashResolution | null>('explained');
  const [note, setNote] = useState('');
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);
  const [printError, setPrintError] = useState(false);
  const { fieldErrors, banner, setFromError, clearField, reset } = useFieldErrors();

  useEffect(() => {
    setMode('view');
    setResolution('explained');
    setNote('');
    setReason('');
    setPrintError(false);
    reset();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [count?.id]);

  const language = i18n.language;
  const money = (v: string | null) => (v === null ? '—' : formatMoney(v, currency, language));
  const at = (iso: string) => `${formatDay(localToday(new Date(iso)), language)} ${formatTime(clockTime(iso))}`;
  const person = (p: { name: string; name_ar: string | null } | null) => (p ? personName(p, language) : '—');

  const isOwner = !!user?.roles?.includes('owner');
  const conflict = !!count && !!user && !isOwner && (user.id === count.cashier.id || user.id === count.counted_by.id);
  const open = count?.state === 'open';
  const canReview = !!count && open && can('cash_counts', 'review');
  const canVoid = !!count && count.state !== 'voided' && can('cash_counts', 'void') && maybeLatest;

  const leave = () => {
    setMode('view');
    reset();
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (saving || !count) return;
    reset();
    setSaving(true);
    try {
      const updated = mode === 'review' ? await cashCountsApi.review(count.id, { resolution: resolution ?? 'explained', note: note.trim() }) : await cashCountsApi.void(count.id, reason.trim());
      onChanged(updated);
      setMode('view');
      setNote('');
      setReason('');
    } catch (err) {
      setFromError(err);
    } finally {
      setSaving(false);
    }
  };

  const printSlip = async () => {
    if (!count) return;
    setPrintError(false);
    try {
      await printCashCountSlip({ count, currency, organization: user?.organization, rtl: language === 'ar', language, formatTime, t });
    } catch {
      setPrintError(true);
    }
  };

  const text = mode === 'review' ? note.trim() : reason.trim();
  const textOk = text.length >= NOTE_MIN && text.length <= NOTE_MAX;

  return (
    <Modal
      open={!!count}
      onClose={onClose}
      title={t('cashCounts.detail.title')}
      footer={
        mode === 'view' ? (
          <>
            {canVoid && (
              <Button variant="danger" onClick={() => setMode('void')}>{t('cashCounts.void.action')}</Button>
            )}
            {canReview && !conflict && (
              <Button variant="secondary" onClick={() => setMode('review')}>{t('cashCounts.review.action')}</Button>
            )}
            <Button variant="secondary" onClick={() => void printSlip()}>
              <Printer className="h-4 w-4" aria-hidden="true" />
              {t('cashCounts.print_slip')}
            </Button>
            <Button onClick={onClose}>{t('common.close')}</Button>
          </>
        ) : (
          <>
            <Button variant="secondary" onClick={leave}>{t('common.cancel')}</Button>
            <Button type="submit" form="cash-count-decision-form" variant={mode === 'void' ? 'danger' : 'primary'} isLoading={saving} disabled={!textOk}>
              {mode === 'review' ? t('cashCounts.review.save') : t('cashCounts.void.save')}
            </Button>
          </>
        )
      }
    >
      {count && mode === 'view' && (
        <div className="flex flex-col gap-ds-4">
          {printError && <Alert variant="error">{t('reports.menu.error')}</Alert>}
          {canReview && conflict && <Alert variant="info">{t('cashCounts.review.conflict')}</Alert>}
          <div className="flex flex-wrap items-center gap-ds-2">
            <Badge size="lg" variant={RESULT_VARIANT[resultOf(count)]}>{differenceText(count, currency, language, t)}</Badge>
            <Badge size="lg" variant={STATE_VARIANT[count.state]}>{t(`cashCounts.state.${count.state}`)}</Badge>
          </div>
          <dl className="grid grid-cols-1 gap-ds-3 sm:grid-cols-2">
            <DetailRow label={t('cashCounts.cashier')} value={person(count.cashier)} />
            <DetailRow label={t('cashCounts.branch')} value={(language === 'ar' && count.branch.name_ar ? count.branch.name_ar : count.branch.name) ?? '—'} />
            <DetailRow label={t('cashCounts.counted_at')} value={at(count.counted_at)} />
            <DetailRow label={t('cashCounts.counted_by')} value={person(count.counted_by)} />
            <DetailRow label={t('cashCounts.period_from')} value={count.period_from ? at(count.period_from) : t('cashCounts.result.baseline')} />
            {!count.is_baseline && <DetailRow label={t('cashCounts.opening')} value={money(count.opening_amount)} />}
            {!count.is_baseline && <DetailRow label={t('cashCounts.cash_received')} value={money(count.cash_received)} />}
            {!count.is_baseline && <DetailRow label={t('cashCounts.cash_refunded')} value={money(count.cash_refunded)} />}
            {!count.is_baseline && <DetailRow label={t('cashCounts.expected')} value={money(count.expected_amount)} />}
            <DetailRow label={t('cashCounts.counted')} value={money(count.counted_amount)} />
            {!count.is_baseline && <DetailRow label={t('cashCounts.difference')} value={differenceText(count, currency, language, t)} />}
            <DetailRow label={t('cashCounts.handed_over')} value={money(count.handed_over_amount)} />
            <DetailRow label={t('cashCounts.float_left')} value={money(count.float_amount)} />
            {count.note && <DetailRow full label={t('cashCounts.note')} value={count.note} />}
          </dl>
          {count.resolution && (
            <dl className="grid grid-cols-1 gap-ds-3 border-t border-border pt-ds-3 sm:grid-cols-2">
              <DetailRow label={t('cashCounts.review.resolution')} value={t(`cashCounts.resolution.${count.resolution.resolution}`)} />
              <DetailRow label={t('cashCounts.review.reviewed_by')} value={`${person(count.resolution.resolved_by)} — ${at(count.resolution.resolved_at)}`} />
              <DetailRow full label={t('cashCounts.review.note')} value={count.resolution.note} />
            </dl>
          )}
          {count.voided && (
            <dl className="grid grid-cols-1 gap-ds-3 border-t border-border pt-ds-3 sm:grid-cols-2">
              <DetailRow label={t('cashCounts.void.voided_by')} value={`${person(count.voided.voided_by)} — ${at(count.voided.voided_at)}`} />
              <DetailRow full label={t('cashCounts.void.reason')} value={count.voided.reason} />
            </dl>
          )}
        </div>
      )}
      {count && mode !== 'view' && (
        <form id="cash-count-decision-form" onSubmit={submit} noValidate className="flex flex-col gap-ds-4">
          {banner && <Alert variant="error">{banner}</Alert>}
          <p className="text-sm text-text-secondary">
            {mode === 'review' ? t('cashCounts.review.hint') : t('cashCounts.void.hint')}
          </p>
          {mode === 'review' ? (
            <>
              <SegmentedControl
                name="resolution"
                label={t('cashCounts.review.resolution')}
                required
                options={RESOLUTIONS.map((r) => ({ value: r, label: t(`cashCounts.resolution.${r}`) }))}
                value={resolution}
                onChange={(v) => setResolution(v ?? 'explained')}
              />
              <Textarea
                name="note"
                label={t('cashCounts.review.note')}
                hint={t('cashCounts.review.note_hint')}
                required
                rows={3}
                maxLength={NOTE_MAX}
                value={note}
                error={fieldErrors.note}
                onChange={(e) => {
                  setNote(e.target.value);
                  clearField('note');
                }}
              />
            </>
          ) : (
            <Textarea
              name="reason"
              label={t('cashCounts.void.reason')}
              hint={t('cashCounts.review.note_hint')}
              required
              rows={3}
              maxLength={NOTE_MAX}
              value={reason}
              error={fieldErrors.reason}
              onChange={(e) => {
                setReason(e.target.value);
                clearField('reason');
              }}
            />
          )}
        </form>
      )}
    </Modal>
  );
}

export default CashCountDetailDialog;
