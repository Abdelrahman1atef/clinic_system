import { useState, type FormEvent } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import * as authApi from '../api/auth';
import { isChallenge } from '../api/mfa';
import { useAuth } from '../context/AuthContext';
import { useFieldErrors } from '../hooks/useFieldErrors';
import AuthLayout from '../layout/AuthLayout';
import { Alert, Button, Input, useToast } from '../components/ui';

/** Spec §6 reset-password: token from the emailed link, new password meeting rule 7. */
export default function ResetPassword() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { login } = useAuth();
  const toast = useToast();
  const [params] = useSearchParams();
  // §6 rule 34 (v1.39): after a first-time password the sign-in page brings the token in the router state, not the address.
  const firstTime = useLocation().state as { first?: boolean; token?: string } | null;
  const token = params.get('token') ?? firstTime?.token ?? '';
  const first = Boolean(firstTime?.first);
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [mismatch, setMismatch] = useState<string | undefined>();
  const [loading, setLoading] = useState(false);
  const { fieldErrors, banner, setFromError, clearField, reset } = useFieldErrors();

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    reset();
    if (password !== confirm) {
      setMismatch(t('auth.passwords_mismatch'));
      return;
    }
    setMismatch(undefined);
    setLoading(true);
    try {
      const result = await authApi.resetPassword(token, password);
      if (result && isChallenge(result)) {
        // 028 (FR-033): a reset never opens a session for someone with a second factor — it still needs the second step.
        if (result.challenge === 'factor_setup') navigate('/factor-setup', { replace: true, state: { challenge_token: result.challenge_token } });
        else navigate('/login', { replace: true, state: { challenge: result } });
      } else if (result) {
        // 015 S005-3b: the link proved the mailbox, so open the session instead of asking to sign in again.
        login(result);
        toast.show({ variant: 'success', message: t('auth.reset_signed_in') });
        navigate('/dashboard', { replace: true });
      } else {
        navigate('/login', { replace: true, state: { notice: t('auth.reset_success') } });
      }
    } catch (err) {
      setFromError(err);
    } finally {
      setLoading(false);
    }
  };

  return (
    <AuthLayout
      title={first ? t('auth.first_password_title') : t('auth.reset_title')}
      footer={
        <Link to="/login" className="text-primary hover:underline">
          {t('auth.back_to_login')}
        </Link>
      }
    >
      {!token ? (
        <Alert variant="error">
          {t('auth.invalid_link')}{' '}
          <Link to="/forgot-password" className="font-semibold underline">
            {t('auth.request_new_link')}
          </Link>
        </Alert>
      ) : (
        <form className="space-y-ds-5" onSubmit={handleSubmit} noValidate>
          {first && <Alert variant="info">{t('auth.first_password_hint')}</Alert>}
          <p className="text-md text-text-secondary">{t('auth.reset_hint')}</p>
          {banner && (
            <Alert variant="error">
              {banner}
              {/* 014 S005-4: a refused link (expired or used) — ask for a new one right here. */}
              {Object.keys(fieldErrors).length === 0 && (
                <>
                  {' '}
                  <Link to="/forgot-password" className="font-semibold underline">
                    {t('auth.request_new_link')}
                  </Link>
                </>
              )}
            </Alert>
          )}
          <Input
            type="password" revealable
            name="newPassword"
            autoComplete="new-password"
            required
            dir="ltr"
            label={t('auth.new_password')}
            value={password}
            error={fieldErrors.newPassword}
            onChange={(e) => {
              setPassword(e.target.value);
              clearField('newPassword');
              setMismatch(undefined);
            }}
          />
          <Input
            type="password" revealable
            name="confirmPassword"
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
            {t('auth.reset_button')}
          </Button>
        </form>
      )}
    </AuthLayout>
  );
}
