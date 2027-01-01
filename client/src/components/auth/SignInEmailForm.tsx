import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../../context/AuthContext';
import * as usersApi from '../../api/users';
import { useFieldErrors } from '../../hooks/useFieldErrors';
import { Alert, Button, Input, useToast } from '../ui';

/**
 * 035 (MVP v1.31 §6 rule 33): the person changes the e-mail they sign in with — in every clinic they belong to — with
 * their current password. Shown inside *My profile*; the old address receives a notice.
 */
export default function SignInEmailForm({ onDone }: { onDone: () => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const { updateUser } = useAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [saving, setSaving] = useState(false);
  const { fieldErrors, banner, setFromError, clearField, reset } = useFieldErrors();

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    reset();
    setSaving(true);
    try {
      const result = await usersApi.changeSignInEmail(email.trim(), password);
      updateUser({ email: result.email });
      toast.show({ variant: 'success', message: t('sign_in_email.changed') });
      onDone();
    } catch (err) {
      setFromError(err);
    } finally {
      setSaving(false);
    }
  };

  return (
    <form className="space-y-ds-4" onSubmit={submit} noValidate>
      <p className="text-sm text-text-secondary">{t('sign_in_email.hint')}</p>
      {banner && <Alert variant="error">{banner}</Alert>}
      <Input
        type="email"
        name="email"
        autoComplete="email"
        required
        dir="ltr"
        label={t('sign_in_email.new_email')}
        value={email}
        error={fieldErrors.email}
        onChange={(e) => {
          setEmail(e.target.value);
          clearField('email');
        }}
      />
      <Input
        type="password" revealable
        name="current_password"
        autoComplete="current-password"
        required
        dir="ltr"
        label={t('auth.current_password')}
        value={password}
        error={fieldErrors.current_password}
        onChange={(e) => {
          setPassword(e.target.value);
          clearField('current_password');
        }}
      />
      <div className="flex justify-end gap-ds-2">
        <Button variant="secondary" onClick={onDone}>
          {t('common.cancel')}
        </Button>
        <Button type="submit" isLoading={saving}>
          {t('sign_in_email.save')}
        </Button>
      </div>
    </form>
  );
}
