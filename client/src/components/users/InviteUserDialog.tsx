import { useRef, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import * as usersApi from '../../api/users';
import type * as rolesApi from '../../api/roles';
import { isApiError } from '../../api/client';
import { useFieldErrors } from '../../hooks/useFieldErrors';
import { Alert, Button, Input, Modal, Toggle, useToast } from '../ui';
import { RolePicker } from './RolePicker';

/**
 * 031 (MVP v1.26 §6 rule 25; spec US6): invite a person by e-mail with their roles — they choose their own password from
 * the link (72 hours, single use) and land signed in. Ticking Doctor turns *Provider* on until it is set by hand.
 * The page mounts it only while it is open, so every opening starts empty.
 */
export function InviteUserDialog({
  open, roles, lockedSlugs, onClose, onInvited,
}: { open: boolean; roles: rolesApi.Role[]; lockedSlugs: string[]; onClose: () => void; onInvited: (user: usersApi.User) => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const firstField = useRef<HTMLInputElement>(null);
  // 064: the invited person needs a sign-in name too — it is what they will type at the sign-in screen.
  const [values, setValues] = useState({ first_name: '', last_name: '', username: '', email: '' });
  const [selected, setSelected] = useState<string[]>([]);
  const [provider, setProvider] = useState(false);
  const [providerTouched, setProviderTouched] = useState(false);
  const [rolesError, setRolesError] = useState<string | undefined>();
  const [saving, setSaving] = useState(false);
  const { fieldErrors, banner, setFromError, clearField, reset } = useFieldErrors();

  const set = (field: keyof typeof values) => (value: string) => {
    setValues((v) => ({ ...v, [field]: value }));
    clearField(field);
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    reset();
    if (selected.length === 0) {
      setRolesError(t('users.roles_required'));
      return;
    }
    setRolesError(undefined);
    setSaving(true);
    try {
      const user = await usersApi.invite({ ...values, role_ids: selected, is_provider: provider });
      toast.show({ variant: 'success', message: t('users.invite_sent', { email: user.email ?? user.username }) });
      onInvited(user);
    } catch (err) {
      setFromError(err);
      if (isApiError(err) && err.fieldErrors.role_ids) setRolesError(err.fieldErrors.role_ids);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={t('users.invite_title')}
      initialFocusRef={firstField}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" form="invite-user-form" isLoading={saving}>
            {t('users.invite_send')}
          </Button>
        </>
      }
    >
      <form id="invite-user-form" onSubmit={submit} className="space-y-ds-4" noValidate>
        <p className="text-md text-text-secondary">{t('users.invite_hint')}</p>
        {banner && <Alert variant="error">{banner}</Alert>}
        <div className="grid grid-cols-1 gap-ds-4 md:grid-cols-2">
          <Input ref={firstField} required name="first_name" label={t('users.first_name')} value={values.first_name} error={fieldErrors.first_name} onChange={(e) => set('first_name')(e.target.value)} />
          <Input required name="last_name" label={t('users.last_name')} value={values.last_name} error={fieldErrors.last_name} onChange={(e) => set('last_name')(e.target.value)} />
          <div className="min-w-0">
            <Input required dir="ltr" name="username" maxLength={40} autoComplete="off" label={t('users.username')} value={values.username} error={fieldErrors.username} onChange={(e) => set('username')(e.target.value)} />
            <p className="mt-ds-1 text-sm text-text-secondary">{t('users.username_hint')}</p>
          </div>
          <Input required type="email" dir="ltr" name="email" label={t('users.email')} value={values.email} error={fieldErrors.email} onChange={(e) => set('email')(e.target.value)} />
          <div className="flex items-end pb-ds-2">
            <Toggle
              name="is_provider"
              label={t('common.is_provider_label')}
              checked={provider}
              onChange={(checked) => {
                setProviderTouched(true);
                setProvider(checked);
              }}
            />
          </div>
        </div>
        <RolePicker
          roles={roles}
          selected={selected}
          onChange={(ids) => {
            const doctorId = roles.find((r) => r.slug === 'doctor')?.id;
            if (doctorId && !providerTouched && ids.includes(doctorId) && !selected.includes(doctorId)) setProvider(true);
            setSelected(ids);
          }}
          error={rolesError}
          disabledSlugs={lockedSlugs}
        />
      </form>
    </Modal>
  );
}
