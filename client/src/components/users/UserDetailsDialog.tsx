import { useEffect, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import * as usersApi from '../../api/users';
import { isApiError } from '../../api/client';
import { useFieldErrors } from '../../hooks/useFieldErrors';
import { Alert, Button, Input, Modal, Select, useToast } from '../ui';
import { PhotoPicker } from '../PhotoPicker';
import { useBranchRooms } from './useBranchRooms';
import { personNames } from '../../utils/names';

export interface UserDetailsDialogProps {
  /** The user whose details are edited; `null` = closed. */
  user: usersApi.User | null;
  onClose: () => void;
  /** After a save: the owner reloads the list. */
  onSaved: () => void;
}

/**
 * 021 US18 (FR-116; MVP v1.16 §6 rule 13; contracts/ui.md §11): an administrator keeps a user's employee number (unique
 * in the organisation — a taken one is shown on its field), default room (a room of the user's branch) and photo. Only
 * the changed fields are sent; the photo is uploaded after them.
 */
export function UserDetailsDialog({ user, onClose, onSaved }: UserDetailsDialogProps) {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const { fieldErrors, banner, setFromError, clearField, reset } = useFieldErrors();
  const [employeeNumber, setEmployeeNumber] = useState('');
  const [roomId, setRoomId] = useState('');
  const [photo, setPhoto] = useState<File | null>(null);
  const [saving, setSaving] = useState(false);
  const [photoError, setPhotoError] = useState<string | undefined>();
  const rooms = useBranchRooms(user?.branch_id, user?.default_room ?? null);

  useEffect(() => {
    reset();
    setEmployeeNumber(user?.employee_number ?? '');
    setRoomId(user?.default_room_id ?? '');
    setPhoto(null);
    setPhotoError(undefined);
    // Reset only when another user is opened.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id]);

  if (!user) return null;
  // Smoke walk 1: the Arabic name in the Arabic interface (English without one).
  const name = personNames(user, i18n.language).primary;

  const save = async (e: FormEvent) => {
    e.preventDefault();
    reset();
    setPhotoError(undefined);
    const patch: Partial<Pick<usersApi.CreateUserInput, 'employee_number' | 'default_room_id'>> = {};
    const number = employeeNumber.trim();
    if (number !== (user.employee_number ?? '')) patch.employee_number = number || null;
    if (roomId !== (user.default_room_id ?? '')) patch.default_room_id = roomId || null;
    setSaving(true);
    try {
      if (Object.keys(patch).length > 0) await usersApi.update(user.id, patch);
    } catch (err) {
      setFromError(err);
      setSaving(false);
      return;
    }
    try {
      if (photo) await usersApi.uploadAvatar(user.id, photo);
    } catch (err) {
      setPhotoError(isApiError(err) ? err.message : t('errors.unexpected'));
      setSaving(false);
      onSaved();
      return;
    }
    setSaving(false);
    toast.show({ variant: 'success', message: t('users.details_saved') });
    onSaved();
    onClose();
  };

  return (
    <Modal
      open
      onClose={onClose}
      title={t('users.details_title', { name })}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" form="user-details-form" isLoading={saving}>
            {t('common.save')}
          </Button>
        </>
      }
    >
      <form id="user-details-form" onSubmit={save} className="space-y-ds-4" noValidate>
        {banner && <Alert variant="error">{banner}</Alert>}
        <div className="grid grid-cols-1 gap-ds-4 md:grid-cols-2">
          <Input
            name="employee_number"
            dir="ltr"
            maxLength={30}
            label={t('users.employee_number')}
            value={employeeNumber}
            error={fieldErrors.employee_number}
            onChange={(e) => {
              setEmployeeNumber(e.target.value);
              clearField('employee_number');
            }}
          />
          <Select
            name="default_room_id"
            label={t('users.default_room')}
            value={roomId}
            error={fieldErrors.default_room_id}
            options={[{ value: '', label: t('users.no_room') }, ...rooms]}
            onChange={(e) => {
              setRoomId(e.target.value);
              clearField('default_room_id');
            }}
          />
        </div>
        <PhotoPicker
          name="user_photo"
          label={t('users.photo')}
          personName={name}
          currentUrl={user.avatar_url}
          file={photo}
          onFile={setPhoto}
          error={photoError}
        />
      </form>
    </Modal>
  );
}

export default UserDetailsDialog;
