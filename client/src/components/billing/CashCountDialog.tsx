import { useEffect, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Printer } from 'lucide-react';
import { cashCountsApi, resultOf, type CashCount, type CashPosition } from '../../api/cash-counts';
import { isApiError } from '../../api/client';
import { useAuth } from '../../context/AuthContext';
import { useCurrency } from '../../hooks/useCurrency';
import { useFieldErrors } from '../../hooks/useFieldErrors';
import { fromMinor, hasAtMostDigits, plainAmount, toMinor } from '../../utils/currencyUnits';
import { formatMoney } from '../../utils/money';
import { useFormatTime } from '../../utils/time';
import { Alert, Badge, Button, DetailRow, Input, Modal, Skeleton, Textarea } from '../ui';
import { differenceText, RESULT_VARIANT } from './cashCountText';
import { printCashCountSlip } from './cashCountSlipPdf';

export interface CashCountDialogProps {
  open: boolean;
  /** Whose cash is counted (the name as the reader reads it) and where. */
  cashier: { id: string; name: string } | null;
  branchId: string;
  onClose: () => void;
  /** Called once the count is saved (the dialog then shows the result and stays open for *Print hand-over slip*). */
  onSaved?: (count: CashCount) => void;
}

/** The server's limit for a count's note (and for a review note / void reason, minimum 3). */
const NOTE_MAX = 300;

/**
 * v1.63.13 (MVP §12 rule 47, *Where*): *Count cash* - one click from the cash summary's *By receiver* row. It reads the cashier's position (opening +
 * cash received - cash refunded = expected; a first count is a *baseline* with nothing to compare), takes the counted cash and the amount handed over
 * (0 <= handed over <= counted), shows the difference and the float live, and after saving shows the result with *Print hand-over slip*.
 */
