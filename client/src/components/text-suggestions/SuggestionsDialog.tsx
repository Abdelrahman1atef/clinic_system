import { useCallback, useEffect, useId, useMemo, useRef, useState, type FormEvent, type SyntheticEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Pencil, Trash2 } from 'lucide-react';
import { Alert, Button, Input, Modal, SegmentedControl, Skeleton, Textarea } from '../ui';
import { isApiError } from '../../api/client';
import * as textSuggestionsApi from '../../api/text-suggestions';
import type { TextSuggestion, TextSuggestionContext, TextSuggestionLanguage } from '../../api/text-suggestions';
import { useFieldErrors } from '../../hooks/useFieldErrors';
import { foldSearchText } from '../../utils/arabic';
import { firstLine, guessLanguage } from './insertText';

/** §3 entity limits (the server validates them too). */
const TITLE_MAX = 80;
const BODY_MAX = 2000;

interface Draft {
  /** `null` = a new personal suggestion. */
  id: string | null;
  title: string;
  body: string;
  language: TextSuggestionLanguage;
}

export interface SuggestionsDialogProps {
  context: TextSuggestionContext;
  /** The field's name — in the dialog's title. */
  fieldLabel: string;
  /** The field's text now — what *Save current text as my suggestion* keeps. */
  value: string;
  /** Puts a suggestion's text into the field; `false` when it would not fit (the field's maximum length). */
  onInsert: (text: string) => boolean;
  onClose: () => void;
}

/** Events of this dialog stay in it: it is rendered in a portal, and React would hand them to the field's own form. */
const keepInside = (e: SyntheticEvent) => e.stopPropagation();

/**
 * 040 (MVP v1.36 §3 S3–S6): the suggestions for one kind of field — the clinic's, then the user's own, each in the
 * reader's language first — with a search box; one click inserts, the dialog stays open until *Done*. *Save current
 * text as my suggestion* keeps the field's text as a personal suggestion; the user edits and deletes their own here.
 * Mounted only while open, through a portal (the field may sit inside another dialog's form).
 */
