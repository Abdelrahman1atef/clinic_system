import { useState, type FormEvent } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import * as authApi from '../api/auth';
import { useFieldErrors } from '../hooks/useFieldErrors';
import { useInstallation } from '../hooks/useInstallation';
import AuthLayout from '../layout/AuthLayout';
import { Alert, Button, Input } from '../components/ui';

/**
 * Spec §6 forgot-password: the response is identical whether or not the account exists.
 *
 * 079 (#531): on a clinic's own machine there is no mail relay, so a link that is e-mailed reaches nobody. The screen the person needs there is the
 * installation's recovery code - printed at install, written to `Configuration\recovery-code.txt`, and verified on this machine. Which of the two the
 * person gets is the installation's own answer (`useInstallation`), never a guess: the hosted build keeps the e-mail flow exactly as it is, and a
 * machine whose answer has not arrived yet shows it too, because that is the flow that cannot do harm where it does not apply.
 */
export default function ForgotPassword() {
  const installation = useInstallation();
  return installation?.profile === 'local' ? <RecoveryCodeReset codeFile={installation.recovery_code_file} /> : <EmailReset />;
}

function EmailReset() {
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

/**
 * 079 (#531): the reset a clinic can do at its own machine. The code is the credential, so nothing about the account is asked for: the code file names
 * the Owner, and a wrong code is answered as a wrong code (never as "no such account", which would be a way to ask who exists).
 *
 * On success the screen shows the code that replaced the used one. That is not decoration: the used code stops working the moment the password changes,
 * and a clinic that did not write the new one down is back to a restore from backup.
 */
function RecoveryCodeReset({ codeFile }: { codeFile?: string }) {
  const { t } = useTranslation();
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [mismatch, setMismatch] = useState<string | undefined>();
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<authApi.RecoveryResetResult | null>(null);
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
      setResult(await authApi.resetWithRecoveryCode(code, password));
    } catch (err) {
      setFromError(err);
    } finally {
      setLoading(false);
    }
  };

  return (
    <AuthLayout
      title={t('auth.recovery_title')}
      footer={
        <Link to="/login" className="text-primary hover:underline">
          {t('auth.back_to_login')}
        </Link>
      }
    >
      {result ? (
        <div className="space-y-ds-5">
          <Alert variant="success">{t('auth.recovery_done', { email: result.email })}</Alert>
          <div className="space-y-ds-2">
            <p className="text-md font-semibold text-text-primary">{t('auth.recovery_new_code_title')}</p>
            <p dir="ltr" className="rounded-ds-3 border border-ds-border bg-ds-panel px-ds-4 py-ds-3 text-center font-mono text-xl tracking-widest">
              {result.new_code}
            </p>
            <p className="text-sm text-text-secondary">{t('auth.recovery_write_down')}</p>
            <p className="text-sm text-text-secondary">{t('auth.recovery_code_where', { file: result.code_file })}</p>
          </div>
          <Link to="/login" className="text-primary hover:underline">
            {t('auth.back_to_login')}
          </Link>
        </div>
      ) : (
        <form className="space-y-ds-5" onSubmit={handleSubmit} noValidate>
          <p className="text-md text-text-secondary">{t('auth.recovery_hint')}</p>
          <p className="text-sm text-text-secondary">{t('auth.recovery_code_where', { file: codeFile ?? 'C:\\ProgramData\\Kelancare\\Configuration\\recovery-code.txt' })}</p>
          {banner && <Alert variant="error">{banner}</Alert>}
          <Input
            name="recoveryCode"
            autoComplete="off"
            required
            dir="ltr"
            label={t('auth.recovery_code')}
            value={code}
            error={fieldErrors.code}
            onChange={(e) => {
              setCode(e.target.value);
              clearField('code');
            }}
          />
          <Input
            type="password"
            revealable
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
            type="password"
            revealable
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
            {t('auth.recovery_button')}
          </Button>
          <p className="text-sm text-text-secondary">{t('auth.recovery_last_resort')}</p>
        </form>
      )}
    </AuthLayout>
  );
}
