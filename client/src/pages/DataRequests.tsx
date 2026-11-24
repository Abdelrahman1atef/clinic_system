import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { FileLock2, Plus } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import * as lifecycleApi from '../api/lifecycle';
import type { Patient } from '../api/patients';
import { saveBlob } from '../utils/download';
import { isApiError } from '../api/client';
import { usePermissions } from '../hooks/usePermissions';
import { useFieldErrors } from '../hooks/useFieldErrors';
import { dateLocale, localToday } from '../utils/date';
import PatientPicker from '../components/patients/PatientPicker';
import {
  Alert, Badge, Button, Checkbox, FilterBar, FilterBarItem, Input, Modal, PageHeader, Select, Skeleton, Table, TableBody, TableCard, TableCell,
  TableEmpty, TableHead, TableHeaderCell, TableRow, Textarea, Timeline, TimelineItem, useToast, type BadgeVariant,
} from '../components/ui';

const STATUS_BADGE: Record<lifecycleApi.DataRequestStatus, BadgeVariant> = { received: 'info', in_progress: 'warning', completed: 'success', refused: 'neutral' };
const COLUMNS = 6;

/** The patient's name in the page language (the Arabic one when recorded). */
const patientNameOf = (r: lifecycleApi.DataRequest, lang: string) => (lang === 'ar' && r.patient_name_ar ? r.patient_name_ar : r.patient_name);

/**
 * 034 (MVP v1.30 §25 L11, US4): the clinic's register of patients' data requests (PDPL) — recorded by Owners and Admins,
 * due 30 days after receipt (one extension of 30 days with a reason), refused only with a reason, reminded a week before
 * and flagged when overdue. Recording a request changes no patient record.
 */
