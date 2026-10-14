import { useEffect, useState, type FormEvent } from 'react';
import { Navigate, useLocation, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Alert, Button, Input } from '@clinic/ui';
import { useAuth } from '../context/AuthContext';
import * as authApi from '../api/auth';
import type { SessionResult } from '../api/auth';
import { useFieldErrors } from '../hooks/useFieldErrors';
import AuthLayout from '../layout/AuthLayout';
import RecoveryCodes from '../components/RecoveryCodes';

/**
 * Draws the `otpauth://` URI as an SVG QR code built from the library's module matrix (no markup is injected); the
 * library is loaded only when this screen opens.
 */
function QrCode({ value, label }: { value: string; label: string }) {
  const [path, setPath] = useState<{ d: string; size: number } | null>(null);
  useEffect(() => {
    let cancelled = false;
    void import('qrcode-generator').then(({ default: qrcode }) => {
      if (cancelled) return;
      const qr = qrcode(0, 'M');
      qr.addData(value);
      qr.make();
      const count = qr.getModuleCount();
      const margin = 2;
      let d = '';
      for (let row = 0; row < count; row += 1) {
        for (let col = 0; col < count; col += 1) {
          if (qr.isDark(row, col)) d += `M${col + margin} ${row + margin}h1v1h-1z`;
        }
      }
      setPath({ d, size: count + margin * 2 });
    });
    return () => {
      cancelled = true;
    };
  }, [value]);
  return (
    <div className="mx-auto h-48 w-48 rounded-md border border-border bg-surface p-ds-2">
      {path && (
        <svg viewBox={`0 0 ${path.size} ${path.size}`} className="h-full w-full fill-text" role="img" aria-label={label} shapeRendering="crispEdges">
          <path d={path.d} />
        </svg>
      )}
    </div>
  );
}

/**
 * Factor set-up (forced before the first sign-in completes): scan the QR code (or type the secret) into an
 * authenticator app, confirm with the first code, then keep the ten recovery codes. Arrives with a challenge token from
 * the sign-in or the invitation screen.
 */
export default function FactorSetup() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const location = useLocation();
  const { signIn } = useAuth();
  const challenge = (location.state as { challenge_token?: string } | null)?.challenge_token;
  const { fieldErrors, banner, setFromError, reset } = useFieldErrors();

  const [setup, setSetup] = useState<{ otpauth_uri: string; secret: string } | null>(null);
  const [code, setCode] = useState('');
  const [loading, setLoading] = useState(false);
  const [session, setSession] = useState<SessionResult | null>(null);

  useEffect(() => {
    if (!challenge) return;
    let cancelled = false;
    authApi
      .factorSetup(challenge)
      .then((result) => {
        if (!cancelled) setSetup(result);
      })
      .catch((err: unknown) => {
        if (!cancelled) setFromError(err);
      });
    return () => {
      cancelled = true;
    };
  }, [challenge, setFromError]);

  if (!challenge) return <Navigate to="/sign-in" replace />;

  const confirm = async (event: FormEvent) => {
    event.preventDefault();
    reset();
    setLoading(true);
    try {
      setSession(await authApi.factorConfirm(challenge, code));
    } catch (err) {
      setFromError(err);
    } finally {
      setLoading(false);
    }
  };

  if (session) {
    return (
      <AuthLayout title={t('recovery.title')}>
        <RecoveryCodes
          codes={session.recovery_codes ?? []}
          confirmLabel={t('recovery.continue')}
          onConfirmed={() => {
            signIn(session);
            navigate('/', { replace: true });
          }}
        />
      </AuthLayout>
    );
  }

  return (
    <AuthLayout title={t('factor.title')}>
      <form className="space-y-ds-5" onSubmit={confirm} noValidate>
        <p className="text-md text-text-secondary">{t('factor.explain')}</p>
        {banner && <Alert variant="error">{banner}</Alert>}
        {setup && (
          <>
            <QrCode value={setup.otpauth_uri} label={t('factor.qr_label')} />
            <p className="text-center text-sm text-text-secondary">
              {t('factor.or_type')}{' '}
              <span dir="ltr" className="font-data tracking-wider text-text">
                {setup.secret}
              </span>
            </p>
          </>
        )}
        <Input
          name="code"
          inputMode="numeric"
          autoComplete="one-time-code"
          required
          dir="ltr"
          label={t('signin.code')}
          hint={t('factor.confirm_hint')}
          value={code}
          error={fieldErrors.code}
          onChange={(e) => setCode(e.target.value)}
        />
        <Button type="submit" isLoading={loading} disabled={!setup} className="w-full">
          {t('factor.confirm')}
        </Button>
      </form>
    </AuthLayout>
  );
}
