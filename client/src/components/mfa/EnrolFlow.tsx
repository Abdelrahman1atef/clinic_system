import { useEffect, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Alert, Button, Input } from '../ui';
import { useFieldErrors } from '../../hooks/useFieldErrors';
import type { FactorSetup } from '../../api/mfa';
import QrCode from './QrCode';
import RecoveryCodes from './RecoveryCodes';

export interface EnrolFlowProps {
  /** Fetches the secret and its link (once, on mount). */
  load: () => Promise<FactorSetup>;
  /** Sends the first code and resolves with the ten recovery codes. */
  confirm: (code: string) => Promise<string[]>;
  /** The user has saved their recovery codes. */
  onDone: () => void;
  doneLabel: string;
}

/**
 * 028 (MVP v1.23 §6 rule 22): turning the second factor on — scan the QR code (or type the key) into an authenticator app,
 * confirm with its first code, then keep the ten recovery codes (shown once). Used by the sign-in's set-up page and by
 * *My account → Security → Turn on*.
 */
export default function EnrolFlow({ load, confirm, onDone, doneLabel }: EnrolFlowProps) {
  const { t } = useTranslation();
  const { fieldErrors, banner, setFromError, clearField, reset } = useFieldErrors();
  const [setup, setSetup] = useState<FactorSetup | null>(null);
  const [code, setCode] = useState('');
  const [loading, setLoading] = useState(false);
  const [codes, setCodes] = useState<string[] | null>(null);

  useEffect(() => {
    let cancelled = false;
    load()
      .then((result) => {
        if (!cancelled) setSetup(result);
      })
      .catch((err: unknown) => {
        if (!cancelled) setFromError(err);
      });
    return () => {
      cancelled = true;
    };
    // `load` is the caller's one-shot fetch; it is read once on mount.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    reset();
    setLoading(true);
    try {
      setCodes(await confirm(code.trim()));
    } catch (err) {
      setFromError(err);
    } finally {
      setLoading(false);
    }
  };

  if (codes) return <RecoveryCodes codes={codes} confirmLabel={doneLabel} onConfirmed={onDone} />;

  return (
    <form className="space-y-ds-5" onSubmit={submit} noValidate>
      <p className="text-md text-text-secondary">{t('mfa.setup_explain')}</p>
      {banner && <Alert variant="error">{banner}</Alert>}
      {setup && (
        <>
          <QrCode value={setup.otpauth_uri} label={t('mfa.qr_label')} />
          <p className="text-center text-sm text-text-secondary">
            {t('mfa.or_type')}{' '}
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
        maxLength={6}
        label={t('mfa.code')}
        hint={t('mfa.confirm_hint')}
        value={code}
        error={fieldErrors.code}
        onChange={(e) => {
          setCode(e.target.value);
          clearField('code');
        }}
      />
      <Button type="submit" isLoading={loading} disabled={!setup} className="w-full">
        {t('mfa.confirm')}
      </Button>
    </form>
  );
}
