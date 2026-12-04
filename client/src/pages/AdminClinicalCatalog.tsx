import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { BookMarked, Inbox, Plus, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { usePermissions } from '../hooks/usePermissions';
import { useFieldErrors } from '../hooks/useFieldErrors';
import * as catalogApi from '../api/clinical-catalog';
import { isApiError } from '../api/client';
import type { ToothConditionType, ToothStatus } from '../api/dental';
import { useSearchParams } from 'react-router-dom';
import type { CatalogKind } from '../api/clinical-catalog';
import {
  Alert,
  Badge,
  Button,
  Chip,
  FilterBar,
  FilterBarItem,
  Input,
  Modal,
  PageHeader,
  Pagination,
  SegmentedControl,
  Select,
  Skeleton,
  Table,
  TableActions,
  TableBody,
  TableCard,
  TableCell,
  TableEmpty,
  TableHead,
  TableHeaderCell,
  TableRow,
  useToast,
} from '../components/ui';

const PAGE_SIZE = 25;
const COLUMNS = 7;
const KINDS: CatalogKind[] = ['diagnosis', 'symptom', 'sign', 'chronic_condition', 'allergy'];
const CONDITIONS: ToothConditionType[] = [
  'caries', 'root_caries', 'pulpitis', 'pulp_necrosis', 'periapical_lesion', 'abscess', 'periodontitis', 'fracture', 'erosion',
  'attrition', 'abrasion', 'abfraction', 'calculus', 'discoloration', 'resorption', 'retained_root', 'other',
];
const STATUSES: ToothStatus[] = ['missing', 'impacted'];
type StatusFilter = 'active' | 'inactive' | 'all';

const mappingValue = (item: Pick<catalogApi.CatalogItem, 'dental_condition' | 'tooth_status'>) =>
  item.dental_condition ? `condition:${item.dental_condition}` : item.tooth_status ? `status:${item.tooth_status}` : '';

/** The one mapping control → the two API fields (at most one is set; the other is cleared explicitly). */
const mappingFields = (value: string) => ({
  dental_condition: value.startsWith('condition:') ? (value.slice(10) as ToothConditionType) : null,
  tooth_status: value.startsWith('status:') ? (value.slice(7) as ToothStatus) : null,
});

interface FormState {
  kind: CatalogKind;
  code: string;
  name: string;
  name_ar: string;
  synonyms: string[];
  synonymDraft: string;
  mapping: string;
}

const emptyForm: FormState = { kind: 'diagnosis', code: '', name: '', name_ar: '', synonyms: [], synonymDraft: '', mapping: '' };

/**
 * Spec §9 v1.10 / 017 research R11 — the clinic's clinical catalogue: browse for `clinical_catalog:read`,
 * add / correct / deactivate for `clinical_catalog:write`. Seeded entries keep their code, English name and kind.
 */
export default function AdminClinicalCatalog({ fixedKind }: { fixedKind?: CatalogKind } = {}) {
  const { t } = useTranslation();
  const { can } = usePermissions();
  const toast = useToast();
  const canWrite = can('clinical_catalog', 'write');

  const [params] = useSearchParams();
  const [items, setItems] = useState<catalogApi.CatalogItem<CatalogKind>[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [selectedKind, setKind] = useState<CatalogKind | ''>(() => KINDS.find((entry) => entry === params.get('kind')) ?? '');
  const kind = fixedKind ?? selectedKind;
  const [status, setStatus] = useState<StatusFilter>('active');
  const [page, setPage] = useState(1);

  const [editing, setEditing] = useState<catalogApi.CatalogItem<CatalogKind> | 'new' | null>(null);
  const [form, setForm] = useState<FormState>(emptyForm);
  const [saving, setSaving] = useState(false);
  const { fieldErrors, banner, setFromError, clearField, reset } = useFieldErrors();

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const result = await catalogApi.list({ q: search.trim(), kind: kind || undefined, status, page, limit: PAGE_SIZE });
      setItems(result.items);
      setTotal(result.total);
      setError(null);
    } catch (err) {
      setError(isApiError(err) ? err.message : t('errors.unexpected'));
    } finally {
      setLoading(false);
    }
  }, [search, kind, status, page, t]);

  useEffect(() => {
    void load();
  }, [load]);

  const kindLabel = (k: CatalogKind) => k === 'allergy' ? t('add_patient.allergies') : t(`encounter.findings.kind.${k}`);
  const mappingLabel = (item: catalogApi.CatalogItem<CatalogKind>) =>
    item.dental_condition ? t(`dental.condition_type.${item.dental_condition}`) : item.tooth_status ? t(`dental.tooth_status.${item.tooth_status}`) : '—';

  const openNew = () => {
    reset();
    setForm({ ...emptyForm, kind: kind || emptyForm.kind });
    setEditing('new');
  };
  const openEdit = (item: catalogApi.CatalogItem<CatalogKind>) => {
    reset();
    setForm({ kind: item.kind, code: item.code ?? '', name: item.name, name_ar: item.name_ar, synonyms: item.synonyms, synonymDraft: '', mapping: mappingValue(item) });
    setEditing(item);
  };
  const closeDialog = () => setEditing(null);

  const set = <K extends keyof FormState>(field: K, value: FormState[K]) => {
    setForm((prev) => ({ ...prev, [field]: value }));
    clearField(field);
  };

  const addSynonym = () => {
    const value = form.synonymDraft.trim();
    if (!value || form.synonyms.includes(value)) {
      set('synonymDraft', '');
      return;
    }
    setForm((prev) => ({ ...prev, synonyms: [...prev.synonyms, value], synonymDraft: '' }));
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!editing) return;
    setSaving(true);
    reset();
    try {
      const mapping = mappingFields(form.kind === 'allergy' ? '' : form.mapping);
      if (editing === 'new') {
        await catalogApi.create({
          kind: form.kind, ...(form.code.trim() ? { code: form.code.trim() } : {}), name: form.name.trim(), name_ar: form.name_ar.trim(),
          synonyms: form.synonyms, ...mapping,
        });
      } else if (editing.is_system) {
        await catalogApi.update(editing.id, { name_ar: form.name_ar.trim(), synonyms: form.synonyms, ...mapping });
      } else {
        await catalogApi.update(editing.id, {
          kind: form.kind, code: form.code.trim() || null, name: form.name.trim(), name_ar: form.name_ar.trim(), synonyms: form.synonyms, ...mapping,
        });
      }
      toast.show({ variant: 'success', message: t('catalog.saved') });
      setEditing(null);
      await load();
    } catch (err) {
      setFromError(err);
    } finally {
      setSaving(false);
    }
  };

  const toggleActive = async (item: catalogApi.CatalogItem<CatalogKind>) => {
    try {
      const updated = await (item.is_active ? catalogApi.deactivate(item.id) : catalogApi.activate(item.id));
      setItems((prev) => prev.map((i) => (i.id === updated.id ? updated : i)));
    } catch (err) {
      setError(isApiError(err) ? err.message : t('errors.unexpected'));
    }
  };

  const pageCount = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const statusOptions = [
    { value: 'active' as const, label: t('catalog.status.active') },
    ...(canWrite ? [{ value: 'inactive' as const, label: t('catalog.status.inactive') }, { value: 'all' as const, label: t('catalog.status.all') }] : []),
  ];
  const locked = editing !== null && editing !== 'new' && editing.is_system;
  const mappingOptions = [
    { value: '', label: t('catalog.mapping_none') },
    ...CONDITIONS.map((c) => ({ value: `condition:${c}`, label: t(`dental.condition_type.${c}`) })),
    ...STATUSES.map((s) => ({ value: `status:${s}`, label: t(`dental.tooth_status.${s}`) })),
  ];

  return (
    <div>
      <PageHeader
        title={t('catalog.title')}
        icon={<BookMarked />}
        subtitle={t('catalog.total', { count: total })}
        actions={
          canWrite ? (
            <Button onClick={openNew}>
              <Plus className="h-4 w-4" aria-hidden="true" />
              {t('catalog.add')}
            </Button>
          ) : undefined
        }
      />

      {error && <Alert variant="error" className="mb-ds-4">{error}</Alert>}

      <FilterBar>
        <FilterBarItem grow>
          <Input
            name="catalog_search"
            label={t('catalog.search')}
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
          />
        </FilterBarItem>
        {!fixedKind && (
          <FilterBarItem>
            <Select
              name="catalog_kind"
              label={t('catalog.kind')}
              value={kind}
              onChange={(e) => {
                setKind(e.target.value as CatalogKind | '');
                setPage(1);
              }}
              options={[{ value: '', label: t('encounter.findings.kind.all') }, ...KINDS.map((k) => ({ value: k, label: kindLabel(k) }))]}
            />
          </FilterBarItem>
        )}
        {statusOptions.length > 1 && (
          <FilterBarItem>
            <SegmentedControl
              name="catalog_status"
              aria-label={t('common.status')}
              options={statusOptions}
              value={status}
              onChange={(v) => {
                setStatus(v ?? 'active');
                setPage(1);
              }}
            />
          </FilterBarItem>
        )}
      </FilterBar>

      <TableCard footer={<Pagination page={page} pageCount={pageCount} onChange={setPage} />}>
        <Table rowOffset={(page - 1) * PAGE_SIZE}>
          <TableHead>
            <TableRow>
              <TableHeaderCell>{t('catalog.code')}</TableHeaderCell>
              <TableHeaderCell>{t('catalog.name_en')}</TableHeaderCell>
              <TableHeaderCell>{t('catalog.name_ar')}</TableHeaderCell>
              <TableHeaderCell>{t('catalog.kind')}</TableHeaderCell>
              <TableHeaderCell>{t('catalog.mapping')}</TableHeaderCell>
              <TableHeaderCell>{t('common.status')}</TableHeaderCell>
              <TableHeaderCell>{canWrite ? t('common.actions') : ''}</TableHeaderCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {loading && items.length === 0 ? (
              <TableRow>
                <TableCell colSpan={COLUMNS}>
                  <Skeleton />
                </TableCell>
              </TableRow>
            ) : items.length === 0 ? (
              <TableEmpty message={t('catalog.empty')} colSpan={COLUMNS} icon={<Inbox />} />
            ) : (
              items.map((item) => (
                <TableRow openOnClick key={item.id}>
                  <TableCell>{item.code ?? '—'}</TableCell>
                  <TableCell>
                    <div>{item.name}</div>
                    <Badge variant={item.is_system ? 'secondary' : 'primary'}>{item.is_system ? t('catalog.source.system') : t('catalog.source.clinic')}</Badge>
                  </TableCell>
                  <TableCell>
                    <span dir="rtl">{item.name_ar}</span>
                  </TableCell>
                  <TableCell>
                    <Badge variant="info">{kindLabel(item.kind)}</Badge>
                  </TableCell>
                  <TableCell>{mappingLabel(item)}</TableCell>
                  <TableCell>
                    <Badge variant={item.is_active ? 'success' : 'neutral'}>{item.is_active ? t('catalog.status.active') : t('catalog.status.inactive')}</Badge>
                  </TableCell>
                  <TableCell>
                    {canWrite && (
                      <TableActions>
                        <Button data-row-details size="sm" variant="ghost" onClick={() => openEdit(item)}>
                          {t('common.edit')}
                        </Button>
                        <Button size="sm" variant="ghost" onClick={() => void toggleActive(item)}>
                          {item.is_active ? t('catalog.deactivate') : t('catalog.reactivate')}
                        </Button>
                      </TableActions>
                    )}
                  </TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      </TableCard>

      <Modal
        open={editing !== null}
        onClose={closeDialog}
        title={editing === 'new' ? t('catalog.add') : t('catalog.edit')}
        footer={
          <>
            <Button variant="secondary" onClick={closeDialog}>
              {t('common.cancel')}
            </Button>
            <Button type="submit" form="catalog-form" isLoading={saving}>
              {t('common.save')}
            </Button>
          </>
        }
      >
        <form id="catalog-form" onSubmit={handleSubmit} noValidate className="flex flex-col gap-ds-4">
          {banner && <Alert variant="error">{banner}</Alert>}
          {locked && <Alert variant="info">{t('catalog.system_hint')}</Alert>}
          {!fixedKind && (
            <SegmentedControl
              name="kind"
              label={t('catalog.kind')}
              options={KINDS.map((k) => ({ value: k, label: kindLabel(k) }))}
              value={form.kind}
              onChange={(v) => v && set('kind', v)}
              disabled={editing !== 'new'}
              wrap
            />
          )}
          <Input name="code" label={t('catalog.code')} value={form.code} disabled={locked} error={fieldErrors.code} onChange={(e) => set('code', e.target.value)} />
          <Input
            name="name"
            label={t('catalog.name_en')}
            value={form.name}
            disabled={locked}
            required
            error={fieldErrors.name}
            onChange={(e) => set('name', e.target.value)}
          />
          <Input
            name="name_ar"
            label={t('catalog.name_ar')}
            dir="rtl"
            value={form.name_ar}
            required
            error={fieldErrors.name_ar}
            onChange={(e) => set('name_ar', e.target.value)}
          />
          <div>
            <div className="flex items-end gap-ds-2">
              <div className="flex-1">
                <Input
                  name="synonym"
                  label={t('catalog.synonyms')}
                  value={form.synonymDraft}
                  error={fieldErrors.synonyms}
                  onChange={(e) => set('synonymDraft', e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      addSynonym();
                    }
                  }}
                />
              </div>
              <Button type="button" variant="secondary" onClick={addSynonym}>
                {t('catalog.synonym_add')}
              </Button>
            </div>
            {form.synonyms.length > 0 && (
              <div className="mt-ds-2 flex flex-wrap gap-ds-2">
                {form.synonyms.map((s) => (
                  <Chip
                    key={s}
                    pressed
                    aria-label={t('catalog.synonym_remove', { name: s })}
                    onClick={() => setForm((prev) => ({ ...prev, synonyms: prev.synonyms.filter((x) => x !== s) }))}
                  >
                    {s}
                    <X className="h-3 w-3" aria-hidden="true" />
                  </Chip>
                ))}
              </div>
            )}
          </div>
          {form.kind !== 'allergy' && (
            <Select name="mapping" label={t('catalog.mapping')} value={form.mapping} options={mappingOptions} onChange={(e) => set('mapping', e.target.value)} />
          )}
        </form>
      </Modal>
    </div>
  );
}
