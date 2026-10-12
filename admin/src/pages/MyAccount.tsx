import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Alert, Badge, Button, Card, DetailCard, DetailRow, Input, PageHeader, useToast } from '@clinic/ui';
import { useAuth } from '../context/AuthContext';
import * as authApi from '../api/auth';
import { useFieldErrors } from '../hooks/useFieldErrors';
import RecoveryCodes from '../components/RecoveryCodes';

/** My account: who I am, the password, the recovery codes (how many are left; regenerate) and sign out. */
export default function MyAccount() {
  const { t } = useTranslation();
  const toast = useToast();
  const { admin, recoveryCodesLeft, setRecoveryCodesLeft, signOut } = useAuth();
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

  if (!admin) return null;

  return (
    <>
      <PageHeader title={t('account.title')} />
      <div className="grid gap-ds-5 lg:grid-cols-2">
        <DetailCard title={t('account.profile')}>
          <DetailRow label={t('account.name')} value={admin.name} />
          <DetailRow label={t('account.email')} value={<span dir="ltr">{admin.email}</span>} />
          <DetailRow label={t('account.role')} value={<Badge variant="primary">{t(`roles.${admin.role}`)}</Badge>} />
        </DetailCard>

        <Card title={t('account.password')}>
          <form className="space-y-ds-4" onSubmit={changePassword} noValidate>
            {banner && <Alert variant="error">{banner}</Alert>}
            <Input
              type="password"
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
              type="password"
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
