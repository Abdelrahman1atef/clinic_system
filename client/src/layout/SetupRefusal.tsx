import { useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useToast } from '../components/ui';
import { SETUP_REQUIRED_EVENT, type SetupRefusalDetails } from '../api/client';
import { usePermissions } from '../hooks/usePermissions';

type RefusalEvent = Partial<SetupRefusalDetails> & { message?: string };

/**
 * 049 (MVP v1.47 §5 SR4): one toast for every action refused because a setup step is missing — the server's message (already in
 * the reader's language, naming the doctor whose fee is not set) and, for who may fix it (Billing Settings Write: fees and billing
 * settings), *Fix it* to the screen in the answer; everyone else is told to ask an owner or an admin. Callers skip their own toast
 * for these (`isSetupRefusal`).
 */
export default function SetupRefusal() {
  const toast = useToast();
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { can } = usePermissions();
  const mayFix = can('billing_settings', 'write');

  useEffect(() => {
    const onRefused = (event: Event) => {
      const detail = (event as CustomEvent<RefusalEvent>).detail;
      if (!detail?.message) return;
      const path = detail.path;
      if (mayFix && path) {
        toast.show({ variant: 'warning', message: detail.message, action: { label: t('setup.fix_it'), onClick: () => navigate(path) } });
      } else {
        toast.show({ variant: 'warning', message: `${detail.message} ${t('setup.ask_manager')}` });
      }
    };
    window.addEventListener(SETUP_REQUIRED_EVENT, onRefused);
    return () => window.removeEventListener(SETUP_REQUIRED_EVENT, onRefused);
  }, [toast, t, navigate, mayFix]);

  return null;
}
