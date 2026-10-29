import { useTranslation } from 'react-i18next';
import { Alert, Button, Modal } from '../ui';

export interface EarlyActionConfirmProps {
  open: boolean;
  /** What will happen (the booked day, the move to today, payment first — or a no-show before its time). */
  message: string;
  confirmLabel: string;
  busy?: boolean;
  onConfirm: () => void;
  onClose: () => void;
}

/**
 * 046 (MVP v1.44 §8 rules 28–29): the desk confirms an arrival on another day than booked (the appointment moves to today and
 * is paid before the visit) or a no-show before the appointment's time — the server refuses both without this confirmation.
 */
export function EarlyActionConfirm({ open, message, confirmLabel, busy = false, onConfirm, onClose }: EarlyActionConfirmProps) {
  const { t } = useTranslation();
  if (!open) return null;
  return (
    <Modal
      open
      onClose={onClose}
      title={t('appointments.early.title')}
      size="sm"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>{t('common.cancel')}</Button>
          <Button isLoading={busy} onClick={onConfirm}>{confirmLabel}</Button>
        </>
      }
    >
      <Alert variant="warning">{message}</Alert>
    </Modal>
  );
}
