import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Alert, Button, Input, Modal, Select, Skeleton, Textarea, useToast } from '@clinic/ui';
import * as supportApi from '../../api/support';
import type { SupportSession, SupportSessionMode } from '../../api/support';
import * as tenantsApi from '../../api/tenants';
import type { StaffMember, TenantDetail } from '../../api/tenants';
import { isApiError } from '../../api/client';
import { useAuth } from '../../context/AuthContext';
import SessionsTable from '../SessionsTable';

const MAX = 500;
const PRIVILEGE = ['owner', 'admin', 'accountant', 'doctor', 'assistant', 'receptionist'];
/** Higher = more privileged; unknown (custom) roles sit in the middle. Staff are listed least-privileged first. */
const privilege = (member: StaffMember): number => Math.max(...member.roles.map((slug) => { const i = PRIVILEGE.indexOf(slug); return i === -1 ? 3 : PRIVILEGE.length - i; }), 0);
const DEFAULT_MINUTES = '30';

/**
 * 028 US8 (contracts/ui.md *Clinic -> Support access*, MVP v1.23 section 25 P45-P47): what the clinic allows (its own
 * setting), the support sessions of this clinic, and *Start session* - which staff member to act as, read-only or full (full:
 * platform owners only, never as an Owner), a ticket reference, a reason and the minutes, then the authenticator code the API
 * asks for. An active session of the signed-in operator has *Open* (a new tab, one click); a pending one waits for an Owner.
 */
export default function SupportTab({ tenant }: { tenant: TenantDetail }) {
  const { t } = useTranslation();
  const { can } = useAuth();
  const [sessions, setSessions] = useState<SupportSession[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);

  const load = useCallback(
    () =>
      supportApi
        .list({ organization: tenant.id })
        .then((items) => {
          setSessions(items);
          setError(null);
        })
        .catch((err: unknown) => setError(isApiError(err) ? err.message : t('errors.unexpected', { reference: '' }))),
    [tenant.id, t]
  );

  useEffect(() => {
    void load();
  }, [load]);

  const setting = tenant.support_access ?? 'allowed_with_notice';
  return (
    <div className="space-y-ds-5">
      {error && <Alert variant="error">{error}</Alert>}
      <Alert variant={setting === 'off' ? 'warning' : 'info'}>
        <div className="flex flex-wrap items-center justify-between gap-ds-3">
          <span>
            <strong>{t('support.setting')}: </strong>
            {t(`support.settings.${setting}`)}
          </span>
          {can('support:read_only') && (
            <Button size="sm" disabled={setting === 'off'} onClick={() => setStarting(true)}>
              {t('support.start')}
            </Button>
          )}
        </div>
      </Alert>
      {sessions === null ? <Skeleton /> : <SessionsTable sessions={sessions} onChanged={load} showClinic={false} />}
      <StartDialog tenant={tenant} open={starting} onClose={() => setStarting(false)} onStarted={load} />
    </div>
  );
}

function StartDialog({ tenant, open, onClose, onStarted }: { tenant: TenantDetail; open: boolean; onClose: () => void; onStarted: () => Promise<unknown> }) {
  const { t } = useTranslation();
  const { can } = useAuth();
  const toast = useToast();
  const canFull = can('support:full');
  const [staff, setStaff] = useState<StaffMember[]>([]);
  const [userId, setUserId] = useState('');
  const [mode, setMode] = useState<SupportSessionMode>('read_only');
  const [ticket, setTicket] = useState('');
  const [reason, setReason] = useState('');
  const [minutes, setMinutes] = useState(DEFAULT_MINUTES);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setUserId('');
    setMode('read_only');
    setTicket('');
    setReason('');
    setMinutes(DEFAULT_MINUTES);
    setError(null);
    let cancelled = false;
    tenantsApi
      .staff(tenant.id)
      .then((result) => !cancelled && setStaff(result.items.filter((member) => member.status === 'active')))
      .catch((err: unknown) => !cancelled && setError(isApiError(err) ? err.message : t('errors.unexpected', { reference: '' })));
    return () => {
      cancelled = true;
    };
  }, [open, tenant.id, t]);

  // A full session never acts as an Owner: the least-privileged people are listed first and Owners are not offered.
  const candidates = staff
    .filter((member) => mode === 'read_only' || !member.roles.includes('owner'))
    .sort((a, b) => privilege(a) - privilege(b) || a.name.localeCompare(b.name));
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const parsed = Number(minutes);
    if (!userId) return setError(t('support.user_required'));
    if (!ticket.trim()) return setError(t('support.ticket_required'));
    if (reason.trim().length < 10) return setError(t('support.reason_short'));
    if (!Number.isInteger(parsed) || parsed < 1 || parsed > 60) return setError(t('support.minutes_invalid'));
    setBusy(true);
    setError(null);
    try {
      const session = await supportApi.start(tenant.id, { user_id: userId, mode, ticket_reference: ticket.trim(), reason: reason.trim(), minutes: parsed });
      toast.show({ variant: 'success', message: session.status === 'pending' ? t('support.requested') : t('support.started') });
      await onStarted();
      onClose();
    } catch (err) {
      setError(isApiError(err) ? err.message : t('errors.unexpected', { reference: '' }));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={t('support.start_title')}
      size="sm"
      footer={
        <>
          <Button variant="secondary" type="button" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" form="start-session-form" isLoading={busy}>
            {t('support.start')}
          </Button>
        </>
      }
    >
      <form id="start-session-form" onSubmit={submit} className="space-y-ds-4" noValidate>
        <p className="text-md text-text-secondary">{t('support.start_explain')}</p>
        {error && <Alert variant="error">{error}</Alert>}
        <Select
          name="mode"
          label={t('support.mode')}
          value={mode}
          onChange={(e) => {
            setMode(e.target.value as SupportSessionMode);
            setUserId('');
          }}
          options={[
            { value: 'read_only', label: t('support.modes.read_only') },
            ...(canFull ? [{ value: 'full', label: t('support.modes.full') }] : []),
          ]}
        />
        {mode === 'full' && <Alert variant="warning">{t('support.full_note')}</Alert>}
        <Select
          name="user_id"
          label={t('support.acting_as')}
          value={userId}
          onChange={(e) => setUserId(e.target.value)}
          options={[{ value: '', label: t('support.pick_user') }, ...candidates.map((m) => ({ value: m.id, label: `${m.name} (${m.roles.join(', ')})` }))]}
        />
        <Input name="ticket_reference" maxLength={60} label={t('support.ticket')} value={ticket} onChange={(e) => setTicket(e.target.value)} />
        <Input name="minutes" type="number" min={1} max={60} step={1} label={t('support.minutes')} value={minutes} onChange={(e) => setMinutes(e.target.value)} />
        <Textarea name="reason" rows={3} maxLength={MAX} label={t('reason.label')} hint={t('support.reason_hint')} value={reason} onChange={(e) => setReason(e.target.value)} />
      </form>
    </Modal>
  );
}
