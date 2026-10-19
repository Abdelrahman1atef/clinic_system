import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { Alert } from '../ui';
import { usePermissions } from '../../hooks/usePermissions';

/**
 * Reception walk (US-REC-03 / US-REC-04): the doctor lists come from users marked *Provider*; a clinic whose doctors
 * were added without that switch got an empty list and no explanation. Says why, and — for whoever may change users —
 * links straight to the Users page where the switch now lives in *Edit roles*.
 */
export function NoProvidersNotice() {
  const { t } = useTranslation();
  const { can } = usePermissions();
  return (
    <Alert variant="warning">
      <span>{t('appointments.no_providers')}</span>
      {can('users', 'write') && (
        <>
          {' '}
          <Link to="/admin/users" className="font-semibold underline">
            {t('appointments.no_providers_link')}
          </Link>
        </>
      )}
    </Alert>
  );
}

export default NoProvidersNotice;
