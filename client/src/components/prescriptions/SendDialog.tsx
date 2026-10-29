import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Send } from 'lucide-react';
import { isApiError } from '../../api/client';
import type { Message } from '../../api/messages';
import { prescriptionsApi, type SendPreview } from '../../api/prescriptions';
import { Alert, Button, Modal, SegmentedControl, Skeleton, useToast } from '../ui';
import { CHANNELS, CHANNEL_ICONS, channelLabelKey } from '../messages/channels';
import { CHANNEL_BLOCK_KEYS, channelBlock, firstAllowedChannel } from '../messages/send';
import type { MessageChannelName } from '../messages/placeholders';

export interface SendDialogProps {
  open: boolean;
  /** The issued prescription sent. */
  prescription: { id: string; number: string | null };
  onClose: () => void;
  onSent?: (message: Message) => void;
}

/**
 * 053 phase 1b (MVP v1.51 §28 RX17, SC-006): *Send to patient* — the issued prescription as text on the clinic's channel (no
 * attachment, no link): the channels the patient can receive on (a blocked one says why), the text as the patient will read it
 * (number, the drugs on one line, verification code, doctor) and *Send*. Opened with the first channel that can carry it, so the
 * front desk hands it over in two clicks (chip → *Send* → *Send*).
 */
export function SendDialog({ open, prescription, onClose, onSent }: SendDialogProps) {
  const { t } = useTranslation();
  const toast = useToast();
  const [channel, setChannel] = useState<MessageChannelName>('whatsapp');
  const [preview, setPreview] = useState<SendPreview | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // The preview of a channel; on opening, the first channel the patient can receive on is chosen.
  const load = async (wanted: MessageChannelName, pickFirst: boolean) => {
    setLoading(true);
    setError(null);
    try {
      let result = await prescriptionsApi.sendPreview(prescription.id, wanted);
      const first = pickFirst ? firstAllowedChannel(result.channels) : null;
      if (first && first !== wanted) {
        result = await prescriptionsApi.sendPreview(prescription.id, first);
        setChannel(first);
      } else setChannel(wanted);
      setPreview(result);
    } catch (err) {
      setError(isApiError(err) ? err.message : t('errors.unexpected'));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (open) void load('whatsapp', true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, prescription.id]);

  const block = preview ? channelBlock(preview.channels[channel]) : null;
  const canSend = !!preview && !loading && !block && !preview.template_missing && preview.unfilled.length === 0 && preview.patient_active;

  const send = async () => {
    setBusy(true);
    setError(null);
    try {
      const message = await prescriptionsApi.send(prescription.id, channel);
      toast.show({ variant: 'success', message: t('prescriptions.send.sent', { number: prescription.number ?? '' }) });
      onSent?.(message);
      onClose();
    } catch (err) {
      setError(isApiError(err) ? err.message : t('errors.unexpected'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={t('prescriptions.send.title', { number: prescription.number ?? '' })}
      size="md"
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            {t('common.cancel')}
          </Button>
          <Button isLoading={busy} disabled={!canSend} onClick={() => void send()} data-testid="send-prescription">
            <Send className="h-4 w-4" aria-hidden="true" />
            {t('prescriptions.send.send')}
          </Button>
        </>
      }
    >
      <div className="space-y-ds-4" data-testid="prescription-send-dialog">
        {error && <Alert variant="error">{error}</Alert>}
        <SegmentedControl<MessageChannelName>
          name="prescription-send-channel"
          label={t('prescriptions.send.channel')}
          value={channel}
          disabled={loading || busy}
          onChange={(value) => value && value !== channel && void load(value, false)}
          options={CHANNELS.map((value) => {
            const Icon = CHANNEL_ICONS[value];
            return { value, label: t(channelLabelKey(value)), icon: <Icon className="h-4 w-4" aria-hidden="true" />, disabled: !!preview && channelBlock(preview.channels[value]) !== null };
          })}
        />
        {loading && <Skeleton variant="block" />}
        {!loading && preview && (
          <>
            {block && <Alert variant="warning">{t(CHANNEL_BLOCK_KEYS[block])}</Alert>}
            {preview.template_missing && <Alert variant="warning">{t('prescriptions.send.no_template')}</Alert>}
            {!preview.patient_active && <Alert variant="warning">{t('prescriptions.send.patient_inactive')}</Alert>}
            {preview.recipient && (
              <p className="text-sm text-text-secondary">
                {t('prescriptions.send.to')} <span dir="ltr" className="font-medium text-text">{preview.recipient}</span>
              </p>
            )}
            {!preview.template_missing && (
              <p dir="auto" className="whitespace-pre-wrap rounded-md border border-border bg-surface-subtle p-ds-3 text-md text-text" data-testid="prescription-send-text">
                {preview.body}
              </p>
            )}
            <p className="text-sm text-text-secondary">{t('prescriptions.send.hint')}</p>
          </>
        )}
      </div>
    </Modal>
  );
}

export default SendDialog;
