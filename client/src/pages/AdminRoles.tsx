import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import { Plus, ShieldCheck, Trash2 } from 'lucide-react';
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
  Table,
  TableBody,
  TableCard,
  TableCell,
  TableHead,
  TableHeaderCell,
  TableRow,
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
  const actions = useMemo(() => [...new Set(catalogue.flatMap((g) => g.actions.map((a) => a.action)))], [catalogue]);
  const total = useMemo(() => catalogue.reduce((n, g) => n + g.actions.length, 0), [catalogue]);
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
      setSelectedId('');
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
          <div className="mb-ds-5 flex flex-wrap items-end gap-ds-4">
            {/* 014 P2 (S003-2): role pills — one click; a dot marks unsaved edits (013 B003-1). */}
            <SegmentedControl
              label={t('roles.select_role')}
              name="role"
              wrap
              value={selectedId || null}
              onChange={(value) => value && setSelectedId(value)}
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
              <Table>
                <TableHead>
                  <TableRow>
                    <TableHeaderCell>{t('roles.resource')}</TableHeaderCell>
                    {actions.map((a) => (
                      <TableHeaderCell key={a}>{t(`actions.${a}`)}</TableHeaderCell>
                    ))}
                  </TableRow>
                </TableHead>
                <TableBody>
                  {catalogue.filter((group) => selected?.slug === 'owner' || !OWNER_ONLY_RESOURCES.includes(group.resource)).map((group) => (
                    <TableRow key={group.resource}>
                      <TableCell className="font-medium">{t(`resources.${group.resource}`)}</TableCell>
                      {actions.map((action) => {
                        const entry = group.actions.find((a) => a.action === action);
                        if (!entry) {
                          return (
                            <TableCell key={action} className="text-text-faint">
                              {t('roles.not_applicable')}
                            </TableCell>
                          );
                        }
                        const k = key(group.resource, action);
                        const scope = draft.get(k);
                        const cellLabel = `${t(`resources.${group.resource}`)} — ${t(`actions.${action}`)}`;
                        return (
                          <TableCell key={action}>
                            <div className="flex flex-col gap-ds-1">
                              <Toggle checked={scope !== undefined} disabled={locked} onChange={(on) => setCell(group.resource, action, on)} name={k} aria-label={cellLabel} />
                              {scope !== undefined && entry.qualifiers.length > 0 && (
                                <Select
                                  aria-label={`${cellLabel}: ${t('roles.scope')}`}
                                  name={`${k}:scope`}
                                  value={scope}
                                  disabled={locked}
                                  onChange={(e) => setScope(group.resource, action, e.target.value as Scope)}
                                  options={[{ value: 'all', label: scopeLabel('all') }, ...entry.qualifiers.map((q) => ({ value: q, label: scopeLabel(q) }))]}
                                  className="min-w-[150px]"
                                />
                              )}
                            </div>
                          </TableCell>
                        );
                      })}
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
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
