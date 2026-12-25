import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { BriefcaseMedical, Inbox, Plus } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useFieldErrors } from '../hooks/useFieldErrors';
import { useAuth } from '../context/AuthContext';
import { usePermissions } from '../hooks/usePermissions';
import * as servicesApi from '../api/services';
import * as branchesApi from '../api/branches';
import { isApiError } from '../api/client';
import { formatMoney } from '../utils/money';
import {
  Alert, Badge, Button, Input, Modal, PageHeader, SegmentedControl, Select, Skeleton, Table, TableActions, TableBody, TableCard, TableCell,
  TableEmpty, TableHead, TableHeaderCell, TableRow, Textarea, Toggle, useToast,
} from '../components/ui';
import { useCurrency } from '../hooks/useCurrency';

type Tab = 'services' | 'categories';
/** #709: which rows the list shows — everything, the ones an upgrade retired, or the ones an exclusive group governs. */
type Scope = 'all' | 'retired' | 'exclusive';
const LINE_KINDS: servicesApi.ServiceLineKind[] = ['procedure', 'medication', 'other'];

interface ServiceForm {
  code: string;
  name: string;
  name_ar: string;
  category_id: string;
  line_kind: servicesApi.ServiceLineKind;
  default_price: string;
  duration: string;
  vat_exempt: boolean;
  description: string;
  exclusive_group: string;
}

const emptyService: ServiceForm = {
  code: '', name: '', name_ar: '', category_id: '', line_kind: 'procedure', default_price: '', duration: '30', vat_exempt: false, description: '', exclusive_group: '',
};

interface CategoryForm {
  name: string;
  name_ar: string;
  sort_order: string;
}

const emptyCategory: CategoryForm = { name: '', name_ar: '', sort_order: '0' };

/**
 * 022 US1 (MVP v1.17 §12, contracts/ui.md *AdminServices*): the clinic's price list and its categories. Services Write
 * (Owner, Admin) changes them; every other Services Read role sees the same page read-only (US1 scenario 4).
 * A service is deactivated from its row, never deleted; invoices keep the price they were made with.
 */
