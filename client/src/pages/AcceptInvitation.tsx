import { useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import * as publicApi from '../api/public';
import { isApiError } from '../api/client';
import { isChallenge } from '../api/mfa';
import { useAuth } from '../context/AuthContext';
import { useFieldErrors } from '../hooks/useFieldErrors';
import AuthLayout from '../layout/AuthLayout';
import { Alert, Button, Input, useToast } from '../components/ui';

/**
 * 031 (MVP v1.26 §6 rule 25; spec US6): the e-mailed invitation. The person chooses a password and lands signed in —
 * or, for an Owner or Admin who needs one, sets up the second factor first. A used, replaced or expired link says to ask
 * the clinic for a new one.
 */
export default function AcceptInvitation() {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const toast = useToast();
  const { login } = useAuth();
  const [params] = useSearchParams();
  const token = params.get('token') ?? '';
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [mismatch, setMismatch] = useState<string | undefined>();
  const [invalid, setInvalid] = useState(!token);
  const [loading, setLoading] = useState(false);
  const { fieldErrors, banner, setFromError, clearField, reset } = useFieldErrors();
  // 035 (MVP v1.31 §6 rule 32): a person who already has an account signs in to join — no new password.
  const [info, setInfo] = useState<publicApi.InvitationInfo | null>(null);
  useEffect(() => {
    if (!token) return;
    let live = true;
    publicApi
      .invitationInfo(token)
      .then((next) => live && setInfo(next))
      .catch((err: unknown) => {
        if (live && isApiError(err) && err.status === 404) setInvalid(true);
      });
    return () => {
      live = false;
    };
  }, [token]);
  const existing = info?.existing_account === true;
  const clinicName = info ? (i18n.language.startsWith('ar') && info.organization.name_ar ? info.organization.name_ar : info.organization.name) : '';

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    reset();
    if (!existing && password !== confirm) {
      setMismatch(t('auth.passwords_mismatch'));
      return;
    }
    setMismatch(undefined);
    setLoading(true);
    try {
      const result = await publicApi.acceptInvitation(token, password);
      if (isChallenge(result)) {
        if (result.challenge === 'factor_setup') navigate('/factor-setup', { replace: true, state: { challenge_token: result.challenge_token } });
        else navigate('/login', { replace: true, state: { challenge: result } });
        return;
      }
      login(result);
      toast.show({ variant: 'success', message: t('invite.welcome') });
      navigate('/dashboard', { replace: true });
    } catch (err) {
      if (isApiError(err) && err.fieldErrors.token) setInvalid(true);
      else setFromError(err);
    } finally {
      setLoading(false);
    }
  };

  if (invalid) {
    return (
      <AuthLayout
        title={t('invite.invalid_title')}
        footer={
          <Link to="/login" className="text-primary hover:underline">
            {t('auth.back_to_login')}
          </Link>
        }
      >
        <Alert variant="error">{t('invite.invalid_body')}</Alert>
      </AuthLayout>
    );
  }

  if (existing) {
    return (
      <AuthLayout
        title={t('invite.existing_title', { clinic: clinicName })}
        footer={
          <Link to="/forgot-password" className="text-primary hover:underline">
            {t('login.forgot_password')}
          </Link>
        }
      >
        <form className="space-y-ds-5" onSubmit={submit} noValidate>
          <p className="text-md text-text-secondary">{t('invite.existing_hint', { clinic: clinicName })}</p>
          {banner && <Alert variant="error">{banner}</Alert>}
          <Input
            type="password" revealable
            name="password"
            autoComplete="current-password"
            required
            dir="ltr"
            label={t('login.password')}
            value={password}
            error={fieldErrors.password}
            onChange={(e) => {
              setPassword(e.target.value);
              clearField('password');
            }}
          />
          <Button type="submit" isLoading={loading} className="w-full">
            {t('invite.existing_submit')}
          </Button>
        </form>
      </AuthLayout>
    );
  }

  return (
    <AuthLayout title={t('invite.title')}>
      <form className="space-y-ds-5" onSubmit={submit} noValidate>
        <p className="text-md text-text-secondary">{t('invite.hint')}</p>
        {banner && <Alert variant="error">{banner}</Alert>}
        <Input
          type="password" revealable
          name="password"
          autoComplete="new-password"
          required
          dir="ltr"
          label={t('invite.password')}
          hint={t('signup.password_hint')}
          value={password}
          error={fieldErrors.password}
          onChange={(e) => {
            setPassword(e.target.value);
            clearField('password');
            setMismatch(undefined);
          }}
        />
        <Input
          type="password" revealable
          name="confirm"
          autoComplete="new-password"
          required
          dir="ltr"
          label={t('auth.confirm_password')}
          value={confirm}
          error={mismatch}
          onChange={(e) => {
            setConfirm(e.target.value);
            setMismatch(undefined);
          }}
        />
        <Button type="submit" isLoading={loading} className="w-full">
          {t('invite.submit')}
        </Button>
      </form>
    </AuthLayout>
  );
}
