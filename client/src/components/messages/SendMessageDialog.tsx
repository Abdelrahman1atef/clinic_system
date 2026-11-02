import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Send } from 'lucide-react';
import * as messagesApi from '../../api/messages';
import * as templatesApi from '../../api/message-templates';
import { isApiError } from '../../api/client';
import { useFieldErrors } from '../../hooks/useFieldErrors';
import { Alert, Badge, Button, Input, Modal, SegmentedControl, Select, Skeleton, useToast } from '../ui';
import { SuggestedTextarea } from '../text-suggestions/SuggestedTextarea';
import { CHANNELS, CHANNEL_ICONS, channelLabelKey } from './channels';
import { useMessagesRefresh } from './messages-refresh';
import { CHANNEL_BLOCK_KEYS, channelBlock, firstAllowedChannel, pickTemplate, splitUnfilled, templatesFor, usesCustomMessage } from './send';
import { SUBJECT_LIMIT, type MessageChannelName, type MessageLanguage, type TemplateType } from './placeholders';

export interface SendMessageDialogProps {
  open: boolean;
  /** The patient is fixed; `name` is shown in the title. */
  patient: { id: string; name: string };
  /** The template type pre-selected (its default in the patient's language). */
  presetType?: TemplateType;
  /** The record the message is about — its date, amount or doctor fill the placeholders. */
  related?: messagesApi.RelatedRef | null;
  /** One line naming that record (*Appointment APT-00012 · 9 Oct 09:00*). */
  contextLabel?: string;
  onClose: () => void;
  onSent?: (message: messagesApi.Message) => void;
}

/** The live preview waits this long after the last keystroke. */
const PREVIEW_DELAY = 300;
/** The template list's *Free text* entry. */
const FREE_TEXT = '';

type Channels = Record<MessageChannelName, messagesApi.ChannelState>;

/**
 * 023 US1 (contracts/ui.md *SendMessageDialog*, MVP v1.18 §13 rules 5, 11–13 and 19): one message to one patient. The
 * channel control offers WhatsApp, SMS and e-mail — a channel the patient opted out of, has no (valid) number or
 * address for, or the server has not set up is disabled with the reason, and the first allowed one is chosen. The
 * template list shows the channel's templates, the patient's language first, with the preset type's default chosen;
 * *Free text* is the last entry. The preview is the server's (`POST /messages/preview`, debounced): the recipient, the
 * text as the patient will read it with any unfilled placeholder highlighted, and the length against the channel's
 * limit. *Send* waits for a preview of exactly what is on screen and stays disabled while a placeholder is unfilled;
 * the server's refusals (opted out, rate limits…) show in the dialog. On success: toast, `messages-changed`, close.
 * The form starts when the dialog mounts: callers mount it per opening.
 */
