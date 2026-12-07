import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Inbox, Layers, Plus, Trash2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useFieldErrors } from '../hooks/useFieldErrors';
import { usePermissions } from '../hooks/usePermissions';
import { isApiError } from '../api/client';
import type { Drug } from '../api/drug-catalog';
import { prescriptionSetsApi, setName, type PrescriptionSet, type SetItemInput } from '../api/prescription-sets';
import { DOSE_FREQUENCIES, DOSE_UNITS, type DoseFrequency, type DoseUnit } from '../components/prescriptions/dose';
import { DrugCombobox } from '../components/prescriptions/DrugCombobox';
import {
  Alert, Badge, Button, Input, Modal, PageHeader, Select, Skeleton, Table, TableActions, TableBody, TableCard, TableCell, TableEmpty, TableHead, TableHeaderCell,
  TableRow, useToast,
} from '../components/ui';

const COLUMNS = 5;
const MAX_LINES = 10;

/** A line as the form holds it: the catalogue entry (by id, or a starter's seed key) and its regimen as text. */
interface LineForm {
  key: string;
  drug_catalog_item_id: string | null;
  drug_seed_key: string | null;
  label: string;
  unavailable: string | null;
  dose: string;
  dose_unit: DoseUnit | '';
  frequency: DoseFrequency | '';
  duration_days: string;
  mg_per_kg: string;
}

interface FormState {
  name: string;
  name_ar: string;
  codes: string;
  lines: LineForm[];
}

let counter = 0;
const nextKey = () => {
  counter += 1;
  return `set-line-${counter}`;
};

const text = (value: number | null | undefined) => (value === null || value === undefined ? '' : String(value));
const numberOf = (value: string): number | null => (value.trim() === '' ? null : Number(value.replace(',', '.')));

const emptyForm: FormState = { name: '', name_ar: '', codes: '', lines: [] };

const formOf = (set: PrescriptionSet): FormState => ({
  name: set.name ?? '',
  name_ar: set.name_ar ?? '',
  codes: set.diagnosis_codes.join(', '),
  lines: set.items.map((item) => ({
    key: nextKey(),
    drug_catalog_item_id: item.drug_catalog_item_id,
    drug_seed_key: item.drug_seed_key ?? null,
    label: [item.generic_name, item.strength].filter(Boolean).join(' '),
    unavailable: item.unavailable,
    dose: text(item.dose),
    dose_unit: item.dose_unit ?? '',
    frequency: item.frequency ?? '',
    duration_days: text(item.duration_days),
    mg_per_kg: text(item.mg_per_kg),
  })),
});

const lineOfDrug = (drug: Drug): LineForm => ({
  key: nextKey(),
  drug_catalog_item_id: drug.id,
  drug_seed_key: null,
  label: `${drug.generic_name} ${drug.strength}`,
  unavailable: null,
  dose: text(drug.default_dose),
  dose_unit: drug.dose_unit ?? '',
  frequency: drug.default_frequency ?? '',
  duration_days: text(drug.default_duration_days),
  mg_per_kg: '',
});

/** A line as the set keeps it (no quantity: it follows the regimen when the set is used). */
const itemOf = (line: LineForm): SetItemInput => ({
  ...(line.drug_catalog_item_id ? { drug_catalog_item_id: line.drug_catalog_item_id } : { drug_seed_key: line.drug_seed_key }),
  dose: numberOf(line.dose),
  dose_unit: line.dose_unit || null,
  frequency: line.frequency || null,
  duration_days: line.frequency === 'stat' ? null : numberOf(line.duration_days),
  ...(numberOf(line.mg_per_kg) !== null ? { mg_per_kg: numberOf(line.mg_per_kg) } : {}),
});

const codesOf = (value: string) => [...new Set(value.split(/[,،\s]+/).map((c) => c.trim().toUpperCase()).filter(Boolean))];

