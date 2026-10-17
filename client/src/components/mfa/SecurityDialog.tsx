import { useTranslation } from 'react-i18next';
import { Modal } from '../ui';
import SecurityCard from './SecurityCard';

export interface SecurityDialogProps {
  open: boolean;
  onClose: () => void;
}

/** 028: the user menu's *Two-step sign-in* — one click from the menu to the card. */
export default function SecurityDialog({ open, onClose }: SecurityDialogProps) {
  const { t } = useTranslation();
  return (
    <Modal open={open} onClose={onClose} size="sm" title={t('mfa.title')}>
      {open && <SecurityCard />}
    </Modal>
  );
}
