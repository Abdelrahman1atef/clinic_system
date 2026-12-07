import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import { ChevronDown, ChevronUp, Plus, ShieldCheck, Trash2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { usePermissions, roleDisplayName } from '../hooks/usePermissions';
import * as rolesApi from '../api/roles';
import * as permissionsApi from '../api/permissions';
import { isApiError } from '../api/client';
import { useFieldErrors } from '../hooks/useFieldErrors';
import UnsavedChangesPrompt from '../components/UnsavedChangesPrompt';
import { slugify } from '../utils/series';
import {
  Alert,
  Badge,
  Button,
  Input,
  Modal,
  PageHeader,
  SegmentedControl,
  Select,
  Skeleton,
  TableCard,
  Toggle,
  useToast,
} from '../components/ui';

type Scope = rolesApi.PermissionScope;
type GrantMap = Map<string, Scope>; // "resource:action" → scope

const key = (resource: string, action: string) => `${resource}:${action}`;

const toMap = (grants: rolesApi.Grant[]): GrantMap => new Map(grants.map((g) => [key(g.resource, g.action), g.scope]));

const toGrants = (map: GrantMap): rolesApi.Grant[] =>
  [...map.entries()].map(([k, scope]) => {
    const [resource, action] = k.split(':');
    return { resource, action, scope };
  });

const sameGrants = (a: GrantMap, b: GrantMap) => {
  if (a.size !== b.size) return false;
  for (const [k, scope] of a) if (b.get(k) !== scope) return false;
  return true;
};

const PERMISSION_CATEGORIES = [
  { key: 'clinic', resources: ['organization', 'branches', 'users', 'roles', 'billing_settings', 'insurance_companies'] },
  { key: 'clinical_content', resources: ['clinical_catalog', 'text_suggestions', 'services', 'drug_catalog', 'visit_documents'] },
  { key: 'care', resources: ['patients', 'appointments', 'encounters', 'follow_ups', 'treatment_plans', 'dental_chart', 'perio_chart', 'derm_chart', 'microbiology', 'prescriptions', 'documents'] },
  { key: 'finance', resources: ['invoices', 'payments', 'income', 'cash_counts', 'additional_costs', 'accounting', 'accounting_payroll', 'reports', 'einvoicing'] },
  { key: 'communication', resources: ['messages', 'message_templates', 'staff_chat'] },
  { key: 'data', resources: ['audit_logs', 'clinical_data', 'data_requests'] },
  { key: 'marketing', resources: ['segmentation'] },
  { key: 'platform', resources: ['plan', 'subscription', 'support_access', 'tenant_data', 'domains'] },
] as const;

const emptyRole = { name: '', slug: '', description: '', copy_from_role_id: '' };

/**
 * Live walk 2026-10-20 (MVP v1.29 §6 rule 26; mirror of the server's `OWNER_ONLY_RESOURCES`): these grants belong to the
 * Owner role only — another role's table does not offer them (the API refuses them anyway).
 */
const OWNER_ONLY_RESOURCES: readonly string[] = ['subscription', 'support_access', 'tenant_data', 'staff_chat'];

/**
 * Roles & permissions (spec §6, §20). One role at a time: a resource × action matrix of toggles,
 * with a qualifier selector on cells that allow one (research R9). The owner role is read-only.
 */
export default function AdminRoles() {
  const { t } = useTranslation();
  const { can } = usePermissions();
  const toast = useToast();
  const [roles, setRoles] = useState<rolesApi.Role[]>([]);
  const [catalogue, setCatalogue] = useState<permissionsApi.CatalogueGroup[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string>('');
  // 013 B003-1: unsaved edits per role — switching roles keeps them; a role without an entry mirrors its saved grants.
  const [edits, setEdits] = useState<Record<string, GrantMap>>({});
  const [search, setSearch] = useState('');
  const [grantedOnly, setGrantedOnly] = useState(false);
  const [collapsedCategories, setCollapsedCategories] = useState<Record<string, boolean>>({});
  const [saving, setSaving] = useState(false);
  const [creating, setCreating] = useState(false);
  const [form, setForm] = useState(emptyRole);
  // 014 P3 (S003-3a): the slug follows the name until the user edits it.
  const [slugTouched, setSlugTouched] = useState(false);
  const { fieldErrors, banner, setFromError, clearField, reset } = useFieldErrors();
  const firstField = useRef<HTMLInputElement>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const canWrite = can('roles', 'write');
  const selected = roles.find((r) => r.id === selectedId) ?? null;
  const draft = useMemo<GrantMap>(
    () => edits[selectedId] ?? (selected ? toMap(selected.permissions) : new Map()),
    [edits, selectedId, selected]
  );
  const dirtyIds = useMemo(
    () => roles.filter((r) => edits[r.id] && !sameGrants(edits[r.id], toMap(r.permissions))).map((r) => r.id),
    [roles, edits]
  );
  const locked = !canWrite || selected?.slug === 'owner';
  const available = catalogue.filter(({ resource }) => selected?.slug === 'owner' || !OWNER_ONLY_RESOURCES.includes(resource));
  const total = available.reduce((count, group) => count + group.actions.length, 0);
  const query = search.trim().toLocaleLowerCase();
  const matches = available.flatMap((group) => {
    const category = PERMISSION_CATEGORIES.find((entry) => (entry.resources as readonly string[]).includes(group.resource));
    const resourceMatches = [t(`resources.${group.resource}`), group.resource, ...(category ? [t(`roles.category_${category.key}`)] : [])]
      .some((label) => label.toLocaleLowerCase().includes(query));
    const actions = group.actions.filter(({ action }) => {
      const granted = draft.has(key(group.resource, action));
      return (!grantedOnly || granted) && (resourceMatches || t(`actions.${action}`).toLocaleLowerCase().includes(query)
        || key(group.resource, action).includes(query));
    });
    return actions.length ? [{ ...group, actions }] : [];
  });
  const visibleCategories = [
    ...PERMISSION_CATEGORIES.map((category) => ({
      ...category,
      groups: matches.filter((group) => (category.resources as readonly string[]).includes(group.resource)),
    })).filter((category) => category.groups.length > 0),
    {
      key: 'miscellaneous',
      resources: [] as readonly string[],
      groups: matches.filter((group) => !PERMISSION_CATEGORIES.some((category) => (category.resources as readonly string[]).includes(group.resource))),
    },
  ].filter((category) => category.groups.length > 0);
  const dirty = dirtyIds.length > 0;

  const load = useCallback(async () => {
    try {
      const [roleList, cat] = await Promise.all([rolesApi.list(), permissionsApi.list()]);
      setRoles(roleList);
      setCatalogue(cat);
      setError(null);
      setSelectedId((prev) => prev || roleList[0]?.id || '');
    } catch (err) {
      setError(isApiError(err) ? err.message : t('errors.unexpected'));
    } finally {
      setLoading(false);
    }
  }, [t]);

  useEffect(() => {
    void load();
  }, [load]);

  const updateDraft = (mutate: (next: GrantMap) => void) => {
    const next = new Map(draft);
    mutate(next);
    setEdits((prev) => ({ ...prev, [selectedId]: next }));
  };

  const discardSelected = () =>
    setEdits((prev) => {
      const next = { ...prev };
      delete next[selectedId];
      return next;
    });

  const setCell = (resource: string, action: string, granted: boolean) =>
    updateDraft((next) => {
      if (granted) next.set(key(resource, action), 'all');
      else next.delete(key(resource, action));
    });

  const setScope = (resource: string, action: string, scope: Scope) => updateDraft((next) => next.set(key(resource, action), scope));

  /** Saves every role with unsaved edits; failures keep their edits and are named in the banner. */
  const handleSave = async () => {
    if (dirtyIds.length === 0) return;
    setSaving(true);
    const ids = [...dirtyIds];
    const results = await Promise.allSettled(ids.map((id) => rolesApi.setPermissions(id, toGrants(edits[id]))));
    const saved = results.flatMap((r) => (r.status === 'fulfilled' ? [r.value] : []));
    const failed = ids.filter((_, i) => results[i].status === 'rejected');
    setRoles((prev) => prev.map((r) => saved.find((u) => u.id === r.id) ?? r));
    setEdits((prev) => {
      const next = { ...prev };
      for (const u of saved) delete next[u.id];
      return next;
    });
    if (failed.length) {
      const names = failed.map((id) => roleDisplayName(roles.find((r) => r.id === id)?.slug ?? id, t)).join(', ');
      setError(t('roles.save_failed', { names }));
    }
    if (saved.length) toast.show({ variant: 'success', message: t('roles.saved') });
    setSaving(false);
  };

  const openCreate = () => {
    reset();
    setForm(emptyRole);
    setSlugTouched(false);
    setCreating(true);
  };

  const handleFormChange = (e: ChangeEvent<HTMLInputElement>) => {
    const { name, value } = e.target;
    if (name === 'slug') setSlugTouched(true);
    setForm((prev) => ({ ...prev, [name]: value, ...(name === 'name' && !slugTouched ? { slug: slugify(value) } : {}) }));
    clearField(name);
    if (name === 'name' && !slugTouched) clearField('slug');
  };

  const handleCreate = async (e: FormEvent) => {
    e.preventDefault();
    reset();
    setSaving(true);
    try {
      const created = await rolesApi.create({
        name: form.name,
        slug: form.slug,
        description: form.description || undefined,
        ...(form.copy_from_role_id ? { copy_from_role_id: form.copy_from_role_id } : {}),
      });
      setRoles((prev) => [...prev, created]);
      setSelectedId(created.id);
      setCreating(false);
      toast.show({ variant: 'success', message: t('roles.created') });
    } catch (err) {
      setFromError(err);
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!selected) return;
    setDeleting(true);
    try {
      await rolesApi.remove(selected.id);
      setRoles((prev) => prev.filter((r) => r.id !== selected.id));
      setEdits((prev) => {
        const next = { ...prev };
        delete next[selected.id];
        return next;
      });
      setSelectedId(roles.find((role) => role.id !== selected.id)?.id ?? '');
      setConfirmDelete(false);
      toast.show({ variant: 'success', message: t('roles.deleted') });
    } catch (err) {
      setConfirmDelete(false);
      setError(isApiError(err) ? err.message : t('errors.unexpected'));
    } finally {
      setDeleting(false);
    }
  };

  const scopeLabel = (scope: Scope) => t(`roles.scope_${scope}`);

  return (
    <div>
      <UnsavedChangesPrompt when={dirty} />
      <PageHeader
        title={t('roles.title')}
        icon={<ShieldCheck />}
        actions={
          canWrite && (
            <Button onClick={openCreate}>
              <Plus className="h-4 w-4" aria-hidden="true" />
              {t('roles.add_role')}
            </Button>
          )
        }
      />

      {error && (
        <Alert variant="error" className="mb-ds-5" onDismiss={() => setError(null)}>
          {error}
        </Alert>
      )}

      {loading ? (
        <div className="space-y-ds-4">
          <span className="sr-only">{t('common.loading')}</span>
          <Skeleton variant="block" />
          <Skeleton variant="block" />
        </div>
      ) : (
        <>
          <div className="mb-ds-5 grid gap-ds-4 rounded-lg border border-border bg-surface-subtle p-ds-4 xl:grid-cols-[minmax(0,1fr)_auto] xl:items-end">
            <div className="flex min-w-0 flex-wrap items-end gap-ds-4">
              {/* 014 P2 (S003-2): role pills — one click; a dot marks unsaved edits (013 B003-1). */}
              <SegmentedControl
                label={t('roles.select_role')}
                name="role"
                inline
                wrap
                value={selectedId || null}
                onChange={(value) => {
                  if (!value) return;
                  setSelectedId(value);
                }}
                options={roles.map((r) => {
                  const name = roleDisplayName(r.slug, t);
                  const dirtyRole = dirtyIds.includes(r.id);
                  return {
                    value: r.id,
                    ariaLabel: dirtyRole ? t('roles.unsaved_option', { name }) : undefined,
                    label: (
                      <>
                        {name}
                        {dirtyRole && <span aria-hidden="true" className="ms-ds-1 inline-block h-2 w-2 rounded-full bg-warning" />}
                      </>
                    ),
                  };
                })}
                className="w-auto"
              />
              {selected && (
                <div className="flex flex-wrap items-center gap-ds-2 pb-ds-2">
                  <Badge variant={selected.is_system ? 'primary' : 'neutral'}>{selected.is_system ? t('roles.system_role') : t('roles.custom_role')}</Badge>
                  <Badge variant="secondary">{t('roles.users_count', { count: selected.user_count })}</Badge>
                  <span className="text-sm text-text-secondary">{t('roles.granted_count', { granted: draft.size, total })}</span>
                  {dirtyIds.includes(selected.id) && <Badge variant="warning">{t('roles.unsaved')}</Badge>}
                </div>
              )}
            </div>
            <div className="flex w-full min-w-0 flex-nowrap items-end gap-ds-3 xl:w-auto xl:justify-end">
              <div className="min-w-0 flex-1 xl:w-64 xl:flex-none">
                <Input
                  type="search"
                  name="permission-search"
                  label={t('roles.search_permissions')}
                  value={search}
                  onChange={(event) => { setSearch(event.target.value); setCollapsedCategories({}); }}
                  className="w-full min-w-0"
                />
              </div>
              <div className="shrink-0">
                <Toggle checked={grantedOnly} label={t('roles.granted_only')} onChange={(value) => { setGrantedOnly(value); setCollapsedCategories({}); }} />
              </div>
            </div>
          </div>

          {selected?.slug === 'owner' && (
            <Alert variant="info" className="mb-ds-5">
              {t('roles.owner_locked')}
            </Alert>
          )}

          {selected && (
            <TableCard
              title={t('roles.permissions')}
              actions={
                canWrite && (
                  <>
                    {!selected.is_system && (
                      <Button variant="ghost" size="sm" onClick={() => setConfirmDelete(true)} className="hover:text-danger">
                        <Trash2 className="h-4 w-4" aria-hidden="true" />
                        {t('roles.delete_role')}
                      </Button>
                    )}
                    {dirtyIds.includes(selected.id) && (
                      <Button variant="ghost" size="sm" onClick={discardSelected}>
                        {t('roles.discard')}
                      </Button>
                    )}
                    <Button size="sm" onClick={handleSave} disabled={!canWrite || !dirty} isLoading={saving}>
                      {dirtyIds.length > 1 ? t('roles.save_all') : t('common.save')}
                    </Button>
                  </>
                )
              }
            >
              <div className="p-ds-4">
                <div className="mb-ds-4 flex flex-wrap gap-ds-2">
                  <Button variant="secondary" size="sm" onClick={() => setCollapsedCategories({})}>{t('roles.expand_all')}</Button>
                  <Button variant="secondary" size="sm" onClick={() => setCollapsedCategories(Object.fromEntries(visibleCategories.map(({ key }) => [key, true])))}>{t('roles.collapse_all')}</Button>
                </div>
                {visibleCategories.length === 0 && <p className="rounded-lg border border-dashed border-border p-ds-5 text-center text-sm text-text-secondary">{t('roles.no_matching_permissions')}</p>}
                <div className="space-y-ds-6">
                  {visibleCategories.map((category) => {
                    const categoryTotal = category.groups.reduce((count, group) => count + group.actions.length, 0);
                    const categoryGranted = category.groups.reduce((count, group) => count + group.actions.filter(({ action }) => draft.has(key(group.resource, action))).length, 0);
                    return (
                      <section key={category.key} aria-labelledby={`permission-category-${category.key}`}>
                        <h3 id={`permission-category-${category.key}`}>
                          <Button
                            variant="ghost"
                            size="md"
                            type="button"
                            aria-expanded={!collapsedCategories[category.key]}
                            aria-controls={`permission-category-panel-${category.key}`}
                            onClick={() => setCollapsedCategories((previous) => ({ ...previous, [category.key]: !previous[category.key] }))}
                            className="mb-ds-3 flex w-full flex-wrap items-center justify-between gap-ds-2 rounded-md border border-border bg-surface-subtle p-ds-3 text-start font-semibold text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1"
                          >
                            <span>{t(`roles.category_${category.key}`)}</span>
                            <span className="flex items-center gap-ds-2">
                              <Badge variant="secondary">{t('roles.category_grants', { granted: categoryGranted, total: categoryTotal })}</Badge>
                              {collapsedCategories[category.key] ? <ChevronDown className="h-4 w-4" aria-hidden="true" /> : <ChevronUp className="h-4 w-4" aria-hidden="true" />}
                            </span>
                          </Button>
                        </h3>
                        <div id={`permission-category-panel-${category.key}`}>
                          {!collapsedCategories[category.key] && <>
                            {category.key === 'clinical_content' && <p className="mb-ds-3 text-sm text-text-secondary">{t('roles.clinical_content_hint')}</p>}
                            <div className="grid items-start gap-ds-3 lg:grid-cols-2">
                              {category.groups.map((group) => (
                                <section key={group.resource} aria-labelledby={`permission-${group.resource}`} className="min-w-0 rounded-lg border border-border bg-surface">
                                  <h4 id={`permission-${group.resource}`} className="border-b border-border bg-surface-subtle px-ds-4 py-ds-2 font-semibold">
                                    {t(`resources.${group.resource}`)}
                                  </h4>
                                  <ul className="divide-y divide-border">
                                    {group.actions.map((entry) => {
                                      const { action } = entry;
                                      const k = key(group.resource, action);
                                      const scope = draft.get(k);
                                      const actionLabel = t(`actions.${action}`);
                                      const cellLabel = `${t(`resources.${group.resource}`)} — ${actionLabel}`;
                                      return (
                                        <li key={action} className="flex flex-wrap items-center justify-between gap-ds-2 px-ds-4 py-ds-2">
                                          <Toggle checked={scope !== undefined} disabled={locked || saving} onChange={(on) => setCell(group.resource, action, on)} name={k} label={actionLabel} aria-label={cellLabel} />
                                          {scope !== undefined && entry.qualifiers.length > 0 && (
                                            <Select
                                              aria-label={`${cellLabel}: ${t('roles.scope')}`}
                                              name={`${k}:scope`}
                                              value={scope}
                                              disabled={locked || saving}
                                              onChange={(event) => setScope(group.resource, action, event.target.value as Scope)}
                                              options={[{ value: 'all', label: scopeLabel('all') }, ...entry.qualifiers.map((q) => ({ value: q, label: scopeLabel(q) }))]}
                                            />
                                          )}
                                        </li>
                                      );
                                    })}
                                  </ul>
                                </section>
                              ))}
                            </div>
                          </>}
                        </div>
                      </section>
                    );
                  })}
                </div>
              </div>
            </TableCard>
          )}
        </>
      )}

      <Modal
        open={creating}
        onClose={() => setCreating(false)}
        title={t('roles.new_role_title')}
        initialFocusRef={firstField}
        footer={
          <>
            <Button variant="secondary" onClick={() => setCreating(false)}>
              {t('common.cancel')}
            </Button>
            <Button type="submit" form="new-role-form" isLoading={saving}>
              {t('common.save')}
            </Button>
          </>
        }
      >
        <form id="new-role-form" onSubmit={handleCreate} className="space-y-ds-4" noValidate>
          {banner && <Alert variant="error">{banner}</Alert>}
          <Input ref={firstField} required name="name" label={t('roles.role_name')} value={form.name} error={fieldErrors.name} onChange={handleFormChange} />
          <Input required name="slug" dir="ltr" label={t('roles.slug')} hint={t('roles.slug_hint')} value={form.slug} error={fieldErrors.slug} onChange={handleFormChange} />
          <Input name="description" label={t('roles.description')} value={form.description} error={fieldErrors.description} onChange={handleFormChange} />
          <Select
            name="copy_from_role_id"
            label={t('roles.copy_from')}
            value={form.copy_from_role_id}
            error={fieldErrors.copy_from_role_id}
            onChange={(e) => setForm((prev) => ({ ...prev, copy_from_role_id: e.target.value }))}
            options={[{ value: '', label: t('roles.copy_none') }, ...roles.map((r) => ({ value: r.id, label: roleDisplayName(r.slug, t) }))]}
          />
        </form>
      </Modal>

      <Modal
        open={confirmDelete}
        onClose={() => setConfirmDelete(false)}
        title={t('roles.delete_role')}
        size="sm"
        footer={
          <>
            <Button variant="secondary" onClick={() => setConfirmDelete(false)}>
              {t('common.cancel')}
            </Button>
            <Button variant="danger" onClick={handleDelete} isLoading={deleting}>
              {t('common.delete')}
            </Button>
          </>
        }
      >
        <p className="text-md text-text">{t('roles.delete_confirm', { name: selected ? roleDisplayName(selected.slug, t) : '' })}</p>
      </Modal>
    </div>
  );
}
