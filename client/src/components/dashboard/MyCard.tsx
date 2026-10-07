import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Wallet } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { usePermissions } from '../../hooks/usePermissions';
import { Button, Card, DetailRow } from '../ui';
import { ImageAvatar } from '../ImageAvatar';
import { SecondName } from '../SecondName';
import { personNames } from '../../utils/names';

/**
 * 021 US16 (FR-104; MVP v1.16 §8 rule 19): the signed-in user's card on the dashboard — photo (initials without one),
 * name and role; a provider also sees their employee number, default room and specialty, and (022 US10) *My income*
 * when they hold Invoices Read; more reports can be added here later.
 */
export function MyCard() {
  const { t, i18n } = useTranslation();
  const { user } = useAuth();
  const { roleLabel, isProvider, can } = usePermissions();
  const navigate = useNavigate();
  if (!user) return null;

  // Smoke walk 1: the reader's language first (the Arabic name in Arabic), the other one under it.
  const names = personNames(user, i18n.language);
  const name = names.primary || user.email;
  const role = roleLabel || (isProvider ? t('common.provider') : t('common.staff'));
  const none = <span className="text-text-faint">—</span>;
  const title = t('dashboard.my_card');

  return (
    <Card title={title} aria-label={title} className="min-w-0">
      <div className="flex items-center gap-ds-4">
        <ImageAvatar size="lg" name={name} src={user.avatar_url} />
        <div className="min-w-0">
          <p className="truncate text-lg font-semibold text-text">{name}</p>
          <SecondName names={names} className="truncate" />
          <p className="truncate text-sm text-text-secondary">{role}</p>
        </div>
      </div>
      {isProvider && (
        <dl className="mt-ds-5 grid gap-ds-3 sm:grid-cols-3">
          <DetailRow label={t('dashboard.employee_number')} value={user.employee_number ? <span dir="ltr">{user.employee_number}</span> : none} />
          <DetailRow label={t('dashboard.room')} value={user.default_room?.name ?? none} />
          <DetailRow label={t('dashboard.specialty')} value={user.specialty || none} />
        </dl>
      )}
      {isProvider && can('invoices', 'read') && (
        <div className="mt-ds-4">
          <Button size="sm" variant="secondary" onClick={() => navigate('/billing/income')}>
            <Wallet className="h-4 w-4" aria-hidden="true" />
            {t('income.my_income')}
          </Button>
        </div>
      )}
    </Card>
  );
}

export default MyCard;
