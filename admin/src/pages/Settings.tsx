import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Alert, Card, PageHeader, Skeleton, Toggle, useToast } from '@clinic/ui';
import * as settingsApi from '../api/settings';
import type { PlatformSettings } from '../api/settings';
import { isApiError } from '../api/client';
import { useAuth } from '../context/AuthContext';

/**
 * Platform settings (028 US10, contracts/ui.md *Settings*): *Passkey required* - when on, an administrator with two or
 * more passkeys signs in with a passkey, and a code sign-in is accepted only as recovery (it asks to register a new one).
 * Platform owners change it; the API asks for a fresh code.
 */
export default function Settings() {
  const { t } = useTranslation();
  const toast = useToast();
  const { can } = useAuth();
  const [settings, setSettings] = useState<PlatformSettings | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const failed = useCallback((err: unknown) => setError(isApiError(err) ? err.message : t('errors.unexpected', { reference: '' })), [t]);

  useEffect(() => {
    settingsApi.get().then(setSettings).catch(failed);
  }, [failed]);

  const change = async (passkey_required: boolean) => {
    setSaving(true);
    setError(null);
    try {
      setSettings(await settingsApi.update({ passkey_required }));
      toast.show({ variant: 'success', message: t('settings.saved') });
    } catch (err) {
      failed(err);
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <PageHeader title={t('settings.title')} />
      {error && <Alert variant="error">{error}</Alert>}
      <Card title={t('settings.passkey_required')}>
        {settings === null ? (
          <Skeleton />
        ) : (
          <div className="space-y-ds-3">
            <p className="text-md text-text-secondary">{t('settings.passkey_required_hint')}</p>
            <Toggle
              name="passkey_required"
              label={t('settings.passkey_required')}
              checked={settings.passkey_required}
              disabled={saving || !can('settings:write')}
              onChange={(on) => void change(on)}
            />
          </div>
        )}
      </Card>
    </>
  );
}
