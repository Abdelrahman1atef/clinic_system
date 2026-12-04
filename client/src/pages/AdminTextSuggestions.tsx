import { usePermissions } from '../hooks/usePermissions';
import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { ArrowDown, ArrowUp, Inbox, Plus, TextQuote } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useFieldErrors } from '../hooks/useFieldErrors';
import * as textSuggestionsApi from '../api/text-suggestions';
import { TEXT_SUGGESTION_CONTEXTS, type TextSuggestion, type TextSuggestionContext, type TextSuggestionLanguage } from '../api/text-suggestions';
import { isApiError } from '../api/client';
import {
  Alert, Badge, Button, Input, Modal, PageHeader, SegmentedControl, Select, Skeleton, Table, TableActions, TableBody, TableCard,
  TableCell, TableEmpty, TableHead, TableHeaderCell, TableRow, Textarea, Toggle, useToast,
} from '../components/ui';

const COLUMNS = 5;
/** MVP v1.36 §3 entity: title and text lengths. */
const TITLE_MAX = 80;
const BODY_MAX = 2000;

interface FormState {
  context: TextSuggestionContext;
  language: TextSuggestionLanguage;
  title: string;
  body: string;
}

/**
 * 040 (MVP v1.36 §3 S7): the clinic-wide text suggestions, for Text Suggestions Write (Owner, Admin) — one kind of field
 * and one language at a time, in the order users see them. Add, edit, move up / down, switch off and delete; personal
 * suggestions are private and never listed here.
 */
