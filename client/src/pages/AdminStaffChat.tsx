import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { MessagesSquare } from 'lucide-react';
import * as api from '../api/staffChat';
import { isApiError } from '../api/client';
import { Alert, Button, Card, PageHeader, Skeleton } from '../components/ui';
import { personNames } from '../utils/names';

export default function AdminStaffChat() {
  const { t, i18n } = useTranslation();
  const [settings, setSettings] = useState<Awaited<ReturnType<typeof api.settings>> | null>(null);
  const [loading, setLoading] = useState(true);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!loading) return;
    let active = true;
    api.settings().then((data) => {
      if (active) setSettings(data);
    }).catch(() => {
      if (active) setError(t('staffChat.error'));
    }).finally(() => {
      if (active) setLoading(false);
    });
    return () => { active = false; };
  }, [loading, t]);

  const update = async (enabled: boolean, member?: string) => {
    setPending(true);
    setError(null);
    try {
      if (member) {
        const changed = await api.setMember(member, enabled);
        setSettings((current) => current && ({
          ...current,
          members: current.members.map((person) => person.id === changed.id ? { ...person, staff_chat_enabled: changed.enabled } : person),
        }));
      } else {
        const changed = await api.setClinic(enabled);
        setSettings((current) => current && ({ ...current, enabled: changed.enabled }));
      }
    } catch (err) {
      setError(isApiError(err) ? err.message : t('staffChat.error'));
    } finally {
      setPending(false);
    }
  };

  return (
    <div className="space-y-ds-4">
      <PageHeader title={t('staffChat.settings')} icon={<MessagesSquare />} />
      {error && <Alert variant="error">{error} {!settings && (
        <Button variant="secondary" size="sm" onClick={() => { setError(null); setLoading(true); }}>{t('staffChat.retry')}</Button>
      )}</Alert>}
      {loading && <Skeleton />}
      {settings && <>
        <Card className="flex flex-wrap items-center justify-between gap-ds-3 p-ds-4">
          <p>{t(settings.enabled ? 'staffChat.clinicOn' : 'staffChat.clinicOff')}</p>
          <Button variant={settings.enabled ? 'secondary' : 'primary'} disabled={pending} onClick={() => void update(!settings.enabled)}>
            {t(settings.enabled ? 'staffChat.disableClinic' : 'staffChat.enableClinic')}
          </Button>
        </Card>
        <Card className="space-y-ds-3 p-ds-4">
          <h2 className="font-semibold">{t('staffChat.memberAccess')}</h2>
          <ul className="divide-y divide-border">
            {settings.members.map((member) => {
              const name = personNames(member, i18n.language).primary;
              const action = member.staff_chat_enabled ? 'staffChat.revoke' : 'staffChat.grant';
              return (
                <li key={member.id} className="flex flex-wrap items-center justify-between gap-ds-3 py-ds-3">
                  <span dir="auto" className="break-words">{name}</span>
                  <Button variant="secondary" size="sm" disabled={pending} onClick={() => void update(!member.staff_chat_enabled, member.id)}
                    aria-label={t(action === 'staffChat.grant' ? 'staffChat.grantNamed' : 'staffChat.revokeNamed', { name })}>
                    {t(action)}
                  </Button>
                </li>
              );
            })}
          </ul>
        </Card>
      </>}
    </div>
  );
}
