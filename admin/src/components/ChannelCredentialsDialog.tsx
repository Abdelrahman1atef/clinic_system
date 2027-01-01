import { useState, type ChangeEvent, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Alert, Button, Input, Modal } from '@clinic/ui';
import { isApiError } from '../api/client';
import type { ChannelCredentialsInput, ChannelName, ChannelSetting } from '../api/tenants';

const PROVIDER: Record<ChannelName, ChannelCredentialsInput['provider']> = { whatsapp: 'meta', sms: 'http', email: 'smtp' };

interface Props {
  open: boolean;
  channel: ChannelName;
  current: ChannelSetting | undefined;
  onClose: () => void;
  onSave: (input: ChannelCredentialsInput) => Promise<void>;
}

/**
 * Credentials are write-only (MVP v1.22 §25 P3): the form never shows what is stored — only the hint of the last four
 * characters beside the secret field — and it empties itself on close. Saving leaves the channel "not connected" until it
 * is verified.
 */
export default function ChannelCredentialsDialog({ open, channel, current, onClose, onSave }: Props) {
  const { t } = useTranslation();
  const [values, setValues] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [missing, setMissing] = useState<string | null>(null);
  const set = (field: string) => (e: ChangeEvent<HTMLInputElement>) => setValues((v) => ({ ...v, [field]: e.target.value }));
  const text = (field: string) => values[field] ?? '';

  const close = () => {
    setValues({});
    setError(null);
    setMissing(null);
    onClose();
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const provider = PROVIDER[channel];
    // 044 (MVP v1.42 §25 P20; audit MSG-01): without the app secret the number's webhooks (STOP replies, delivery
    // reports) cannot be checked — the server refuses it too.
    if (provider === 'meta' && !text('app_secret').trim()) {
      setMissing(t('channels.app_secret_required'));
      return;
    }
    setMissing(null);
    const credentials: Record<string, string | number> =
      provider === 'meta'
        ? { access_token: text('access_token'), app_secret: text('app_secret') }
        : provider === 'http'
          ? { api_url: text('api_url'), api_key: text('api_key') }
          : { host: text('host'), port: Number(text('port') || 587), ...(text('user') ? { user: text('user') } : {}), ...(text('password') ? { password: text('password') } : {}) };
    setBusy(true);
    setError(null);
    try {
      await onSave({
        provider,
        sender: text('sender') || null,
        ...(channel === 'sms' ? { marketing_sender: text('marketing_sender') || null } : {}),
        ...(channel === 'email' ? { reply_to: text('reply_to') || null } : {}),
        ...(channel === 'whatsapp' ? { whatsapp_phone_number_id: text('phone_number_id'), whatsapp_business_account_id: text('waba_id') || null } : {}),
        credentials,
      });
      close();
    } catch (err) {
      setError(isApiError(err) ? err.message : t('errors.unexpected', { reference: '' }));
    } finally {
      setBusy(false);
    }
  };

  const secretHint = current?.credentials_hint ? t('channels.stored_hint', { hint: current.credentials_hint }) : undefined;

  return (
    <Modal
      open={open}
      onClose={close}
      title={t('channels.credentials_title', { channel: t(`channels.names.${channel}`) })}
      size="sm"
      footer={
        <>
          <Button variant="secondary" type="button" onClick={close}>{t('common.cancel')}</Button>
          <Button type="submit" form="channel-form" isLoading={busy}>{t('common.save')}</Button>
        </>
      }
    >
      <form id="channel-form" onSubmit={submit} className="space-y-ds-4" noValidate autoComplete="off">
        <p className="text-md text-text-secondary">{t('channels.credentials_explain')}</p>
        {error && <Alert variant="error">{error}</Alert>}
        {channel === 'whatsapp' && (
          <>
            <Input name="phone_number_id" required dir="ltr" label={t('channels.phone_number_id')} value={text('phone_number_id')} onChange={set('phone_number_id')} />
            <Input name="waba_id" dir="ltr" label={t('channels.waba_id')} value={text('waba_id')} onChange={set('waba_id')} />
            <Input type="password" revealable name="access_token" required dir="ltr" label={t('channels.access_token')} hint={secretHint} value={text('access_token')} onChange={set('access_token')} autoComplete="new-password" />
            <Input type="password" revealable name="app_secret" required dir="ltr" label={t('channels.app_secret')} hint={t('channels.app_secret_hint')} error={missing ?? undefined} value={text('app_secret')} onChange={set('app_secret')} autoComplete="new-password" />
          </>
        )}
        {channel === 'sms' && (
          <>
            <Input name="api_url" required dir="ltr" label={t('channels.api_url')} hint={t('channels.api_url_hint')} value={text('api_url')} onChange={set('api_url')} />
            <Input type="password" revealable name="api_key" required dir="ltr" label={t('channels.api_key')} hint={secretHint} value={text('api_key')} onChange={set('api_key')} autoComplete="new-password" />
          </>
        )}
        {channel === 'email' && (
          <>
            <Input name="host" required dir="ltr" label={t('channels.smtp_host')} value={text('host')} onChange={set('host')} />
            <Input name="port" type="number" required dir="ltr" label={t('channels.smtp_port')} value={text('port')} onChange={set('port')} />
            <Input name="user" dir="ltr" label={t('channels.smtp_user')} value={text('user')} onChange={set('user')} autoComplete="off" />
            <Input type="password" revealable name="password" dir="ltr" label={t('channels.smtp_password')} hint={secretHint} value={text('password')} onChange={set('password')} autoComplete="new-password" />
            <Input type="email" name="reply_to" dir="ltr" label={t('channels.reply_to')} value={text('reply_to')} onChange={set('reply_to')} />
          </>
        )}
        <Input name="sender" label={t(channel === 'email' ? 'channels.sender_email' : 'channels.sender')} value={text('sender')} onChange={set('sender')} />
        {channel === 'sms' && <Input name="marketing_sender" dir="ltr" maxLength={120} label={t('channels.marketing_sender')} hint={t('channels.marketing_sender_hint')} value={text('marketing_sender')} onChange={set('marketing_sender')} />}
      </form>
    </Modal>
  );
}
