import { useTranslation } from 'react-i18next';
import { useAuth } from '../../context/AuthContext';
import { usePermissions } from '../../hooks/usePermissions';
import { Card, DetailRow } from '../ui';
import { ImageAvatar } from '../ImageAvatar';

/**
 * 021 US16 (FR-104; MVP v1.16 §8 rule 19): the signed-in user's card on the dashboard — photo (initials without one),
 * name and role; a provider also sees their employee number, default room and specialty. *My income* joins it once
 * billing (022) exists; more reports can be added here later.
 */
export function MyCard() {
  const { t } = useTranslation();
  const { user } = useAuth();
  const { roleLabel, isProvider } = usePermissions();
  if (!user) return null;

  const name = [user.first_name, user.last_name].filter(Boolean).join(' ') || user.email;
  const arabicName = user.first_name_ar && user.last_name_ar ? `${user.first_name_ar} ${user.last_name_ar}` : null;
  const role = roleLabel || (isProvider ? t('common.provider') : t('common.staff'));
  const none = <span className="text-text-faint">—</span>;
  const title = t('dashboard.my_card');

  return (
    <Card title={title} aria-label={title} className="min-w-0">
      <div className="flex items-center gap-ds-4">
        <ImageAvatar size="lg" name={name} src={user.avatar_url} />
        <div className="min-w-0">
          <p className="truncate text-lg font-semibold text-text">{name}</p>
          {arabicName && (
            <p className="truncate text-md text-text-secondary" dir="rtl" lang="ar">
              {arabicName}
            </p>
          )}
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
    </Card>
  );
}

export default MyCard;
