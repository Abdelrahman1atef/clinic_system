import { useEffect, useState, type FormEvent } from 'react';
import { ArrowDown, ArrowUp, Inbox, MessagesSquare, Plus } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../context/AuthContext';
import { useFieldErrors } from '../hooks/useFieldErrors';
import * as templatesApi from '../api/message-templates';
import * as communicationApi from '../api/communication';
import { isApiError } from '../api/client';
import { useEntitlements } from '../hooks/useEntitlements';
import { TRIGGER_FEATURE } from '../components/messages/automationFeatures';
import ChannelsCard from '../components/messages/ChannelsCard';
import MessageTemplateDialog from '../components/messages/MessageTemplateDialog';
import { CHANNELS, CHANNEL_ICONS, MODE_VARIANTS, channelLabelKey, modeLabelKey } from '../components/messages/channels';
import type { MessageChannelName } from '../components/messages/placeholders';
import {
  Alert, Badge, Button, Card, Chip, Input, PageHeader, Skeleton, Table, TableActions, TableBody, TableCard, TableCell, TableEmpty, TableHead,
  TableHeaderCell, TableRow, TimeField, Toggle, useToast,
} from '../components/ui';

const MINUTES_PER_DAY = 1440;

/** MVP v1.18 §13 rule 14: the only offsets a clinic chooses (the other triggers' timing is fixed). */
const DELAY_UNIT: Partial<Record<communicationApi.MessageTrigger, 'minutes' | 'days'>> = { invoice_issued: 'minutes', invoice_overdue: 'days' };

interface AutomationDraft {
  trigger: communicationApi.MessageTrigger;
  is_enabled: boolean;
  channels: MessageChannelName[];
  /** Minutes (invoice issued) or days (overdue), as typed. */
  delay: string;
}

interface Draft {
  window_start: string;
  window_end: string;
  marketing_window_start: string;
  marketing_window_end: string;
  automations: AutomationDraft[];
}

type WindowField = 'window_start' | 'window_end' | 'marketing_window_start' | 'marketing_window_end';

const draftOf = (s: communicationApi.CommunicationSettings): Draft => ({
  window_start: s.window_start,
  window_end: s.window_end,
  marketing_window_start: s.marketing_window_start,
  marketing_window_end: s.marketing_window_end,
  automations: s.automations.map((a) => ({
    trigger: a.trigger,
    is_enabled: a.is_enabled,
    channels: [...a.channels],
    delay: String(DELAY_UNIT[a.trigger] === 'days' ? a.offset_minutes / MINUTES_PER_DAY : a.offset_minutes),
  })),
});

/** What the page sends: every trigger in the page's order (field errors come back as `automations[i].…`). */
const inputOf = (d: Draft): communicationApi.CommunicationSettingsInput => ({
  window_start: d.window_start,
  window_end: d.window_end,
  marketing_window_start: d.marketing_window_start,
  marketing_window_end: d.marketing_window_end,
  automations: d.automations.map((a) => {
    const unit = DELAY_UNIT[a.trigger];
    const delay = Number(a.delay);
    return {
      trigger: a.trigger,
      is_enabled: a.is_enabled,
      channels: a.channels,
      ...(unit ? { offset_minutes: unit === 'days' ? Math.round(delay * MINUTES_PER_DAY) : Math.round(delay) } : {}),
    };
  }),
});

const move = <T,>(list: T[], from: number, to: number) => {
  const next = [...list];
  const [item] = next.splice(from, 1);
  next.splice(to, 0, item);
  return next;
};

/**
 * 023 US4 (MVP v1.18 §13 rules 10, 14 and 16, contracts/ui.md *AdminCommunication*): the clinic's message templates
 * and what is sent automatically — each trigger's switch, channel order and delay, the send window — with the server's
 * channel set-up; 024 (MVP v1.19 §14 rule 21): the marketing window campaigns are released in. Message Templates Write
 * (Owner, Admin).
 */
