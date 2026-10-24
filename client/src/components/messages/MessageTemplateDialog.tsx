import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { useFieldErrors } from '../../hooks/useFieldErrors';
import * as templatesApi from '../../api/message-templates';
import { Alert, Button, Chip, Input, Modal, SegmentedControl, Select, Textarea, Toggle } from '../ui';
import { CHANNELS, channelLabelKey } from './channels';
import {
  ALLOWED_BY_TYPE, SUBJECT_LIMIT, TEMPLATE_TYPES, bodyLimit, invalidPlaceholders, renderSample,
  type MessageChannelName, type MessageLanguage, type SampleLabels, type TemplateType,
} from './placeholders';

export interface MessageTemplateDialogProps {
  open: boolean;
  /** The template to edit; `null` creates one. */
  template: templatesApi.MessageTemplate | null;
  onClose: () => void;
  onSaved: (template: templatesApi.MessageTemplate) => void;
  /** The organisation's currency, for the sample amounts. */
  currency?: string;
}

interface Form {
  name: string;
  type: TemplateType;
  channel: MessageChannelName;
  language: MessageLanguage;
  subject: string;
  body: string;
  whatsapp_template_name: string;
  is_default: boolean;
  is_active: boolean;
}

const EMPTY: Form = {
  name: '', type: 'general', channel: 'whatsapp', language: 'ar', subject: '', body: '', whatsapp_template_name: '', is_default: false, is_active: true,
};

const formOf = (t: templatesApi.MessageTemplate | null): Form =>
  t
    ? {
        name: t.name, type: t.type, channel: t.channel, language: t.language, subject: t.subject ?? '', body: t.body,
        whatsapp_template_name: t.whatsapp_template_name ?? '', is_default: t.is_default, is_active: t.is_active,
      }
    : EMPTY;

const SAMPLE_KEYS: (keyof SampleLabels)[] = ['patient_name', 'patient_first_name', 'doctor_name', 'clinic_name', 'branch_name', 'custom_message'];

/**
 * 023 US4 (contracts/ui.md *AdminCommunication* → `MessageTemplateDialog`, MVP v1.18 §13 rules 10 and 19): name, type,
 * channel, language, subject (e-mail), body with placeholder chips that insert at the cursor (only the ones the type
 * can fill), the approved WhatsApp template name (WhatsApp), default and active switches, and a sample preview in the
 * template's language. The server's refusals (an unknown or not-allowed placeholder, a missing subject…) land on their
 * fields. The form starts from `template` when the dialog mounts: callers mount it per opening (with a `key`).
 */