export default function AdminServices() {
  const { t, i18n } = useTranslation();
  const units = useCurrency();
  const { user } = useAuth();
  const { can } = usePermissions();
  const canWrite = can('services', 'write');
  const toast = useToast();
  const currency = user?.organization?.currency ?? 'SAR';
  const [tab, setTab] = useState<Tab>('services');
  const [services, setServices] = useState<servicesApi.Service[]>([]);
  const [categories, setCategories] = useState<servicesApi.ServiceCategory[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('');
  // #709: an installation that upgrades keeps its own rows, and the catalogue work made some of them unbillable without saying so
  // anywhere. The list is already here (every row is loaded, inactive ones included), so the answer to "which of my services did
  // this change" is a filter on this screen, not a new one.
  const [scope, setScope] = useState<Scope>('all');
  const [editing, setEditing] = useState<servicesApi.Service | 'new' | null>(null);
  const [form, setForm] = useState<ServiceForm>({ ...emptyService, default_price: units.zero });
  const [editingCategory, setEditingCategory] = useState<servicesApi.ServiceCategory | 'new' | null>(null);
  const [categoryForm, setCategoryForm] = useState<CategoryForm>(emptyCategory);
  const [saving, setSaving] = useState(false);
  const [toggling, setToggling] = useState<string | null>(null);
  const [branches, setBranches] = useState<branchesApi.Branch[]>([]);
  const [copyFrom, setCopyFrom] = useState('');
  const [copying, setCopying] = useState(false);
  const { fieldErrors, banner, setFromError, clearField, reset } = useFieldErrors();
  const ar = i18n.language === 'ar';

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [list, cats] = await Promise.all([servicesApi.list({ include_inactive: true }), servicesApi.listCategories()]);
      setServices(list.items);
      setCategories(cats);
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

  // Owner note 2026-11-12: a branch with no services offers to copy another branch's price list.
  useEffect(() => {
    if (!canWrite) return;
    branchesApi.list().then(setBranches).catch(() => setBranches([]));
  }, [canWrite]);
  const otherBranches = branches.filter((b) => b.id !== user?.branch_id);

  const copyPriceList = async () => {
    if (!copyFrom) return;
    setCopying(true);
    try {
      const { added } = await servicesApi.copyFromBranch(copyFrom);
      toast.show({ variant: 'success', message: t('services.copy_done', { count: added }) });
      await load();
    } catch (err) {
      setError(isApiError(err) ? err.message : t('errors.unexpected'));
    } finally {
      setCopying(false);
    }
  };

  const nameOf = (x: { name: string; name_ar?: string | null }) => (ar && x.name_ar ? x.name_ar : x.name);

  /** #709: what an upgrade left unbillable, counted from the list the screen already holds. */
  const retired = useMemo(() => services.filter((s) => s.status === 'inactive'), [services]);
  const exclusiveGroups = useMemo(
    () => [...new Set(services.map((s) => s.exclusive_group).filter((g): g is string => !!g))].sort(),
    [services]
  );

  const visible = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return services.filter(
      (s) =>
        (!categoryFilter || s.category_id === categoryFilter) &&
        (scope === 'all' || (scope === 'retired' ? s.status === 'inactive' : !!s.exclusive_group)) &&
        (!needle || [s.name, s.name_ar, s.code, s.catalogue_code].some((v) => (v ?? '').toLowerCase().includes(needle)))
    );
  }, [services, query, categoryFilter, scope]);

  const openNew = () => {
    reset();
    setForm({ ...emptyService, default_price: units.zero, category_id: categoryFilter });
    setEditing('new');
  };
  const openEdit = (s: servicesApi.Service) => {
    reset();
    setForm({
      code: s.code ?? '', name: s.name, name_ar: s.name_ar ?? '', category_id: s.category_id ?? '', line_kind: s.line_kind ?? 'procedure',
      default_price: s.default_price, duration: String(s.duration), vat_exempt: s.vat_exempt ?? false, description: s.description ?? '',
      exclusive_group: s.exclusive_group ?? '',
    });
    setEditing(s);
  };
  const set = <K extends keyof ServiceForm>(field: K, value: ServiceForm[K]) => {
    setForm((prev) => ({ ...prev, [field]: value }));
    clearField(field);
  };

  const submitService = async (e: FormEvent) => {
    e.preventDefault();
    if (!editing) return;
    setSaving(true);
    reset();
    const input: servicesApi.ServiceInput = {
      code: form.code.trim() || null,
      name: form.name.trim(),
      name_ar: form.name_ar.trim() || null,
      category_id: form.category_id || null,
      line_kind: form.line_kind,
      default_price: form.default_price.trim() === '' ? 0 : form.default_price.trim(),
      duration: Number(form.duration) || 30,
      vat_exempt: form.vat_exempt,
      description: form.description.trim() || null,
      // Owner decision 2026-12-24: the group the invoice guard reads, so the clinic sets it here rather than in code.
      exclusive_group: form.exclusive_group.trim() || null,
    };
    try {
      if (editing === 'new') await servicesApi.create(input);
      else await servicesApi.update(editing.id, input);
      toast.show({ variant: 'success', message: t('services.saved') });
      setEditing(null);
      await load();
    } catch (err) {
      setFromError(err);
    } finally {
      setSaving(false);
    }
  };

  const toggleActive = async (s: servicesApi.Service, active: boolean) => {
    setToggling(s.id);
    try {
      const updated = await servicesApi.update(s.id, { status: active ? 'active' : 'inactive' });
      setServices((prev) => prev.map((x) => (x.id === updated.id ? updated : x)));
      setError(null);
    } catch (err) {
      setError(isApiError(err) ? err.message : t('errors.unexpected'));
    } finally {
      setToggling(null);
    }
  };

  const openNewCategory = () => {
    reset();
    setCategoryForm(emptyCategory);
    setEditingCategory('new');
  };
  const openEditCategory = (c: servicesApi.ServiceCategory) => {
    reset();
    setCategoryForm({ name: c.name, name_ar: c.name_ar ?? '', sort_order: String(c.sort_order) });
    setEditingCategory(c);
  };
  const setCat = (field: keyof CategoryForm, value: string) => {
    setCategoryForm((prev) => ({ ...prev, [field]: value }));
    clearField(field);
  };

  const submitCategory = async (e: FormEvent) => {
    e.preventDefault();
    if (!editingCategory) return;
    setSaving(true);
    reset();
    const input: servicesApi.ServiceCategoryInput = {
      name: categoryForm.name.trim(),
      name_ar: categoryForm.name_ar.trim() || null,
      sort_order: Number(categoryForm.sort_order) || 0,
    };
    try {
      if (editingCategory === 'new') await servicesApi.createCategory(input);
      else await servicesApi.updateCategory(editingCategory.id, input);
      toast.show({ variant: 'success', message: t('services.category_saved') });
      setEditingCategory(null);
      await load();
    } catch (err) {
      setFromError(err);
    } finally {
      setSaving(false);
    }
  };

  const countIn = (categoryId: string) => services.filter((s) => s.category_id === categoryId).length;
  const categoryOptions = [{ value: '', label: t('services.no_category') }, ...categories.map((c) => ({ value: c.id, label: nameOf(c) }))];

  return (
    <div>
      <PageHeader
        title={t('services.title')}
        icon={<BriefcaseMedical />}
        subtitle={t('services.subtitle', { count: services.length })}
        actions={
          <div className="grid w-full grid-cols-1 items-end gap-ds-2 sm:w-auto sm:grid-cols-[auto_minmax(220px,1fr)_auto_auto]">
          <SegmentedControl
            name="services-tab"
            aria-label={t('services.title')}
            value={tab}
            onChange={(v) => setTab(v ?? 'services')}
            options={[
              { value: 'services', label: t('services.tab_services') },
              { value: 'categories', label: t('services.tab_categories') },
            ]}
          />
          {tab === 'services' && <div className="min-w-0"><Input name="services-search" aria-label={t('services.search')} placeholder={t('services.search')} value={query} onChange={(e) => setQuery(e.target.value)} /></div>}
          {tab === 'services' && <div className="min-w-[150px]"><Select
            name="services-category-filter"
            aria-label={t('services.category')}
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value)}
            options={[{ value: '', label: t('services.all_categories') }, ...categories.map((c) => ({ value: c.id, label: nameOf(c) }))]}
          /></div>}
          {tab === 'services' && <div className="min-w-[170px]"><Select
            name="services-scope-filter"
            aria-label={t('services.scope')}
            value={scope}
            onChange={(e) => setScope(e.target.value as Scope)}
            options={[
              { value: 'all', label: t('services.scope_all', { count: services.length }) },
              { value: 'retired', label: t('services.scope_retired', { count: retired.length }) },
              { value: 'exclusive', label: t('services.scope_exclusive', { count: exclusiveGroups.length }) },
            ]}
          /></div>}
          {canWrite && (tab === 'services' ? (
            <Button onClick={openNew}>
              <Plus className="h-4 w-4" aria-hidden="true" />
              {t('services.add')}
            </Button>
          ) : (
            <Button onClick={openNewCategory}>
              <Plus className="h-4 w-4" aria-hidden="true" />
              {t('services.add_category')}
            </Button>
          ))}
          </div>
        }
      />

      {error && <Alert variant="error" className="mb-ds-4">{error}</Alert>}
      {tab === 'services' ? (
        <>
          <Alert variant="info" className="mb-ds-4">{t('services.hint')}</Alert>
          {!loading && retired.length > 0 && (
            <Alert variant="warning" className="mb-ds-4">
              {t('services.retired_notice', { count: retired.length })}
            </Alert>
          )}
          {!loading && exclusiveGroups.length > 0 && (
            <Alert variant="info" className="mb-ds-4">
              {t('services.exclusive_notice', { count: exclusiveGroups.length, groups: exclusiveGroups.join(', ') })}
            </Alert>
          )}
          {canWrite && !loading && services.length === 0 && otherBranches.length > 0 && (
            <Alert variant="warning" className="mb-ds-4">
              <p className="mb-ds-2">{t('services.copy_empty')}</p>
              <div className="flex flex-wrap items-end gap-ds-3">
                <Select
                  name="services-copy-from"
                  aria-label={t('services.copy_from')}
                  value={copyFrom}
                  onChange={(e) => setCopyFrom(e.target.value)}
                  options={[{ value: '', label: t('services.copy_from') }, ...otherBranches.map((b) => ({ value: b.id, label: nameOf(b) }))]}
                />
                <Button onClick={() => void copyPriceList()} disabled={!copyFrom || copying}>
                  {t('services.copy_button')}
                </Button>
              </div>
            </Alert>
          )}
          <TableCard className="h-[min(68vh,720px)] flex flex-col">
            <Table scrollContainerClassName="min-h-0 flex-1 overflow-auto">
              <TableHead>
                <TableRow>
                  <TableHeaderCell>{t('services.code')}</TableHeaderCell>
                  <TableHeaderCell>{t('services.name_en')}</TableHeaderCell>
                  <TableHeaderCell>{t('services.category')}</TableHeaderCell>
                  <TableHeaderCell>{t('services.price')}</TableHeaderCell>
                  <TableHeaderCell>{t('services.duration')}</TableHeaderCell>
                  <TableHeaderCell>{t('services.kind')}</TableHeaderCell>
                  <TableHeaderCell>{t('services.vat_exempt')}</TableHeaderCell>
                  <TableHeaderCell>{t('services.exclusive_group_column')}</TableHeaderCell>
                  <TableHeaderCell>{t('common.status')}</TableHeaderCell>
                  {canWrite && <TableHeaderCell>{t('common.actions')}</TableHeaderCell>}
                </TableRow>
              </TableHead>
              <TableBody>
                {loading && services.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={canWrite ? 10 : 9}><Skeleton /></TableCell>
                  </TableRow>
                ) : visible.length === 0 ? (
                  <TableEmpty message={t('services.empty')} colSpan={canWrite ? 10 : 9} icon={<Inbox />} />
                ) : (
                  visible.map((s) => (
                    <TableRow openOnClick key={s.id}>
                      <TableCell>{s.code ?? s.catalogue_code ?? '—'}</TableCell>
                      <TableCell>
                        {s.name}
                        {s.name_ar && <span dir="rtl" className="block text-sm text-text-secondary">{s.name_ar}</span>}
                      </TableCell>
                      <TableCell>{s.category ? nameOf(s.category) : '—'}</TableCell>
                      <TableCell>{formatMoney(s.default_price, currency, i18n.language)}</TableCell>
                      <TableCell>{s.duration}</TableCell>
                      <TableCell>{t(`invoice.line_kind.${s.line_kind ?? 'procedure'}`)}</TableCell>
                      <TableCell>{s.vat_exempt ? <Badge variant="info">{t('services.exempt_yes')}</Badge> : '—'}</TableCell>
                      <TableCell>{s.exclusive_group ? <Badge variant="neutral">{s.exclusive_group}</Badge> : '—'}</TableCell>
                      <TableCell>
                        <span className="inline-flex flex-wrap items-center gap-ds-3">
                          {canWrite && (
                            <Toggle
                              name={`active-${s.id}`}
                              aria-label={t('services.active_for', { name: s.name })}
                              checked={s.status === 'active'}
                              disabled={toggling === s.id}
                              onChange={(next) => void toggleActive(s, next)}
                            />
                          )}
                          <Badge variant={s.status === 'active' ? 'success' : 'neutral'}>{t(`services.status.${s.status}`)}</Badge>
                        </span>
                      </TableCell>
                      {canWrite && (
                        <TableCell>
                          <TableActions>
                            <Button data-row-details size="sm" variant="ghost" onClick={() => openEdit(s)}>{t('common.edit')}</Button>
                          </TableActions>
                        </TableCell>
                      )}
                    </TableRow>
                  ))
                )}
              </TableBody>
            </Table>
          </TableCard>
        </>
      ) : (
        <TableCard className="h-[min(68vh,720px)] flex flex-col">
          <Table scrollContainerClassName="min-h-0 flex-1 overflow-auto">
            <TableHead>
              <TableRow>
                <TableHeaderCell>{t('services.category_name_en')}</TableHeaderCell>
                <TableHeaderCell>{t('services.category_name_ar')}</TableHeaderCell>
                <TableHeaderCell>{t('services.sort_order')}</TableHeaderCell>
                <TableHeaderCell>{t('services.services_count')}</TableHeaderCell>
                {canWrite && <TableHeaderCell>{t('common.actions')}</TableHeaderCell>}
              </TableRow>
            </TableHead>
            <TableBody>
              {categories.length === 0 ? (
                <TableEmpty message={t('services.categories_empty')} colSpan={canWrite ? 5 : 4} icon={<Inbox />} />
              ) : (
                categories.map((c) => (
                  <TableRow openOnClick key={c.id}>
                    <TableCell>{c.name}</TableCell>
                    <TableCell>{c.name_ar ? <span dir="rtl">{c.name_ar}</span> : '—'}</TableCell>
                    <TableCell>{c.sort_order}</TableCell>
                    <TableCell>{countIn(c.id)}</TableCell>
                    {canWrite && (
                      <TableCell>
                        <TableActions>
                          <Button data-row-details size="sm" variant="ghost" onClick={() => openEditCategory(c)}>{t('common.edit')}</Button>
                        </TableActions>
                      </TableCell>
                    )}
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </TableCard>
      )}

      <Modal
        open={editing !== null}
        onClose={() => setEditing(null)}
        title={editing === 'new' ? t('services.add') : t('services.edit')}
        footer={
          <>
            <Button variant="secondary" onClick={() => setEditing(null)}>{t('common.cancel')}</Button>
            <Button type="submit" form="service-form" isLoading={saving}>{t('common.save')}</Button>
          </>
        }
      >
        <form id="service-form" onSubmit={submitService} noValidate className="flex flex-col gap-ds-4">
          {banner && <Alert variant="error">{banner}</Alert>}
          <div className="grid grid-cols-1 gap-ds-4 sm:grid-cols-2">
            <Input name="code" label={t('services.code')} maxLength={30} value={form.code} error={fieldErrors.code} onChange={(e) => set('code', e.target.value)} />
            <Select name="category_id" label={t('services.category')} value={form.category_id} error={fieldErrors.category_id} options={categoryOptions} onChange={(e) => set('category_id', e.target.value)} />
          </div>
          <Input name="name" label={t('services.name_en')} required maxLength={255} value={form.name} error={fieldErrors.name} onChange={(e) => set('name', e.target.value)} />
          <Input name="name_ar" label={t('services.name_ar')} dir="rtl" maxLength={255} value={form.name_ar} error={fieldErrors.name_ar} onChange={(e) => set('name_ar', e.target.value)} />
          <div className="grid grid-cols-1 gap-ds-4 sm:grid-cols-3">
            <Input name="default_price" label={t('services.price')} type="number" min="0" step={units.step} inputMode="decimal" value={form.default_price} error={fieldErrors.default_price} onChange={(e) => set('default_price', e.target.value)} />
            <Input name="duration" label={t('services.duration')} type="number" min="1" step="1" value={form.duration} error={fieldErrors.duration} onChange={(e) => set('duration', e.target.value)} />
            <Select
              name="line_kind"
              label={t('services.kind')}
              value={form.line_kind}
              error={fieldErrors.line_kind}
              options={LINE_KINDS.map((k) => ({ value: k, label: t(`invoice.line_kind.${k}`) }))}
              onChange={(e) => set('line_kind', e.target.value as servicesApi.ServiceLineKind)}
            />
          </div>
          <Input
            name="exclusive_group"
            label={t('services.exclusive_group')}
            maxLength={30}
            value={form.exclusive_group}
            error={fieldErrors.exclusive_group}
            hint={t('services.exclusive_group_hint')}
            onChange={(e) => set('exclusive_group', e.target.value)}
          />
          <Toggle name="vat_exempt" label={t('services.vat_exempt')} checked={form.vat_exempt} onChange={(v) => set('vat_exempt', v)} />
          <Textarea name="description" label={t('services.description')} maxLength={2000} value={form.description} error={fieldErrors.description} onChange={(e) => set('description', e.target.value)} />
        </form>
      </Modal>

      <Modal
        open={editingCategory !== null}
        onClose={() => setEditingCategory(null)}
        title={editingCategory === 'new' ? t('services.add_category') : t('services.edit_category')}
        footer={
          <>
            <Button variant="secondary" onClick={() => setEditingCategory(null)}>{t('common.cancel')}</Button>
            <Button type="submit" form="service-category-form" isLoading={saving}>{t('common.save')}</Button>
          </>
        }
      >
        <form id="service-category-form" onSubmit={submitCategory} noValidate className="flex flex-col gap-ds-4">
          {banner && <Alert variant="error">{banner}</Alert>}
          <Input name="name" label={t('services.category_name_en')} required maxLength={100} value={categoryForm.name} error={fieldErrors.name} onChange={(e) => setCat('name', e.target.value)} />
          <Input name="name_ar" label={t('services.category_name_ar')} dir="rtl" maxLength={100} value={categoryForm.name_ar} error={fieldErrors.name_ar} onChange={(e) => setCat('name_ar', e.target.value)} />
          <Input name="sort_order" label={t('services.sort_order')} type="number" min="0" step="1" value={categoryForm.sort_order} error={fieldErrors.sort_order} onChange={(e) => setCat('sort_order', e.target.value)} />
        </form>
      </Modal>
    </div>
  );
}
