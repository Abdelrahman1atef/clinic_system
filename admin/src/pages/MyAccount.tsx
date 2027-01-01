import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { useLocation } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Alert, Badge, Button, Card, DetailCard, DetailRow, Input, PageHeader, Skeleton, ThemeChoiceControl, useToast } from '@clinic/ui';
import { useAuth } from '../context/AuthContext';
import * as authApi from '../api/auth';
import * as passkeyApi from '../api/passkeys';
import type { Passkey } from '../api/passkeys';
import { isApiError } from '../api/client';
import { useFieldErrors } from '../hooks/useFieldErrors';
import RecoveryCodes from '../components/RecoveryCodes';
import { dateLocale } from '@clinic/ui/date-locale';

/**
 * My account: who I am, the theme (030), the password, the passkeys (028 US10: add with a name, list, remove), the recovery codes (how many
 * are left; regenerate) and sign out. After a code was accepted as recovery under *passkey required*, a notice asks to
 * register a passkey.
 */
export default function MyAccount() {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const { admin, recoveryCodesLeft, setRecoveryCodesLeft, signOut, setTheme } = useAuth();
  const { fieldErrors, banner, setFromError, clearField, reset } = useFieldErrors();

  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [saving, setSaving] = useState(false);
  const [newCodes, setNewCodes] = useState<string[] | null>(null);
  const [codesBusy, setCodesBusy] = useState(false);
  const [codesError, setCodesError] = useState<string | null>(null);

  const changePassword = async (event: FormEvent) => {
    event.preventDefault();
    reset();
    setSaving(true);
    try {
      await authApi.changePassword(current, next);
      setCurrent('');
      setNext('');
      toast.show({ variant: 'success', message: t('account.password_changed') });
    } catch (err) {
      setFromError(err);
    } finally {
      setSaving(false);
    }
  };

  const regenerate = async () => {
    setCodesError(null);
    setCodesBusy(true);
    try {
      const codes = await authApi.regenerateRecoveryCodes();
      setNewCodes(codes);
      setRecoveryCodesLeft(codes.length);
    } catch (err) {
      setCodesError(err instanceof Error ? err.message : t('errors.unexpected', { reference: '' }));
    } finally {
      setCodesBusy(false);
    }
  };

  const location = useLocation();
  const asksForPasskey = !!(location.state as { registerPasskey?: boolean } | null)?.registerPasskey;
  const [passkeys, setPasskeys] = useState<Passkey[] | null>(null);
  const [passkeyName, setPasskeyName] = useState('');
  const [passkeyBusy, setPasskeyBusy] = useState<string | null>(null);
  const [passkeyError, setPasskeyError] = useState<string | null>(null);
  const supported = passkeyApi.isSupported();

  const loadPasskeys = useCallback(
    () =>
      passkeyApi
        .list()
        .then(setPasskeys)
        .catch((err: unknown) => setPasskeyError(isApiError(err) ? err.message : t('errors.unexpected', { reference: '' }))),
    [t]
  );
  useEffect(() => {
    void loadPasskeys();
  }, [loadPasskeys]);

  const addPasskey = async (event: FormEvent) => {
    event.preventDefault();
    if (!passkeyName.trim()) return setPasskeyError(t('passkeys.name_required'));
    setPasskeyError(null);
    setPasskeyBusy('add');
    try {
      await passkeyApi.add(passkeyName.trim());
      setPasskeyName('');
      toast.show({ variant: 'success', message: t('passkeys.added') });
      await loadPasskeys();
    } catch (err) {
      // A cancelled browser prompt is not an error worth a banner.
      if (!(err instanceof Error && err.name === 'NotAllowedError')) setPasskeyError(isApiError(err) ? err.message : t('passkeys.failed'));
    } finally {
      setPasskeyBusy(null);
    }
  };

  const removePasskey = async (passkey: Passkey) => {
    setPasskeyError(null);
    setPasskeyBusy(passkey.id);
    try {
      await passkeyApi.remove(passkey.id);
      toast.show({ variant: 'success', message: t('passkeys.removed') });
      await loadPasskeys();
    } catch (err) {
      setPasskeyError(isApiError(err) ? err.message : t('passkeys.failed'));
    } finally {
      setPasskeyBusy(null);
    }
  };

  const when = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString(dateLocale(i18n.language)) : t('passkeys.never_used'));

  if (!admin) return null;

  return (
    <>
      <PageHeader title={t('account.title')} />
      <div className="grid grid-cols-1 gap-ds-5 lg:grid-cols-2">
        <DetailCard title={t('account.profile')}>
          <DetailRow label={t('account.name')} value={admin.name} />
          <DetailRow label={t('account.email')} value={<span dir="ltr">{admin.email}</span>} />
          <DetailRow label={t('account.role')} value={<Badge variant="primary">{t(`roles.${admin.role}`)}</Badge>} />
        </DetailCard>

        {/* 030 (FR-009): the console theme, saved on this account. */}
        <Card title={t('theme.label')}>
          <ThemeChoiceControl value={admin.theme ?? 'system'} onChange={setTheme} size="md" />
        </Card>

        <Card title={t('account.password')}>
          <form className="space-y-ds-4" onSubmit={changePassword} noValidate>
            {banner && <Alert variant="error">{banner}</Alert>}
            <Input
              type="password" revealable
              name="current_password"
              autoComplete="current-password"
              required
              label={t('account.current_password')}
              value={current}
              error={fieldErrors.current_password}
              onChange={(e) => {
                setCurrent(e.target.value);
                clearField('current_password');
              }}
            />
            <Input
              type="password" revealable
              name="new_password"
              autoComplete="new-password"
              required
              label={t('account.new_password')}
              hint={t('invite.password_hint')}
              value={next}
              error={fieldErrors.new_password}
              onChange={(e) => {
                setNext(e.target.value);
                clearField('new_password');
              }}
            />
            <Button type="submit" isLoading={saving}>
              {t('account.change_password')}
            </Button>
          </form>
        </Card>

        <Card title={t('passkeys.title')} className="lg:col-span-2">
          <div className="space-y-ds-4">
            {asksForPasskey && <Alert variant="warning">{t('passkeys.register_now')}</Alert>}
            <p className="text-md text-text-secondary">{t('passkeys.explain')}</p>
            {passkeyError && <Alert variant="error">{passkeyError}</Alert>}
            {passkeys === null ? (
              <Skeleton />
            ) : passkeys.length === 0 ? (
              <p className="text-md text-text-secondary">{t('passkeys.none')}</p>
            ) : (
              <ul className="divide-y divide-border rounded-md border border-border">
                {passkeys.map((passkey) => (
                  <li key={passkey.id} className="flex flex-wrap items-center justify-between gap-ds-3 p-ds-4">
                    <div>
                      <span className="font-medium">{passkey.name}</span>
                      {passkey.backup_eligible && (
                        <Badge variant="secondary" className="ms-ds-2">
                          {t('passkeys.synced')}
                        </Badge>
                      )}
                      <span className="block text-sm text-text-secondary">
                        {t('passkeys.added_on', { date: when(passkey.created_at) })} · {t('passkeys.last_used', { date: when(passkey.last_used_at) })}
                      </span>
                    </div>
                    <Button type="button" size="sm" variant="danger" disabled={passkeyBusy === passkey.id} onClick={() => void removePasskey(passkey)}>
                      {t('passkeys.remove')}
                    </Button>
                  </li>
                ))}
              </ul>
            )}
            {supported ? (
              <form className="flex flex-wrap items-end gap-ds-3" onSubmit={addPasskey} noValidate>
                <Input name="passkey_name" maxLength={60} label={t('passkeys.name')} hint={t('passkeys.name_hint')} value={passkeyName} onChange={(e) => setPasskeyName(e.target.value)} />
                <Button type="submit" variant="secondary" isLoading={passkeyBusy === 'add'}>
                  {t('passkeys.add')}
                </Button>
              </form>
            ) : (
              <Alert variant="info">{t('passkeys.unsupported')}</Alert>
            )}
          </div>
        </Card>

        <Card title={t('recovery.title')} className="lg:col-span-2">
          {newCodes ? (
            <RecoveryCodes codes={newCodes} confirmLabel={t('recovery.done')} onConfirmed={() => setNewCodes(null)} />
          ) : (
            <div className="space-y-ds-4">
              <p className="text-md text-text-secondary">{t('account.codes_left', { count: recoveryCodesLeft ?? 0 })}</p>
              {codesError && <Alert variant="error">{codesError}</Alert>}
              <Button type="button" variant="secondary" isLoading={codesBusy} onClick={() => void regenerate()}>
                {t('account.regenerate')}
              </Button>
            </div>
          )}
        </Card>
      </div>
      <div className="mt-ds-6">
        <Button type="button" variant="secondary" onClick={() => void signOut()}>
          {t('nav.sign_out')}
        </Button>
      </div>
    </>
  );
}