export function CashCountDialog({ open, cashier, branchId, onClose, onSaved }: CashCountDialogProps) {
  const { t, i18n } = useTranslation();
  const { user } = useAuth();
  const units = useCurrency();
  const formatTime = useFormatTime();
  const [position, setPosition] = useState<CashPosition | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [counted, setCounted] = useState('');
  const [handedOver, setHandedOver] = useState('');
  const [note, setNote] = useState('');
  const [localErrors, setLocalErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState<CashCount | null>(null);
  const [printError, setPrintError] = useState(false);
  const { fieldErrors, banner, setFromError, clearField, reset } = useFieldErrors();

  useEffect(() => {
    if (!open || !cashier) return;
    let live = true;
    reset();
    setPosition(null);
    setLoadError(null);
    setSaved(null);
    setPrintError(false);
    setLocalErrors({});
    setCounted('');
    setHandedOver(units.zero);
    setNote('');
    cashCountsApi
      .position({ cashier_id: cashier.id, branch_id: branchId })
      .then((p) => {
        if (live) setPosition(p);
      })
      .catch((err) => {
        if (live) setLoadError(isApiError(err) ? err.message : t('errors.unexpected'));
      });
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, cashier?.id, branchId]);

  const currency = position?.currency ?? units.currency;
  const money = (v: string | null) => (v === null ? '—' : formatMoney(v, currency, i18n.language));
  const errors = { ...localErrors, ...fieldErrors };

  const countedOk = counted.trim() !== '' && hasAtMostDigits(counted, units.digits);
  const handedOk = handedOver.trim() !== '' && hasAtMostDigits(handedOver, units.digits);
  const exceeds = countedOk && handedOk && toMinor(handedOver, units.digits) > toMinor(counted, units.digits);
  const float = countedOk && handedOk && !exceeds ? fromMinor(toMinor(counted, units.digits) - toMinor(handedOver, units.digits), units.digits) : null;
  const difference =
    position && !position.baseline && position.expected_amount !== null && countedOk
      ? fromMinor(toMinor(counted, units.digits) - toMinor(position.expected_amount, units.digits), units.digits)
      : null;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (saving || !cashier || !position) return;
    reset();
    const problems: Record<string, string> = {};
    if (!countedOk) problems.counted_amount = t('cashCounts.errors.counted_invalid');
    if (!handedOk) problems.handed_over_amount = t('cashCounts.errors.handed_over_invalid');
    else if (exceeds) problems.handed_over_amount = t('cashCounts.errors.handed_over_exceeds');
    setLocalErrors(problems);
    if (Object.keys(problems).length > 0) return;
    setSaving(true);
    try {
      const count = await cashCountsApi.count({
        cashier_id: cashier.id,
        branch_id: branchId,
        counted_amount: plainAmount(counted),
        handed_over_amount: plainAmount(handedOver),
        ...(note.trim() ? { note: note.trim() } : {}),
      });
      setSaved(count);
      onSaved?.(count);
    } catch (err) {
      setFromError(err);
    } finally {
      setSaving(false);
    }
  };

  const printSlip = async () => {
    if (!saved) return;
    setPrintError(false);
    try {
      await printCashCountSlip({
        count: saved,
        currency,
        employeeNumber: position?.cashier.employee_number ?? null,
        organization: user?.organization,
        rtl: i18n.language === 'ar',
        language: i18n.language,
        formatTime,
        t,
      });
    } catch {
      setPrintError(true);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={t('cashCounts.dialog.title', { name: cashier?.name ?? '' })}
      footer={
        saved ? (
          <>
            <Button variant="secondary" onClick={() => void printSlip()}>
              <Printer className="h-4 w-4" aria-hidden="true" />
              {t('cashCounts.print_slip')}
            </Button>
            <Button onClick={onClose}>{t('common.close')}</Button>
          </>
        ) : (
          <>
            <Button variant="secondary" onClick={onClose}>{t('common.cancel')}</Button>
            <Button type="submit" form="cash-count-form" isLoading={saving} disabled={!position}>{t('cashCounts.save')}</Button>
          </>
        )
      }
    >
      {loadError && <Alert variant="error">{loadError}</Alert>}
      {!position && !loadError && <Skeleton />}
      {position && saved && (
        <div className="flex flex-col gap-ds-4">
          <Alert variant="success">{t('cashCounts.saved')}</Alert>
          {printError && <Alert variant="error">{t('reports.menu.error')}</Alert>}
          <p>
            <Badge size="lg" variant={RESULT_VARIANT[resultOf(saved)]}>{differenceText(saved, currency, i18n.language, t)}</Badge>
          </p>
          <dl className="grid grid-cols-1 gap-ds-3 sm:grid-cols-2">
            {!saved.is_baseline && <DetailRow label={t('cashCounts.expected')} value={money(saved.expected_amount)} />}
            <DetailRow label={t('cashCounts.counted')} value={money(saved.counted_amount)} />
            <DetailRow label={t('cashCounts.handed_over')} value={money(saved.handed_over_amount)} />
            <DetailRow label={t('cashCounts.float_left')} value={money(saved.float_amount)} />
          </dl>
        </div>
      )}
      {position && !saved && (
        <form id="cash-count-form" onSubmit={submit} noValidate className="flex flex-col gap-ds-4">
          {banner && <Alert variant="error">{banner}</Alert>}
          {position.baseline ? (
            <Alert variant="info">{t('cashCounts.baseline_note')}</Alert>
          ) : (
            <dl className="grid grid-cols-1 gap-ds-3 sm:grid-cols-2">
              <DetailRow label={t('cashCounts.opening')} value={money(position.opening_amount)} />
              <DetailRow label={t('cashCounts.cash_received')} value={money(position.cash_received)} />
              <DetailRow label={t('cashCounts.cash_refunded')} value={money(position.cash_refunded)} />
              <DetailRow label={t('cashCounts.expected')} value={<strong>{money(position.expected_amount)}</strong>} />
            </dl>
          )}
          {position.non_cash.length > 0 && (
            <div>
              <p className="text-sm font-semibold text-text-secondary">{t('cashCounts.other_methods')}</p>
              <ul className="mt-ds-1 text-sm text-text-secondary">
                {position.non_cash.map((m) => (
                  <li key={m.method}>{`${t(`payment.method.${m.method}`)}: ${money(m.net)}`}</li>
                ))}
              </ul>
            </div>
          )}
          <Input
            name="counted_amount"
            label={t('cashCounts.counted')}
            type="number"
            min="0"
            step={units.step}
            inputMode="decimal"
            dir="ltr"
            required
            value={counted}
            error={errors.counted_amount}
            onChange={(e) => {
              setCounted(e.target.value);
              clearField('counted_amount');
              setLocalErrors((prev) => ({ ...prev, counted_amount: '', handed_over_amount: '' }));
            }}
          />
          <Input
            name="handed_over_amount"
            label={t('cashCounts.handed_over')}
            hint={t('cashCounts.handed_over_hint')}
            type="number"
            min="0"
            step={units.step}
            inputMode="decimal"
            dir="ltr"
            required
            value={handedOver}
            error={exceeds ? t('cashCounts.errors.handed_over_exceeds') : errors.handed_over_amount}
            onChange={(e) => {
              setHandedOver(e.target.value);
              clearField('handed_over_amount');
              setLocalErrors((prev) => ({ ...prev, handed_over_amount: '' }));
            }}
          />
          <div className="flex flex-wrap gap-x-ds-6 gap-y-ds-2 text-md" aria-live="polite">
            {difference !== null && (
              <span>
                {t('cashCounts.difference')}:{' '}
                <Badge variant={RESULT_VARIANT[resultOf({ is_baseline: false, difference })]}>{differenceText({ is_baseline: false, difference }, currency, i18n.language, t)}</Badge>
              </span>
            )}
            {float !== null && <span>{`${t('cashCounts.float_left')}: ${formatMoney(float, currency, i18n.language)}`}</span>}
          </div>
          <Textarea name="note" label={t('cashCounts.note')} rows={2} maxLength={NOTE_MAX} value={note} onChange={(e) => setNote(e.target.value)} />
        </form>
      )}
    </Modal>
  );
}

export default CashCountDialog;
