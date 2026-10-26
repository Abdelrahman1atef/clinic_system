import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Copy } from 'lucide-react';
import { Button, Input, Modal } from '@clinic/ui';
import type { ChannelWebhook } from '../api/tenants';

/**
 * 044 (MVP v1.42 §25 P20; audit 2026-10-25 MSG-01): the webhook a hand-connected WhatsApp number's own Meta app must post
 * to — its STOP replies and delivery reports never arrive otherwise. Shown right after saving the number and again from
 * the *Webhook* action (channels:write, a fresh code); the verify token is the address's own random part, never a
 * credential.
 */
export default function ChannelWebhookDialog({ webhook, onClose }: { webhook: ChannelWebhook | null; onClose: () => void }) {
  const { t } = useTranslation();
  const [copied, setCopied] = useState<'url' | 'verify_token' | null>(null);

  const copy = async (field: 'url' | 'verify_token') => {
    if (!webhook) return;
    try {
      await navigator.clipboard.writeText(webhook[field]);
      setCopied(field);
    } catch {
      setCopied(null);
    }
  };

  const close = () => {
    setCopied(null);
    onClose();
  };

  return (
    <Modal open={webhook !== null} onClose={close} title={t('channels.webhook_title')} size="md" footer={<Button type="button" onClick={close}>{t('channels.webhook_done')}</Button>}>
      {webhook && (
        <div className="space-y-ds-4">
          <p className="text-md text-text-secondary">{t('channels.webhook_explain')}</p>
          {(['url', 'verify_token'] as const).map((field) => (
            <div key={field} className="flex items-end gap-ds-2">
              <div className="min-w-0 flex-1">
                <Input
                  name={`webhook_${field}`}
                  readOnly
                  dir="ltr"
                  label={t(field === 'url' ? 'channels.webhook_url' : 'channels.webhook_verify_token')}
                  value={webhook[field]}
                  onFocus={(e) => e.currentTarget.select()}
                />
              </div>
              <Button type="button" variant="secondary" size="sm" onClick={() => void copy(field)}>
                <Copy className="h-4 w-4" aria-hidden="true" />
                {copied === field ? t('channels.webhook_copied') : t('channels.webhook_copy')}
              </Button>
            </div>
          ))}
          <ol className="list-decimal space-y-ds-1 ps-ds-5 text-md">
            <li>{t('channels.webhook_step_open')}</li>
            <li>{t('channels.webhook_step_paste')}</li>
            <li>{t('channels.webhook_step_subscribe')}</li>
          </ol>
        </div>
      )}
    </Modal>
  );
}
