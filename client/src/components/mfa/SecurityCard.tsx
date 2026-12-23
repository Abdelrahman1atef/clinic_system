import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { KeyRound, ShieldCheck, ShieldOff } from 'lucide-react';
import { Alert, Badge, Button, Input, Skeleton, useToast } from '../ui';
import { useAuth } from '../../context/AuthContext';
import { useFieldErrors } from '../../hooks/useFieldErrors';
import * as mfaApi from '../../api/mfa';
import EnrolFlow from './EnrolFlow';
import RecoveryCodes from './RecoveryCodes';

type Mode = { kind: 'idle' } | { kind: 'enrol' } | { kind: 'code'; action: 'regenerate' | 'disable' } | { kind: 'codes'; codes: string[] };

/**
 * 028 (MVP v1.23 §6 rule 22, FR-031, FR-034): *My account → Security* — the user's own two-step sign-in: status, *Turn on*,
 * *New recovery codes* and *Turn off* (hidden where the factor is required). New recovery codes and turning it off ask for a
 * current authenticator code.
 */
export default function SecurityCard() {
  const { t } = useTranslation();
  const toast = useToast();
  const { user, updateUser } = useAuth();
  const [status, setStatus] = useState<mfaApi.FactorStatus | null>(null);
  const [mode, setMode] = useState<Mode>({ kind: 'idle' });
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const { fieldErrors, banner, setFromError, clearField, reset } = useFieldErrors();

  const refresh = useCallback(async () => {
    try {
      const next = await mfaApi.getStatus();
      setStatus(next);
      updateUser({ mfa: { enrolled: next.enrolled, required: next.required } });
      setLoadError(false);
    } catch {
      setLoadError(true);
    }
  }, [updateUser]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const backToIdle = () => {
    setMode({ kind: 'idle' });
    setCode('');
    reset();
  };

  const submitCode = async (event: FormEvent) => {
    event.preventDefault();
    if (mode.kind !== 'code') return;
    reset();
    setBusy(true);
    try {
      if (mode.action === 'regenerate') {
        setMode({ kind: 'codes', codes: await mfaApi.regenerateRecoveryCodes(code.trim()) });
      } else {
        await mfaApi.turnOff(code.trim());
        toast.show({ variant: 'success', message: t('mfa.turned_off') });
        backToIdle();
      }
      setCode('');
      await refresh();
    } catch (err) {
      setFromError(err);
    } finally {
      setBusy(false);
    }
  };

  if (loadError) return <Alert variant="error">{t('errors.unexpected')}</Alert>;
  if (!status) return <Skeleton />;

  // 079 (owner decision, 2026-12-23): a local installation has no second factor, so this card must not offer to set one up - a control that reports a
  // state the product does not have is worse than no control. An account that enrolled on an older build keeps the card with only *Turn off*, because
  // hiding it outright would leave a factor nobody can remove.
  const canEnrol = user?.capabilities?.mfa !== false;
  if (!canEnrol && !status.enrolled) return null;

  if (mode.kind === 'enrol') {
    return (
      <EnrolFlow
        load={mfaApi.startSetup}
        confirm={mfaApi.confirmSetup}
        doneLabel={t('mfa.done')}
        onDone={() => {
          backToIdle();
          void refresh();
        }}
      />
    );
  }

  if (mode.kind === 'codes') {
    return <RecoveryCodes codes={mode.codes} confirmLabel={t('mfa.done')} onConfirmed={backToIdle} />;
  }

  if (mode.kind === 'code') {
    return (
      <form className="space-y-ds-4" onSubmit={submitCode} noValidate>
        <p className="text-md text-text-secondary">{mode.action === 'regenerate' ? t('mfa.regenerate_hint') : t('mfa.turn_off_hint')}</p>
        {banner && <Alert variant="error">{banner}</Alert>}
        <Input
          name="code"
          inputMode="numeric"
          autoComplete="one-time-code"
          required
          dir="ltr"
          maxLength={6}
          label={t('mfa.code')}
          value={code}
          error={fieldErrors.code}
          onChange={(e) => {
            setCode(e.target.value);
            clearField('code');
          }}
        />
        <div className="flex justify-end gap-ds-3">
          <Button type="button" variant="secondary" onClick={backToIdle}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" variant={mode.action === 'disable' ? 'danger' : 'primary'} isLoading={busy}>
            {mode.action === 'regenerate' ? t('mfa.new_codes') : t('mfa.turn_off')}
          </Button>
        </div>
      </form>
    );
  }

  return (
    <div className="space-y-ds-4">
      <div className="flex items-center justify-between gap-ds-3">
        <div>
          <p className="text-md font-medium text-text">{t('mfa.title')}</p>
          <p className="text-sm text-text-secondary">{status.enrolled ? t('mfa.codes_left', { count: status.recovery_codes_left }) : t('mfa.off_hint')}</p>
        </div>
        <Badge variant={status.enrolled ? 'success' : 'neutral'}>{status.enrolled ? t('mfa.on') : t('mfa.off')}</Badge>
      </div>
      {status.required && <Alert variant="info">{t('mfa.required_note')}</Alert>}
      <div className="flex flex-wrap gap-ds-3">
        {!status.enrolled ? (
          canEnrol && (
            <Button onClick={() => setMode({ kind: 'enrol' })}>
              <ShieldCheck className="h-4 w-4" aria-hidden="true" />
              {t('mfa.turn_on')}
            </Button>
          )
        ) : (
          <>
            <Button variant="secondary" onClick={() => setMode({ kind: 'code', action: 'regenerate' })}>
              <KeyRound className="h-4 w-4" aria-hidden="true" />
              {t('mfa.new_codes')}
            </Button>
            {!status.required && (
              <Button variant="ghost" onClick={() => setMode({ kind: 'code', action: 'disable' })}>
                <ShieldOff className="h-4 w-4" aria-hidden="true" />
                {t('mfa.turn_off')}
              </Button>
            )}
          </>
        )}
      </div>
    </div>
  );
}
