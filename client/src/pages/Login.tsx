import { useEffect, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { Stethoscope } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../context/AuthContext';
import * as authApi from '../api/auth';
import { useFieldErrors } from '../hooks/useFieldErrors';
import { Input } from '../components/ui/Input';
import { Button } from '../components/ui/Button';
import { Alert } from '../components/ui/Alert';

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
    <div className="min-h-screen bg-gray-50 flex flex-col justify-center py-12 sm:px-6 lg:px-8">
      <div className="sm:mx-auto sm:w-full sm:max-w-md flex flex-col items-center">
        <div className="bg-blue-600 p-3 rounded-full text-white">
          <Stethoscope size={32} />
        </div>
        <h2 className="mt-6 text-center text-3xl font-extrabold text-gray-900">{t('login.title')}</h2>
      </div>

      <div className="mt-8 sm:mx-auto sm:w-full sm:max-w-md">
        <div className="bg-white py-8 px-4 shadow sm:rounded-lg sm:px-10">
          <form className="space-y-6" onSubmit={handleSubmit} noValidate>
            {banner && <Alert variant="error" className="text-center">{banner}</Alert>}

            <Input
              type="email"
              name="email"
              required
              label={t('login.email')}
              value={email}
              error={fieldErrors.email}
              onChange={(e) => { setEmail(e.target.value); clearField('email'); }}
            />

            <Input
              type="password"
              name="password"
              required
              label={t('login.password')}
              value={password}
              error={fieldErrors.password}
              onChange={(e) => { setPassword(e.target.value); clearField('password'); }}
            />

            <Button type="submit" isLoading={loading} className="w-full">
              {loading ? t('login.signing_in') : t('login.sign_in')}
            </Button>
          </form>
        </div>
      </div>
    </div>
  );
}
