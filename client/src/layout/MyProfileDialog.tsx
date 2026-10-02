import { useTranslation } from 'react-i18next';
import { useAuth } from '../context/AuthContext';
import { usePermissions } from '../hooks/usePermissions';
import { Avatar, DetailRow, Modal } from '../components/ui';

/**
 * 021 US17 (contracts/ui.md §11): *My profile* from the user menu — who is signed in, as the session knows them.
 * US18 adds the user's own photo here.
 */
export default function MyProfileDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { t } = useTranslation();
  const { user } = useAuth();
  const { roleLabel } = usePermissions();
  if (!user) return null;

  const fullName = [user.first_name, user.last_name].filter(Boolean).join(' ');
  const arabicName = user.first_name_ar && user.last_name_ar ? `${user.first_name_ar} ${user.last_name_ar}` : null;
  const role = roleLabel || (user.is_provider ? t('common.provider') : t('common.staff'));

  return (
    <Modal open={open} onClose={onClose} title={t('topbar.my_profile')} size="sm">
      <div className="flex items-center gap-ds-4">
        <Avatar size="lg" name={fullName || user.email} />
        <div className="min-w-0">
          <p className="truncate text-lg font-semibold text-text">{fullName}</p>
          {arabicName && (
            <p className="truncate text-md text-text-secondary" dir="rtl" lang="ar">
              {arabicName}
            </p>
          )}
          <p className="truncate text-sm text-text-secondary">{role}</p>
        </div>
      </div>
      <dl className="mt-ds-5 grid gap-ds-4">
        <DetailRow label={t('topbar.profile_email')} value={<span dir="ltr">{user.email}</span>} />
        {user.phone && <DetailRow label={t('topbar.profile_phone')} value={<span dir="ltr">{user.phone}</span>} />}
        {user.specialty && <DetailRow label={t('topbar.profile_specialty')} value={user.specialty} />}
        {user.organization && <DetailRow label={t('topbar.profile_organization')} value={user.organization.name} />}
      </dl>
    </Modal>
  );
}
