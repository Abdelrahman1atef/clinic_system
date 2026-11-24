import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Megaphone, Pencil, Plus, Power, X } from 'lucide-react';
import {
  Alert, Badge, Button, Checkbox, Input, Modal, PageHeader, Select, Skeleton, Table, TableActions, TableBody, TableCard, TableCell, TableEmpty, TableHead, TableHeaderCell, TableRow, Textarea, Toggle,
  useToast,
} from '@clinic/ui';
import * as announcementsApi from '../api/announcements';
import { SEVERITIES, type Announcement, type AnnouncementInput, type AnnouncementState } from '../api/announcements';
import * as plansApi from '../api/plans';
import type { Plan } from '../api/plans';
import * as registryApi from '../api/registry';
import type { Specialty } from '../api/registry';
import * as tenantsApi from '../api/tenants';
import type { TenantRow } from '../api/tenants';
import { isApiError } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { dateLocale } from '@clinic/ui/date-locale';

const STATE_VARIANT: Record<AnnouncementState, 'info' | 'success' | 'neutral'> = { scheduled: 'info', live: 'success', ended: 'neutral' };
const SEVERITY_VARIANT = { info: 'info', warning: 'warning', critical: 'danger' } as const;

/** A `datetime-local` value (the operator's local time) from an ISO instant, and back. */
const toLocalInput = (iso: string) => {
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

const blank = (): AnnouncementInput => ({
  title: '', title_ar: '', body: '', body_ar: '', severity: 'info', audience: { all: true, plan_ids: [], specialty_ids: [], organization_ids: [] }, roles: 'everyone',
  starts_at: new Date().toISOString(), ends_at: new Date(Date.now() + 24 * 3_600_000).toISOString(), dismissible: true,
});

/**
 * 028 US14 (contracts/ui.md *Announcements*, FR-063): the list with its state (scheduled / live / ended), *New* and *Edit*
 * (both languages with a preview, severity, audience pickers, role audience, window), and *End* (two clicks: the button, then
 * the confirmation). Announcement writers only (platform owners and support).
 */
export default function Announcements() {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const { can } = useAuth();
  const [items, setItems] = useState<Announcement[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<Announcement | 'new' | null>(null);
  const [ending, setEnding] = useState<Announcement | null>(null);
  const [busy, setBusy] = useState(false);
  const [endError, setEndError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setItems(await announcementsApi.list());
      setError(null);
    } catch (err) {
      setError(isApiError(err) ? err.message : t('errors.unexpected', { reference: '' }));
    }
  }, [t]);

  useEffect(() => {
    void load();
  }, [load]);

  const when = (iso: string) => new Date(iso).toLocaleString(dateLocale(i18n.language), { dateStyle: 'medium', timeStyle: 'short' });
  const titleOf = (a: Announcement) => (i18n.language === 'ar' ? a.title_ar : a.title);

  const confirmEnd = async () => {
    if (!ending) return;
    setBusy(true);
    setEndError(null);
    try {
      await announcementsApi.end(ending.id);
      toast.show({ variant: 'success', message: t('announcements.ended') });
      setEnding(null);
      await load();
    } catch (err) {
      setEndError(isApiError(err) ? err.message : t('errors.unexpected', { reference: '' }));
    } finally {
      setBusy(false);
    }
  };

  const audienceText = (a: Announcement) => {
    if (a.audience.all) return t('announcements.audience_all');
    const parts = [
      a.audience.plan_ids.length ? t('announcements.audience_plans', { count: a.audience.plan_ids.length }) : '',
      a.audience.specialty_ids.length ? t('announcements.audience_specialties', { count: a.audience.specialty_ids.length }) : '',
      a.audience.organization_ids.length ? t('announcements.audience_clinics', { count: a.audience.organization_ids.length }) : '',
    ];
    return parts.filter(Boolean).join(' · ');
  };

  return (
    <>
      <PageHeader
        title={t('announcements.title')}
        subtitle={t('announcements.subtitle')}
        actions={
          can('announcements:write') && (
            <Button onClick={() => setEditing('new')}>
              <Plus className="h-4 w-4" aria-hidden="true" />
              {t('announcements.new')}
            </Button>
          )
        }
      />
      {error && (
        <Alert variant="error" className="mb-ds-4">
          {error}
        </Alert>
      )}
      <TableCard>
        <Table>
          <TableHead>
            <TableRow>
              <TableHeaderCell>{t('announcements.announcement')}</TableHeaderCell>
              <TableHeaderCell>{t('announcements.state')}</TableHeaderCell>
              <TableHeaderCell>{t('announcements.severity')}</TableHeaderCell>
              <TableHeaderCell>{t('announcements.audience')}</TableHeaderCell>
              <TableHeaderCell>{t('announcements.window')}</TableHeaderCell>
              <TableHeaderCell>
                <span className="sr-only">{t('announcements.actions')}</span>
              </TableHeaderCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {items === null && !error && (
              <TableRow>
                <TableCell colSpan={6}>
                  <Skeleton className="h-6 w-full" />
                </TableCell>
              </TableRow>
            )}
            {items?.length === 0 && <TableEmpty colSpan={6} message={t('announcements.empty')} icon={<Megaphone />} />}
            {items?.map((a) => (
              <TableRow openOnClick key={a.id} data-testid={`announcement-${a.id}`}>
                <TableCell>
                  <div className="font-medium text-text">{titleOf(a)}</div>
                  <div className="text-sm text-text-faint">{a.roles === 'owners_admins' ? t('announcements.roles_owners_admins') : t('announcements.roles_everyone')}</div>
                </TableCell>
                <TableCell>
                  <Badge variant={STATE_VARIANT[a.state]}>{t(`announcements.states.${a.state}`)}</Badge>
                </TableCell>
                <TableCell>
                  <Badge variant={SEVERITY_VARIANT[a.severity]}>{t(`announcements.severities.${a.severity}`)}</Badge>
                </TableCell>
                <TableCell className="text-sm text-text-secondary">{audienceText(a)}</TableCell>
                <TableCell className="whitespace-nowrap text-sm text-text-secondary">
                  {when(a.starts_at)} → {when(a.ends_at)}
                </TableCell>
                <TableCell align="end">
                  {a.state !== 'ended' && can('announcements:write') && (
                    <TableActions>
                      <Button data-row-details size="sm" variant="secondary" onClick={() => setEditing(a)}>
                        <Pencil className="h-4 w-4" aria-hidden="true" />
                        {t('announcements.edit')}
                      </Button>
                      <Button size="sm" variant="secondary" onClick={() => { setEndError(null); setEnding(a); }}>
                        <Power className="h-4 w-4" aria-hidden="true" />
                        {t('announcements.end')}
                      </Button>
                    </TableActions>
                  )}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </TableCard>

      <AnnouncementEditor
        target={editing}
        onClose={() => setEditing(null)}
        onSaved={() => {
          setEditing(null);
          toast.show({ variant: 'success', message: t('announcements.saved') });
          void load();
        }}
      />

      <Modal
        open={ending !== null}
        onClose={() => setEnding(null)}
        title={t('announcements.end_title')}
        size="sm"
        footer={
          <>
            <Button variant="secondary" type="button" onClick={() => setEnding(null)}>
              {t('common.cancel')}
            </Button>
            <Button type="button" variant="danger" isLoading={busy} onClick={() => void confirmEnd()}>
              {t('announcements.end')}
            </Button>
          </>
        }
      >
        <p className="text-md text-text-secondary">{t('announcements.end_explain', { title: ending ? titleOf(ending) : '' })}</p>
        {endError && (
          <Alert variant="error" className="mt-ds-3">
            {endError}
          </Alert>
        )}
      </Modal>
    </>
  );
}

function AnnouncementEditor({ target, onClose, onSaved }: { target: Announcement | 'new' | null; onClose: () => void; onSaved: () => void }) {
  const { t, i18n } = useTranslation();
  const [form, setForm] = useState<AnnouncementInput>(blank());
  const [plans, setPlans] = useState<Plan[]>([]);
  const [specialties, setSpecialties] = useState<Specialty[]>([]);
  const [found, setFound] = useState<TenantRow[]>([]);
  const [chosen, setChosen] = useState<Record<string, string>>({});
  const [search, setSearch] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const editing = target !== null && target !== 'new' ? target : null;

  useEffect(() => {
    if (target === null) return;
    setError(null);
    setSearch('');
    setFound([]);
    setChosen({});
    setForm(editing ? { ...editing } : blank());
    plansApi.list().then(setPlans).catch(() => setPlans([]));
    registryApi.specialties().then(setSpecialties).catch(() => setSpecialties([]));
  }, [target, editing]);

  useEffect(() => {
    if (target === null || search.trim().length < 2) {
      setFound([]);
      return;
    }
    const handle = setTimeout(() => {
      tenantsApi.list({ q: search.trim() }).then((r) => setFound(r.items)).catch(() => setFound([]));
    }, 250);
    return () => clearTimeout(handle);
  }, [search, target]);

  const toggleId = (field: 'plan_ids' | 'specialty_ids' | 'organization_ids', id: string, on: boolean) =>
    setForm((f) => ({ ...f, audience: { ...f.audience, [field]: on ? [...new Set([...f.audience[field], id])] : f.audience[field].filter((x) => x !== id) } }));

  const addClinic = (tenant: TenantRow) => {
    setChosen((c) => ({ ...c, [tenant.id]: tenant.name }));
    toggleId('organization_ids', tenant.id, true);
    setSearch('');
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const { title, title_ar, body: text_en, body_ar, severity, audience, roles, starts_at, ends_at, dismissible } = form;
      const body: AnnouncementInput = { title, title_ar, body: text_en, body_ar, severity, audience, roles, starts_at, ends_at, dismissible };
      if (editing) await announcementsApi.update(editing.id, body);
      else await announcementsApi.create(body);
      onSaved();
    } catch (err) {
      setError(isApiError(err) ? err.message : t('errors.unexpected', { reference: '' }));
    } finally {
      setBusy(false);
    }
  };

  const text = (key: 'title' | 'title_ar' | 'body' | 'body_ar', value: string) => setForm((f) => ({ ...f, [key]: value }));
  const nameOf = (x: { name: string; name_ar: string }) => (i18n.language === 'ar' ? x.name_ar : x.name);
  const previewTitle = i18n.language === 'ar' ? form.title_ar || form.title : form.title || form.title_ar;
  const previewBody = i18n.language === 'ar' ? form.body_ar || form.body : form.body || form.body_ar;

  return (
    <Modal
      open={target !== null}
      onClose={onClose}
      title={editing ? t('announcements.edit_title') : t('announcements.new_title')}
      size="lg"
      footer={
        <>
          <Button variant="secondary" type="button" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" form="announcement-form" isLoading={busy}>
            {t('common.save')}
          </Button>
        </>
      }
    >
      <form id="announcement-form" onSubmit={submit} className="space-y-ds-4" noValidate>
        {error && <Alert variant="error">{error}</Alert>}
        <div className="grid grid-cols-1 gap-ds-4 sm:grid-cols-2">
          <Input name="title" label={t('announcements.title_en')} maxLength={160} value={form.title} onChange={(e) => text('title', e.target.value)} />
          <Input name="title_ar" label={t('announcements.title_ar')} maxLength={160} dir="rtl" value={form.title_ar} onChange={(e) => text('title_ar', e.target.value)} />
          <Textarea name="body" rows={3} maxLength={2000} label={t('announcements.body_en')} value={form.body} onChange={(e) => text('body', e.target.value)} />
          <Textarea name="body_ar" rows={3} maxLength={2000} dir="rtl" label={t('announcements.body_ar')} value={form.body_ar} onChange={(e) => text('body_ar', e.target.value)} />
        </div>

        <div className="rounded-sm border border-border p-ds-3" data-testid="announcement-preview">
          <div className="mb-ds-1 text-sm text-text-faint">{t('announcements.preview')}</div>
          <Alert variant={form.severity === 'critical' ? 'error' : form.severity === 'warning' ? 'warning' : 'info'}>
            <strong className="font-semibold">{previewTitle || t('announcements.preview_empty')}</strong>
            {previewBody && <span className="ms-ds-2">{previewBody}</span>}
          </Alert>
        </div>

        <div className="grid grid-cols-1 gap-ds-4 sm:grid-cols-2">
          <Select
            name="severity"
            label={t('announcements.severity')}
            value={form.severity}
            options={SEVERITIES.map((s) => ({ value: s, label: t(`announcements.severities.${s}`) }))}
            onChange={(e) => setForm({ ...form, severity: e.target.value as AnnouncementInput['severity'] })}
          />
          <Select
            name="roles"
            label={t('announcements.role_audience')}
            value={form.roles}
            options={[{ value: 'everyone', label: t('announcements.roles_everyone') }, { value: 'owners_admins', label: t('announcements.roles_owners_admins') }]}
            onChange={(e) => setForm({ ...form, roles: e.target.value as AnnouncementInput['roles'] })}
          />
          <Input name="starts_at" type="datetime-local" label={t('announcements.starts_at')} value={toLocalInput(form.starts_at)} onChange={(e) => e.target.value && setForm({ ...form, starts_at: new Date(e.target.value).toISOString() })} />
          <Input name="ends_at" type="datetime-local" label={t('announcements.ends_at')} value={toLocalInput(form.ends_at)} onChange={(e) => e.target.value && setForm({ ...form, ends_at: new Date(e.target.value).toISOString() })} />
        </div>
        <Toggle name="dismissible" label={t('announcements.dismissible')} checked={form.dismissible} onChange={(on) => setForm({ ...form, dismissible: on })} />

        <fieldset className="space-y-ds-3 rounded-sm border border-border p-ds-3">
          <legend className="px-ds-1 text-md font-medium text-text">{t('announcements.audience')}</legend>
          <Toggle name="all" label={t('announcements.audience_all')} checked={form.audience.all} onChange={(on) => setForm({ ...form, audience: { ...form.audience, all: on } })} />
          {!form.audience.all && (
            <>
              <div>
                <div className="mb-ds-1 text-sm font-medium text-text-secondary">{t('announcements.pick_plans')}</div>
                <div className="grid grid-cols-1 gap-ds-1 sm:grid-cols-2">
                  {plans.map((p) => (
                    <Checkbox key={p.id} label={nameOf(p)} checked={form.audience.plan_ids.includes(p.id)} onChange={(e) => toggleId('plan_ids', p.id, e.target.checked)} />
                  ))}
                </div>
              </div>
              <div>
                <div className="mb-ds-1 text-sm font-medium text-text-secondary">{t('announcements.pick_specialties')}</div>
                <div className="grid grid-cols-1 gap-ds-1 sm:grid-cols-2">
                  {specialties.map((s) => (
                    <Checkbox key={s.id} label={nameOf(s)} checked={form.audience.specialty_ids.includes(s.id)} onChange={(e) => toggleId('specialty_ids', s.id, e.target.checked)} />
                  ))}
                </div>
              </div>
              <div>
                <Input name="clinic_search" label={t('announcements.pick_clinics')} hint={t('announcements.pick_clinics_hint')} value={search} onChange={(e) => setSearch(e.target.value)} />
                {found.length > 0 && (
                  <ul className="mt-ds-1 divide-y divide-border rounded-sm border border-border">
                    {found.slice(0, 6).map((tenant) => (
                      <li key={tenant.id}>
                        <Button type="button" variant="ghost" size="sm" className="w-full justify-start" onClick={() => addClinic(tenant)}>
                          {i18n.language === 'ar' && tenant.name_ar ? tenant.name_ar : tenant.name}
                        </Button>
                      </li>
                    ))}
                  </ul>
                )}
                {form.audience.organization_ids.length > 0 && (
                  <div className="mt-ds-2 flex flex-wrap gap-ds-1">
                    {form.audience.organization_ids.map((id) => (
                      <Badge key={id} variant="primary">
                        {chosen[id] ?? id.slice(0, 8)}
                        <Button type="button" variant="ghost" size="sm" iconOnly className="ms-ds-1" aria-label={t('announcements.remove_clinic', { name: chosen[id] ?? id.slice(0, 8) })} onClick={() => toggleId('organization_ids', id, false)}>
                          <X className="h-3 w-3" aria-hidden="true" />
                        </Button>
                      </Badge>
                    ))}
                  </div>
                )}
              </div>
            </>
          )}
        </fieldset>
      </form>
    </Modal>
  );
}
