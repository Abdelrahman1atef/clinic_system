import { useEffect, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../context/AuthContext';
import * as authApi from '../api/auth';
import { useFieldErrors } from '../hooks/useFieldErrors';
import AuthLayout from '../layout/AuthLayout';
import { Alert, Button, Input } from '../components/ui';

export default function Login() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const { t } = useTranslation();
  const { login, isAuthenticated } = useAuth();
  const navigate = useNavigate();
  const { fieldErrors, banner, setFromError, clearField, reset } = useFieldErrors();

  useEffect(() => {
    if (isAuthenticated) navigate('/dashboard');
  }, [isAuthenticated, navigate]);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    reset();
    setLoading(true);
    try {
      const result = await authApi.login(email, password);
      login(result.token, result.user);
    } catch (err) {
      setFromError(err);
    } finally {
      setLoading(false);
    }
  };

  return (
    <AuthLayout title={t('login.title')}>
      <form className="space-y-ds-5" onSubmit={handleSubmit} noValidate>
        {banner && (
          <Alert variant="error" className="text-center">
            {banner}
          </Alert>
        )}

        <Input
          type="email"
          name="email"
          required
          label={t('login.email')}
          value={email}
          error={fieldErrors.email}
          onChange={(e) => {
            setEmail(e.target.value);
            clearField('email');
          }}
        />

        <Input
          type="password"
          name="password"
          required
          label={t('login.password')}
          value={password}
          error={fieldErrors.password}
          onChange={(e) => {
            setPassword(e.target.value);
            clearField('password');
          }}
        />

        <Button type="submit" isLoading={loading} className="w-full">
          {loading ? t('login.signing_in') : t('login.sign_in')}
        </Button>
      </form>
    </AuthLayout>
  );
}
