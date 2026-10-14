import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import * as communicationApi from '../../api/communication';
import { Alert, Badge, Card, Skeleton } from '../ui';
import { CHANNELS, CHANNEL_ICONS, channelLabelKey, CHANNEL_STATUS_VARIANTS } from './channels';
import ConnectWhatsAppButton from './ConnectWhatsAppButton';

/**
 * 027 (MVP v1.22 §25 P3): the clinic's own sender per channel — its status, the number or address messages leave from,
 * the last error — and *Connect WhatsApp* when the platform offers Meta's Embedded Signup. A clinic that cannot connect
 * itself is told to ask support. Credentials are never shown.
 */
export default function ChannelsCard({ onChanged }: { onChanged: () => void }) {
  const { t } = useTranslation();
  const [data, setData] = useState<communicationApi.ClinicChannels | null>(null);
  const [failed, setFailed] = useState(false);

  const load = useCallback(() => {
    communicationApi
      .getChannels()
      .then((d) => {
        setData(d);
        setFailed(false);
      })
      .catch(() => setFailed(true));
  }, []);
  useEffect(load, [load]);

  if (failed) return <Alert variant="error">{t('communication.channels.load_failed')}</Alert>;
  if (!data) return <Skeleton />;
  const whatsapp = data.items.find((i) => i.channel === 'whatsapp');

  return (
    <Card title={t('communication.channels.title')} aria-label={t('communication.channels.title')}>
      <div className="flex flex-col gap-ds-4">
        <p className="text-sm text-text-secondary">{t('communication.channels.hint')}</p>
        <ul className="flex flex-col gap-ds-3">
          {CHANNELS.map((channel) => {
            const item = data.items.find((i) => i.channel === channel);
            if (!item) return null;
            const Icon = CHANNEL_ICONS[channel];
            return (
              <li key={channel} className="flex flex-wrap items-center gap-ds-3" data-testid={`clinic-channel-${channel}`}>
                <Icon className="h-4 w-4 text-text-secondary" aria-hidden="true" />
                <span className="text-md font-medium text-text">{t(channelLabelKey(channel))}</span>
                <Badge variant={CHANNEL_STATUS_VARIANTS[item.status]}>{t(`communication.channels.statuses.${item.status}`)}</Badge>
                {item.sender ? <span className="text-sm text-text-secondary" dir="ltr">{item.sender}</span> : null}
                {item.last_error ? <span className="text-sm text-danger">{item.last_error}</span> : null}
              </li>
            );
          })}
        </ul>
        {whatsapp && whatsapp.status !== 'connected' ? (
          data.embedded_signup ? (
            <ConnectWhatsAppButton
              config={data.embedded_signup}
              onConnected={() => {
                load();
                onChanged();
              }}
            />
          ) : (
            <p className="text-sm text-text-secondary">{t('communication.channels.ask_support')}</p>
          )
        ) : null}
      </div>
    </Card>
  );
}
