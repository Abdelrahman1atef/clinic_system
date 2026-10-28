import { Suspense, lazy, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Pill, Printer, Send } from 'lucide-react';
import { isApiError } from '../../api/client';
import { prescriptionsApi } from '../../api/prescriptions';
import { usePermissions } from '../../hooks/usePermissions';
import { Badge, Button, useToast } from '../ui';

// Opened rarely — its own chunk.
const SendDialog = lazy(() => import('./SendDialog'));

export interface PrescriptionReadyActionsProps {
  /** The visit's issued prescriptions the reader may print (the Today card's `prescriptions_ready`). */
  ready: readonly { id: string; number: string | null }[];
}

/**
 * 053 phase 1b (MVP v1.51 §28 RX16–RX17): *Prescription ready* in the appointment dialog — *Print* (each issued prescription of the
 * visit to the print dialog) and *Send* (the latest, as text; Prescriptions Print + Messages Send). Nothing without Print.
 */
export function PrescriptionReadyActions({ ready }: PrescriptionReadyActionsProps) {
  const { t } = useTranslation();
  const toast = useToast();
  const { can } = usePermissions();
  const [busy, setBusy] = useState(false);
  const [sending, setSending] = useState(false);
  if (ready.length === 0 || !can('prescriptions', 'print')) return null;
  const latest = ready[ready.length - 1];

  const print = async () => {
    setBusy(true);
    try {
      const { printPrescription } = await import('./print');
      for (const item of ready) {
        const { letterhead, ...rx } = await prescriptionsApi.get(item.id);
        await printPrescription(rx, letterhead);
      }
    } catch (err) {
      toast.show({ variant: 'error', message: isApiError(err) ? err.message : t('errors.unexpected') });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-wrap items-center gap-ds-2 rounded-md border border-success bg-success-bg p-ds-3" data-testid="prescription-ready-actions">
      <Badge variant="success">
        <Pill className="h-3 w-3" aria-hidden="true" />
        {t('today.prescription_ready', { count: ready.length })}
      </Badge>
      <span className="text-sm text-text" dir="ltr">{ready.map((r) => r.number).filter(Boolean).join(' · ')}</span>
      <div className="ms-auto flex flex-wrap gap-ds-2">
        <Button size="sm" variant="secondary" isLoading={busy} onClick={() => void print()}>
          <Printer className="h-4 w-4" aria-hidden="true" />
          {t('today.actions.print_prescription')}
        </Button>
        {can('messages', 'send') && (
          <Button size="sm" variant="secondary" onClick={() => setSending(true)}>
            <Send className="h-4 w-4" aria-hidden="true" />
            {t('today.actions.send_prescription')}
          </Button>
        )}
      </div>
      {sending && (
        <Suspense fallback={null}>
          <SendDialog open prescription={latest} onClose={() => setSending(false)} />
        </Suspense>
      )}
    </div>
  );
}

export default PrescriptionReadyActions;
