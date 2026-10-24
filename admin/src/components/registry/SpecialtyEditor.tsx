import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Plus, Trash2 } from 'lucide-react';
import { Alert, Button, Checkbox, Input, Modal, Select, Textarea, Toggle } from '@clinic/ui';
import * as registryApi from '../../api/registry';
import { COVERAGE_KEYS, type BodyRegion, type CoverageLine, type Specialty } from '../../api/registry';
import type { ModuleInfo } from '../../api/plans';
import { useFieldErrors } from '../../hooks/useFieldErrors';

export interface SpecialtyEditorProps {
  open: boolean;
  /** The specialty being edited, or null to add one. */
  specialty: Specialty | null;
  regions: BodyRegion[];
  /** Every specialty (flat) - the parent choices. */
  all: Specialty[];
  modules: ModuleInfo[];
  onClose: () => void;
  onSaved: (specialty: Specialty) => void;
}

interface Form {
  slug: string;
  name: string;
  name_ar: string;
  parent_id: string;
  body_region_ids: Set<string>;
  module_keys: Set<string>;
  summary: string;
  summary_ar: string;
  coverage: CoverageLine[];
  is_featured: boolean;
  sort_order: string;
  notes: string;
  fit_rating: string;
  market_rating: string;
  risk_rating: string;
}

const blank = (): Form => ({
  slug: '', name: '', name_ar: '', parent_id: '', body_region_ids: new Set(), module_keys: new Set(), summary: '', summary_ar: '', coverage: [],
  is_featured: false, sort_order: '0', notes: '', fit_rating: '', market_rating: '', risk_rating: '',
});

const fromSpecialty = (s: Specialty): Form => ({
  slug: s.slug, name: s.name, name_ar: s.name_ar, parent_id: s.parent_id ?? '', body_region_ids: new Set(s.body_region_ids), module_keys: new Set(s.module_keys),
  summary: s.summary, summary_ar: s.summary_ar, coverage: s.coverage.map((c) => ({ ...c })), is_featured: s.is_featured, sort_order: String(s.sort_order),
  notes: s.notes ?? '', fit_rating: s.fit_rating === null ? '' : String(s.fit_rating), market_rating: s.market_rating === null ? '' : String(s.market_rating),
  risk_rating: s.risk_rating === null ? '' : String(s.risk_rating),
});

const flatten = (regions: BodyRegion[], depth = 0): { region: BodyRegion; depth: number }[] =>
  regions.flatMap((r) => [{ region: r, depth }, ...flatten(r.children ?? [], depth + 1)]);

const RATINGS = ['0', '1', '2', '3', '4', '5'];
const toRating = (value: string): number | null => (value === '' ? null : Number(value));

/**
 * 028 US11 (contracts/ui.md *Specialties*): the specialty drawer - names and summary in both languages, the parent, its body
 * regions, the module keys it switches on, the coverage lines shown to prospects (EN / AR, included or not), the three
 * internal ratings (0-5, blank = not rated) and the order. The status is not here: it has its own dialog with a note.
 */