export default function AdminCommunication() {
  const { t } = useTranslation();
  const { hasFeature } = useEntitlements();
  const { user } = useAuth();
  const toast = useToast();
  const currency = user?.organization?.currency ?? 'SAR';
  const [templates, setTemplates] = useState<templatesApi.MessageTemplate[]>([]);
  const [settings, setSettings] = useState<communicationApi.CommunicationSettings | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<templatesApi.MessageTemplate | 'new' | null>(null);
  const [toggling, setToggling] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const { fieldErrors, banner, setFromError, clearField, reset } = useFieldErrors();

  // The page opens loading; the templates and the settings arrive together.
  useEffect(() => {
    let current = true;
    Promise.all([templatesApi.list({ active: 'all' }), communicationApi.getSettings()])
      .then(([list, s]) => {
        if (!current) return;
        setTemplates(list);
        setSettings(s);
        setDraft(draftOf(s));
        setError(null);
      })
      .catch((err: unknown) => {
        if (current) setError(isApiError(err) ? err.message : t('errors.unexpected'));
      })
      .finally(() => {
        if (current) setLoading(false);
      });
    return () => {
      current = false;
    };
  }, [t]);

  /** A template change can add or remove a default: the trigger warnings are re-read, the edited switches kept. */
  const refreshStatus = async () => {
    try {
      const s = await communicationApi.getSettings();
      setSettings(s);
      setDraft((prev) => prev ?? draftOf(s));
    } catch {
      // The warnings stay as they were; the next load refreshes them.
    }
  };

  const reloadTemplates = async () => {
    setTemplates(await templatesApi.list({ active: 'all' }));
    await refreshStatus();
  };

  const onTemplateSaved = async () => {
    setEditing(null);
    toast.show({ variant: 'success', message: t('communication.template_saved') });
    try {
      await reloadTemplates();
    } catch (err) {
      setError(isApiError(err) ? err.message : t('errors.unexpected'));
    }
  };

  const toggleActive = async (template: templatesApi.MessageTemplate, active: boolean) => {
    setToggling(template.id);
    try {
      await templatesApi.update(template.id, { is_active: active });
      await reloadTemplates();
      setError(null);
    } catch (err) {
      setError(isApiError(err) ? err.message : t('errors.unexpected'));
    } finally {
      setToggling(null);
    }
  };

  const setAutomation = (index: number, patch: Partial<AutomationDraft>, field?: string) => {
    setDraft((prev) => (prev ? { ...prev, automations: prev.automations.map((a, i) => (i === index ? { ...a, ...patch } : a)) } : prev));
    if (field) clearField(`automations[${index}].${field}`);
  };

  /** A window's order error sits on its end: changing either half clears it. */
  const setWindow = (field: WindowField, value: string) => {
    setDraft((prev) => (prev ? { ...prev, [field]: value } : prev));
    clearField(field);
    clearField(field.startsWith('marketing_') ? 'marketing_window_end' : 'window_end');
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!draft) return;
    setSaving(true);
    reset();
    try {
      const saved = await communicationApi.updateSettings(inputOf(draft));
      setSettings(saved);
      setDraft(draftOf(saved));
      toast.show({ variant: 'success', message: t('communication.saved') });
    } catch (err) {
      setFromError(err);
    } finally {
      setSaving(false);
    }
  };

  const channelName = (channel: MessageChannelName) => t(channelLabelKey(channel));

  return (
    <div>
      <PageHeader
        title={t('communication.title')}
        icon={<MessagesSquare />}
        subtitle={t('communication.subtitle')}
        actions={
          <Button onClick={() => setEditing('new')}>
            <Plus className="h-4 w-4" aria-hidden="true" />
            {t('communication.new_template')}
          </Button>
        }
      />
      {error && <Alert variant="error" className="mb-ds-4">{error}</Alert>}

      {loading && !settings ? (
        <Skeleton />
      ) : settings && draft ? (
        <div className="flex flex-col gap-ds-6">
          <Card aria-label={t('communication.channel_status')}>
            <div className="flex flex-wrap items-center gap-ds-4">
              <span className="text-md font-semibold text-text">{t('communication.channel_status')}</span>
              {CHANNELS.map((channel) => {
                const Icon = CHANNEL_ICONS[channel];
                const mode = settings.channels[channel];
                return (
                  <span key={channel} className="inline-flex items-center gap-ds-2 text-md text-text" data-testid={`channel-status-${channel}`}>
                    <Icon className="h-4 w-4 text-text-secondary" aria-hidden="true" />
                    {channelName(channel)}
                    <Badge variant={MODE_VARIANTS[mode]}>{t(modeLabelKey(mode))}</Badge>
                  </span>
                );
              })}
            </div>
          </Card>

          <ChannelsCard onChanged={() => void refreshStatus()} />

          <section aria-labelledby="templates-title">
            <h2 id="templates-title" className="mb-ds-3 text-lg font-semibold text-text">{t('communication.templates')}</h2>
            <TableCard>
              <Table>
                <TableHead>
                  <TableRow>
                    <TableHeaderCell>{t('communication.name')}</TableHeaderCell>
                    <TableHeaderCell>{t('communication.type')}</TableHeaderCell>
                    <TableHeaderCell>{t('communication.channel')}</TableHeaderCell>
                    <TableHeaderCell>{t('communication.language')}</TableHeaderCell>
                    <TableHeaderCell>{t('communication.default')}</TableHeaderCell>
                    <TableHeaderCell>{t('communication.active')}</TableHeaderCell>
                    <TableHeaderCell>{t('common.actions')}</TableHeaderCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {templates.length === 0 ? (
                    <TableEmpty message={t('communication.no_templates')} colSpan={7} icon={<Inbox />} />
                  ) : (
                    templates.map((tpl) => (
                      <TableRow openOnClick key={tpl.id}>
                        <TableCell>
                          <span dir="auto">{tpl.name}</span>
                        </TableCell>
                        <TableCell>{t(`messages.types.${tpl.type}`)}</TableCell>
                        <TableCell>{channelName(tpl.channel)}</TableCell>
                        <TableCell>{t(`communication.languages.${tpl.language}`)}</TableCell>
                        <TableCell>{tpl.is_default ? <Badge variant="primary">{t('communication.default')}</Badge> : '—'}</TableCell>
                        <TableCell>
                          <span className="inline-flex flex-wrap items-center gap-ds-3">
                            <Toggle
                              name={`active-${tpl.id}`}
                              aria-label={t('communication.active_for', { name: tpl.name })}
                              checked={tpl.is_active}
                              disabled={toggling === tpl.id}
                              onChange={(next) => void toggleActive(tpl, next)}
                            />
                            <Badge variant={tpl.is_active ? 'success' : 'neutral'}>{t(tpl.is_active ? 'communication.active' : 'communication.inactive')}</Badge>
                          </span>
                        </TableCell>
                        <TableCell>
                          <TableActions>
                            <Button data-row-details size="sm" variant="ghost" aria-label={t('communication.edit_named', { name: tpl.name })} onClick={() => setEditing(tpl)}>
                              {t('common.edit')}
                            </Button>
                          </TableActions>
                        </TableCell>
                      </TableRow>
                    ))
                  )}
                </TableBody>
              </Table>
            </TableCard>
          </section>

          <section aria-labelledby="automations-title">
            <h2 id="automations-title" className="mb-ds-3 text-lg font-semibold text-text">{t('communication.automatic_messages')}</h2>
            <form id="communication-settings-form" onSubmit={submit} noValidate className="flex flex-col gap-ds-4">
              {banner && <Alert variant="error">{banner}</Alert>}
              <Card title={t('communication.send_window')} aria-label={t('communication.send_window')}>
                <div className="grid grid-cols-1 gap-ds-4 sm:grid-cols-2">
                  <TimeField name="window_start" label={t('communication.window_start')} value={draft.window_start} error={fieldErrors.window_start} onChange={(v) => setWindow('window_start', v)} />
                  <TimeField name="window_end" label={t('communication.window_end')} value={draft.window_end} error={fieldErrors.window_end} onChange={(v) => setWindow('window_end', v)} />
                </div>
                <p className="mt-ds-2 text-sm text-text-secondary">{t('communication.window_hint')}</p>
              </Card>

              {/* 024 (MVP v1.19 §14 rule 21): when campaign messages are released — Saudi promotional hours, Ramadan. */}
              <Card title={t('communication.marketing_window')} aria-label={t('communication.marketing_window')}>
                <div className="grid grid-cols-1 gap-ds-4 sm:grid-cols-2">
                  <TimeField
                    name="marketing_window_start"
                    label={t('communication.marketing_window_start')}
                    value={draft.marketing_window_start}
                    error={fieldErrors.marketing_window_start}
                    onChange={(v) => setWindow('marketing_window_start', v)}
                  />
                  <TimeField
                    name="marketing_window_end"
                    label={t('communication.marketing_window_end')}
                    value={draft.marketing_window_end}
                    error={fieldErrors.marketing_window_end}
                    onChange={(v) => setWindow('marketing_window_end', v)}
                  />
                </div>
                <p className="mt-ds-2 text-sm text-text-secondary">{t('communication.marketing_window_hint')}</p>
              </Card>

              <div className="grid grid-cols-1 gap-ds-4 lg:grid-cols-2">
                {draft.automations.map((a, index) => {
                  const status = settings.automations.find((s) => s.trigger === a.trigger)?.template_status;
                  const title = t(`communication.triggers.${a.trigger}`);
                  const inPlan = hasFeature(TRIGGER_FEATURE[a.trigger]);
                  const unit = DELAY_UNIT[a.trigger];
                  const excluded = CHANNELS.filter((c) => !a.channels.includes(c));
                  const warnings = a.channels.flatMap((channel) => [
                    ...(settings.channels[channel] === 'none' ? [t('communication.channel_not_set_up', { channel: channelName(channel) })] : []),
                    ...(['ar', 'en'] as const)
                      .filter((lang) => status && !status[channel][lang])
                      .map((lang) => t('communication.template_missing', { channel: channelName(channel), language: t(`communication.languages.${lang}`) })),
                  ]);
                  return (
                    <Card key={a.trigger} aria-label={title} data-testid={`automation-${a.trigger}`}>
                      <div className="mb-ds-3 flex items-start justify-between gap-ds-3">
                        <div className="min-w-0">
                          <h3 className="text-md font-semibold text-text">{title}</h3>
                          <p className="text-sm text-text-secondary">{t(`communication.trigger_hints.${a.trigger}`)}</p>
                          {!inPlan && <p className="mt-ds-1 text-sm font-medium text-warning-text">{t('communication.not_in_plan')}</p>}
                        </div>
                        <Toggle
                          name={`enabled-${a.trigger}`}
                          label={t(a.is_enabled ? 'communication.enabled' : 'communication.disabled')}
                          aria-label={t('communication.enabled_for', { trigger: title })}
                          checked={a.is_enabled}
                          disabled={!inPlan}
                          onChange={(v) => setAutomation(index, { is_enabled: v })}
                        />
                      </div>

                      <div role="group" aria-label={t('communication.channel_order_for', { trigger: title })} className="flex flex-col gap-ds-2">
                        <span className="text-sm font-medium text-text">{t('communication.channel_order')}</span>
                        <ol className="flex flex-col gap-ds-1">
                          {a.channels.map((channel, position) => (
                            <li key={channel} className="flex items-center gap-ds-2">
                              <span className="w-ds-5 text-sm text-text-secondary">{position + 1}.</span>
                              <Chip
                                pressed
                                disabled={a.channels.length === 1}
                                aria-label={t('communication.remove_channel', { channel: channelName(channel) })}
                                onClick={() => setAutomation(index, { channels: a.channels.filter((c) => c !== channel) }, 'channels')}
                              >
                                {channelName(channel)}
                              </Chip>
                              <Button
                                size="sm"
                                variant="ghost"
                                iconOnly
                                aria-label={t('communication.move_channel_up', { channel: channelName(channel) })}
                                disabled={position === 0}
                                onClick={() => setAutomation(index, { channels: move(a.channels, position, position - 1) }, 'channels')}
                              >
                                <ArrowUp className="h-4 w-4" aria-hidden="true" />
                              </Button>
                              <Button
                                size="sm"
                                variant="ghost"
                                iconOnly
                                aria-label={t('communication.move_channel_down', { channel: channelName(channel) })}
                                disabled={position === a.channels.length - 1}
                                onClick={() => setAutomation(index, { channels: move(a.channels, position, position + 1) }, 'channels')}
                              >
                                <ArrowDown className="h-4 w-4" aria-hidden="true" />
                              </Button>
                            </li>
                          ))}
                        </ol>
                        {excluded.length > 0 && (
                          <div className="flex flex-wrap gap-ds-2">
                            {excluded.map((channel) => (
                              <Chip
                                key={channel}
                                pressed={false}
                                aria-label={t('communication.add_channel', { channel: channelName(channel) })}
                                onClick={() => setAutomation(index, { channels: [...a.channels, channel] }, 'channels')}
                              >
                                <Plus className="h-3 w-3" aria-hidden="true" />
                                {channelName(channel)}
                              </Chip>
                            ))}
                          </div>
                        )}
                        <span className="text-sm text-text-secondary">{t('communication.channels_hint')}</span>
                        {fieldErrors[`automations[${index}].channels`] && (
                          <span className="text-sm text-danger-text">{fieldErrors[`automations[${index}].channels`]}</span>
                        )}
                      </div>

                      {unit && (
                        <div className="mt-ds-3 max-w-[240px]">
                          <Input
                            name={`delay-${a.trigger}`}
                            type="number"
                            inputMode="numeric"
                            min={unit === 'days' ? 1 : 0}
                            max={unit === 'days' ? 90 : MINUTES_PER_DAY}
                            step={1}
                            label={t(unit === 'days' ? 'communication.delay_days' : 'communication.delay_minutes')}
                            value={a.delay}
                            error={fieldErrors[`automations[${index}].offset_minutes`]}
                            onChange={(e) => setAutomation(index, { delay: e.target.value }, 'offset_minutes')}
                          />
                        </div>
                      )}

                      {warnings.length > 0 && (
                        <Alert variant="warning" className="mt-ds-3">
                          <ul className="flex flex-col gap-ds-1">
                            {warnings.map((w) => (
                              <li key={w}>{w}</li>
                            ))}
                          </ul>
                        </Alert>
                      )}
                    </Card>
                  );
                })}
              </div>
              <div>
                <Button type="submit" isLoading={saving}>{t('communication.save')}</Button>
              </div>
            </form>
          </section>
        </div>
      ) : null}

      {editing !== null && (
        <MessageTemplateDialog
          key={editing === 'new' ? 'new' : editing.id}
          open
          template={editing === 'new' ? null : editing}
          currency={currency}
          onClose={() => setEditing(null)}
          onSaved={() => void onTemplateSaved()}
        />
      )}
    </div>
  );
}
