import { useTranslation } from 'react-i18next';
import { Button, Modal } from '../ui';
import { dateOf } from './status';

/**
 * 032 (MVP v1.27 §25 rule B14): cancelling ends the subscription at the period end — nothing more is charged, the clinic
 * then becomes read-only for its Owner (records stay readable and exportable) — and can be undone until that date.
 */
export default function CancelDialog({ open, periodEnd, busy, onClose, onConfirm }: { open: boolean; periodEnd: string | null; busy: boolean; onClose: () => void; onConfirm: () => void }) {
  const { t, i18n } = useTranslation();
  return (
    <Modal
      open={open}
      size="sm"
      onClose={onClose}
      title={t('subscription.cancel_title')}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t('subscription.keep_subscription')}
          </Button>
          <Button variant="danger" onClick={onConfirm} isLoading={busy}>
            {t('subscription.cancel_confirm')}
          </Button>
        </>
      }
    >
      <p className="text-md text-text-secondary">{t('subscription.cancel_body', { date: dateOf(periodEnd, i18n.language) })}</p>
    </Modal>
  );
}
