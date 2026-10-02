import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Camera } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { usePermissions } from '../hooks/usePermissions';
import * as usersApi from '../api/users';
import { isApiError } from '../api/client';
import { Alert, DetailRow, FileTrigger, Modal } from '../components/ui';
import { ImageAvatar } from '../components/ImageAvatar';
import { IMAGE_TYPES, checkPhotoFile } from '../components/photo';

/**
 * 021 US17 (contracts/ui.md §11): *My profile* from the user menu — who is signed in, as the session knows them.
 * 021 US18 (FR-116; MVP v1.16 §6 rule 13): the user changes their own photo here (JPEG or PNG, at most 2 MB); the
 * session keeps the new photo's address so the user menu shows it at once.
 */
export default function MyProfileDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { t } = useTranslation();
  const { user, updateUser } = useAuth();
  const { roleLabel } = usePermissions();
  const [uploading, setUploading] = useState(false);
  const [notice, setNotice] = useState<{ variant: 'success' | 'error'; text: string } | null>(null);
  if (!user) return null;

  const upload = async (files: File[]) => {
    const file = files[0];
    if (!file) return;
    const problem = checkPhotoFile(file);
    if (problem) return setNotice({ variant: 'error', text: t(`previsit.photo.${problem}`) });
    setUploading(true);
    setNotice(null);
    try {
      const updated = await usersApi.uploadMyAvatar(file);
      updateUser({ avatar_url: updated.avatar_url ?? null });
      setNotice({ variant: 'success', text: t('previsit.photo.saved') });
    } catch (err) {
      setNotice({ variant: 'error', text: isApiError(err) ? err.message : t('errors.unexpected') });
    } finally {
      setUploading(false);
    }
  };

  const fullName = [user.first_name, user.last_name].filter(Boolean).join(' ');
  const arabicName = user.first_name_ar && user.last_name_ar ? `${user.first_name_ar} ${user.last_name_ar}` : null;
  const role = roleLabel || (user.is_provider ? t('common.provider') : t('common.staff'));

  return (
    <Modal open={open} onClose={onClose} title={t('topbar.my_profile')} size="sm">
      {notice && (
        <Alert variant={notice.variant} className="mb-ds-4">
          {notice.text}
        </Alert>
      )}
      <div className="flex items-center gap-ds-4">
        <ImageAvatar size="lg" name={fullName || user.email} src={user.avatar_url} />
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
      <div className="mt-ds-4 flex flex-wrap items-center gap-ds-3">
        <FileTrigger name="my_photo" accept={IMAGE_TYPES.join(',')} disabled={uploading} onFiles={(files) => void upload(files)}>
          <Camera className="h-4 w-4" aria-hidden="true" />
          {t('topbar.change_photo')}
        </FileTrigger>
        <span className="text-sm text-text-secondary">{t('previsit.photo.hint')}</span>
      </div>
      <dl className="mt-ds-5 grid gap-ds-4">
        <DetailRow label={t('topbar.profile_email')} value={<span dir="ltr">{user.email}</span>} />
        {user.phone && <DetailRow label={t('topbar.profile_phone')} value={<span dir="ltr">{user.phone}</span>} />}
        {user.specialty && <DetailRow label={t('topbar.profile_specialty')} value={user.specialty} />}
        {user.employee_number && <DetailRow label={t('topbar.profile_employee_number')} value={<span dir="ltr">{user.employee_number}</span>} />}
        {user.organization && <DetailRow label={t('topbar.profile_organization')} value={user.organization.name} />}
      </dl>
    </Modal>
  );
}