export function SendMessageDialog({ open, patient, presetType = 'general', related = null, contextLabel, onClose, onSent }: SendMessageDialogProps) {
  const { t } = useTranslation();
  const toast = useToast();
  const refresh = useMessagesRefresh();
  const { fieldErrors, banner, setFromError, clearField, reset } = useFieldErrors();

  const [templates, setTemplates] = useState<templatesApi.MessageTemplate[]>([]);
  const [channels, setChannels] = useState<Channels | null>(null);
  /** The patient's language (the probe preview of free text answers in it). */
  const [language, setLanguage] = useState<MessageLanguage>('ar');
  const [patientActive, setPatientActive] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [channel, setChannel] = useState<MessageChannelName | null>(null);
  const [templateId, setTemplateId] = useState(FREE_TEXT);
  /** The user picked *Free text* themselves: another channel keeps it. */
  const [freeChosen, setFreeChosen] = useState(false);
  const [customMessage, setCustomMessage] = useState('');
  const [body, setBody] = useState('');
  const [subject, setSubject] = useState('');
  const [preview, setPreview] = useState<{ key: string; data: messagesApi.MessagePreview } | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const previewed = useRef(false);

  const relatedType = related?.type;
  const relatedId = related?.id;
  const relatedRef = relatedType && relatedId ? { related: { type: relatedType, id: relatedId } } : {};

  // On opening: the active templates, and a probe preview (free text) for every channel's state and the patient's language.
  useEffect(() => {
    let cancelled = false;
    const about = relatedType && relatedId ? { related: { type: relatedType, id: relatedId } } : {};
    Promise.all([templatesApi.list({ active: 'true' }), messagesApi.preview({ patient_id: patient.id, channel: CHANNELS[0], ...about })])
      .then(([all, probe]) => {
        if (cancelled) return;
        // 024 (FR-024, MVP v1.19 §14 rule 13): marketing templates are for campaigns only — never offered here.
        // 053 phase 1b (MVP v1.51 §28 RX17): a prescription template is sent only from the prescription's own *Send* — the
        // manual message routes refuse the prescription related type.
        const list = all.filter((tpl) => tpl.type !== 'marketing' && tpl.type !== 'prescription');
        const first = firstAllowedChannel(probe.channels);
        setTemplates(list);
        setChannels(probe.channels);
        setLanguage(probe.language);
        setPatientActive(probe.patient_active);
        setChannel(first);
        if (first) setTemplateId(pickTemplate(list, first, presetType, probe.language));
      })
      .catch((err: unknown) => {
        if (!cancelled) setLoadError(isApiError(err) ? err.message : '');
      });
    return () => {
      cancelled = true;
    };
  }, [patient.id, presetType, relatedType, relatedId]);

  const template = templates.find((tpl) => tpl.id === templateId) ?? null;
  const withCustom = !!template && usesCustomMessage(template);
  const email = channel === 'email';
  const input: messagesApi.ComposeInput | null = channel
    ? {
        patient_id: patient.id,
        channel,
        ...(template ? { template_id: template.id } : { body, ...(email ? { subject } : {}) }),
        ...(withCustom ? { custom_message: customMessage } : {}),
        ...relatedRef,
      }
    : null;
  const key = input ? JSON.stringify(input) : '';

  // The live preview of what is on screen: at once the first time, then 300 ms after the last change.
  useEffect(() => {
    if (!key) return;
    let cancelled = false;
    const timer = window.setTimeout(
      () => {
        messagesApi
          .preview(JSON.parse(key) as messagesApi.ComposeInput)
          .then((data) => {
            if (cancelled) return;
            previewed.current = true;
            setPreview({ key, data });
            setChannels(data.channels);
            setPreviewError(null);
          })
          .catch((err: unknown) => {
            if (!cancelled) setPreviewError(isApiError(err) ? err.message : '');
          });
      },
      previewed.current ? PREVIEW_DELAY : 0
    );
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [key]);

  const ready = channels !== null;
  const shown = preview?.data ?? null;
  /** The preview of exactly what is on screen (null while the next one is on its way). */
  const current = preview && preview.key === key ? preview.data : null;
  const block = channel && channels ? channelBlock(channels[channel]) : null;
  const tooLong = !!current && current.length > current.limit;
  const subjectMissing = email && !!current && !current.subject?.trim();
  const canSend =
    !!current && !block && patientActive && current.unfilled.length === 0 && !tooLong && !subjectMissing && (!!template || body.trim() !== '') && !sending;

  const chooseChannel = (next: MessageChannelName | null) => {
    if (!next) return;
    setChannel(next);
    clearField('channel');
    // The same kind of template on the new channel (or the preset's), unless the user wrote freely.
    if (template) setTemplateId(pickTemplate(templates, next, template.type, template.language));
    else if (!freeChosen) setTemplateId(pickTemplate(templates, next, presetType, language));
  };

  const chooseTemplate = (id: string) => {
    setTemplateId(id);
    setFreeChosen(id === FREE_TEXT);
    clearField('template_id');
    clearField('body');
  };

  const submit = async () => {
    if (!input || !canSend) return;
    setSending(true);
    reset();
    try {
      const message = await messagesApi.send(input);
      toast.show({ variant: 'success', message: t('messages.queued_toast') });
      refresh.bump();
      onSent?.(message);
      onClose();
    } catch (err) {
      setFromError(err);
      setSending(false);
    }
  };

  const options = channel ? templatesFor(templates, channel, language, presetType) : [];
  const textDir = (lang: MessageLanguage) => (lang === 'ar' ? 'rtl' : 'ltr');

  return (
    <Modal
      open={open}
      onClose={onClose}
      size="lg"
      title={t('messages.send_title', { name: patient.name })}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>{t('common.cancel')}</Button>
          <Button isLoading={sending} disabled={!canSend} onClick={() => void submit()}>
            <Send className="h-4 w-4" aria-hidden="true" />
            {t('messages.send')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-ds-4">
        {contextLabel && <p className="text-sm text-text-secondary">{t('messages.about', { what: contextLabel })}</p>}
        {banner && <Alert variant="error">{banner}</Alert>}
        {loadError !== null && <Alert variant="error">{loadError || t('errors.unexpected')}</Alert>}
        {!ready && loadError === null && (
          <div className="flex flex-col gap-ds-2">
            <span className="sr-only">{t('common.loading')}</span>
            <Skeleton />
            <Skeleton variant="block" />
          </div>
        )}

        {ready && (
          <>
            {!patientActive && <Alert variant="warning">{t('messages.reasons.patient_inactive')}</Alert>}
            <SegmentedControl
              name="channel"
              label={t('messages.channel')}
              wrap
              value={channel}
              error={fieldErrors.channel}
              onChange={chooseChannel}
              options={CHANNELS.map((c) => {
                const Icon = CHANNEL_ICONS[c];
                const reason = channelBlock(channels[c]);
                const label = t(channelLabelKey(c));
                return {
                  value: c,
                  disabled: reason !== null,
                  icon: <Icon className="h-4 w-4" aria-hidden="true" />,
                  ariaLabel: reason ? `${label} (${t(CHANNEL_BLOCK_KEYS[reason])})` : undefined,
                  label: (
                    <span className="inline-flex flex-wrap items-baseline gap-x-ds-1">
                      <span>{label}</span>
                      {reason && <span className="text-[12px] font-normal">({t(CHANNEL_BLOCK_KEYS[reason])})</span>}
                    </span>
                  ),
                };
              })}
            />
            {!channel && <Alert variant="warning">{t('messages.no_channel')}</Alert>}

            {channel && (
              <>
                <Select
                  name="template_id"
                  label={t('messages.template')}
                  value={templateId}
                  error={fieldErrors.template_id}
                  onChange={(e) => chooseTemplate(e.target.value)}
                  options={[
                    ...options.map((tpl) => ({
                      value: tpl.id,
                      label: t('messages.template_option', { name: tpl.name, language: t(`communication.languages.${tpl.language}`) }),
                    })),
                    { value: FREE_TEXT, label: t('messages.free_text') },
                  ]}
                />
                {withCustom && (
                  <SuggestedTextarea
                    suggestions="message_text"
                    name="custom_message"
                    label={t('messages.custom_text')}
                    hint={t('messages.custom_text_hint', { placeholder: '{{custom_message}}' })}
                    rows={3}
                    // Final walk 2026-10-23: the writer's own direction — English typed into an Arabic template read ".Your results are ready".
                    dir="auto"
                    value={customMessage}
                    onValueChange={(text) => {
                      setCustomMessage(text);
                      clearField('body');
                    }}
                  />
                )}
                {!template && (
                  <>
                    {email && (
                      <Input
                        name="subject"
                        label={t('messages.subject')}
                        required
                        maxLength={SUBJECT_LIMIT}
                        dir={textDir(language)}
                        value={subject}
                        error={fieldErrors.subject}
                        onChange={(e) => {
                          setSubject(e.target.value);
                          clearField('subject');
                        }}
                      />
                    )}
                    <SuggestedTextarea
                      suggestions="message_text"
                      name="body"
                      label={t('messages.body')}
                      hint={t('messages.care_only_hint')}
                      required
                      rows={5}
                      dir={textDir(language)}
                      value={body}
                      error={fieldErrors.body}
                      onValueChange={(text) => {
                        setBody(text);
                        clearField('body');
                      }}
                    />
                  </>
                )}

                <section aria-labelledby="send-preview-title" className="rounded-md border border-border bg-table-header p-ds-4">
                  <h3 id="send-preview-title" className="mb-ds-2 text-sm font-semibold text-text">{t('messages.preview')}</h3>
                  {previewError !== null && <Alert variant="error">{previewError || t('errors.unexpected')}</Alert>}
                  {!shown && previewError === null && <Skeleton variant="block" />}
                  {shown && (
                    <div className="flex flex-col gap-ds-2" aria-busy={!current || undefined}>
                      <p className="text-sm text-text-secondary">
                        {t('messages.recipient')}: <span dir="ltr" className="tabular-nums text-text">{shown.recipient ?? '—'}</span>
                      </p>
                      {shown.body.trim() === '' && !shown.subject ? (
                        <p className="text-sm text-text-secondary">{t('messages.preview_empty')}</p>
                      ) : (
                        <div dir={textDir(shown.language)} lang={shown.language} data-testid="message-preview" className="flex flex-col gap-ds-2 text-md text-text">
                          {shown.subject && <p className="font-semibold"><Highlighted text={shown.subject} unfilled={shown.unfilled} /></p>}
                          <p className="whitespace-pre-line break-words"><Highlighted text={shown.body} unfilled={shown.unfilled} /></p>
                        </div>
                      )}
                      <p className={tooLong ? 'text-sm font-semibold text-danger-text' : 'text-sm text-text-secondary'}>
                        {t('messages.length', { length: shown.length, limit: shown.limit })}
                        {shown.length > shown.limit && <> — {t('messages.too_long', { limit: shown.limit })}</>}
                      </p>
                      {subjectMissing && <p className="text-sm text-text-secondary">{t('messages.subject_missing')}</p>}
                      {shown.unfilled.length > 0 && (
                        <div role="group" aria-label={t('messages.unfilled')} className="flex flex-col gap-ds-1">
                          <span className="text-sm font-semibold text-warning-text">{t('messages.unfilled')}</span>
                          <div className="flex flex-wrap gap-ds-2">
                            {shown.unfilled.map((name) => (
                              <Badge key={name} variant="warning">
                                <span dir="ltr">{`{{${name}}}`}</span>
                              </Badge>
                            ))}
                          </div>
                          <span className="text-sm text-text-secondary">{t('messages.unfilled_hint')}</span>
                        </div>
                      )}
                    </div>
                  )}
                </section>
              </>
            )}
          </>
        )}
      </div>
    </Modal>
  );
}

/** The preview text with its unfilled placeholders marked. */
function Highlighted({ text, unfilled }: { text: string; unfilled: readonly string[] }) {
  return (
    <>
      {splitUnfilled(text, unfilled).map((part, i) =>
        part.unfilled ? (
          <mark key={i} dir="ltr" data-unfilled="true" className="rounded-sm bg-warning-bg px-ds-1 font-semibold text-warning-text">
            {part.text}
          </mark>
        ) : (
          <span key={i}>{part.text}</span>
        )
      )}
    </>
  );
}

export default SendMessageDialog;
