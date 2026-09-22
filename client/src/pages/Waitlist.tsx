import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { ListOrdered, Plus, Trash2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { usePermissions } from '../hooks/usePermissions';
import { useFieldErrors } from '../hooks/useFieldErrors';
import * as waitlistApi from '../api/waitlist';
import * as patientsApi from '../api/patients';
import * as providersApi from '../api/providers';
import { isApiError } from '../api/client';
import {
  Alert, AvatarCell, Badge, Button, Input, Modal, PageHeader, Select, Skeleton, Table, TableActions, TableBody, TableCard, TableCell, TableEmpty, TableHead,
  TableHeaderCell, TableRow, Textarea, useToast, type BadgeVariant,
} from '../components/ui';

const STATUS_VARIANT: Record<waitlistApi.WaitlistStatus, BadgeVariant> = { waiting: 'info', contacted: 'warning', booked: 'success', expired: 'neutral' };
const NEXT: Record<waitlistApi.WaitlistStatus, waitlistApi.WaitlistStatus[]> = { waiting: ['contacted', 'booked'], contacted: ['booked', 'waiting'], booked: [], expired: ['waiting'] };

/** Spec §8 Waitlist (basic): add with preferences, work the queue, entries expire after their preferred date. */
export default function Waitlist() {
  const { t, i18n } = useTranslation();
  const { can } = usePermissions();
  const toast = useToast();
  const form = useFieldErrors();
  const [entries, setEntries] = useState<waitlistApi.WaitlistEntry[]>([]);
  const [providers, setProviders] = useState<providersApi.Provider[]>([]);
  const [statusFilter, setStatusFilter] = useState<waitlistApi.WaitlistStatus | ''>('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<patientsApi.Patient[]>([]);
  const [patient, setPatient] = useState<patientsApi.Patient | null>(null);
  const [draft, setDraft] = useState({ provider_id: '', preferred_date: '', preferred_time: 'any' as waitlistApi.WaitlistPreferredTime, notes: '' });
  const [confirm, setConfirm] = useState<waitlistApi.WaitlistEntry | null>(null);

  const load = useCallback(async () => {
    try {
      setEntries(await waitlistApi.list(statusFilter || undefined));
      setError(null);
    } catch (err) {
      setError(isApiError(err) ? err.message : t('errors.unexpected'));
    } finally {
      setLoading(false);
    }
  }, [statusFilter, t]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    providersApi.list().then(setProviders).catch(() => setProviders([]));
  }, []);

  const search = async () => {
    if (!query.trim()) return;
    try {
      setResults(await patientsApi.search(query.trim()));
    } catch (err) {
      form.setFromError(err);
    }
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!patient) return;
    setSaving(true);
    form.reset();
    try {
      await waitlistApi.add({ patient_id: patient.id, provider_id: draft.provider_id || undefined, preferred_date: draft.preferred_date || undefined, preferred_time: draft.preferred_time, notes: draft.notes || undefined });
      toast.show({ variant: 'success', message: t('waitlist.added') });
      setOpen(false);
      setPatient(null);
      setDraft({ provider_id: '', preferred_date: '', preferred_time: 'any', notes: '' });
      await load();
    } catch (err) {
      form.setFromError(err);
    } finally {
      setSaving(false);
    }
  };

  const move = async (entry: waitlistApi.WaitlistEntry, status: waitlistApi.WaitlistStatus) => {
    try {
      await waitlistApi.update(entry.id, { status });
      toast.show({ variant: 'success', message: t('waitlist.updated') });
      await load();
    } catch (err) {
      setError(isApiError(err) ? err.message : t('errors.unexpected'));
    }
  };

  const remove = async () => {
    if (!confirm) return;
    try {
      await waitlistApi.remove(confirm.id);
      toast.show({ variant: 'success', message: t('waitlist.removed') });
      setConfirm(null);
      await load();
    } catch (err) {
      setConfirm(null);
      setError(isApiError(err) ? err.message : t('errors.unexpected'));
    }
  };

  const formatDate = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString(i18n.language === 'ar' ? 'ar-SA' : 'en-GB', { dateStyle: 'medium' }) : '—');
  const canWrite = can('appointments', 'update');

  return (
    <div>
      <PageHeader
        title={t('waitlist.title')}
        icon={<ListOrdered />}
        actions={
          can('appointments', 'create') && (
            <Button onClick={() => { form.reset(); setOpen(true); }}>
              <Plus className="h-4 w-4" aria-hidden="true" />
              {t('waitlist.add')}
            </Button>
          )
        }
      />
      {error && (
        <Alert variant="error" className="mb-ds-5" onDismiss={() => setError(null)}>
          {error}
        </Alert>
      )}

      <TableCard
        title={t('waitlist.title')}
        actions={
          <Select name="status" aria-label={t('common.status')} value={statusFilter} onChange={(e) => setStatusFilter(e.target.value as waitlistApi.WaitlistStatus | '')} options={[{ value: '', label: t('audit.all') }, ...waitlistApi.WAITLIST_STATUSES.map((s) => ({ value: s, label: t(`waitlist.statuses.${s}`) }))]} className="min-w-[160px]" />
        }
      >
        <Table>
          <TableHead>
            <TableRow>
              <TableHeaderCell>{t('appointments.patient')}</TableHeaderCell>
              <TableHeaderCell>{t('appointments.provider')}</TableHeaderCell>
              <TableHeaderCell>{t('waitlist.preferred')}</TableHeaderCell>
              <TableHeaderCell>{t('waitlist.priority')}</TableHeaderCell>
              <TableHeaderCell>{t('common.status')}</TableHeaderCell>
              <TableHeaderCell align="end">{t('common.actions')}</TableHeaderCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {loading ? (
              <TableRow>
                <TableCell colSpan={6}>
                  <span className="sr-only">{t('common.loading')}</span>
                  <div className="flex flex-col gap-ds-2 py-ds-2" aria-hidden="true"><Skeleton /><Skeleton /></div>
                </TableCell>
              </TableRow>
            ) : entries.length === 0 ? (
              <TableEmpty message={t('waitlist.empty')} colSpan={6} icon={<ListOrdered />} />
            ) : (
              entries.map((e) => (
                <TableRow key={e.id}>
                  <TableCell><AvatarCell name={`${e.patient.first_name} ${e.patient.last_name}`} sub={e.patient.phone} /></TableCell>
                  <TableCell>{e.provider ? providersApi.providerName(e.provider, i18n.language) : t('waitlist.any_provider')}</TableCell>
                  <TableCell><span dir="ltr">{formatDate(e.preferred_date)}</span> · {t(`waitlist.times.${e.preferred_time}`)}</TableCell>
                  <TableCell className="tabular-nums">{e.priority}</TableCell>
                  <TableCell><Badge variant={STATUS_VARIANT[e.status]}>{t(`waitlist.statuses.${e.status}`)}</Badge></TableCell>
                  <TableCell align="end">
                    {canWrite && (
                      <TableActions>
                        {NEXT[e.status].map((s) => (
                          <Button key={s} variant="ghost" size="sm" onClick={() => move(e, s)}>{t(`waitlist.mark.${s}`)}</Button>
                        ))}
                        {can('appointments', 'delete') && (
                          <Button variant="ghost" size="sm" className="hover:text-danger" aria-label={`${t('common.delete')}: ${e.patient.first_name} ${e.patient.last_name}`} onClick={() => setConfirm(e)}>
                            <Trash2 className="h-4 w-4" aria-hidden="true" />
                          </Button>
                        )}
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
        open={open}
        onClose={() => setOpen(false)}
        title={t('waitlist.add')}
        footer={
          <>
            <Button variant="secondary" onClick={() => setOpen(false)}>{t('common.cancel')}</Button>
            <Button type="submit" form="waitlist-form" isLoading={saving} disabled={!patient}>{t('common.save')}</Button>
          </>
        }
      >
        <form id="waitlist-form" onSubmit={submit} className="space-y-ds-4" noValidate>
          {form.banner && <Alert variant="error">{form.banner}</Alert>}
          {patient ? (
            <div className="flex items-center gap-ds-2 rounded-sm border border-border bg-bg px-ds-3 py-ds-2">
              <span className="font-medium">{patient.first_name} {patient.last_name}</span>
              <span className="text-sm text-text-secondary" dir="ltr">{patient.phone}</span>
              <Button variant="ghost" size="sm" className="ms-auto" onClick={() => setPatient(null)}>{t('common.edit')}</Button>
            </div>
          ) : (
            <div className="space-y-ds-2">
              <div className="flex gap-ds-2">
                <Input name="patient_query" type="search" aria-label={t('appointments.search_patient')} placeholder={t('patients.search_placeholder')} value={query} onChange={(e) => setQuery(e.target.value)} className="flex-1" onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void search(); } }} />
                <Button variant="secondary" onClick={search}>{t('common.search')}</Button>
              </div>
              {results.length > 0 && (
                <ul className="max-h-[160px] divide-y divide-border overflow-y-auto rounded-sm border border-border" role="listbox" aria-label={t('appointments.search_results')}>
                  {results.map((p) => (
                    <li key={p.id}>
                      <Button variant="ghost" className="w-full justify-between rounded-none px-ds-3 py-ds-2 font-normal" role="option" aria-selected={false} onClick={() => { setPatient(p); setResults([]); }}>
                        <span>{p.first_name} {p.last_name}</span>
                        <span className="text-sm text-text-secondary" dir="ltr">{p.phone}</span>
                      </Button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
          <div className="grid grid-cols-1 gap-ds-4 md:grid-cols-2">
            <Select name="provider_id" label={t('appointments.provider')} value={draft.provider_id} onChange={(e) => setDraft({ ...draft, provider_id: e.target.value })} options={[{ value: '', label: t('waitlist.any_provider') }, ...providers.map((p) => ({ value: p.id, label: providersApi.providerName(p, i18n.language) }))]} />
            <Input type="date" name="preferred_date" dir="ltr" label={t('waitlist.preferred_date')} value={draft.preferred_date} error={form.fieldErrors.preferred_date} onChange={(e) => setDraft({ ...draft, preferred_date: e.target.value })} />
            <Select name="preferred_time" label={t('waitlist.preferred_time')} value={draft.preferred_time} onChange={(e) => setDraft({ ...draft, preferred_time: e.target.value as waitlistApi.WaitlistPreferredTime })} options={waitlistApi.WAITLIST_PREFERRED_TIMES.map((v) => ({ value: v, label: t(`waitlist.times.${v}`) }))} />
            <Textarea name="notes" label={t('appointments.notes')} value={draft.notes} onChange={(e) => setDraft({ ...draft, notes: e.target.value })} rows={2} />
          </div>
        </form>
      </Modal>

      <Modal open={confirm !== null} onClose={() => setConfirm(null)} title={t('common.confirm')} size="sm" footer={<><Button variant="secondary" onClick={() => setConfirm(null)}>{t('common.cancel')}</Button><Button variant="danger" onClick={remove}>{t('common.delete')}</Button></>}>
        <p className="text-md text-text">{t('waitlist.remove_confirm', { name: confirm ? `${confirm.patient.first_name} ${confirm.patient.last_name}` : '' })}</p>
      </Modal>
    </div>
  );
}
