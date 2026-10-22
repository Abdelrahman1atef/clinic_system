import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import * as authApi from '../../api/auth';
import { isChallenge } from '../../api/mfa';
import { useFieldErrors } from '../../hooks/useFieldErrors';
import { Alert, Modal } from '../ui';
import ClinicChooser from './ClinicChooser';

interface Props {
  open: boolean;
  memberships: authApi.MembershipChoice[];
  onClose: () => void;
}

/**
 * 035 (MVP v1.31 §6 rule 30): *Switch clinic* — the person's other clinics, one click each. The server ends this
 * browser's session and opens the other membership; the page then reloads into it (nothing of the previous clinic stays
 * in memory). A clinic that asks for the second factor goes to the code step; one with its own address hands over.
 */
export default function SwitchClinicDialog({ open, memberships, onClose }: Props) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [busy, setBusy] = useState<string | null>(null);
  const { banner, setFromError, reset } = useFieldErrors();

  const choose = async (userId: string) => {
    reset();
    setBusy(userId);
    try {
      const result = await authApi.switchMembership(userId);
      if (isChallenge(result)) navigate('/login', { replace: true, state: { challenge: result } });
      else if (authApi.isHandoff(result)) authApi.followHandoff(result);
      else window.location.assign('/dashboard');
    } catch (err) {
      setFromError(err);
      setBusy(null);
    }
  };

  return (
    <Modal open={open} size="sm" onClose={onClose} title={t('clinic_choice.switch_title')}>
      <div className="space-y-ds-4">
        <p className="text-md text-text-secondary">{t('clinic_choice.switch_hint')}</p>
        {banner && <Alert variant="error">{banner}</Alert>}
        <ClinicChooser memberships={memberships} busyId={busy} onChoose={(id) => void choose(id)} />
      </div>
    </Modal>
  );
}
