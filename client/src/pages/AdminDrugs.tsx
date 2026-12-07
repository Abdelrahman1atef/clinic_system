import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Inbox, Pill, Plus } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useFieldErrors } from '../hooks/useFieldErrors';
import { usePermissions } from '../hooks/usePermissions';
import { drugCatalogApi, type Drug, type DrugInput, type DrugStatus } from '../api/drug-catalog';
import { DRUG_ROUTES, type DrugRoute } from '../api/prescriptions';
import { isApiError } from '../api/client';
import { DOSE_FREQUENCIES, DOSE_UNITS, DRUG_FORMS, type DoseFrequency, type DoseUnit, type DrugForm } from '../components/prescriptions/dose';
import { SAFETY_CLASSES, type PregnancyAdvice } from '../components/prescriptions/safety';
import {
  Alert, Badge, Button, Checkbox, Chip, Input, Modal, PageHeader, Pagination, SegmentedControl, Select, Skeleton, Table, TableActions,
  TableBody, TableCard, TableCell, TableEmpty, TableHead, TableHeaderCell, TableRow, Textarea, useToast,
} from '../components/ui';

const PAGE_SIZE = 25;
const COLUMNS = 6;
const PREGNANCY: PregnancyAdvice[] = ['none', 'caution', 'avoid'];

interface FormState {
  generic_name: string;
  generic_name_ar: string;
  brand_names: string;
  form: DrugForm | '';
  route: DrugRoute;
  strength: string;
  strength_mg: string;
  strength_per_ml: string;
  default_dose: string;
  dose_unit: DoseUnit | '';
  default_frequency: DoseFrequency | '';
  default_duration_days: string;
  default_instructions_en: string;
  default_instructions_ar: string;
  max_daily_mg_adult: string;
  min_age_years: string;
  safety_classes: string[];
  pregnancy: PregnancyAdvice;
  controlled: boolean;
}

const emptyForm: FormState = {
  generic_name: '', generic_name_ar: '', brand_names: '', form: '', route: 'oral', strength: '', strength_mg: '', strength_per_ml: '', default_dose: '',
  dose_unit: '', default_frequency: '', default_duration_days: '', default_instructions_en: '', default_instructions_ar: '', max_daily_mg_adult: '',
  min_age_years: '', safety_classes: [], pregnancy: 'none', controlled: false,
};

const text = (value: number | null) => (value === null ? '' : String(value));
const numberOf = (value: string): number | null => (value.trim() === '' ? null : Number(value.replace(',', '.')));

const formOf = (drug: Drug): FormState => ({
  generic_name: drug.generic_name, generic_name_ar: drug.generic_name_ar ?? '', brand_names: drug.brand_names.join(', '), form: drug.form, route: drug.route,
  strength: drug.strength, strength_mg: text(drug.strength_mg), strength_per_ml: text(drug.strength_per_ml), default_dose: text(drug.default_dose),
  dose_unit: drug.dose_unit ?? '', default_frequency: drug.default_frequency ?? '', default_duration_days: text(drug.default_duration_days),
  default_instructions_en: drug.default_instructions_en ?? '', default_instructions_ar: drug.default_instructions_ar ?? '',
  max_daily_mg_adult: text(drug.max_daily_mg_adult), min_age_years: text(drug.min_age_years), safety_classes: drug.safety_classes, pregnancy: drug.pregnancy,
  controlled: drug.controlled,
});

/** The request: a starter entry never sends its identity (RX13 — the server keeps it and refuses a change). */
const inputOf = (form: FormState, seeded: boolean): DrugInput => ({
  ...(seeded
    ? {}
    : { generic_name: form.generic_name.trim(), form: form.form || undefined, route: form.route, strength: form.strength.trim() }),
  generic_name_ar: form.generic_name_ar.trim() || null,
  brand_names: form.brand_names.split(',').map((b) => b.trim()).filter(Boolean),
  strength_mg: numberOf(form.strength_mg),
  strength_per_ml: numberOf(form.strength_per_ml),
  default_dose: numberOf(form.default_dose),
  dose_unit: form.dose_unit || null,
  default_frequency: form.default_frequency || null,
  default_duration_days: numberOf(form.default_duration_days),
  default_instructions_en: form.default_instructions_en.trim() || null,
  default_instructions_ar: form.default_instructions_ar.trim() || null,
  max_daily_mg_adult: numberOf(form.max_daily_mg_adult),
  min_age_years: numberOf(form.min_age_years),
  safety_classes: form.safety_classes,
  pregnancy: form.pregnancy,
  controlled: form.controlled,
});

/**
 * 053 (MVP v1.51 §28 RX12–RX13, FR-014): the clinic's drug list at /admin/drugs (Drug Catalog Write — Owner, Admin): search, add,
 * edit the defaults, limits and safety classes, switch off and on — never delete. A starter entry keeps its generic name, form,
 * strength and route; a controlled entry is never offered to prescribers.
 */
