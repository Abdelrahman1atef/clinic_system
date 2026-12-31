import { useEffect, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import * as usersApi from '../../api/users';
import * as branchesApi from '../../api/branches';
import { isApiError } from '../../api/client';
import { useFieldErrors } from '../../hooks/useFieldErrors';
import { Alert, Button, Checkbox, Input, Modal, Select, useToast } from '../ui';
import { PhotoPicker } from '../PhotoPicker';
import { useBranchRooms } from './useBranchRooms';
import { personLabel } from '../../utils/names';

export interface UserDetailsDialogProps {
  /** The user whose details are edited; `null` = closed. */
  user: usersApi.User | null;
  onClose: () => void;
  suggestedBranchId?: string;
  /** After a save: the owner reloads the list. */
  onSaved: () => void;
}

/**
 * 021 US18 (FR-116; MVP v1.16 §6 rule 13; contracts/ui.md §11): an administrator keeps a user's employee number (unique
 * in the organisation — a taken one is shown on its field), default room (a room of the user's branch) and photo. Only
 * the changed fields are sent; the photo is uploaded after them. 047 (MVP v1.45 §6 rule 35): in a clinic with several
 * branches, also the branches the user works in and their default branch (one of them; the room follows the default).
 */
export function UserDetailsDialog({ user, onClose, onSaved, suggestedBranchId }: UserDetailsDialogProps) {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const { fieldErrors, banner, setFromError, clearField, reset } = useFieldErrors();
  const [employeeNumber, setEmployeeNumber] = useState('');
  // 053 (MVP v1.51 §6, §28 RX3): a provider's specialty and licence number — printed on prescriptions; issuing needs the licence.
  const [specialty, setSpecialty] = useState('');
  const [licenseNumber, setLicenseNumber] = useState('');
  const [roomId, setRoomId] = useState('');
  const [photo, setPhoto] = useState<File | null>(null);
  const [saving, setSaving] = useState(false);
  const [photoError, setPhotoError] = useState<string | undefined>();
  const [branches, setBranches] = useState<branchesApi.Branch[]>([]);
  const [memberBranches, setMemberBranches] = useState<string[]>([]);
  // 064 (owner 2026-12-30): the staff code the member carries in each branch — one code per branch, so a person working in
  // two branches has one in each. Edited here, beside the branches, and sent only when one changed.
  const [staffCodes, setStaffCodes] = useState<Record<string, string>>({});
  const [defaultBranch, setDefaultBranch] = useState('');
  const rooms = useBranchRooms(defaultBranch || user?.branch_id, defaultBranch && defaultBranch !== user?.branch_id ? null : (user?.default_room ?? null));

  useEffect(() => {
    if (!user) return;
    let cancelled = false;
    (async () => {
      try {
        const list = await branchesApi.list();
        if (cancelled) return;
        const available = Array.isArray(list) ? list : [];
        setBranches(available);
        if (suggestedBranchId && available.some((branch) => branch.id === suggestedBranchId)) {
          setMemberBranches((current) => [...new Set([...current, suggestedBranchId])]);
        }
      } catch {
        if (!cancelled) setBranches([]);
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id, suggestedBranchId]);

  useEffect(() => {
    reset();
    setEmployeeNumber(user?.employee_number ?? '');
    setSpecialty(user?.specialty ?? '');
    setLicenseNumber(user?.license_number ?? '');
    setRoomId(user?.default_room_id ?? '');
    setDefaultBranch(user?.branch_id ?? '');
    setMemberBranches(user?.branch_ids ?? (user?.branch_id ? [user.branch_id] : []));
    setStaffCodes(Object.fromEntries((user?.staff_codes ?? []).map((c) => [c.branch_id, c.code ?? ''])));
    setPhoto(null);
    setPhotoError(undefined);
    // Reset only when another user is opened.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id]);

  if (!user) return null;
  // Smoke walk 1: the Arabic name in the Arabic interface (English without one).
  const name = personLabel(user, i18n.language);
  const branchName = (branch: branchesApi.Branch) => (i18n.language === 'ar' && branch.name_ar) || branch.name;

  const save = async (e: FormEvent) => {
    e.preventDefault();
    reset();
    setPhotoError(undefined);
    const patch: Partial<Pick<usersApi.CreateUserInput, 'employee_number' | 'default_room_id' | 'branch_id' | 'branch_ids' | 'specialty' | 'license_number' | 'staff_codes'>> = {};
    const number = employeeNumber.trim();
    if (number !== (user.employee_number ?? '')) patch.employee_number = number || null;
    if (specialty.trim() !== (user.specialty ?? '')) patch.specialty = specialty.trim() || null;
    if (licenseNumber.trim() !== (user.license_number ?? '')) patch.license_number = licenseNumber.trim() || null;
    if (roomId !== (user.default_room_id ?? '')) patch.default_room_id = roomId || null;
    const before = [...(user.branch_ids ?? (user.branch_id ? [user.branch_id] : []))].sort().join(',');
    if ([...memberBranches].sort().join(',') !== before) patch.branch_ids = memberBranches;
    if (defaultBranch && defaultBranch !== user.branch_id) patch.branch_id = defaultBranch;
    // 064: only the codes that changed, and only for branches the member still works in.
    const beforeCodes = new Map((user.staff_codes ?? []).map((c) => [c.branch_id, c.code ?? '']));
    const codes = memberBranches
      .map((branch_id) => ({ branch_id, code: (staffCodes[branch_id] ?? '').trim() }))
      .filter((c) => (beforeCodes.get(c.branch_id) ?? '') !== c.code);
    if (codes.length > 0) patch.staff_codes = codes;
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
          <Input
            name="specialty"
            maxLength={100}
            label={t('users.specialty')}
            value={specialty}
            error={fieldErrors.specialty}
            onChange={(e) => {
              setSpecialty(e.target.value);
              clearField('specialty');
            }}
          />
          <Input
            name="license_number"
            dir="ltr"
            maxLength={50}
            label={t('users.license_number')}
            hint={user.is_provider ? t('users.license_hint') : undefined}
            value={licenseNumber}
            error={fieldErrors.license_number}
            onChange={(e) => {
              setLicenseNumber(e.target.value);
              clearField('license_number');
            }}
          />
        </div>
        {branches.length > 1 && (
          <fieldset className="space-y-ds-2">
            <legend className="text-sm font-semibold text-text">{t('users.branches')}</legend>
            <p className="text-sm text-text-secondary">{t('users.branches_hint')}</p>
            <div className="grid grid-cols-1 gap-ds-2 sm:grid-cols-2">
              {branches.map((branch) => (
                <Checkbox
                  key={branch.id}
                  name="branch_ids"
                  label={branchName(branch)}
                  checked={memberBranches.includes(branch.id)}
                  disabled={branch.id === defaultBranch}
                  onChange={(e) => {
                    const checked = e.target.checked;
                    setMemberBranches((current) => (checked ? [...new Set([...current, branch.id])] : current.filter((id) => id !== branch.id)));
                    clearField('branch_ids');
                  }}
                />
              ))}
            </div>
            {fieldErrors.branch_ids && <p className="text-sm text-danger">{fieldErrors.branch_ids}</p>}
            {/* 064: the staff code of each branch this member works in. */}
            <div className="grid grid-cols-1 gap-ds-2 sm:grid-cols-2">
              {branches
                .filter((branch) => memberBranches.includes(branch.id))
                .map((branch) => (
                  <Input
                    key={`staff_code_${branch.id}`}
                    name={`staff_code_${branch.id}`}
                    dir="ltr"
                    maxLength={30}
                    label={t('users.staff_code_in_branch', { branch: branchName(branch) })}
                    value={staffCodes[branch.id] ?? ''}
                    error={fieldErrors.staff_codes}
                    onChange={(e) => {
                      setStaffCodes((current) => ({ ...current, [branch.id]: e.target.value }));
                      clearField('staff_codes');
                    }}
                  />
                ))}
            </div>
            <p className="text-sm text-text-secondary">{t('users.staff_code_hint')}</p>
            <Select
              name="branch_id"
              label={t('users.default_branch')}
              hint={t('users.default_branch_hint')}
              value={defaultBranch}
              error={fieldErrors.branch_id}
              options={branches.filter((branch) => memberBranches.includes(branch.id)).map((branch) => ({ value: branch.id, label: branchName(branch) }))}
              onChange={(e) => {
                setDefaultBranch(e.target.value);
                // The default room is a room of the default branch.
                if (e.target.value !== user.branch_id) setRoomId('');
                clearField('branch_id');
              }}
            />
          </fieldset>
        )}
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
