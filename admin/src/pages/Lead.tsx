import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { ArrowLeft, Building2, GitMerge, MessageCircle, Trash2 } from 'lucide-react';
import { Alert, Badge, Button, Card, DetailCard, DetailRow, PageHeader, Skeleton, Textarea, useToast } from '@clinic/ui';
import * as leadsApi from '../api/leads';
import { nextStatuses, type ConsentKind, type LeadDetail, type LeadStatus } from '../api/leads';
import { isApiError } from '../api/client';
import { useAuth } from '../context/AuthContext';
import ReasonDialog from '../components/ReasonDialog';
import LeadStatusBadge from '../components/leads/LeadStatusBadge';
import LeadActivity from '../components/leads/LeadActivity';
import LeadRequestsCard from '../components/leads/LeadRequestsCard';
import LeadDemosCard from '../components/leads/LeadDemosCard';
import MergeLeadDialog from '../components/leads/MergeLeadDialog';
import { dateLocale } from '@clinic/ui/date-locale';

const CONSENTS: ConsentKind[] = ['contact', 'marketing', 'progress'];

/**
 * 028 US12 (contracts/ui.md *Lead*, MVP v1.23 §26 G5–G10, G13): one lead - the status stepper (lost asks for a reason), assign to
 * yourself, the contact with a WhatsApp click-to-chat link, the lawful basis and the three consents (each can be withdrawn),
 * notes, requests, demos and the timeline; *Create clinic* opens the create-clinic form pre-filled, *Merge* folds another lead
 * in, *Erase* (owners, with a fresh code) removes the personal data. An erased or merged lead is read-only.
 */