export default function SpecialtyEditor({ open, specialty, regions, all, modules, onClose, onSaved }: SpecialtyEditorProps) {
  const { t, i18n } = useTranslation();
  const [form, setForm] = useState<Form>(blank);
  const [busy, setBusy] = useState(false);
  const { fieldErrors, banner, setFromError, clearField, reset } = useFieldErrors();
  const editing = specialty !== null;
  const ar = i18n.language === 'ar';

  useEffect(() => {
    if (open) {
      setForm(specialty ? fromSpecialty(specialty) : blank());
      reset();
    }
    // Re-seed only when the dialog opens for a (different) specialty.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, specialty?.id]);

  const regionRows = useMemo(() => flatten(regions), [regions]);
  const parents = all.filter((s) => s.id !== specialty?.id);
  const set = <K extends keyof Form>(key: K, value: Form[K]) => {
    setForm((f) => ({ ...f, [key]: value }));
    clearField(key);
  };
  const toggle = (key: 'body_region_ids' | 'module_keys', id: string, on: boolean) => {
    const next = new Set(form[key]);
    if (on) next.add(id);
    else next.delete(id);
    set(key, next);
  };
  const setLine = (index: number, patch: Partial<CoverageLine>) => set('coverage', form.coverage.map((c, i) => (i === index ? { ...c, ...patch } : c)));

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    reset();
    try {
      const common = {
        name: form.name.trim(),
        name_ar: form.name_ar.trim(),
        parent_id: form.parent_id || null,
        body_region_ids: [...form.body_region_ids],
        module_keys: [...form.module_keys],
        summary: form.summary.trim(),
        summary_ar: form.summary_ar.trim(),
        coverage: form.coverage.filter((c) => c.text.trim() || c.text_ar.trim()),
        is_featured: form.is_featured,
        sort_order: Number(form.sort_order) || 0,
        notes: form.notes.trim() || null,
        fit_rating: toRating(form.fit_rating),
        market_rating: toRating(form.market_rating),
        risk_rating: toRating(form.risk_rating),
      };
      const saved = specialty ? await registryApi.updateSpecialty(specialty.id, common) : await registryApi.createSpecialty({ slug: form.slug.trim(), ...common });
      onSaved(saved);
      onClose();
    } catch (err) {
      setFromError(err);
    } finally {
      setBusy(false);
    }
  };

  const ratingSelect = (key: 'fit_rating' | 'market_rating' | 'risk_rating') => (
    <Select
      name={key}
      label={t(`registry.editor.${key}`)}
      placeholder={t('registry.editor.not_rated')}
      value={form[key]}
      options={RATINGS.map((r) => ({ value: r, label: r }))}
      error={fieldErrors[key]}
      onChange={(e) => set(key, e.target.value)}
    />
  );

  return (
    <Modal
      open={open}
      onClose={onClose}
      variant="sheet"
      size="lg"
      title={editing ? t('registry.editor.edit_title', { name: ar ? specialty.name_ar : specialty.name }) : t('registry.editor.new_title')}
      footer={
        <>
          <Button variant="secondary" type="button" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" form="specialty-form" isLoading={busy}>
            {t('common.save')}
          </Button>
        </>
      }
    >
      <form id="specialty-form" onSubmit={submit} className="space-y-ds-5" noValidate>
        {banner && <Alert variant="error">{banner}</Alert>}
        <div className="grid grid-cols-1 gap-ds-4 md:grid-cols-2">
          <Input name="slug" label={t('registry.slug')} hint={editing ? t('registry.editor.slug_locked') : t('registry.editor.slug_hint')} value={form.slug} disabled={editing} dir="ltr" error={fieldErrors.slug} onChange={(e) => set('slug', e.target.value)} />
          <Select
            name="parent_id"
            label={t('registry.editor.parent')}
            placeholder={t('registry.editor.no_parent')}
            value={form.parent_id}
            options={parents.map((p) => ({ value: p.id, label: ar ? p.name_ar : p.name }))}
            error={fieldErrors.parent_id}
            onChange={(e) => set('parent_id', e.target.value)}
          />
          <Input name="name" label={t('registry.editor.name_en')} value={form.name} error={fieldErrors.name} onChange={(e) => set('name', e.target.value)} />
          <Input name="name_ar" label={t('registry.editor.name_ar')} dir="rtl" value={form.name_ar} error={fieldErrors.name_ar} onChange={(e) => set('name_ar', e.target.value)} />
          <Textarea name="summary" rows={2} maxLength={500} label={t('registry.editor.summary_en')} value={form.summary} error={fieldErrors.summary} onChange={(e) => set('summary', e.target.value)} />
          <Textarea name="summary_ar" rows={2} maxLength={500} dir="rtl" label={t('registry.editor.summary_ar')} value={form.summary_ar} error={fieldErrors.summary_ar} onChange={(e) => set('summary_ar', e.target.value)} />
        </div>

        <fieldset className="space-y-ds-2">
          <legend className="text-md font-semibold text-text-primary">{t('registry.editor.regions')}</legend>
          {regionRows.length === 0 && <p className="text-sm text-text-secondary">{t('registry.regions.empty')}</p>}
          {regionRows.map(({ region, depth }) => (
            <div key={region.id} style={{ paddingInlineStart: `${depth * 1.25}rem` }}>
              <Checkbox name={`region_${region.slug}`} label={ar ? region.name_ar : region.name} checked={form.body_region_ids.has(region.id)} onChange={(e) => toggle('body_region_ids', region.id, e.target.checked)} />
            </div>
          ))}
        </fieldset>

        <fieldset className="space-y-ds-2">
          <legend className="text-md font-semibold text-text-primary">{t('registry.editor.modules')}</legend>
          <p className="text-sm text-text-secondary">{t('registry.editor.modules_hint')}</p>
          {fieldErrors.module_keys && <Alert variant="error">{fieldErrors.module_keys}</Alert>}
          {modules.map((m) => (
            <Checkbox
              key={m.key}
              name={`module_${m.key}`}
              label={
                <span>
                  {ar ? m.name_ar : m.name} <span dir="ltr" className="text-sm text-text-secondary">{m.key}</span>
                </span>
              }
              checked={form.module_keys.has(m.key)}
              onChange={(e) => toggle('module_keys', m.key, e.target.checked)}
            />
          ))}
        </fieldset>

        <fieldset className="space-y-ds-3">
          <legend className="text-md font-semibold text-text-primary">{t('registry.editor.coverage')}</legend>
          <p className="text-sm text-text-secondary">{t('registry.editor.coverage_hint')}</p>
          {fieldErrors.coverage && <Alert variant="error">{fieldErrors.coverage}</Alert>}
          {form.coverage.map((line, index) => (
            <div key={index} className="flex flex-wrap items-end gap-ds-3" data-testid="coverage-line">
              <Input name={`coverage_text_${index}`} label={t('registry.editor.coverage_en')} value={line.text} className="min-w-48 flex-1" onChange={(e) => setLine(index, { text: e.target.value })} />
              <Input name={`coverage_text_ar_${index}`} label={t('registry.editor.coverage_ar')} dir="rtl" value={line.text_ar} className="min-w-48 flex-1" onChange={(e) => setLine(index, { text_ar: e.target.value })} />
              <Select
                name={`coverage_key_${index}`}
                label={t('registry.editor.coverage_key')}
                placeholder={t('registry.editor.no_key')}
                value={line.key ?? ''}
                className="min-w-40"
                options={COVERAGE_KEYS.map((key) => ({ value: key, label: t(`registry.coverage_keys.${key}`) }))}
                onChange={(e) => setLine(index, { key: e.target.value || null })}
              />
              <Toggle name={`coverage_included_${index}`} label={t('registry.editor.included')} checked={line.included} onChange={(on) => setLine(index, { included: on })} />
              <Button type="button" variant="secondary" size="sm" aria-label={t('registry.editor.remove_line')} onClick={() => set('coverage', form.coverage.filter((_, i) => i !== index))}>
                <Trash2 className="h-4 w-4" aria-hidden="true" />
              </Button>
            </div>
          ))}
          <Button type="button" variant="secondary" size="sm" onClick={() => set('coverage', [...form.coverage, { text: '', text_ar: '', included: true }])}>
            <Plus className="h-4 w-4" aria-hidden="true" />
            {t('registry.editor.add_line')}
          </Button>
        </fieldset>

        <fieldset className="space-y-ds-3">
          <legend className="text-md font-semibold text-text-primary">{t('registry.editor.ratings')}</legend>
          <div className="grid grid-cols-1 gap-ds-4 md:grid-cols-3">
            {ratingSelect('fit_rating')}
            {ratingSelect('market_rating')}
            {ratingSelect('risk_rating')}
          </div>
        </fieldset>

        <div className="grid grid-cols-1 gap-ds-4 md:grid-cols-2">
          <Input name="sort_order" type="number" min={0} label={t('registry.editor.sort_order')} value={form.sort_order} error={fieldErrors.sort_order} onChange={(e) => set('sort_order', e.target.value)} />
          <Toggle name="is_featured" label={t('registry.editor.featured')} checked={form.is_featured} onChange={(on) => set('is_featured', on)} />
        </div>
        <Textarea name="notes" rows={2} maxLength={1000} label={t('registry.editor.notes')} hint={t('registry.editor.notes_hint')} value={form.notes} error={fieldErrors.notes} onChange={(e) => set('notes', e.target.value)} />
      </form>
    </Modal>
  );
}