export default function AdminTextSuggestions() {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const { can } = usePermissions();
  const canWrite = can('text_suggestions', 'write');
  const [context, setContext] = useState<TextSuggestionContext>('chief_complaint');
  const [language, setLanguage] = useState<TextSuggestionLanguage>(i18n.language === 'ar' ? 'ar' : 'en');
  const [rows, setRows] = useState<TextSuggestion[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<TextSuggestion | 'new' | null>(null);
  const [form, setForm] = useState<FormState>({ context, language, title: '', body: '' });
  const [saving, setSaving] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<TextSuggestion | null>(null);
  const { fieldErrors, banner, setFromError, clearField, reset } = useFieldErrors();

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setRows(await textSuggestionsApi.manage(context));
      setError(null);
    } catch (err) {
      setError(isApiError(err) ? err.message : t('errors.unexpected'));
    } finally {
      setLoading(false);
    }
  }, [context, t]);

  useEffect(() => {
    void load();
  }, [load]);

  // The list users see: this language, in order (the API sorts by order, then title).
  const shown = useMemo(() => rows.filter((r) => r.language === language), [rows, language]);
  const offeredCount = shown.filter((r) => r.is_active).length;

  const fail = (err: unknown) => setError(isApiError(err) ? err.message : t('errors.unexpected'));

  const openNew = () => {
    reset();
    setForm({ context, language, title: '', body: '' });
    setEditing('new');
  };
  const openEdit = (row: TextSuggestion) => {
    reset();
    setForm({ context: row.context, language: row.language, title: row.title, body: row.body });
    setEditing(row);
  };

  const set = <K extends keyof FormState>(field: K, value: FormState[K]) => {
    setForm((prev) => ({ ...prev, [field]: value }));
    clearField(field);
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!editing) return;
    setSaving(true);
    reset();
    const input = { context: form.context, language: form.language, title: form.title.trim(), body: form.body.trim() };
    try {
      if (editing === 'new') await textSuggestionsApi.create({ ...input, scope: 'clinic' });
      else await textSuggestionsApi.update(editing.id, input);
      toast.show({ variant: 'success', message: t('text_suggestions.admin.saved') });
      setEditing(null);
      await load();
    } catch (err) {
      setFromError(err);
    } finally {
      setSaving(false);
    }
  };

  const toggleActive = async (row: TextSuggestion, is_active: boolean) => {
    setBusy(row.id);
    try {
      const updated = await textSuggestionsApi.update(row.id, { is_active });
      setRows((prev) => prev.map((r) => (r.id === updated.id ? updated : r)));
      setError(null);
    } catch (err) {
      fail(err);
    } finally {
      setBusy(null);
    }
  };

  /** Swaps the order of two neighbours (equal orders are first pulled apart, so the move always shows). */
  const move = async (index: number, step: -1 | 1) => {
    const row = shown[index];
    const other = shown[index + step];
    if (!row || !other) return;
    setBusy(row.id);
    const rowOrder = other.sort_order === row.sort_order ? other.sort_order + step : other.sort_order;
    try {
      await textSuggestionsApi.update(row.id, { sort_order: Math.max(0, rowOrder) });
      await textSuggestionsApi.update(other.id, { sort_order: row.sort_order });
      setError(null);
      await load();
    } catch (err) {
      fail(err);
    } finally {
      setBusy(null);
    }
  };

  const confirmDelete = async () => {
    if (!deleting) return;
    setSaving(true);
    try {
      await textSuggestionsApi.remove(deleting.id);
      toast.show({ variant: 'success', message: t('text_suggestions.admin.deleted') });
      setDeleting(null);
      await load();
    } catch (err) {
      fail(err);
      setDeleting(null);
    } finally {
      setSaving(false);
    }
  };

  const contextOptions = TEXT_SUGGESTION_CONTEXTS.map((value) => ({ value, label: t(`text_suggestions.contexts.${value}`) }));
  const languageOptions = (['ar', 'en'] as const).map((value) => ({ value, label: t(`text_suggestions.languages.${value}`) }));

  return (
    <div>
      <PageHeader
        title={t('text_suggestions.admin.title')}
        icon={<TextQuote />}
        subtitle={t('text_suggestions.admin.subtitle', { count: shown.length, active: offeredCount })}
        actions={
          <div className="grid w-full grid-cols-1 items-end gap-ds-2 sm:w-auto sm:grid-cols-[minmax(180px,1fr)_auto_auto]">
            <div className="min-w-0 sm:min-w-[220px]">
              <Select name="context" label={t('text_suggestions.admin.context')} value={context} options={contextOptions}
                onChange={(e) => setContext(e.target.value as TextSuggestionContext)} />
            </div>
            <div className="pb-[2px]"><SegmentedControl name="language" label={t('text_suggestions.language')} value={language}
              onChange={(next) => next && setLanguage(next)} options={languageOptions} />
            </div>
            {canWrite && <Button onClick={openNew}>
              <Plus className="h-4 w-4" aria-hidden="true" />
              {t('text_suggestions.admin.add')}
            </Button>}
          </div>
        }
      />

      {error && <Alert variant="error" className="mb-ds-4">{error}</Alert>}
      <Alert variant="info" className="mb-ds-4">
        {t('text_suggestions.admin.hint')}
      </Alert>

      <TableCard className="h-[min(68vh,720px)] flex flex-col">
        <Table scrollContainerClassName="min-h-0 flex-1 overflow-auto">
          <TableHead>
            <TableRow>
              <TableHeaderCell>{t('text_suggestions.admin.order')}</TableHeaderCell>
              <TableHeaderCell>{t('text_suggestions.title')}</TableHeaderCell>
              <TableHeaderCell>{t('text_suggestions.body')}</TableHeaderCell>
              <TableHeaderCell>{t('common.status')}</TableHeaderCell>
              <TableHeaderCell>{t('common.actions')}</TableHeaderCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {loading && rows.length === 0 ? (
              <TableRow>
                <TableCell colSpan={COLUMNS}>
                  <Skeleton />
                </TableCell>
              </TableRow>
            ) : shown.length === 0 ? (
              <TableEmpty message={t('text_suggestions.admin.empty')} colSpan={COLUMNS} icon={<Inbox />} />
            ) : (
              shown.map((row, index) => (
                <TableRow openOnClick key={row.id}>
                  <TableCell>
                    <span className="inline-flex gap-ds-1">
                      <Button
                        variant="ghost"
                        size="sm"
                        iconOnly
                        aria-label={t('text_suggestions.admin.move_up', { title: row.title })}
                        disabled={!canWrite || index === 0 || busy !== null}
                        onClick={() => void move(index, -1)}
                      >
                        <ArrowUp className="h-4 w-4" aria-hidden="true" />
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        iconOnly
                        aria-label={t('text_suggestions.admin.move_down', { title: row.title })}
                        disabled={!canWrite || index === shown.length - 1 || busy !== null}
                        onClick={() => void move(index, 1)}
                      >
                        <ArrowDown className="h-4 w-4" aria-hidden="true" />
                      </Button>
                    </span>
                  </TableCell>
                  <TableCell>
                    <span dir={row.language === 'ar' ? 'rtl' : 'ltr'} className="font-semibold">{row.title}</span>
                  </TableCell>
                  <TableCell>
                    <span dir={row.language === 'ar' ? 'rtl' : 'ltr'} className="line-clamp-2 text-sm text-text-secondary">{row.body}</span>
                  </TableCell>
                  <TableCell>
                    <span className="inline-flex flex-wrap items-center gap-ds-3">
                      <Toggle
                        name={`offered-${row.id}`}
                        aria-label={t('text_suggestions.admin.offered_for', { title: row.title })}
                        checked={row.is_active}
                        disabled={!canWrite || busy === row.id}
                        onChange={(next) => void toggleActive(row, next)}
                      />
                      <Badge variant={row.is_active ? 'success' : 'neutral'}>
                        {row.is_active ? t('text_suggestions.admin.offered') : t('text_suggestions.admin.switched_off')}
                      </Badge>
                    </span>
                  </TableCell>
                  <TableCell>
                    <TableActions>
                      {canWrite && <>
                      <Button data-row-details size="sm" variant="ghost" onClick={() => openEdit(row)}>
                        {t('common.edit')}
                      </Button>
                      <Button size="sm" variant="danger" onClick={() => setDeleting(row)}>
                        {t('common.delete')}
                      </Button>
                    </>}
                    </TableActions>
                  </TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      </TableCard>

      <Modal
        open={editing !== null}
        onClose={() => setEditing(null)}
        title={editing === 'new' ? t('text_suggestions.admin.add') : t('text_suggestions.admin.edit')}
        footer={
          <>
            <Button variant="secondary" onClick={() => setEditing(null)}>
              {t('common.cancel')}
            </Button>
            <Button type="submit" form="text-suggestion-form" isLoading={saving}>
              {t('common.save')}
            </Button>
          </>
        }
      >
        <form id="text-suggestion-form" onSubmit={handleSubmit} noValidate className="flex flex-col gap-ds-4">
          {banner && <Alert variant="error">{banner}</Alert>}
          <Select
            name="suggestion-context"
            label={t('text_suggestions.admin.context')}
            value={form.context}
            options={contextOptions}
            error={fieldErrors.context}
            onChange={(e) => set('context', e.target.value as TextSuggestionContext)}
          />
          <SegmentedControl
            name="suggestion-language"
            label={t('text_suggestions.language')}
            value={form.language}
            error={fieldErrors.language}
            onChange={(next) => next && set('language', next)}
            options={languageOptions}
          />
          <Input
            name="suggestion-title"
            label={t('text_suggestions.title')}
            required
            maxLength={TITLE_MAX}
            dir={form.language === 'ar' ? 'rtl' : 'ltr'}
            value={form.title}
            error={fieldErrors.title}
            onChange={(e) => set('title', e.target.value)}
          />
          <Textarea
            name="suggestion-body"
            label={t('text_suggestions.body')}
            required
            rows={5}
            maxLength={BODY_MAX}
            dir={form.language === 'ar' ? 'rtl' : 'ltr'}
            value={form.body}
            error={fieldErrors.body}
            onChange={(e) => set('body', e.target.value)}
          />
        </form>
      </Modal>

      <Modal
        open={deleting !== null}
        onClose={() => setDeleting(null)}
        title={t('text_suggestions.admin.delete_title')}
        size="sm"
        footer={
          <>
            <Button variant="secondary" onClick={() => setDeleting(null)}>
              {t('common.cancel')}
            </Button>
            <Button variant="danger" isLoading={saving} onClick={() => void confirmDelete()}>
              {t('common.delete')}
            </Button>
          </>
        }
      >
        <p className="m-0 text-md text-text">{t('text_suggestions.admin.delete_confirm', { title: deleting?.title ?? '' })}</p>
      </Modal>
    </div>
  );
}
