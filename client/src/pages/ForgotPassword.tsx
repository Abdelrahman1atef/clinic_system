import { useState, type FormEvent } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import * as authApi from '../api/auth';
import { useFieldErrors } from '../hooks/useFieldErrors';
import AuthLayout from '../layout/AuthLayout';
import { Alert, Button, Input } from '../components/ui';

/** Spec §6 forgot-password: the response is identical whether or not the account exists. */
export default function ForgotPassword() {
  const { t } = useTranslation();
  const location = useLocation();
  // 014 S005-3a: the email typed on the sign-in page comes along (router state, never the URL).
  const [email, setEmail] = useState(() => (location.state as { email?: string } | null)?.email ?? '');
  const [loading, setLoading] = useState(false);
  const [sent, setSent] = useState(false);
  const { fieldErrors, banner, setFromError, clearField, reset } = useFieldErrors();

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    reset();
    setLoading(true);
    try {
      await authApi.forgotPassword(email);
      setSent(true);
    } catch (err) {
      setFromError(err);
    } finally {
      setLoading(false);
    }
  };

  return (
    <AuthLayout
      title={t('auth.forgot_title')}
      footer={
        <Link to="/login" className="text-primary hover:underline">
          {t('auth.back_to_login')}
        </Link>
      }
    >
      {sent ? (
        <Alert variant="success">{t('auth.sent_hint')}</Alert>
      ) : (
        <form className="space-y-ds-5" onSubmit={handleSubmit} noValidate>
          <p className="text-md text-text-secondary">{t('auth.forgot_hint')}</p>
          {banner && <Alert variant="error">{banner}</Alert>}
          <Input
            type="email"
            name="email"
            autoComplete="username"
            required
            dir="ltr"
            label={t('login.email')}
            value={email}
            error={fieldErrors.email}
            onChange={(e) => {
              setEmail(e.target.value);
              clearField('email');
            }}
          />
          <Button type="submit" isLoading={loading} className="w-full">
            {t('auth.send_link')}
          </Button>
        </form>
      )}
    </AuthLayout>
  );
}