export default function Lead() {
  const { id = '' } = useParams();
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const navigate = useNavigate();
  const { admin, can } = useAuth();
  const [lead, setLead] = useState<LeadDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notes, setNotes] = useState('');
  const [lostOpen, setLostOpen] = useState(false);
  const [eraseOpen, setEraseOpen] = useState(false);
  const [mergeOpen, setMergeOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const loaded = await leadsApi.get(id);
      setLead(loaded);
      setNotes(loaded.notes ?? '');
      setError(null);
    } catch (err) {
      setError(isApiError(err) ? err.message : t('errors.unexpected', { reference: '' }));
    }
  }, [id, t]);

  useEffect(() => {
    void load();
  }, [load]);

  const act = async (action: () => Promise<unknown>, done?: string) => {
    setBusy(true);
    setError(null);
    try {
      await action();
      if (done) toast.show({ variant: 'success', message: t(done) });
      await load();
    } catch (err) {
      setError(isApiError(err) ? err.message : t('errors.unexpected', { reference: '' }));
    } finally {
      setBusy(false);
    }
  };

  if (!lead) {
    return error ? (
      <>
        <Link to="/leads" className="mb-ds-3 inline-flex items-center gap-ds-1 text-sm text-primary hover:underline">
          <ArrowLeft className="h-4 w-4 rtl:rotate-180" aria-hidden="true" />
          {t('leads.back')}
        </Link>
        <Alert variant="error">{error}</Alert>
      </>
    ) : (
      <Skeleton variant="block" className="h-64" />
    );
  }

  const erased = lead.erased_at !== null;
  const merged = lead.merged_into_id !== null;
  const editable = !erased && !merged;
  const canWrite = can('leads:write') && editable;
  const open = lead.status !== 'won' && lead.status !== 'lost';
  const display = erased ? t('leads.erased') : lead.name || lead.clinic_name || lead.email || lead.phone || lead.id.slice(0, 8);
  const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString(dateLocale(i18n.language), { dateStyle: 'medium', timeStyle: 'short' }) : '—');
  const specialtyName = lead.specialty ? (i18n.language === 'ar' ? lead.specialty.name_ar : lead.specialty.name) : '—';
  const whatsapp = lead.phone_e164 ? `https://wa.me/${lead.phone_e164.replace(/\D/g, '')}` : null;

  const move = (status: LeadStatus) => {
    if (status === 'lost') return setLostOpen(true);
    return void act(() => leadsApi.update(lead.id, { status }), 'leads.status_done');
  };

  const convert = () => navigate('/tenants/new', { state: { lead } });

  return (
    <>
      <Link to="/leads" className="mb-ds-3 inline-flex items-center gap-ds-1 text-sm text-primary hover:underline">
        <ArrowLeft className="h-4 w-4 rtl:rotate-180" aria-hidden="true" />
        {t('leads.back')}
      </Link>
      <PageHeader
        title={display}
        subtitle={`${t(`leads.sources.${lead.source}`)} · ${lead.clinic_name && !erased ? lead.clinic_name : t(`leads.bases.${lead.lawful_basis}`)}`}
        actions={
          <>
            {canWrite && open && !lead.organization_id && can('tenants:create') && (
              <Button onClick={convert}>
                <Building2 className="h-4 w-4" aria-hidden="true" />
                {t('leads.convert')}
              </Button>
            )}
            {canWrite && (
              <Button variant="secondary" onClick={() => setMergeOpen(true)}>
                <GitMerge className="h-4 w-4" aria-hidden="true" />
                {t('leads.merge.button')}
              </Button>
            )}
            {editable && can('leads:erase') && (
              <Button variant="danger" onClick={() => setEraseOpen(true)}>
                <Trash2 className="h-4 w-4" aria-hidden="true" />
                {t('leads.erase.button')}
              </Button>
            )}
          </>
        }
      />
      {error && <Alert variant="error" className="mb-ds-4">{error}</Alert>}
      {erased && <Alert variant="info" className="mb-ds-4">{t('leads.erased_notice')}</Alert>}
      {merged && !erased && (
        <Alert variant="info" className="mb-ds-4">
          {t('leads.merged_notice')}{' '}
          <Link to={`/leads/${lead.merged_into_id}`} className="font-medium text-primary hover:underline">
            {t('leads.open_survivor')}
          </Link>
        </Alert>
      )}
      {lead.review_flag && editable && <Alert variant="warning" className="mb-ds-4">{t('leads.review_notice')}</Alert>}
      {lead.organization_id && (
        <Alert variant="success" className="mb-ds-4">
          {t('leads.converted_notice')}{' '}
          <Link to={`/tenants/${lead.organization_id}`} className="font-medium text-primary hover:underline">
            {t('leads.open_clinic')}
          </Link>
        </Alert>
      )}

      <div className="grid grid-cols-1 gap-ds-5 lg:grid-cols-2">
        <Card title={t('leads.status')}>
          <div className="flex flex-wrap items-center gap-ds-2">
            <LeadStatusBadge status={lead.status} />
            {lead.lost_reason && <span className="text-sm text-text-secondary">{lead.lost_reason}</span>}
          </div>
          {canWrite && (
            <div className="mt-ds-3 flex flex-wrap gap-ds-2" data-testid="lead-stepper">
              {nextStatuses(lead.status).map((status) => (
                <Button key={status} size="sm" variant={status === 'lost' ? 'danger' : 'secondary'} disabled={busy} onClick={() => move(status)}>
                  {t(`leads.move_to.${status}`)}
                </Button>
              ))}
            </div>
          )}
          <div className="mt-ds-4 flex flex-wrap items-center gap-ds-2 text-md">
            <span className="text-text-secondary">{t('leads.assigned')}:</span>
            <span>{lead.assigned_name ?? t('leads.unassigned')}</span>
            {canWrite && admin && lead.assigned_to !== admin.id && (
              <Button size="sm" variant="secondary" disabled={busy} onClick={() => void act(() => leadsApi.update(lead.id, { assigned_to: admin.id }), 'leads.assigned_done')}>
                {t('leads.assign_me')}
              </Button>
            )}
            {canWrite && lead.assigned_to && (
              <Button size="sm" variant="secondary" disabled={busy} onClick={() => void act(() => leadsApi.update(lead.id, { assigned_to: null }), 'leads.assigned_done')}>
                {t('leads.unassign')}
              </Button>
            )}
          </div>
        </Card>

        <DetailCard title={t('leads.contact_card')}>
          <DetailRow label={t('leads.create.name')} value={lead.name ?? '—'} />
          <DetailRow label={t('leads.create.clinic_name')} value={lead.clinic_name ?? '—'} />
          <DetailRow label={t('leads.create.role')} value={lead.role ?? '—'} />
          <DetailRow label={t('leads.create.city')} value={lead.city ?? '—'} />
          <DetailRow label={t('tenants.country')} value={lead.country ?? '—'} />
          <DetailRow label={t('leads.create.language')} value={lead.language ? lead.language.toUpperCase() : '—'} />
          <DetailRow label={t('leads.create.email')} value={<span dir="ltr">{lead.email ?? '—'}</span>} />
          <DetailRow
            label={t('leads.create.phone')}
            value={
              <span className="flex flex-wrap items-center gap-ds-2">
                <span dir="ltr">{lead.phone ?? '—'}</span>
                {whatsapp && (
                  <a href={whatsapp} target="_blank" rel="noreferrer" className="inline-flex items-center gap-ds-1 text-sm text-primary hover:underline">
                    <MessageCircle className="h-4 w-4" aria-hidden="true" />
                    {t('leads.whatsapp')}
                  </a>
                )}
              </span>
            }
          />
          <DetailRow label={t('leads.create.specialty')} value={lead.specialty ? specialtyName : lead.requested_specialty_text || '—'} />
          <DetailRow label={t('leads.create.plan_interest')} value={lead.plan_interest ?? '—'} />
          <DetailRow label={t('leads.create.branches')} value={lead.branches ?? '—'} />
          <DetailRow label={t('leads.create.staff_size')} value={lead.staff_size ?? '—'} />
        </DetailCard>

        <Card title={t('leads.basis_card')}>
          <dl className="space-y-ds-2 text-md">
            <div>
              <dt className="text-sm text-text-secondary">{t('leads.create.lawful_basis')}</dt>
              <dd>{t(`leads.bases.${lead.lawful_basis}`)}</dd>
            </div>
            <div>
              <dt className="text-sm text-text-secondary">{t('leads.create.origin')}</dt>
              <dd>{lead.contact_origin ?? '—'}</dd>
            </div>
            <div>
              <dt className="text-sm text-text-secondary">{t('leads.entered_by')}</dt>
              <dd>{lead.entered_by_name ?? '—'}</dd>
            </div>
          </dl>
          <ul className="mt-ds-3 space-y-ds-2" data-testid="lead-consents">
            {CONSENTS.map((kind) => {
              const consent = lead.consents[kind];
              return (
                <li key={kind} className="flex flex-wrap items-center gap-ds-2">
                  <span>{t(`leads.consents.${kind}`)}</span>
                  {!consent.at && <Badge variant="neutral">{t('leads.consent_none')}</Badge>}
                  {consent.at && !consent.withdrawn_at && <Badge variant="success">{t('leads.consent_given', { date: when(consent.at) })}</Badge>}
                  {consent.withdrawn_at && <Badge variant="danger">{t('leads.consent_withdrawn', { date: when(consent.withdrawn_at) })}</Badge>}
                  {canWrite && consent.at && !consent.withdrawn_at && (
                    <Button size="sm" variant="secondary" disabled={busy} onClick={() => void act(() => leadsApi.update(lead.id, { withdraw_consent: [kind] }), 'leads.consent_done')}>
                      {t('leads.withdraw')}
                    </Button>
                  )}
                </li>
              );
            })}
          </ul>
          {lead.consents.text_version && <p className="mt-ds-2 text-sm text-text-secondary">{t('leads.text_version', { version: lead.consents.text_version })}</p>}
        </Card>

        <Card title={t('leads.notes')}>
          <Textarea name="notes" rows={4} maxLength={4000} label={t('leads.notes')} value={notes} disabled={!canWrite} onChange={(e) => setNotes(e.target.value)} />
          {canWrite && (
            <Button className="mt-ds-3" size="sm" disabled={busy || notes === (lead.notes ?? '')} onClick={() => void act(() => leadsApi.update(lead.id, { notes: notes.trim() || null }), 'leads.notes_done')}>
              {t('common.save')}
            </Button>
          )}
        </Card>
      </div>

      <div className="mt-ds-5 grid grid-cols-1 gap-ds-5 lg:grid-cols-2">
        <LeadRequestsCard leadId={lead.id} requests={lead.requests} editable={canWrite} onChanged={() => void load()} />
        <LeadDemosCard leadId={lead.id} demos={lead.demos} editable={canWrite} onChanged={() => void load()} />
      </div>
      <div className="mt-ds-5">
        <LeadActivity leadId={lead.id} events={lead.events} editable={canWrite} onChanged={() => void load()} />
      </div>

      <ReasonDialog
        open={lostOpen}
        title={t('leads.lost.title')}
        explain={t('leads.lost.explain')}
        confirmLabel={t('leads.lost.confirm')}
        danger
        onClose={() => setLostOpen(false)}
        onConfirm={async (reason) => {
          await leadsApi.update(lead.id, { status: 'lost', lost_reason: reason });
          toast.show({ variant: 'success', message: t('leads.status_done') });
          await load();
        }}
      />
      <ReasonDialog
        open={eraseOpen}
        title={t('leads.erase.title')}
        explain={t('leads.erase.explain')}
        confirmLabel={t('leads.erase.confirm')}
        danger
        onClose={() => setEraseOpen(false)}
        onConfirm={async (reason) => {
          await leadsApi.erase(lead.id, reason);
          toast.show({ variant: 'success', message: t('leads.erase.done') });
          await load();
        }}
      />
      <MergeLeadDialog
        open={mergeOpen}
        leadId={lead.id}
        onClose={() => setMergeOpen(false)}
        onMerged={() => {
          toast.show({ variant: 'success', message: t('leads.merge.done') });
          void load();
        }}
      />
    </>
  );
}