/**
 * 053 phase 1b (MVP v1.51 §28 RX18): the clinic's prescription sets at /admin/prescription-sets (Drug Catalog Write — Owner, Admin):
 * add, change (names, the diagnosis codes it comes first for, its drugs and their usual regimen), switch off and on, delete. The
 * six starter sets of a dental clinic are drafts until a clinician reviews them. Doctors keep their own sets from the visit
 * (*Save as my set*).
 */
export default function AdminPrescriptionSets() {
  const { t, i18n } = useTranslation();
  const { can } = usePermissions();
  const canWrite = can('drug_catalog', 'write');
  const toast = useToast();
  const arabic = i18n.language.startsWith('ar');
  const [items, setItems] = useState<PrescriptionSet[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<PrescriptionSet | 'new' | null>(null);
  const [form, setForm] = useState<FormState>(emptyForm);
  const [saving, setSaving] = useState(false);
  const [removing, setRemoving] = useState<PrescriptionSet | null>(null);
  const { fieldErrors, banner, setFromError, reset } = useFieldErrors();

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setItems(await prescriptionSetsApi.manage());
      setError(null);
    } catch (err) {
      setError(isApiError(err) ? err.message : t('errors.unexpected'));
    } finally {
      setLoading(false);
    }
  }, [t]);

  useEffect(() => {
    void load();
  }, [load]);

  const setLine = (key: string, patch: Partial<LineForm>) => setForm((prev) => ({ ...prev, lines: prev.lines.map((l) => (l.key === key ? { ...l, ...patch } : l)) }));

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!editing) return;
    setSaving(true);
    reset();
    const input = { name: form.name.trim() || null, name_ar: form.name_ar.trim() || null, diagnosis_codes: codesOf(form.codes), items: form.lines.map(itemOf) };
    try {
      if (editing === 'new') await prescriptionSetsApi.create({ ...input, scope: 'clinic' });
      else await prescriptionSetsApi.update(editing.id, input);
      toast.show({ variant: 'success', message: t('prescriptions.sets.saved') });
      setEditing(null);
      await load();
    } catch (err) {
      setFromError(err);
    } finally {
      setSaving(false);
    }
  };

  const toggleActive = async (set: PrescriptionSet) => {
    try {
      const updated = await prescriptionSetsApi.update(set.id, { is_active: !set.is_active });
      setItems((prev) => prev.map((s) => (s.id === updated.id ? updated : s)));
    } catch (err) {
      setError(isApiError(err) ? err.message : t('errors.unexpected'));
    }
  };

  const remove = async () => {
    if (!removing) return;
    try {
      await prescriptionSetsApi.remove(removing.id);
      setItems((prev) => prev.filter((s) => s.id !== removing.id));
      toast.show({ variant: 'success', message: t('prescriptions.sets.deleted') });
    } catch (err) {
      setError(isApiError(err) ? err.message : t('errors.unexpected'));
    } finally {
      setRemoving(null);
    }
  };

  return (
    <div>
      <PageHeader
        title={t('prescriptions.sets.admin_title')}
        icon={<Layers />}
        subtitle={t('prescriptions.sets.admin_subtitle')}
        actions={!canWrite ? undefined : (
          <Button
            onClick={() => {
              reset();
              setForm(emptyForm);
              setEditing('new');
            }}
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            {t('prescriptions.sets.add')}
          </Button>
        )}
      />
      <Alert variant="info" className="mb-ds-4">{t('prescriptions.sets.review_notice')}</Alert>
      {error && <Alert variant="error" className="mb-ds-4">{error}</Alert>}

      <TableCard className="h-[min(68vh,720px)] flex flex-col">
        <Table scrollContainerClassName="min-h-0 flex-1 overflow-auto">
          <TableHead>
            <TableRow>
              <TableHeaderCell>{t('prescriptions.sets.name')}</TableHeaderCell>
              <TableHeaderCell>{t('prescriptions.sets.codes')}</TableHeaderCell>
              <TableHeaderCell>{t('prescriptions.sets.drugs')}</TableHeaderCell>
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
              <TableEmpty message={t('prescriptions.sets.empty')} colSpan={canWrite ? COLUMNS : COLUMNS - 1} icon={<Inbox />} />
            ) : (
              items.map((set) => (
                <TableRow openOnClick key={set.id}>
                  <TableCell>
                    <div className="font-medium">{setName(set, arabic)}</div>
                    {set.seed_key && <Badge variant="secondary">{t('prescriptions.admin.starter')}</Badge>}
                  </TableCell>
                  <TableCell>
                    <span dir="ltr">{set.diagnosis_codes.join(', ') || '—'}</span>
                  </TableCell>
                  <TableCell>
                    <ul className="space-y-ds-1 text-sm">
                      {set.items.map((item) => (
                        <li key={item.position} className="flex flex-wrap items-center gap-ds-1">
                          <span dir="ltr">{[item.generic_name, item.strength].filter(Boolean).join(' ')}</span>
                          {item.unavailable && <Badge variant="warning">{t(`prescriptions.sets.skip_reasons.${item.unavailable}`)}</Badge>}
                        </li>
                      ))}
                    </ul>
                  </TableCell>
                  <TableCell>
                    <Badge variant={set.is_active ? 'success' : 'neutral'}>{t(`prescriptions.admin.status.${set.is_active ? 'active' : 'inactive'}`)}</Badge>
                  </TableCell>
                  {canWrite && <TableCell>
                    <TableActions>
                      <Button data-row-details
                        size="sm"
                        variant="ghost"
                        onClick={() => {
                          reset();
                          setForm(formOf(set));
                          setEditing(set);
                        }}
                      >
                        {t('common.edit')}
                      </Button>
                      <Button size="sm" variant="ghost" onClick={() => void toggleActive(set)}>
                        {set.is_active ? t('prescriptions.admin.deactivate') : t('prescriptions.admin.activate')}
                      </Button>
                      <Button size="sm" variant="ghost" className="hover:text-danger" aria-label={t('prescriptions.sets.delete_named', { name: setName(set, arabic) })} onClick={() => setRemoving(set)}>
                        <Trash2 className="h-4 w-4" aria-hidden="true" />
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
        title={editing === 'new' ? t('prescriptions.sets.add') : t('prescriptions.sets.edit')}
        size="lg"
        footer={
          <>
            <Button variant="secondary" onClick={() => setEditing(null)}>
              {t('common.cancel')}
            </Button>
            <Button type="submit" form="set-form" isLoading={saving} disabled={form.lines.length === 0}>
              {t('common.save')}
            </Button>
          </>
        }
      >
        <form id="set-form" onSubmit={submit} noValidate className="flex flex-col gap-ds-4">
          {banner && <Alert variant="error">{banner}</Alert>}
          <div className="grid grid-cols-1 gap-ds-4 md:grid-cols-2">
            <Input name="name" dir="ltr" label={t('prescriptions.sets.name')} maxLength={80} value={form.name} error={fieldErrors.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
            <Input name="name_ar" dir="rtl" label={t('prescriptions.sets.name_ar')} maxLength={80} value={form.name_ar} error={fieldErrors.name_ar} onChange={(e) => setForm({ ...form, name_ar: e.target.value })} />
          </div>
          <Input
            name="diagnosis_codes"
            dir="ltr"
            label={t('prescriptions.sets.codes')}
            hint={t('prescriptions.sets.codes_hint')}
            value={form.codes}
            error={fieldErrors.diagnosis_codes}
            onChange={(e) => setForm({ ...form, codes: e.target.value })}
          />
          <fieldset className="space-y-ds-3">
            <legend className="text-sm font-semibold text-text">{t('prescriptions.sets.drugs')}</legend>
            {fieldErrors.items && <p className="text-sm text-danger-text">{fieldErrors.items}</p>}
            {form.lines.map((line, index) => (
              <div key={line.key} className="space-y-ds-2 border-b border-border pb-ds-3" data-testid="set-line">
                <div className="flex flex-wrap items-center gap-ds-2">
                  <span className="font-semibold tabular-nums">{index + 1}.</span>
                  <span className="font-medium" dir="ltr">{line.label}</span>
                  {line.unavailable && <Badge variant="warning">{t(`prescriptions.sets.skip_reasons.${line.unavailable}`)}</Badge>}
                  <Button
                    size="sm"
                    variant="ghost"
                    iconOnly
                    className="ms-auto hover:text-danger"
                    aria-label={t('prescriptions.item.remove', { position: index + 1 })}
                    onClick={() => setForm((prev) => ({ ...prev, lines: prev.lines.filter((l) => l.key !== line.key) }))}
                  >
                    <Trash2 className="h-4 w-4" aria-hidden="true" />
                  </Button>
                </div>
                <div className="grid grid-cols-2 gap-ds-3 md:grid-cols-5">
                  <Input name={`${line.key}-dose`} type="number" dir="ltr" step="any" min={0} label={t('prescriptions.item.dose')} value={line.dose} error={fieldErrors[`items[${index}].dose`]} onChange={(e) => setLine(line.key, { dose: e.target.value })} />
                  <Select
                    name={`${line.key}-dose_unit`}
                    label={t('prescriptions.item.dose_unit')}
                    value={line.dose_unit}
                    placeholder={t('prescriptions.item.choose')}
                    options={DOSE_UNITS.map((u) => ({ value: u, label: t(`prescriptions.units.${u}`) }))}
                    onChange={(e) => setLine(line.key, { dose_unit: e.target.value as DoseUnit })}
                  />
                  <Select
                    name={`${line.key}-frequency`}
                    label={t('prescriptions.item.frequency')}
                    value={line.frequency}
                    placeholder={t('prescriptions.item.choose')}
                    options={DOSE_FREQUENCIES.map((f) => ({ value: f, label: t(`prescriptions.frequencies.${f}`) }))}
                    onChange={(e) => setLine(line.key, { frequency: e.target.value as DoseFrequency })}
                  />
                  {line.frequency !== 'stat' && (
                    <Input name={`${line.key}-days`} type="number" dir="ltr" min={1} max={90} step={1} label={t('prescriptions.item.duration_days')} value={line.duration_days} onChange={(e) => setLine(line.key, { duration_days: e.target.value })} />
                  )}
                  <Input
                    name={`${line.key}-mg_per_kg`}
                    type="number"
                    dir="ltr"
                    step="any"
                    min={0}
                    label={t('prescriptions.child.mg_per_kg')}
                    hint={t('prescriptions.sets.mg_per_kg_hint')}
                    value={line.mg_per_kg}
                    onChange={(e) => setLine(line.key, { mg_per_kg: e.target.value })}
                  />
                </div>
              </div>
            ))}
            {form.lines.length < MAX_LINES && <DrugCombobox onPick={(drug) => setForm((prev) => ({ ...prev, lines: [...prev.lines, lineOfDrug(drug)] }))} />}
          </fieldset>
        </form>
      </Modal>

      <Modal
        open={canWrite && removing !== null}
        onClose={() => setRemoving(null)}
        title={t('prescriptions.sets.delete_title')}
        size="sm"
        footer={
          <>
            <Button variant="secondary" onClick={() => setRemoving(null)}>
              {t('common.cancel')}
            </Button>
            <Button variant="danger" onClick={() => void remove()}>
              {t('prescriptions.sets.delete')}
            </Button>
          </>
        }
      >
        <p className="text-md text-text">{removing ? t('prescriptions.sets.delete_confirm', { name: setName(removing, arabic) }) : ''}</p>
      </Modal>
    </div>
  );
}
