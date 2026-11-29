import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Alert } from '../components/ui';
import { useAuth } from '../context/AuthContext';
import { isSetupReady, useSetupState } from '../components/setup/useSetupState';

/**
 * 049 (MVP v1.47 §5 SR7; owner decisions 2026-10-28): while a required setup step is open, the Owner and Admins (Organization Read)
 * see on every screen how many are left and that some actions are refused until they are done, with *Finish setup* to the
 * setup tab. It is also shown on the dashboard now that tasks live on their own tab, and not on a read-only clinic.
 * It disappears by itself once the required steps are done, and comes back when one is undone.
 */
export default function SetupBanner() {
  const { t } = useTranslation();
  const { user } = useAuth();
  const { state } = useSetupState();
  const tenantBanner = user?.organization?.banner;

  if (!state || isSetupReady(state) || tenantBanner === 'suspended' || tenantBanner === 'cancelled') return null;
  const left = state.items.filter((item) => item.required && !item.done).length;
  return (
    <div data-testid="setup-banner" data-app-chrome>
      <Alert variant="warning" className="rounded-none">
        <span>{t('setup.banner', { count: left })}</span>
        <Link to="/clinic-setup" className="ms-ds-2 font-semibold underline">
          {t('setup.finish')}
        </Link>
      </Alert>
    </div>
  );
}