export default function AdminDrugs() {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const { can } = usePermissions();
  const canWrite = can('drug_catalog', 'write');
  const arabic = i18n.language.startsWith('ar');
  const [items, setItems] = useState<Drug[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState<DrugStatus>('active');
  const [page, setPage] = useState(1);
  const [editing, setEditing] = useState<Drug | 'new' | null>(null);
  const [form, setForm] = useState<FormState>(emptyForm);
  const [saving, setSaving] = useState(false);
  const { fieldErrors, banner, setFromError, clearField, reset } = useFieldErrors();

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const result = await drugCatalogApi.list({ q: search.trim(), status, page, limit: PAGE_SIZE });
      setItems(result.items);
      setTotal(result.total);
      setError(null);
    } catch (err) {
      setError(isApiError(err) ? err.message : t('errors.unexpected'));
    } finally {
      setLoading(false);
    }
  }, [search, status, page, t]);

  useEffect(() => {
    void load();
  }, [load]);

  const set = <K extends keyof FormState>(field: K, value: FormState[K]) => {
    setForm((prev) => ({ ...prev, [field]: value }));
    clearField(field);
  };

  const seeded = editing !== null && editing !== 'new' && editing.is_system;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!editing) return;
    setSaving(true);
    reset();
    try {
      if (editing === 'new') await drugCatalogApi.create(inputOf(form, false));
      else await drugCatalogApi.update(editing.id, inputOf(form, editing.is_system));
      toast.show({ variant: 'success', message: t('prescriptions.admin.saved') });
      setEditing(null);
      await load();
    } catch (err) {
      setFromError(err);
    } finally {
      setSaving(false);
    }
  };

  const toggleActive = async (drug: Drug) => {
    try {
      const updated = await (drug.is_active ? drugCatalogApi.deactivate(drug.id) : drugCatalogApi.activate(drug.id));
      setItems((prev) => prev.map((d) => (d.id === updated.id ? updated : d)));
    } catch (err) {
      setError(isApiError(err) ? err.message : t('errors.unexpected'));
    }
  };

  const pageCount = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const regimen = (d: Drug) =>
    d.default_dose !== null && d.dose_unit && d.default_frequency
      ? [`${d.default_dose} ${t(`prescriptions.units.${d.dose_unit}`)}`, t(`prescriptions.frequencies.${d.default_frequency}`), ...(d.default_duration_days ? [t('prescriptions.item.days', { count: d.default_duration_days })] : [])].join(' · ')
      : '—';

  return (
    <div>
      <PageHeader
        title={t('prescriptions.admin.title')}
        icon={<Pill />}
        subtitle={t('prescriptions.admin.total', { count: total })}
        actions={
          <div className="grid w-full grid-cols-1 items-end gap-ds-2 sm:w-auto sm:grid-cols-[minmax(220px,1fr)_auto_auto]">
          <Input
            name="drug_search"
            aria-label={t('prescriptions.admin.search')}
            placeholder={t('prescriptions.admin.search')}
            value={search}
            onChange={(e) => { setSearch(e.target.value); setPage(1); }}
          />
          <div className="pb-[2px]"><SegmentedControl<DrugStatus>
            name="drug_status"
            aria-label={t('common.status')}
            options={(['active', 'inactive', 'all'] as DrugStatus[]).map((value) => ({ value, label: t(`prescriptions.admin.status.${value}`) }))}
            value={status}
            onChange={(v) => { setStatus(v ?? 'active'); setPage(1); }}
          /></div>
          {canWrite && <Button
            onClick={() => {
              reset();
              setForm(emptyForm);
              setEditing('new');
            }}
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            {t('prescriptions.admin.add')}
          </Button>}
          </div>
        }
      />
      <Alert variant="info" className="mb-ds-4">{t('prescriptions.admin.review_notice')}</Alert>
      {error && <Alert variant="error" className="mb-ds-4">{error}</Alert>}

      <TableCard className="h-[min(68vh,720px)] flex flex-col" footer={<Pagination page={page} pageCount={pageCount} onChange={setPage} />}>
        <Table scrollContainerClassName="min-h-0 flex-1 overflow-auto" rowOffset={(page - 1) * PAGE_SIZE}>
          <TableHead>
            <TableRow>
              <TableHeaderCell>{t('prescriptions.admin.generic_name')}</TableHeaderCell>
              <TableHeaderCell>{t('prescriptions.item.form')}</TableHeaderCell>
              <TableHeaderCell>{t('prescriptions.admin.regimen')}</TableHeaderCell>
              <TableHeaderCell>{t('prescriptions.admin.classes')}</TableHeaderCell>
              <TableHeaderCell>{t('common.status')}</TableHeaderCell>
              {canWrite && <TableHeaderCell>{t('common.actions')}</TableHeaderCell>}
            </TableRow>
          </TableHead>
          <TableBody>
            {loading && items.length === 0 ? (
              <TableRow>
                <TableCell colSpan={canWrite ? COLUMNS : COLUMNS - 1}>
                  <Skeleton />
                </TableCell>
              </TableRow>
            ) : items.length === 0 ? (
              <TableEmpty message={t('prescriptions.admin.empty')} colSpan={canWrite ? COLUMNS : COLUMNS - 1} icon={<Inbox />} />
            ) : (
              items.map((drug) => (
                <TableRow openOnClick key={drug.id}>
                  <TableCell>
                    <div dir="ltr" className="font-medium">{`${drug.generic_name} ${drug.strength}`}</div>
                    {arabic && drug.generic_name_ar && <div className="text-sm text-text-secondary">{drug.generic_name_ar}</div>}
                    <div className="mt-ds-1 flex flex-wrap gap-ds-1">
                      <Badge variant={drug.is_system ? 'secondary' : 'primary'}>{drug.is_system ? t('prescriptions.admin.starter') : t('prescriptions.admin.clinic')}</Badge>
                      {drug.controlled && <Badge variant="danger">{t('prescriptions.admin.controlled')}</Badge>}
                    </div>
                  </TableCell>
                  <TableCell>{t(`prescriptions.forms.${drug.form}`)}</TableCell>
                  <TableCell>{regimen(drug)}</TableCell>
                  <TableCell>{drug.safety_classes.map((c) => t(`prescriptions.classes.${c}`)).join(', ') || '—'}</TableCell>
                  <TableCell>
                    <Badge variant={drug.is_active ? 'success' : 'neutral'}>{t(`prescriptions.admin.status.${drug.is_active ? 'active' : 'inactive'}`)}</Badge>
                  </TableCell>
                  {canWrite && <TableCell>
                    <TableActions>
                      <Button data-row-details
                        size="sm"
                        variant="ghost"
                        onClick={() => {
                          reset();
                          setForm(formOf(drug));
                          setEditing(drug);
                        }}
                      >
                        {t('common.edit')}
                      </Button>
                      <Button size="sm" variant="ghost" onClick={() => void toggleActive(drug)}>
                        {drug.is_active ? t('prescriptions.admin.deactivate') : t('prescriptions.admin.activate')}
                      </Button>
                    </TableActions>
                  </TableCell>}
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      </TableCard>

      <Modal
        open={canWrite && editing !== null}
        onClose={() => setEditing(null)}
        title={editing === 'new' ? t('prescriptions.admin.add') : t('prescriptions.admin.edit')}
        size="lg"
        footer={
          <>
            <Button variant="secondary" onClick={() => setEditing(null)}>
              {t('common.cancel')}
            </Button>
            <Button type="submit" form="drug-form" isLoading={saving}>
              {t('common.save')}
            </Button>
          </>
        }
      >
        <form id="drug-form" onSubmit={submit} noValidate className="flex flex-col gap-ds-4">
          {banner && <Alert variant="error">{banner}</Alert>}
          {seeded && <Alert variant="info">{t('prescriptions.admin.starter_hint')}</Alert>}
          <div className="grid grid-cols-1 gap-ds-4 md:grid-cols-2">
            <Input name="generic_name" dir="ltr" label={t('prescriptions.admin.generic_name')} required value={form.generic_name} disabled={seeded} error={fieldErrors.generic_name} onChange={(e) => set('generic_name', e.target.value)} />
            <Input name="generic_name_ar" dir="rtl" label={t('prescriptions.admin.generic_name_ar')} value={form.generic_name_ar} error={fieldErrors.generic_name_ar} onChange={(e) => set('generic_name_ar', e.target.value)} />
            <Select
              name="form"
              label={t('prescriptions.item.form')}
              required
              value={form.form}
              disabled={seeded}
              error={fieldErrors.form}
              placeholder={t('prescriptions.item.choose')}
              options={DRUG_FORMS.map((f) => ({ value: f, label: t(`prescriptions.forms.${f}`) }))}
              onChange={(e) => set('form', e.target.value as DrugForm)}
            />
            <Select
              name="route"
              label={t('prescriptions.item.route')}
              value={form.route}
              disabled={seeded}
              options={DRUG_ROUTES.map((r) => ({ value: r, label: t(`prescriptions.routes.${r}`) }))}
              onChange={(e) => set('route', e.target.value as DrugRoute)}
            />
            <Input name="strength" dir="ltr" label={t('prescriptions.item.strength')} required value={form.strength} disabled={seeded} error={fieldErrors.strength} onChange={(e) => set('strength', e.target.value)} />
            <Input name="brand_names" dir="ltr" label={t('prescriptions.admin.brand_names')} hint={t('prescriptions.admin.brand_names_hint')} value={form.brand_names} error={fieldErrors.brand_names} onChange={(e) => set('brand_names', e.target.value)} />
            <Input name="strength_mg" type="number" dir="ltr" step="any" label={t('prescriptions.admin.strength_mg')} hint={t('prescriptions.admin.strength_mg_hint')} value={form.strength_mg} error={fieldErrors.strength_mg} onChange={(e) => set('strength_mg', e.target.value)} />
            <Input name="strength_per_ml" type="number" dir="ltr" step="any" label={t('prescriptions.admin.strength_per_ml')} value={form.strength_per_ml} error={fieldErrors.strength_per_ml} onChange={(e) => set('strength_per_ml', e.target.value)} />
          </div>
          <fieldset className="grid grid-cols-2 gap-ds-4 md:grid-cols-4">
            <legend className="col-span-full text-sm font-semibold text-text">{t('prescriptions.admin.default_regimen')}</legend>
            <Input name="default_dose" type="number" dir="ltr" step="any" label={t('prescriptions.item.dose')} value={form.default_dose} error={fieldErrors.default_dose} onChange={(e) => set('default_dose', e.target.value)} />
            <Select
              name="dose_unit"
              label={t('prescriptions.item.dose_unit')}
              value={form.dose_unit}
              placeholder={t('prescriptions.item.choose')}
              options={DOSE_UNITS.map((u) => ({ value: u, label: t(`prescriptions.units.${u}`) }))}
              onChange={(e) => set('dose_unit', e.target.value as DoseUnit)}
            />
            <Select
              name="default_frequency"
              label={t('prescriptions.item.frequency')}
              value={form.default_frequency}
              placeholder={t('prescriptions.item.choose')}
              options={DOSE_FREQUENCIES.map((f) => ({ value: f, label: t(`prescriptions.frequencies.${f}`) }))}
              onChange={(e) => set('default_frequency', e.target.value as DoseFrequency)}
            />
            <Input name="default_duration_days" type="number" dir="ltr" min={1} max={90} step={1} label={t('prescriptions.item.duration_days')} value={form.default_duration_days} error={fieldErrors.default_duration_days} onChange={(e) => set('default_duration_days', e.target.value)} />
          </fieldset>
          <div className="grid grid-cols-1 gap-ds-4 md:grid-cols-2">
            <Textarea name="default_instructions_en" dir="ltr" rows={2} maxLength={300} label={t('prescriptions.item.instructions_en')} value={form.default_instructions_en} onChange={(e) => set('default_instructions_en', e.target.value)} />
            <Textarea name="default_instructions_ar" dir="rtl" rows={2} maxLength={300} label={t('prescriptions.item.instructions_ar')} value={form.default_instructions_ar} onChange={(e) => set('default_instructions_ar', e.target.value)} />
            <Input name="max_daily_mg_adult" type="number" dir="ltr" step="any" label={t('prescriptions.admin.max_daily')} value={form.max_daily_mg_adult} error={fieldErrors.max_daily_mg_adult} onChange={(e) => set('max_daily_mg_adult', e.target.value)} />
            <Input name="min_age_years" type="number" dir="ltr" step="any" label={t('prescriptions.admin.min_age')} value={form.min_age_years} error={fieldErrors.min_age_years} onChange={(e) => set('min_age_years', e.target.value)} />
            <Select
              name="pregnancy"
              label={t('prescriptions.admin.pregnancy')}
              value={form.pregnancy}
              options={PREGNANCY.map((p) => ({ value: p, label: t(`prescriptions.admin.pregnancy_values.${p}`) }))}
              onChange={(e) => set('pregnancy', e.target.value as PregnancyAdvice)}
            />
          </div>
          <fieldset className="space-y-ds-2">
            <legend className="text-sm font-semibold text-text">{t('prescriptions.admin.classes')}</legend>
            <p className="text-sm text-text-secondary">{t('prescriptions.admin.classes_hint')}</p>
            <div className="flex flex-wrap gap-ds-2">
              {SAFETY_CLASSES.map((c) => (
                <Chip
                  key={c}
                  pressed={form.safety_classes.includes(c)}
                  onClick={() => set('safety_classes', form.safety_classes.includes(c) ? form.safety_classes.filter((x) => x !== c) : [...form.safety_classes, c])}
                >
                  {t(`prescriptions.classes.${c}`)}
                </Chip>
              ))}
            </div>
          </fieldset>
          <Checkbox name="controlled" label={t('prescriptions.admin.controlled_label')} hint={t('prescriptions.panel.controlled_hint')} checked={form.controlled} onChange={(e) => set('controlled', e.target.checked)} />
        </form>
      </Modal>
    </div>
  );
}
