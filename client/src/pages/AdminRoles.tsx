import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import { Plus, ShieldCheck, Trash2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { usePermissions, roleDisplayName } from '../hooks/usePermissions';
import * as rolesApi from '../api/roles';
import * as permissionsApi from '../api/permissions';
import { isApiError } from '../api/client';
import { useFieldErrors } from '../hooks/useFieldErrors';
import {
  Alert,
  Badge,
  Button,
  Input,
  Modal,
  PageHeader,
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

const emptyRole = { name: '', slug: '', description: '' };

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
  // Unsaved edits for the selected role; while null the matrix mirrors the role's saved grants.
  const [edits, setEdits] = useState<{ roleId: string; map: GrantMap } | null>(null);
  const [saving, setSaving] = useState(false);
  const [creating, setCreating] = useState(false);
  const [form, setForm] = useState(emptyRole);
  const { fieldErrors, banner, setFromError, clearField, reset } = useFieldErrors();
  const firstField = useRef<HTMLInputElement>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const canWrite = can('roles', 'write');
  const selected = roles.find((r) => r.id === selectedId) ?? null;
  const draft = useMemo<GrantMap>(
    () => (edits && edits.roleId === selectedId ? edits.map : selected ? toMap(selected.permissions) : new Map()),
    [edits, selectedId, selected]
  );
  const locked = !canWrite || selected?.slug === 'owner';
  const actions = useMemo(() => [...new Set(catalogue.flatMap((g) => g.actions.map((a) => a.action)))], [catalogue]);
  const total = useMemo(() => catalogue.reduce((n, g) => n + g.actions.length, 0), [catalogue]);
  const dirty = useMemo(() => {
    if (!selected) return false;
    const current = toMap(selected.permissions);
    if (current.size !== draft.size) return true;
    for (const [k, scope] of draft) if (current.get(k) !== scope) return true;
    return false;
  }, [selected, draft]);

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
    setEdits({ roleId: selectedId, map: next });
  };

  const setCell = (resource: string, action: string, granted: boolean) =>
    updateDraft((next) => {
      if (granted) next.set(key(resource, action), 'all');
      else next.delete(key(resource, action));
    });

  const setScope = (resource: string, action: string, scope: Scope) => updateDraft((next) => next.set(key(resource, action), scope));

  const handleSave = async () => {
    if (!selected) return;
    setSaving(true);
    try {
      const updated = await rolesApi.setPermissions(selected.id, toGrants(draft));
      setRoles((prev) => prev.map((r) => (r.id === updated.id ? updated : r)));
      setEdits(null);
      toast.show({ variant: 'success', message: t('roles.saved') });
    } catch (err) {
      setError(isApiError(err) ? err.message : t('errors.unexpected'));
    } finally {
      setSaving(false);
    }
  };

  const openCreate = () => {
    reset();
    setForm(emptyRole);
    setCreating(true);
  };

  const handleFormChange = (e: ChangeEvent<HTMLInputElement>) => {
    const { name, value } = e.target;
    setForm((prev) => ({ ...prev, [name]: value }));
    clearField(name);
  };

  const handleCreate = async (e: FormEvent) => {
    e.preventDefault();
    reset();
    setSaving(true);
    try {
      const created = await rolesApi.create({ name: form.name, slug: form.slug, description: form.description || undefined });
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
            <Select
              label={t('roles.select_role')}
              name="role"
              value={selectedId}
              onChange={(e) => setSelectedId(e.target.value)}
              options={roles.map((r) => ({ value: r.id, label: roleDisplayName(r.slug, t) }))}
              className="min-w-[240px]"
            />
            {selected && (
              <div className="flex flex-wrap items-center gap-ds-2 pb-ds-2">
                <Badge variant={selected.is_system ? 'primary' : 'neutral'}>{selected.is_system ? t('roles.system_role') : t('roles.custom_role')}</Badge>
                <Badge variant="secondary">{t('roles.users_count', { count: selected.user_count })}</Badge>
                <span className="text-sm text-text-secondary">{t('roles.granted_count', { granted: draft.size, total })}</span>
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
                    <Button size="sm" onClick={handleSave} disabled={locked || !dirty} isLoading={saving}>
                      {t('common.save')}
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
                  {catalogue.map((group) => (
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