export default function DataRequests() {
  const { t, i18n } = useTranslation();
  const { can } = usePermissions();
  const canWrite = can('data_requests', 'write');
  const [rows, setRows] = useState<lifecycleApi.DataRequest[] | null>(null);
  const [filters, setFilters] = useState<lifecycleApi.DataRequestFilters>({});
  const [error, setError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setRows(await lifecycleApi.listDataRequests(filters));
      setError(null);
    } catch (err) {
      setError(isApiError(err) ? err.message : t('errors.unexpected'));
    }
  }, [filters, t]);

  useEffect(() => {
    void load();
  }, [load]);

  const date = (iso: string) => new Date(`${iso}T00:00:00`).toLocaleDateString(dateLocale(i18n.language));
  const who = (r: lifecycleApi.DataRequest) => {
    const name = patientNameOf(r, i18n.language);
    return name ? `${name}${r.patient_file_number ? ` · ${r.patient_file_number}` : ''}` : (r.requester_name ?? r.patient_file_number ?? '—');
  };

  return (
    <div>
      <PageHeader
        title={t('nav.data_requests')}
        icon={<FileLock2 />}
        subtitle={t('data_requests.subtitle')}
        actions={
          canWrite && (
            <Button onClick={() => setCreating(true)}>
              <Plus aria-hidden className="h-4 w-4" />
              {t('data_requests.record')}
            </Button>
          )
        }
      />
      {error && (
        <Alert variant="error" className="mb-ds-4" onDismiss={() => setError(null)}>
          {error}
        </Alert>
      )}
      <FilterBar>
        <FilterBarItem>
        <Select
          id="filter-status"
          name="status"
          label={t('data_requests.status')}
          value={filters.status ?? ''}
          options={[{ value: '', label: t('data_requests.all') }, ...lifecycleApi.DATA_REQUEST_STATUSES.map((s) => ({ value: s, label: t(`data_requests.statuses.${s}`) }))]}
          onChange={(e) => setFilters((f) => ({ ...f, status: (e.target.value || undefined) as lifecycleApi.DataRequestStatus | undefined }))}
        />
        </FilterBarItem>
        <FilterBarItem>
        {/* Own ids: the Record dialog's selects are named `type` / `status` too (the kit takes the id from the name). */}
        <Select
          id="filter-type"
          name="type"
          label={t('data_requests.type')}
          value={filters.type ?? ''}
          options={[{ value: '', label: t('data_requests.all') }, ...lifecycleApi.DATA_REQUEST_TYPES.map((s) => ({ value: s, label: t(`data_requests.types.${s}`) }))]}
          onChange={(e) => setFilters((f) => ({ ...f, type: (e.target.value || undefined) as lifecycleApi.DataRequestType | undefined }))}
        />
        </FilterBarItem>
        <Checkbox label={t('data_requests.overdue_only')} checked={!!filters.overdue} onChange={(e) => setFilters((f) => ({ ...f, overdue: e.target.checked || undefined }))} />
      </FilterBar>
      {!rows ? (
        <Skeleton />
      ) : (
        <TableCard>
          <Table>
            <TableHead>
              <TableRow>
                <TableHeaderCell>{t('data_requests.received')}</TableHeaderCell>
                <TableHeaderCell>{t('data_requests.who')}</TableHeaderCell>
                <TableHeaderCell>{t('data_requests.type')}</TableHeaderCell>
                <TableHeaderCell>{t('data_requests.due')}</TableHeaderCell>
                <TableHeaderCell>{t('data_requests.status')}</TableHeaderCell>
                <TableHeaderCell>
                  <span className="sr-only">{t('common.actions')}</span>
                </TableHeaderCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {rows.length === 0 ? (
                <TableEmpty colSpan={COLUMNS} message={t('data_requests.none')} />
              ) : (
                rows.map((r) => (
                  <TableRow openOnClick key={r.id}>
                    <TableCell>{date(r.received_at)}</TableCell>
                    <TableCell>{who(r)}</TableCell>
                    <TableCell>{t(`data_requests.types.${r.type}`)}</TableCell>
                    <TableCell>
                      {date(r.due_at)}
                      {r.overdue ? (
                        <Badge variant="danger" className="ms-ds-2">
                          {t('data_requests.overdue')}
                        </Badge>
                      ) : r.days_left !== null && r.days_left <= 7 ? (
                        <Badge variant="warning" className="ms-ds-2">
                          {t('data_requests.days_left', { count: r.days_left })}
                        </Badge>
                      ) : null}
                    </TableCell>
                    <TableCell>
                      <Badge variant={STATUS_BADGE[r.status]}>{t(`data_requests.statuses.${r.status}`)}</Badge>
                    </TableCell>
                    <TableCell>
                      <div className="flex justify-end">
                        <Button data-row-details size="sm" variant="ghost" onClick={() => setOpenId(r.id)}>
                          {t('common.view')}
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </TableCard>
      )}
      {creating && (
        <NewRequestDialog
          onClose={() => setCreating(false)}
          onSaved={(row) => {
            setCreating(false);
            setOpenId(row.id);
            void load();
          }}
        />
      )}
      {openId && <RequestDialog id={openId} canWrite={canWrite} onClose={() => setOpenId(null)} onChanged={() => void load()} />}
    </div>
  );
}

function NewRequestDialog({ onClose, onSaved }: { onClose: () => void; onSaved: (row: lifecycleApi.DataRequest) => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const { fieldErrors, banner, setFromError, clearField, reset } = useFieldErrors();
  const [patient, setPatient] = useState<Patient | null>(null);
  const [requester, setRequester] = useState('');
  const [type, setType] = useState<lifecycleApi.DataRequestType>('access');
  const [channel, setChannel] = useState<lifecycleApi.DataRequestChannel>('in_person');
  const [received, setReceived] = useState(localToday());
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    reset();
    setSaving(true);
    try {
      const row = await lifecycleApi.createDataRequest({
        patient_id: patient?.id ?? null,
        requester_name: patient ? null : requester.trim() || null,
        type,
        channel,
        received_at: received,
        notes: notes.trim() || null,
      });
      toast.show({ variant: 'success', message: t('data_requests.recorded') });
      onSaved(row);
    } catch (err) {
      setFromError(err);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open
      onClose={onClose}
      title={t('data_requests.record')}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" form="new-data-request" isLoading={saving}>
            {t('common.save')}
          </Button>
        </>
      }
    >
      <form id="new-data-request" className="space-y-ds-4" onSubmit={submit} noValidate>
        {banner && <Alert variant="error">{banner}</Alert>}
        <PatientPicker label={t('data_requests.patient')} value={patient} onChange={setPatient} onError={setFromError} />
        {!patient && (
          <Input
            name="requester_name"
            label={t('data_requests.requester')}
            hint={t('data_requests.requester_hint')}
            value={requester}
            error={fieldErrors.requester_name}
            onChange={(e) => {
              setRequester(e.target.value);
              clearField('requester_name');
            }}
          />
        )}
        <div className="grid grid-cols-1 gap-ds-4 sm:grid-cols-2">
          <Select name="type" label={t('data_requests.type')} value={type} options={lifecycleApi.DATA_REQUEST_TYPES.map((s) => ({ value: s, label: t(`data_requests.types.${s}`) }))} onChange={(e) => setType(e.target.value as lifecycleApi.DataRequestType)} />
          <Select name="channel" label={t('data_requests.channel')} value={channel} options={lifecycleApi.DATA_REQUEST_CHANNELS.map((s) => ({ value: s, label: t(`data_requests.channels.${s}`) }))} onChange={(e) => setChannel(e.target.value as lifecycleApi.DataRequestChannel)} />
        </div>
        {type === 'erasure' && <Alert variant="info">{t('data_requests.retention_note')}</Alert>}
        <Input type="date" name="received_at" label={t('data_requests.received')} max={localToday()} value={received} error={fieldErrors.received_at} onChange={(e) => setReceived(e.target.value)} />
        <Textarea name="notes" label={t('data_requests.notes')} rows={3} maxLength={1000} value={notes} error={fieldErrors.notes} onChange={(e) => setNotes(e.target.value)} />
      </form>
    </Modal>
  );
}

function RequestDialog({ id, canWrite, onClose, onChanged }: { id: string; canWrite: boolean; onClose: () => void; onChanged: () => void }) {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const { fieldErrors, banner, setFromError, reset } = useFieldErrors();
  const [row, setRow] = useState<lifecycleApi.DataRequest | null>(null);
  const [mode, setMode] = useState<'view' | 'complete' | 'refuse' | 'extend'>('view');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState<string | null>(null);

  useEffect(() => {
    lifecycleApi.getDataRequest(id).then(setRow, setFromError);
  }, [id, setFromError]);

  const run = async (key: string, action: () => Promise<lifecycleApi.DataRequest>, done: string) => {
    reset();
    setBusy(key);
    try {
      setRow(await action());
      setMode('view');
      setReason('');
      toast.show({ variant: 'success', message: done });
      onChanged();
    } catch (err) {
      setFromError(err);
    } finally {
      setBusy(null);
    }
  };

  const when = (iso: string) => new Date(iso).toLocaleString(dateLocale(i18n.language));
  const date = (iso: string) => new Date(`${iso}T00:00:00`).toLocaleDateString(dateLocale(i18n.language));
  const open = row && (row.status === 'received' || row.status === 'in_progress');

  return (
    <Modal open onClose={onClose} title={t('data_requests.detail_title')} size="md">
      {!row ? (
        banner ? <Alert variant="error">{banner}</Alert> : <Skeleton />
      ) : (
        <div className="space-y-ds-5">
          {banner && <Alert variant="error">{banner}</Alert>}
          <dl className="grid grid-cols-2 gap-ds-3 text-md">
            <dt className="text-text-secondary">{t('data_requests.who')}</dt>
            <dd className="text-text">{patientNameOf(row, i18n.language) ?? row.requester_name ?? row.patient_file_number}</dd>
            <dt className="text-text-secondary">{t('data_requests.type')}</dt>
            <dd className="text-text">{t(`data_requests.types.${row.type}`)}</dd>
            <dt className="text-text-secondary">{t('data_requests.channel')}</dt>
            <dd className="text-text">{t(`data_requests.channels.${row.channel}`)}</dd>
            <dt className="text-text-secondary">{t('data_requests.received')}</dt>
            <dd className="text-text">{date(row.received_at)}</dd>
            <dt className="text-text-secondary">{t('data_requests.due')}</dt>
            <dd className="text-text">
              {date(row.due_at)}
              {row.overdue && (
                <Badge variant="danger" className="ms-ds-2">
                  {t('data_requests.overdue')}
                </Badge>
              )}
            </dd>
            <dt className="text-text-secondary">{t('data_requests.status')}</dt>
            <dd>
              <Badge variant={STATUS_BADGE[row.status]}>{t(`data_requests.statuses.${row.status}`)}</Badge>
            </dd>
          </dl>
          {row.retention_note && <Alert variant="info">{t('data_requests.retention_note')}</Alert>}
          {row.decision_reason && <p className="text-md text-text">{t('data_requests.decision', { reason: row.decision_reason })}</p>}
          {row.notes && <p className="whitespace-pre-line text-md text-text-secondary">{row.notes}</p>}

          {canWrite && row.type === 'access' && row.patient_id && row.status !== 'refused' && mode === 'view' && (
            <div>
              <Button
                variant="secondary"
                isLoading={busy === 'record'}
                onClick={async () => {
                  reset();
                  setBusy('record');
                  try {
                    saveBlob(await lifecycleApi.downloadPatientRecord(row.id), `patient-record-${row.patient_file_number ?? row.id}.tar.gz`);
                  } catch (err) {
                    setFromError(err);
                  } finally {
                    setBusy(null);
                  }
                }}
              >
                {t('data_requests.download_record')}
              </Button>
              <p className="mt-ds-1 text-sm text-text-secondary">{t('data_requests.download_record_hint')}</p>
            </div>
          )}
          {canWrite && open && mode === 'view' && (
            <div className="flex flex-wrap gap-ds-2">
              {row.status === 'received' && (
                <Button variant="secondary" isLoading={busy === 'start'} onClick={() => void run('start', () => lifecycleApi.updateDataRequest(row.id, { status: 'in_progress' }), t('data_requests.updated'))}>
                  {t('data_requests.start')}
                </Button>
              )}
              {/* Completing closes a legal register entry for good: it asks first, like refusing. */}
              <Button onClick={() => setMode('complete')}>{t('data_requests.complete')}</Button>
              <Button variant="secondary" onClick={() => setMode('refuse')}>
                {t('data_requests.refuse')}
              </Button>
              {row.can_extend && (
                <Button variant="ghost" onClick={() => setMode('extend')}>
                  {t('data_requests.extend')}
                </Button>
              )}
            </div>
          )}
          {canWrite && open && mode === 'complete' && (
            <div className="space-y-ds-3">
              <Alert variant="warning">{t('data_requests.complete_confirm')}</Alert>
              <div className="flex gap-ds-2">
                <Button isLoading={busy === 'complete'} onClick={() => void run('complete', () => lifecycleApi.updateDataRequest(row.id, { status: 'completed' }), t('data_requests.updated'))}>
                  {t('data_requests.complete_yes')}
                </Button>
                <Button variant="ghost" onClick={() => setMode('view')}>
                  {t('common.cancel')}
                </Button>
              </div>
            </div>
          )}
          {canWrite && open && (mode === 'refuse' || mode === 'extend') && (
            <form
              className="space-y-ds-3"
              noValidate
              onSubmit={(e) => {
                e.preventDefault();
                if (mode === 'refuse') void run('refuse', () => lifecycleApi.updateDataRequest(row.id, { status: 'refused', decision_reason: reason.trim() }), t('data_requests.updated'));
                else void run('extend', () => lifecycleApi.extendDataRequest(row.id, reason.trim()), t('data_requests.extended'));
              }}
            >
              <Textarea
                name="reason"
                autoFocus
                rows={3}
                maxLength={500}
                label={mode === 'refuse' ? t('data_requests.refuse_reason') : t('data_requests.extend_reason')}
                hint={mode === 'extend' ? t('data_requests.extend_hint') : undefined}
                value={reason}
                error={fieldErrors.decision_reason ?? fieldErrors.reason}
                onChange={(e) => setReason(e.target.value)}
              />
              <div className="flex gap-ds-2">
                <Button type="submit" isLoading={busy === mode} disabled={reason.trim().length < 3}>
                  {mode === 'refuse' ? t('data_requests.refuse') : t('data_requests.extend')}
                </Button>
                <Button type="button" variant="ghost" onClick={() => setMode('view')}>
                  {t('common.cancel')}
                </Button>
              </div>
            </form>
          )}

          {row.events && row.events.length > 0 && (
            <div>
              <h3 className="mb-ds-3 text-md font-semibold text-text">{t('data_requests.history')}</h3>
              <Timeline>
                {row.events.map((e, i) => (
                  <TimelineItem
                    key={`${e.created_at}-${i}`}
                    marker={e.to_status === 'refused' ? 'warning' : e.to_status === 'completed' ? 'success' : 'info'}
                    date={when(e.created_at)}
                    title={e.action === 'status_changed' && e.to_status ? t('data_requests.events.status', { status: t(`data_requests.statuses.${e.to_status}`) }) : t(`data_requests.events.${e.action}`)}
                  >
                    {e.reason && <p className="text-sm text-text-secondary">{e.reason}</p>}
                  </TimelineItem>
                ))}
              </Timeline>
            </div>
          )}
        </div>
      )}
    </Modal>
  );
}
