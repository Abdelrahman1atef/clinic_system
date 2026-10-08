import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Check, Megaphone } from 'lucide-react';
import * as campaignsApi from '../../api/campaigns';
import * as templatesApi from '../../api/message-templates';
import * as communicationApi from '../../api/communication';
import { isApiError } from '../../api/client';
import { useFieldErrors } from '../../hooks/useFieldErrors';
import { usePermissions } from '../../hooks/usePermissions';
import { Alert, Badge, Button, Input, Modal, SegmentedControl, Select, Skeleton, Textarea, useToast } from '../ui';
import { CHANNELS, CHANNEL_ICONS, channelLabelKey } from '../messages/channels';
import { SUBJECT_LIMIT, type MessageChannelName, type MessageLanguage } from '../messages/placeholders';
import { CAMPAIGN_EXCLUSIONS, exclusionLabelKey } from './campaignStatus';
import {
  CAMPAIGN_LANGUAGES, CUSTOM_MESSAGE_MAX, NAME_MAX, NOT_SENT, OWN_TEXT, defaultCampaignName, defaultChoice, emptyPart, marketingTemplatesFor, partComplete,
  partInputOf, partReady, partUsesCustom, previewInputOf, startIso, suggestedStart, toLocalInput, type PartDraft,
} from './campaignForm';

export interface CampaignDialogProps {
  open: boolean;
  /** The saved segment the campaign is sent to. */
  segment: { id: string; name: string };
  onClose: () => void;
}

/** contracts/ui.md: the dry run is asked 400 ms after the last change (at once the first time). */
const PREVIEW_DELAY = 400;

type Parts = Record<MessageLanguage, PartDraft>;
type StartMode = 'now' | 'later';

interface DryRun {
  key: string;
  plan?: campaignsApi.Plan;
  /** The server's refusal: its text, its fields and — for the two audience refusals — the audience. */
  error?: { message: string; fields: Record<string, string>; audience: campaignsApi.Audience | null };
}

/**
 * 024 US4 (contracts/ui.md *CampaignDialog*; MVP v1.19 §14 rules 12–14, FR-010–FR-013): one campaign to a saved segment.
 * The name is pre-filled; the channel control offers WhatsApp, SMS and e-mail — one the server has not set up is disabled
 * (*Not set up*), WhatsApp is chosen when it can be. Both languages are on the form at once (no tab to switch — §6a), each
 * with the channel's default marketing template pre-selected (or *Own text*, or not sent in that language) and the offer
 * to type. *Now* or *Later* (≤ 30 days). The dry run (debounced) shows who receives it and why the others do not, and
 * each language's text as a sample patient will read it — with the opt-out line, its length and any placeholder that
 * would be empty. The primary button names the count (**Send to N patients** / **Schedule for N patients**) and is the
 * confirmation; it is disabled at 0, while the text is incomplete or the dry run is on its way. On success: toast, the
 * dialog closes and the campaign page opens. Callers mount the dialog per opening.
 */