export default function MessageTemplateDialog({ open, template, onClose, onSaved, currency = 'SAR' }: MessageTemplateDialogProps) {
  const { t } = useTranslation();
  const [form, setForm] = useState<Form>(() => formOf(template));
  const [saving, setSaving] = useState(false);
  const { fieldErrors, banner, setFromError, clearField, reset } = useFieldErrors();
  const bodyRef = useRef<HTMLTextAreaElement>(null);
  const caret = useRef<number | null>(null);

  // After a chip inserted a placeholder, put the caret right after it.
  useEffect(() => {
    if (caret.current === null || !bodyRef.current) return;
    const at = caret.current;
    caret.current = null;
    bodyRef.current.focus();
    bodyRef.current.setSelectionRange(at, at);
  }, [form.body]);

  const set = <K extends keyof Form>(field: K, value: Form[K]) => {
    setForm((prev) => ({ ...prev, [field]: value }));
    clearField(field);
  };

  const insert = (name: string) => {
    const el = bodyRef.current;
    const token = `{{${name}}}`;
    const start = el ? el.selectionStart : form.body.length;
    const end = el ? el.selectionEnd : form.body.length;
    caret.current = start + token.length;
    set('body', `${form.body.slice(0, start)}${token}${form.body.slice(end)}`);
  };

  const labels = useMemo(
    () => Object.fromEntries(SAMPLE_KEYS.map((k) => [k, t(`messages.sample.${k}`, { lng: form.language })])) as unknown as SampleLabels,
    [t, form.language]
  );
  const email = form.channel === 'email';
  const preview = renderSample(form.body, form.language, labels, currency);
  const subjectPreview = email ? renderSample(form.subject, form.language, labels, currency) : null;
  const refused = invalidPlaceholders(`${email ? form.subject : ''} ${form.body}`, form.type);
  const unusable = [...refused.unknown, ...refused.notAllowed];
  const limit = bodyLimit(form.channel);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    reset();
    const input: templatesApi.MessageTemplateInput = {
      name: form.name.trim(),
      type: form.type,
      channel: form.channel,
      language: form.language,
      subject: email ? form.subject.trim() : null,
      body: form.body,
      whatsapp_template_name: form.channel === 'whatsapp' ? form.whatsapp_template_name.trim() || null : null,
      is_default: form.is_default,
      is_active: form.is_active,
    };
    try {
      const saved = template ? await templatesApi.update(template.id, input) : await templatesApi.create(input);
      onSaved(saved);
    } catch (err) {
      setFromError(err);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      size="lg"
      title={template ? t('communication.edit_template') : t('communication.new_template')}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>{t('common.cancel')}</Button>
          <Button type="submit" form="message-template-form" isLoading={saving}>{t('common.save')}</Button>
        </>
      }
    >
      <form id="message-template-form" onSubmit={submit} noValidate className="flex flex-col gap-ds-4">
        {banner && <Alert variant="error">{banner}</Alert>}
        <Input name="name" label={t('communication.name')} required maxLength={120} value={form.name} error={fieldErrors.name} onChange={(e) => set('name', e.target.value)} />
        <div className="grid grid-cols-1 gap-ds-4 sm:grid-cols-2">
          <Select
            name="type"
            label={t('communication.type')}
            value={form.type}
            error={fieldErrors.type}
            hint={form.type === 'marketing' ? t('communication.marketing_hint') : undefined}
            options={TEMPLATE_TYPES.map((type) => ({ value: type, label: type === 'marketing' ? t('communication.type_marketing') : t(`messages.types.${type}`) }))}
            onChange={(e) => set('type', e.target.value as TemplateType)}
          />
          <SegmentedControl
            name="language"
            label={t('communication.language')}
            value={form.language}
            error={fieldErrors.language}
            options={(['ar', 'en'] as const).map((lang) => ({ value: lang, label: t(`communication.languages.${lang}`) }))}
            onChange={(v) => v && set('language', v)}
          />
        </div>
        <SegmentedControl
          name="channel"
          label={t('communication.channel')}
          value={form.channel}
          error={fieldErrors.channel}
          options={CHANNELS.map((channel) => ({ value: channel, label: t(channelLabelKey(channel)) }))}
          onChange={(v) => v && set('channel', v)}
        />
        {email && (
          <Input
            name="subject"
            label={t('communication.subject')}
            hint={t('communication.subject_hint')}
            required
            maxLength={SUBJECT_LIMIT}
            dir={form.language === 'ar' ? 'rtl' : 'ltr'}
            value={form.subject}
            error={fieldErrors.subject}
            onChange={(e) => set('subject', e.target.value)}
          />
        )}
        <div className="flex flex-col gap-ds-2">
          <Textarea
            ref={bodyRef}
            name="body"
            label={t('communication.body')}
            required
            rows={6}
            dir={form.language === 'ar' ? 'rtl' : 'ltr'}
            value={form.body}
            error={fieldErrors.body}
            hint={t('messages.length', { length: form.body.length, limit })}
            onChange={(e) => set('body', e.target.value)}
          />
          <div role="group" aria-label={t('communication.placeholders')} className="flex flex-col gap-ds-1">
            <span className="text-sm font-medium text-text">{t('communication.placeholders')}</span>
            <span className="text-sm text-text-secondary">{t('communication.placeholders_hint')}</span>
            <div className="flex flex-wrap gap-ds-2">
              {ALLOWED_BY_TYPE[form.type].map((name) => (
                <Chip key={name} title={`{{${name}}}`} onMouseDown={(e) => e.preventDefault()} onClick={() => insert(name)}>
                  {t(`messages.placeholders.${name}`)}
                </Chip>
              ))}
            </div>
          </div>
          {unusable.length > 0 && (
            <Alert variant="warning">
              {t('communication.unusable_placeholders', { placeholders: unusable.map((n) => `{{${n}}}`).join(', ') })}
            </Alert>
          )}
        </div>
        {form.channel === 'whatsapp' && (
          <Input
            name="whatsapp_template_name"
            label={t('communication.whatsapp_template_name')}
            hint={form.type === 'marketing' ? t('communication.marketing_whatsapp_hint') : t('communication.whatsapp_template_hint')}
            dir="ltr"
            maxLength={120}
            value={form.whatsapp_template_name}
            error={fieldErrors.whatsapp_template_name}
            onChange={(e) => set('whatsapp_template_name', e.target.value)}
          />
        )}
        <div className="flex flex-col gap-ds-2">
          <Toggle name="is_active" label={t('communication.is_active')} checked={form.is_active} onChange={(v) => setForm((prev) => ({ ...prev, is_active: v, is_default: v ? prev.is_default : false }))} />
          <Toggle name="is_default" label={t('communication.is_default')} checked={form.is_default} disabled={!form.is_active} onChange={(v) => set('is_default', v)} />
          <span className="text-sm text-text-secondary">{t('communication.default_hint')}</span>
          {fieldErrors.is_default && <span className="text-sm text-danger-text">{fieldErrors.is_default}</span>}
        </div>
        <section aria-labelledby="template-preview-title" className="rounded-md border border-border bg-table-header p-ds-4">
          <h3 id="template-preview-title" className="mb-ds-2 text-sm font-semibold text-text">{t('communication.sample_preview')}</h3>
          {form.body.trim() === '' ? (
            <p className="text-sm text-text-secondary">{t('communication.preview_empty')}</p>
          ) : (
            <div dir={form.language === 'ar' ? 'rtl' : 'ltr'} lang={form.language} data-testid="template-preview" className="flex flex-col gap-ds-2 text-md text-text">
              {subjectPreview && subjectPreview.text && <p className="font-semibold">{subjectPreview.text}</p>}
              <p className="whitespace-pre-line">{preview.text}</p>
            </div>
          )}
        </section>
      </form>
    </Modal>
  );
}
