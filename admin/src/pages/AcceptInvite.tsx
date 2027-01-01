import { useState, type FormEvent } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Alert, Button, Input } from '@clinic/ui';
import * as authApi from '../api/auth';
import { applySession } from '../api/client';
import { useFieldErrors } from '../hooks/useFieldErrors';
import AuthLayout from '../layout/AuthLayout';

/** The invitation link: choose a password. #694: that is the whole sign-in now, so the link ends inside the console. */
export default function AcceptInvite() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const token = params.get('token') ?? '';
  const { fieldErrors, banner, setFromError, clearField, reset } = useFieldErrors();
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [mismatch, setMismatch] = useState(false);
  const [loading, setLoading] = useState(false);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    reset();
    if (password !== confirm) {
      setMismatch(true);
      return;
    }
    setMismatch(false);
    setLoading(true);
    try {
      const result = await authApi.acceptInvite(token, password);
      // #694: the chosen password is the whole credential now; the invitation ends signed in, not at an authenticator set-up.
      if (authApi.isSession(result)) {
        applySession(result.access_token, result.expires_in);
        navigate('/', { replace: true });
        return;
      }
      navigate('/factor-setup', { state: { challenge_token: result.challenge_token }, replace: true });
    } catch (err) {
      setFromError(err);
    } finally {
      setLoading(false);
    }
  };

  return (
    <AuthLayout title={t('invite.title')}>
      <form className="space-y-ds-5" onSubmit={submit} noValidate>
        <p className="text-md text-text-secondary">{t('invite.explain')}</p>
        {!token && <Alert variant="error">{t('invite.missing')}</Alert>}
        {banner && <Alert variant="error">{banner}</Alert>}
        <Input
          type="password" revealable
          name="password"
          autoComplete="new-password"
          required
          label={t('invite.password')}
          hint={t('invite.password_hint')}
          value={password}
          error={fieldErrors.password}
          onChange={(e) => {
            setPassword(e.target.value);
            clearField('password');
          }}
        />
        <Input
          type="password" revealable
          name="confirm"
          autoComplete="new-password"
          required
          label={t('invite.confirm')}
          value={confirm}
          error={mismatch ? t('invite.mismatch') : undefined}
          onChange={(e) => {
            setConfirm(e.target.value);
            setMismatch(false);
          }}
        />
        <Button type="submit" isLoading={loading} disabled={!token} className="w-full">
          {t('invite.continue')}
        </Button>
      </form>
    </AuthLayout>
  );
}