export function SuggestionsDialog({ context, fieldLabel, value, onInsert, onClose }: SuggestionsDialogProps) {
  const { t, i18n } = useTranslation();
  const reader: TextSuggestionLanguage = i18n.language === 'ar' ? 'ar' : 'en';
  const searchRef = useRef<HTMLInputElement>(null);
  const clinicId = useId();
  const mineId = useId();
  const [items, setItems] = useState<TextSuggestion[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [q, setQ] = useState('');
  const [status, setStatus] = useState('');
  const [draft, setDraft] = useState<Draft | null>(null);
  const [saving, setSaving] = useState(false);
  const { fieldErrors, banner, setFromError, clearField, reset } = useFieldErrors();

  const load = useCallback(async () => {
    try {
      setItems(await textSuggestionsApi.list(context));
      setLoadError(null);
    } catch (err) {
      setItems([]);
      setLoadError(isApiError(err) ? err.message : t('errors.unexpected'));
    }
  }, [context, t]);

  useEffect(() => {
    void load();
  }, [load]);

  // S4: every folded word of the search in the title or the text; S3: the reader's language first, order kept.
  const groups = useMemo(() => {
    const terms = foldSearchText(q).split(' ').filter(Boolean);
    const shown = (items ?? []).filter((s) => {
      const text = foldSearchText(`${s.title} ${s.body}`);
      return terms.every((term) => text.includes(term));
    });
    const readerFirst = (list: TextSuggestion[]) => [...list.filter((s) => s.language === reader), ...list.filter((s) => s.language !== reader)];
    return { clinic: readerFirst(shown.filter((s) => s.scope === 'clinic')), mine: readerFirst(shown.filter((s) => s.scope === 'mine')) };
  }, [items, q, reader]);

  const insert = (s: TextSuggestion) =>
    setStatus(onInsert(s.body) ? t('text_suggestions.inserted', { title: s.title }) : t('text_suggestions.too_long'));

  const openDraft = (next: Draft) => {
    reset();
    setStatus('');
    setDraft(next);
  };

  const save = async (e: FormEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (!draft) return;
    setSaving(true);
    reset();
    const fields = { title: draft.title.trim(), body: draft.body.trim(), language: draft.language };
    try {
      if (draft.id) await textSuggestionsApi.update(draft.id, fields);
      else await textSuggestionsApi.create({ ...fields, context, scope: 'mine' });
      setDraft(null);
      setStatus(t('text_suggestions.saved_mine'));
      await load();
    } catch (err) {
      setFromError(err);
    } finally {
      setSaving(false);
    }
  };

  const removeMine = async (s: TextSuggestion) => {
    try {
      await textSuggestionsApi.remove(s.id);
      setItems((prev) => (prev ?? []).filter((item) => item.id !== s.id));
      setStatus(t('text_suggestions.deleted_mine', { title: s.title }));
    } catch (err) {
      setStatus(isApiError(err) ? err.message : t('errors.unexpected'));
    }
  };

  const nothingMatches = q.trim() !== '' && groups.clinic.length === 0 && groups.mine.length === 0;

  const renderItem = (s: TextSuggestion) => (
    <li key={s.id} className="flex items-start gap-ds-1">
      <Button
        variant="ghost"
        className="min-w-0 flex-1 justify-start px-ds-3 py-ds-2 text-start font-normal"
        aria-label={t('text_suggestions.insert', { title: s.title })}
        onClick={() => insert(s)}
      >
        <span className="flex min-w-0 flex-col gap-[2px]" dir={s.language === 'ar' ? 'rtl' : 'ltr'} lang={s.language}>
          <span className="font-semibold text-text">{s.title}</span>
          <span className="line-clamp-2 text-sm text-text-secondary">{s.body}</span>
        </span>
      </Button>
      {s.scope === 'mine' && (
        <>
          <Button
            variant="ghost"
            size="sm"
            iconOnly
            aria-label={t('text_suggestions.edit_mine', { title: s.title })}
            onClick={() => openDraft({ id: s.id, title: s.title, body: s.body, language: s.language })}
          >
            <Pencil className="h-4 w-4" aria-hidden="true" />
          </Button>
          <Button variant="danger" size="sm" iconOnly aria-label={t('text_suggestions.delete_mine', { title: s.title })} onClick={() => void removeMine(s)}>
            <Trash2 className="h-4 w-4" aria-hidden="true" />
          </Button>
        </>
      )}
    </li>
  );

  return (
    <div onKeyDown={keepInside} onKeyUp={keepInside} onClick={keepInside} onMouseDown={keepInside} onPointerDown={keepInside} onSubmit={keepInside}>
      <Modal
        open
        onClose={onClose}
        title={t('text_suggestions.dialog_title', { field: fieldLabel })}
        initialFocusRef={searchRef}
        footer={
          <>
            {!draft && (
              <Button
                variant="secondary"
                disabled={value.trim() === ''}
                onClick={() => openDraft({ id: null, title: firstLine(value), body: value.trim(), language: guessLanguage(value) })}
              >
                {t('text_suggestions.save_mine')}
              </Button>
            )}
            <Button onClick={onClose}>{t('text_suggestions.done')}</Button>
          </>
        }
      >
        <div className="flex flex-col gap-ds-4">
          {draft ? (
            <form onSubmit={save} noValidate className="flex flex-col gap-ds-4">
              <h3 className="m-0 text-md font-semibold text-text">{draft.id ? t('text_suggestions.edit_heading') : t('text_suggestions.new_heading')}</h3>
              {banner && <Alert variant="error">{banner}</Alert>}
              <Input
                name="text-suggestion-title"
                label={t('text_suggestions.title')}
                required
                maxLength={TITLE_MAX}
                value={draft.title}
                error={fieldErrors.title}
                onChange={(e) => {
                  setDraft({ ...draft, title: e.target.value });
                  clearField('title');
                }}
              />
              <Textarea
                name="text-suggestion-body"
                label={t('text_suggestions.body')}
                required
                rows={4}
                maxLength={BODY_MAX}
                dir="auto"
                value={draft.body}
                error={fieldErrors.body}
                onChange={(e) => {
                  setDraft({ ...draft, body: e.target.value });
                  clearField('body');
                }}
              />
              <SegmentedControl
                name="text-suggestion-language"
                label={t('text_suggestions.language')}
                value={draft.language}
                onChange={(language) => language && setDraft({ ...draft, language })}
                options={(['ar', 'en'] as const).map((language) => ({ value: language, label: t(`text_suggestions.languages.${language}`) }))}
              />
              <div className="flex justify-end gap-ds-2">
                <Button variant="secondary" onClick={() => setDraft(null)}>{t('common.cancel')}</Button>
                <Button type="submit" isLoading={saving}>{t('text_suggestions.save')}</Button>
              </div>
            </form>
          ) : (
            <>
              <Input
                ref={searchRef}
                type="search"
                name="text-suggestion-search"
                label={t('text_suggestions.search')}
                placeholder={t('text_suggestions.search_placeholder')}
                autoComplete="off"
                value={q}
                onChange={(e) => setQ(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') e.preventDefault();
                }}
              />
              {loadError && <Alert variant="error">{loadError}</Alert>}
              {items === null ? (
                <Skeleton />
              ) : nothingMatches ? (
                <p className="m-0 text-sm text-text-secondary">{t('text_suggestions.no_match')}</p>
              ) : (
                <div className="flex max-h-[50vh] flex-col gap-ds-4 overflow-y-auto">
                  <section aria-labelledby={clinicId} className="flex flex-col gap-ds-1">
                    <h3 id={clinicId} className="m-0 text-sm font-semibold text-text-secondary">{t('text_suggestions.clinic')}</h3>
                    {groups.clinic.length > 0 ? (
                      <ul className="m-0 flex list-none flex-col gap-ds-1 p-0">{groups.clinic.map(renderItem)}</ul>
                    ) : (
                      <p className="m-0 text-sm text-text-secondary">{t('text_suggestions.empty_clinic')}</p>
                    )}
                  </section>
                  <section aria-labelledby={mineId} className="flex flex-col gap-ds-1">
                    <h3 id={mineId} className="m-0 text-sm font-semibold text-text-secondary">{t('text_suggestions.mine')}</h3>
                    {groups.mine.length > 0 ? (
                      <ul className="m-0 flex list-none flex-col gap-ds-1 p-0">{groups.mine.map(renderItem)}</ul>
                    ) : (
                      <p className="m-0 text-sm text-text-secondary">{t('text_suggestions.empty_mine')}</p>
                    )}
                  </section>
                </div>
              )}
            </>
          )}
          <p role="status" aria-live="polite" className="m-0 min-h-5 text-sm text-text-secondary">
            {status}
          </p>
        </div>
      </Modal>
    </div>
  );
}

export default SuggestionsDialog;