export function CampaignDialog({ open, segment, onClose }: CampaignDialogProps) {
  const { t } = useTranslation();
  const toast = useToast();
  const navigate = useNavigate();
  const { can } = usePermissions();
  const { fieldErrors, banner, setFromError, clearField, reset } = useFieldErrors();

  const [templates, setTemplates] = useState<templatesApi.MessageTemplate[] | null>(null);
  /** How each channel is set up (Message Templates Write only); `null` = unknown — the dry run's 409 tells. */
  const [modes, setModes] = useState<communicationApi.ChannelModes | null | undefined>(undefined);
  const [unavailable, setUnavailable] = useState<MessageChannelName[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [name, setName] = useState(() => defaultCampaignName(segment.name));
  const [channel, setChannel] = useState<MessageChannelName | null>(null);
  const [parts, setParts] = useState<Parts>({ ar: emptyPart(OWN_TEXT), en: emptyPart(OWN_TEXT) });
  const [startMode, setStartMode] = useState<StartMode>('now');
  const [startValue, setStartValue] = useState(() => suggestedStart());
  const [dryRun, setDryRun] = useState<DryRun | null>(null);
  const [sending, setSending] = useState(false);
  const asked = useRef(false);
  const canReadModes = can('message_templates', 'write');

  // On opening: the marketing templates and, for whoever may read them, how the channels are set up.
  useEffect(() => {
    let cancelled = false;
    Promise.all([
      templatesApi.list({ type: 'marketing', active: 'true' }),
      canReadModes ? communicationApi.getSettings().then((s) => s.channels).catch(() => null) : Promise.resolve(null),
    ])
      .then(([list, channelModes]) => {
        if (cancelled) return;
        setTemplates(list);
        setModes(channelModes);
      })
      .catch((err: unknown) => {
        if (!cancelled) setLoadError(isApiError(err) ? err.message : t('errors.unexpected'));
      });
    return () => {
      cancelled = true;
    };
  }, [canReadModes, t]);

  const isAvailable = (c: MessageChannelName) => (modes ? modes[c] !== 'none' : true) && !unavailable.includes(c);
  const availableChannels = modes === undefined ? [] : CHANNELS.filter(isAvailable);
  const firstAvailable = availableChannels[0] ?? null;

  /** The channel's default template per language — a language written freely or not sent keeps that choice. */
  const choicesFor = (next: MessageChannelName, current: Parts, list: readonly templatesApi.MessageTemplate[]): Parts =>
    Object.fromEntries(
      CAMPAIGN_LANGUAGES.map((lang) => {
        const part = current[lang];
        const keep = part.choice === OWN_TEXT || part.choice === NOT_SENT;
        return [lang, keep && channel !== null ? part : { ...part, choice: defaultChoice(list, next, lang) }];
      })
    ) as Parts;

  // The first channel once the set-up is known (WhatsApp when it can be), or another one when the chosen one turns out
  // not to be set up.
  useEffect(() => {
    if (!templates || modes === undefined) return;
    if (channel && isAvailable(channel)) return;
    if (!firstAvailable) {
      if (channel) setChannel(null);
      return;
    }
    setParts((current) => choicesFor(firstAvailable, current, templates));
    setChannel(firstAvailable);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- recomputed from the inputs listed
  }, [templates, modes, unavailable, channel, firstAvailable]);

  const email = channel === 'email';
  const templateOf = (part: PartDraft) => templates?.find((tpl) => tpl.id === part.choice) ?? null;

  const partInputs = useMemo(
    () => Object.fromEntries(CAMPAIGN_LANGUAGES.map((lang) => [lang, partInputOf(parts[lang], templates?.find((tpl) => tpl.id === parts[lang].choice) ?? null, email)])),
    [parts, templates, email]
  ) as Record<MessageLanguage, campaignsApi.PartInput | null>;
  const sentLanguages = CAMPAIGN_LANGUAGES.filter((lang) => partInputs[lang] !== null);
  const startAt = startMode === 'later' ? startIso(startValue) : null;
  const startInvalid = startMode === 'later' && startAt === null;
  /** Enough text for a dry run (a template, or own text with its subject for e-mail, in at least one language). */
  const contentReady = !!channel && sentLanguages.length > 0 && CAMPAIGN_LANGUAGES.every((lang) => partReady(parts[lang], templateOf(parts[lang]), email));
  const ready = contentReady && !startInvalid;
  const complete = ready && CAMPAIGN_LANGUAGES.every((lang) => partComplete(parts[lang], templateOf(parts[lang]), email));
  const key = ready && channel ? JSON.stringify(previewInputOf(channel, partInputs, startAt)) : '';

  // The dry run of what is on screen: at once the first time, then 400 ms after the last change.
  useEffect(() => {
    if (!key) return;
    let cancelled = false;
    const timer = window.setTimeout(
      () => {
        asked.current = true;
        campaignsApi
          .preview(segment.id, JSON.parse(key) as campaignsApi.CampaignInput)
          .then((plan) => {
            if (!cancelled) setDryRun({ key, plan });
          })
          .catch((err: unknown) => {
            if (cancelled) return;
            const input = JSON.parse(key) as campaignsApi.CampaignInput;
            // 409 `message.channel_unavailable`: the server has no provider for it — disabled from now on.
            if (isApiError(err) && err.status === 409) setUnavailable((list) => (list.includes(input.channel) ? list : [...list, input.channel]));
            setDryRun({
              key,
              error: {
                message: isApiError(err) ? err.message : t('errors.unexpected'),
                fields: isApiError(err) ? err.fieldErrors : {},
                audience: isApiError(err) ? campaignsApi.refusedAudience(err.details) : null,
              },
            });
          });
      },
      asked.current ? PREVIEW_DELAY : 0
    );
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [key, segment.id, t]);

  const current = dryRun && dryRun.key === key ? dryRun : null;
  const shown = key ? dryRun : null;
  const audience = shown?.plan?.audience ?? shown?.error?.audience ?? null;
  const eligible = current?.plan?.audience.eligible ?? 0;
  const canSend = complete && !!current?.plan && eligible > 0 && name.trim() !== '' && !sending;
  /** A field's message: the last send's, else the dry run's. */
  const errorOf = (field: string) => fieldErrors[field] ?? current?.error?.fields[field];

  const chooseChannel = (next: MessageChannelName | null) => {
    if (!next || !templates) return;
    clearField('channel');
    setParts((currentParts) => choicesFor(next, currentParts, templates));
    setChannel(next);
  };

  const setPart = (lang: MessageLanguage, patch: Partial<PartDraft>) => {
    setParts((currentParts) => ({ ...currentParts, [lang]: { ...currentParts[lang], ...patch } }));
    for (const field of ['', '.template_id', '.body', '.subject', '.custom_message']) clearField(`content.${lang}${field}`);
    clearField('content');
  };

  const submit = async () => {
    if (!canSend || !channel) return;
    setSending(true);
    reset();
    try {
      const created = await campaignsApi.create(segment.id, { name: name.trim(), ...previewInputOf(channel, partInputs, startAt) });
      toast.show({ variant: 'success', message: t(startAt ? 'campaigns.dialog.created_later' : 'campaigns.dialog.created_now', { name: created.name }) });
      onClose();
      navigate(`/marketing/campaigns/${created.id}`);
    } catch (err) {
      setFromError(err);
      if (isApiError(err)) {
        if (err.status === 409) setUnavailable((list) => (list.includes(channel) ? list : [...list, channel]));
        const refused = campaignsApi.refusedAudience(err.details);
        if (refused) setDryRun({ key, error: { message: err.message, fields: err.fieldErrors, audience: refused } });
      }
      setSending(false);
    }
  };

  const languageName = (lang: MessageLanguage) => t(`communication.languages.${lang}`);
  const textDir = (lang: MessageLanguage) => (lang === 'ar' ? 'rtl' : 'ltr');
  const loading = templates === null || modes === undefined;
  const primaryLabel = t(startMode === 'later' ? 'campaigns.schedule_for' : 'campaigns.send_to', { count: eligible });
  const now = new Date();

  return (
    <Modal
      open={open}
      onClose={onClose}
      size="lg"
      title={t('campaigns.dialog.title', { name: segment.name })}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>{t('common.cancel')}</Button>
          <Button isLoading={sending} disabled={!canSend} onClick={() => void submit()} data-testid="campaign-send">
            {!sending && <Megaphone className="h-4 w-4" aria-hidden="true" />}
            {primaryLabel}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-ds-4">
        {banner && <Alert variant="error">{banner}</Alert>}
        {loadError !== null && <Alert variant="error">{loadError}</Alert>}
        {loading && loadError === null && (
          <div className="flex flex-col gap-ds-2">
            <span className="sr-only">{t('common.loading')}</span>
            <Skeleton />
            <Skeleton variant="block" />
          </div>
        )}

        {!loading && (
          <>
            <Input
              name="name"
              label={t('campaigns.dialog.name')}
              required
              maxLength={NAME_MAX}
              value={name}
              error={errorOf('name')}
              onChange={(e) => {
                setName(e.target.value);
                clearField('name');
              }}
            />

            <SegmentedControl
              name="channel"
              label={t('messages.channel')}
              wrap
              value={channel}
              error={errorOf('channel')}
              onChange={chooseChannel}
              options={CHANNELS.map((c) => {
                const Icon = CHANNEL_ICONS[c];
                const label = t(channelLabelKey(c));
                const off = !isAvailable(c);
                return {
                  value: c,
                  disabled: off,
                  icon: <Icon className="h-4 w-4" aria-hidden="true" />,
                  ariaLabel: off ? `${label} (${t('messages.channel_not_set_up')})` : undefined,
                  label: (
                    <span className="inline-flex flex-wrap items-baseline gap-x-ds-1">
                      <span>{label}</span>
                      {off && <span className="text-[12px] font-normal">({t('messages.channel_not_set_up')})</span>}
                    </span>
                  ),
                };
              })}
            />
            {!channel && <Alert variant="warning">{t('campaigns.dialog.no_channel')}</Alert>}

            {channel && (
              <>
                <section aria-labelledby="campaign-audience-title" className="rounded-md border border-border bg-table-header p-ds-4" aria-busy={(!!key && !current) || undefined}>
                  <h3 id="campaign-audience-title" className="mb-ds-2 text-sm font-semibold text-text">{t('campaigns.dialog.audience_title')}</h3>
                  {!contentReady && <p className="text-sm text-text-secondary">{t('campaigns.dialog.write_first')}</p>}
                  {key && !audience && !shown?.error && <Skeleton />}
                  {audience && (
                    <div className="flex flex-col gap-ds-2">
                      <p className="text-md font-semibold text-text" data-testid="campaign-audience">
                        {t('campaigns.audience', { count: audience.eligible, total: audience.matched })}
                      </p>
                      {Object.keys(audience.excluded).length > 0 && (
                        <div role="group" aria-label={t('campaigns.dialog.excluded')} className="flex flex-wrap items-center gap-ds-2">
                          <span className="text-sm text-text-secondary">{t('campaigns.dialog.excluded')}</span>
                          {CAMPAIGN_EXCLUSIONS.filter((reason) => (audience.excluded[reason] ?? 0) > 0).map((reason) => (
                            <Badge key={reason} variant="neutral">
                              {t('campaigns.dialog.excluded_reason', { reason: t(exclusionLabelKey(reason)), count: audience.excluded[reason] })}
                            </Badge>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                  {shown?.error && <Alert variant={shown.error.audience ? 'warning' : 'error'} className="mt-ds-2">{shown.error.message}</Alert>}
                </section>

                {channel === 'whatsapp' && CAMPAIGN_LANGUAGES.some((lang) => parts[lang].choice === OWN_TEXT) && (
                  <Alert variant="warning">{t('campaigns.dialog.whatsapp_own_text')}</Alert>
                )}

                <p className="text-sm text-text-secondary">{t('campaigns.dialog.language_hint')}</p>
                {errorOf('content') && <p role="alert" className="text-sm text-danger">{errorOf('content')}</p>}
                {sentLanguages.length === 0 && <Alert variant="warning">{t('campaigns.dialog.no_language')}</Alert>}

                {CAMPAIGN_LANGUAGES.map((lang) => {
                  const part = parts[lang];
                  const template = templateOf(part);
                  const options = marketingTemplatesFor(templates ?? [], channel, lang);
                  const withCustom = part.choice !== NOT_SENT && partUsesCustom(part, template, email);
                  const filled = part.choice !== NOT_SENT && partComplete(part, template, email);
                  const sample = part.choice !== NOT_SENT ? shown?.plan?.texts[lang] : undefined;
                  const field = (name: string) => `content.${lang}.${name}`;
                  return (
                    <section key={lang} aria-labelledby={`campaign-part-${lang}`} className="flex flex-col gap-ds-3 rounded-md border border-border p-ds-4">
                      <h3 id={`campaign-part-${lang}`} className="flex items-center gap-ds-1 text-md font-semibold text-text">
                        {t('campaigns.dialog.language_section', { language: languageName(lang) })}
                        {filled && (
                          <>
                            <Check className="h-4 w-4 text-success" aria-hidden="true" />
                            <span className="sr-only">{t('campaigns.dialog.filled')}</span>
                          </>
                        )}
                      </h3>
                      <Select
                        name={field('template_id')}
                        label={t('campaigns.dialog.template')}
                        value={part.choice}
                        error={errorOf(field('template_id')) ?? errorOf(`content.${lang}`)}
                        onChange={(e) => setPart(lang, { choice: e.target.value })}
                        options={[
                          ...options.map((tpl) => ({ value: tpl.id, label: tpl.name })),
                          { value: OWN_TEXT, label: t('campaigns.dialog.own_text') },
                          { value: NOT_SENT, label: t('campaigns.dialog.skip_language', { language: languageName(lang) }) },
                        ]}
                      />
                      {part.choice === OWN_TEXT && (
                        <>
                          {email && (
                            <Input
                              name={field('subject')}
                              label={t('messages.subject')}
                              required
                              maxLength={SUBJECT_LIMIT}
                              dir={textDir(lang)}
                              value={part.subject}
                              error={errorOf(field('subject'))}
                              onChange={(e) => setPart(lang, { subject: e.target.value })}
                            />
                          )}
                          <Textarea
                            name={field('body')}
                            label={t('messages.body')}
                            required
                            rows={4}
                            dir={textDir(lang)}
                            value={part.body}
                            error={errorOf(field('body'))}
                            onChange={(e) => setPart(lang, { body: e.target.value })}
                          />
                        </>
                      )}
                      {withCustom && (
                        <Textarea
                          name={field('custom_message')}
                          label={t('campaigns.dialog.offer')}
                          hint={t('messages.custom_text_hint', { placeholder: '{{custom_message}}' })}
                          required
                          rows={3}
                          maxLength={CUSTOM_MESSAGE_MAX}
                          dir={textDir(lang)}
                          value={part.custom}
                          error={errorOf(field('custom_message'))}
                          onChange={(e) => setPart(lang, { custom: e.target.value })}
                        />
                      )}
                      {sample && (
                        <div className="rounded-md border border-border bg-table-header p-ds-3" aria-busy={!current || undefined}>
                          <p className="mb-ds-2 text-sm font-semibold text-text-secondary">
                            {sample.sample_patient
                              ? t('campaigns.dialog.sample_title', {
                                  name: lang === 'ar' && sample.sample_patient.name_ar ? sample.sample_patient.name_ar : sample.sample_patient.name,
                                })
                              : t('campaigns.dialog.sample_title_none')}
                          </p>
                          <div dir={textDir(lang)} lang={lang} data-testid={`campaign-sample-${lang}`} className="flex flex-col gap-ds-2 text-md text-text">
                            {sample.subject && <p className="font-semibold">{sample.subject}</p>}
                            <p className="whitespace-pre-line break-words">{sample.body}</p>
                          </div>
                          <p className={sample.length > sample.limit ? 'mt-ds-2 text-sm font-semibold text-danger-text' : 'mt-ds-2 text-sm text-text-secondary'}>
                            {t('messages.length', { length: sample.length, limit: sample.limit })}
                          </p>
                          {sample.unfilled.length > 0 && (
                            <p className="mt-ds-1 text-sm text-warning-text">
                              {t('campaigns.dialog.unfilled', { placeholders: sample.unfilled.map((p) => `{{${p}}}`).join(', ') })}
                            </p>
                          )}
                        </div>
                      )}
                    </section>
                  );
                })}

                <div className="flex flex-col gap-ds-3">
                  <SegmentedControl<StartMode>
                    name="start"
                    label={t('campaigns.dialog.start')}
                    value={startMode}
                    onChange={(v) => {
                      setStartMode(v ?? 'now');
                      clearField('start_at');
                    }}
                    options={[
                      { value: 'now', label: t('campaigns.dialog.now') },
                      { value: 'later', label: t('campaigns.dialog.later') },
                    ]}
                  />
                  {startMode === 'later' && (
                    <Input
                      type="datetime-local"
                      name="start_at"
                      label={t('campaigns.dialog.start_at')}
                      hint={t('campaigns.dialog.start_hint')}
                      min={toLocalInput(now)}
                      max={toLocalInput(new Date(now.getTime() + 30 * 86_400_000))}
                      value={startValue}
                      error={startInvalid ? t('campaigns.dialog.start_invalid') : errorOf('start_at')}
                      onChange={(e) => {
                        setStartValue(e.target.value);
                        clearField('start_at');
                      }}
                    />
                  )}
                </div>
              </>
            )}
          </>
        )}
      </div>
    </Modal>
  );
}

export default CampaignDialog;
