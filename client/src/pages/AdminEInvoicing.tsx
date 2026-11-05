import { useCallback, useEffect, useState } from 'react';
import { FileCheck2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import * as einvoicingApi from '../api/einvoicing';
import { isApiError } from '../api/client';
import { usePermissions } from '../hooks/usePermissions';
import { useFieldErrors } from '../hooks/useFieldErrors';
import { saveBlob } from '../utils/download';
import { dateLocale } from '../utils/date';
import CertificateNotice from '../components/einvoicing/CertificateNotice';
import DocumentsTable from '../components/einvoicing/DocumentsTable';
import NeedsAttention from '../components/einvoicing/NeedsAttention';
import OnboardingSteps from '../components/einvoicing/OnboardingSteps';
import TaxDetailsForm from '../components/einvoicing/TaxDetailsForm';
import { Alert, Badge, Button, Card, Input, Modal, PageHeader, Select, Skeleton, Textarea, Toggle, useToast } from '../components/ui';

/**
 * 063 (MVP v1.63 §12 rule 43; spec US1, US4, US6): the clinic's ZATCA e-invoicing - tax details, the setup steps, the certificate, the switch and the
 * documents. The Owner manages; Admin and Accountant read. Nothing on this page can show a key, a secret or a code that was typed.
 */
export default function AdminEInvoicing() {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const { can } = usePermissions();
  const canManage = can('einvoicing', 'manage');
  const [status, setStatus] = useState<einvoicingApi.EInvoiceStatus | null>(null);
  const [documents, setDocuments] = useState<einvoicingApi.EInvoiceDocumentRow[]>([]);
  const [filter, setFilter] = useState<'' | einvoicingApi.EInvoiceDocStatus>('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [checks, setChecks] = useState<einvoicingApi.ComplianceResult | null>(null);
  const [renewOtp, setRenewOtp] = useState('');
  const [revoking, setRevoking] = useState(false);
  const [emergency, setEmergency] = useState(false);
  const [reason, setReason] = useState('');
  const settingsErrors = useFieldErrors();

  const load = useCallback(async () => {
    try {
      const [next, docs] = await Promise.all([einvoicingApi.getStatus(), einvoicingApi.listDocuments({ take: 25, ...(filter ? { status: filter } : {}) })]);
      setStatus(next);
      setDocuments(docs.items);
      setError(null);
    } catch (err) {
      setError(isApiError(err) ? err.message : t('errors.unexpected'));
    }
  }, [filter, t]);

  useEffect(() => {
    void load();
  }, [load]);

  const run = async (key: string, action: () => Promise<unknown>, done?: string) => {
    setBusy(key);
    setError(null);
    try {
      await action();
      if (done) toast.show({ variant: 'success', message: done });
    } catch (err) {
      setError(isApiError(err) ? err.message : t('errors.unexpected'));
    } finally {
      setBusy(null);
      await load();
    }
  };

  const saveSettings = async (values: einvoicingApi.TaxDetails) => {
    settingsErrors.reset();
    setBusy('settings');
    try {
      setStatus(await einvoicingApi.saveSettings(values));
      toast.show({ variant: 'success', message: t('einvoicing.saved') });
    } catch (err) {
      settingsErrors.setFromError(err);
    } finally {
      setBusy(null);
    }
  };

  const download = async (row: einvoicingApi.EInvoiceDocumentRow) => {
    try {
      saveBlob(await einvoicingApi.downloadXml(row.id), `${row.kind === 'credit_note' ? 'credit-note' : 'invoice'}-${row.icv}.xml`);
    } catch (err) {
      setError(isApiError(err) ? err.message : t('errors.unexpected'));
    }
  };

  const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString(dateLocale(i18n.language)) : '—');
  const onboarded = status?.unit?.status === 'onboarded';
  const unitOnEnvironment = !!status?.unit && status.unit.status !== 'revoked';
  const step = (name: einvoicingApi.EInvoiceStep, action: () => Promise<unknown>, done: string) => run(name, async () => {
    await action();
  }, done);

  return (
    <div>
      <PageHeader title={t('nav.einvoicing')} icon={<FileCheck2 />} subtitle={t('einvoicing.subtitle')} />
      {error && (
        <Alert variant="error" className="mb-ds-4" onDismiss={() => setError(null)}>
          {error}
        </Alert>
      )}
      {!status ? (
        <Skeleton />
      ) : (
        <div className="flex flex-col gap-ds-6">
          <CertificateNotice status={status} emergency />
          <NeedsAttention attention={status.attention} />
          {status.settings?.environment === 'sandbox' && <Alert variant="info">{t('einvoicing.sandbox_notice')}</Alert>}
          {status.counts.pending > 0 && (
            <Alert variant="warning">{t('einvoicing.pending_notice', { count: status.counts.pending, since: when(status.oldest_pending_at) })}</Alert>
          )}
          {status.counts.rejected > 0 && <Alert variant="error">{t('einvoicing.rejected_notice', { count: status.counts.rejected })}</Alert>}

          <Card title={t('einvoicing.tax_title')}>
            <p className="mb-ds-4 text-md text-text-secondary">{t('einvoicing.tax_help')}</p>
            <TaxDetailsForm
              settings={status.settings}
              canManage={canManage}
              busy={busy === 'settings'}
              environmentLocked={unitOnEnvironment}
              errors={settingsErrors.fieldErrors}
              onClearField={settingsErrors.clearField}
              onSave={saveSettings}
            />
            {settingsErrors.banner && <Alert variant="error" className="mt-ds-3">{settingsErrors.banner}</Alert>}
          </Card>

          <Card title={t('einvoicing.setup_title')}>
            <OnboardingSteps
              status={status}
              canManage={canManage}
              busy={busy as einvoicingApi.EInvoiceStep | null}
              checks={checks}
              onStart={() => void step('unit', einvoicingApi.startOnboarding, t('einvoicing.unit_created'))}
              onCsid={(otp) => void step('compliance_csid', () => einvoicingApi.complianceCsid(otp), t('einvoicing.csid_done'))}
              onChecks={() => void step('compliance_checks', async () => setChecks(await einvoicingApi.complianceChecks()), t('einvoicing.checks_done'))}
              onProduction={() => void step('production_csid', einvoicingApi.productionCsid, t('einvoicing.production_done'))}
            />
          </Card>

          {onboarded && (
            <Card title={t('einvoicing.control_title')}>
              <div className="flex flex-col gap-ds-4">
                <Toggle
                  checked={status.settings?.enabled ?? false}
                  disabled={!canManage || busy === 'switch'}
                  label={t('einvoicing.switch_label')}
                  onChange={(enabled) => void run('switch', () => einvoicingApi.setSwitch(enabled), t('einvoicing.switch_saved'))}
                />
                <p className="text-sm text-text-secondary">{t('einvoicing.switch_help')}</p>
                <div className="flex flex-wrap items-center gap-ds-3">
                  <Badge variant={status.decision === 'allow' ? 'success' : status.decision === 'off' ? 'neutral' : 'warning'}>{t(`einvoicing.decisions.${status.decision}`)}</Badge>
                  {status.certificate.expires_at && <span className="text-sm text-text-secondary">{t('einvoicing.expires', { when: when(status.certificate.expires_at), days: status.certificate.days_left ?? 0 })}</span>}
                </div>
                {canManage && (
                  <div className="flex flex-wrap items-end gap-ds-3">
                    <div className="w-48">
                      <Input name="renew_otp" dir="ltr" inputMode="numeric" maxLength={6} label={t('einvoicing.otp_label')} value={renewOtp} onChange={(e) => setRenewOtp(e.target.value.replace(/\D/g, ''))} />
                    </div>
                    <Button
                      variant="secondary"
                      isLoading={busy === 'renew'}
                      disabled={!/^\d{6}$/.test(renewOtp)}
                      onClick={() => {
                        const otp = renewOtp;
                        setRenewOtp('');
                        void run('renew', () => einvoicingApi.renewCertificate(otp), t('einvoicing.renewed'));
                      }}
                    >
                      {t('einvoicing.renew')}
                    </Button>
                    <Button variant="danger" onClick={() => setRevoking(true)}>
                      {t('einvoicing.revoke')}
                    </Button>
                    <Button variant="secondary" onClick={() => setEmergency(true)}>
                      {status.settings?.emergency_phase1 ? t('einvoicing.emergency_end') : t('einvoicing.emergency_start')}
                    </Button>
                  </div>
                )}
              </div>
            </Card>
          )}

          <Card title={t('einvoicing.documents_title')}>
            <div className="mb-ds-4 w-56">
              <Select
                name="status_filter"
                label={t('einvoicing.col.status')}
                value={filter}
                options={[{ value: '', label: t('einvoicing.all') }, ...(['pending', 'reported', 'cleared', 'rejected'] as const).map((s) => ({ value: s, label: t(`einvoicing.statuses.${s}`) }))]}
                onChange={(e) => setFilter(e.target.value as '' | einvoicingApi.EInvoiceDocStatus)}
              />
            </div>
            <DocumentsTable
              items={documents}
              canManage={canManage}
              busyId={busy?.startsWith('retry:') ? busy.slice(6) : null}
              onRetry={(id) => void run(`retry:${id}`, () => einvoicingApi.retryDocument(id), t('einvoicing.retry_queued'))}
              onDownload={(row) => void download(row)}
            />
          </Card>
        </div>
      )}

      <Modal
        open={revoking}
        onClose={() => setRevoking(false)}
        title={t('einvoicing.revoke_title')}
        footer={
          <>
            <Button variant="secondary" onClick={() => setRevoking(false)}>
              {t('common.cancel')}
            </Button>
            <Button
              variant="danger"
              disabled={reason.trim().length < 3}
              onClick={() => {
                setRevoking(false);
                void run('revoke', () => einvoicingApi.revokeCertificate(reason.trim()), t('einvoicing.revoked'));
                setReason('');
              }}
            >
              {t('einvoicing.revoke')}
            </Button>
          </>
        }
      >
        <p className="mb-ds-3 text-md text-text-secondary">{t('einvoicing.revoke_help')}</p>
        <Textarea name="reason" label={t('einvoicing.reason')} value={reason} onChange={(e) => setReason(e.target.value)} />
      </Modal>

      <Modal
        open={emergency}
        onClose={() => setEmergency(false)}
        title={t('einvoicing.emergency_title')}
        footer={
          <>
            <Button variant="secondary" onClick={() => setEmergency(false)}>
              {t('common.cancel')}
            </Button>
            <Button
              disabled={reason.trim().length < 3}
              onClick={() => {
                setEmergency(false);
                void run('emergency', () => einvoicingApi.setEmergency(!status?.settings?.emergency_phase1, reason.trim()), t('einvoicing.emergency_saved'));
                setReason('');
              }}
            >
              {t('common.confirm')}
            </Button>
          </>
        }
      >
        <p className="mb-ds-3 text-md text-text-secondary">{t('einvoicing.emergency_help')}</p>
        <Textarea name="reason" label={t('einvoicing.reason')} value={reason} onChange={(e) => setReason(e.target.value)} />
      </Modal>
    </div>
  );
}
