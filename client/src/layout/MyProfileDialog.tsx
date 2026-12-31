import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Camera } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { usePermissions } from '../hooks/usePermissions';
import * as usersApi from '../api/users';
import { isApiError } from '../api/client';
import { Alert, Button, DetailRow, FileTrigger, Modal } from '../components/ui';
import SignInEmailForm from '../components/auth/SignInEmailForm';
import { ImageAvatar } from '../components/ImageAvatar';
import { SecondName } from '../components/SecondName';
import { IMAGE_TYPES, checkPhotoFile } from '../components/photo';
import { clinicName, personLabel, personNames } from '../utils/names';
import { DocumentAssets } from '../components/visit-documents/DocumentAssets';

/**
 * 021 US17 (contracts/ui.md §11): *My profile* from the user menu — who is signed in, as the session knows them.
 * 021 US18 (FR-116; MVP v1.16 §6 rule 13): the user changes their own photo here (JPEG or PNG, at most 2 MB); the
 * session keeps the new photo's address so the user menu shows it at once.
 */
export default function MyProfileDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { t, i18n } = useTranslation();
  const { user, updateUser } = useAuth();
  const { roleLabel } = usePermissions();
  const [uploading, setUploading] = useState(false);
  const [editingEmail, setEditingEmail] = useState(false);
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

  // Smoke walk 1: the reader's language first (the Arabic name in Arabic), the other one under it.
  const names = personNames(user, i18n.language);
  const fullName = personLabel(user, i18n.language);
  const role = roleLabel || (user.is_provider ? t('common.provider') : t('common.staff'));

  return (
    <Modal open={open} onClose={onClose} title={t('topbar.my_profile')} size="sm">
      {notice && (
        <Alert variant={notice.variant} className="mb-ds-4">
          {notice.text}
        </Alert>
      )}
      <div className="flex items-center gap-ds-4">
        <ImageAvatar size="lg" name={fullName} src={user.avatar_url} />
        <div className="min-w-0">
          <p className="truncate text-lg font-semibold text-text">{fullName}</p>
          <SecondName names={names} className="truncate" />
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
        <DetailRow
          label={t('topbar.profile_email')}
          value={
            <span className="flex flex-wrap items-center gap-ds-2">
              <span dir="ltr">{user.email ?? '—'}</span>
              {/* 035 (§6 rule 33): the person's own sign-in e-mail — not offered in a support session. */}
              {!user.support_session && !editingEmail && (
                <Button variant="ghost" size="sm" onClick={() => setEditingEmail(true)}>
                  {t('sign_in_email.change')}
                </Button>
              )}
            </span>
          }
        />
        {editingEmail && <SignInEmailForm onDone={() => setEditingEmail(false)} />}
        {user.phone && <DetailRow label={t('topbar.profile_phone')} value={<span dir="ltr">{user.phone}</span>} />}
        {user.specialty && <DetailRow label={t('topbar.profile_specialty')} value={user.specialty} />}
        {user.employee_number && <DetailRow label={t('topbar.profile_employee_number')} value={<span dir="ltr">{user.employee_number}</span>} />}
        {user.organization && (
          <DetailRow label={t('topbar.profile_organization')} value={clinicName(user.organization.name, user.organization.name_ar, i18n.language)} />
        )}
      </dl>
      {open && user.is_provider && !user.support_session && <div className="mt-ds-5"><DocumentAssets /></div>}
    </Modal>
  );
}
