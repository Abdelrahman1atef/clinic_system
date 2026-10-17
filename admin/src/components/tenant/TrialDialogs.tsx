import { useEffect, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Alert, Button, Input, Modal, Select, Textarea, useToast } from '@clinic/ui';
import * as plansApi from '../../api/plans';
import type { Plan } from '../../api/plans';
import * as tenantsApi from '../../api/tenants';
import type { TenantDetail } from '../../api/tenants';
import { isApiError } from '../../api/client';

const MAX = 500;
const DEFAULT_DAYS = '14';

interface DialogProps {
  tenant: TenantDetail;
  open: boolean;
  onClose: () => void;
  onDone: (updated: TenantDetail) => void;
}

/**
 * 028 US6 (contracts/ui.md *Clinic page header*): *Extend trial* - a number of days (1-90) and a reason; two clicks. The
 * API also accepts a date; the console offers days because that is what an operator is asked for.
 */
export function ExtendTrialDialog({ tenant, open, onClose, onDone }: DialogProps) {
  const { t } = useTranslation();
  const toast = useToast();
  const [days, setDays] = useState(DEFAULT_DAYS);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setDays(DEFAULT_DAYS);
    setReason('');
    setError(null);
  }, [open]);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const parsed = Number(days);
    if (!Number.isInteger(parsed) || parsed < 1 || parsed > 90) return setError(t('trial.days_invalid'));
    if (!reason.trim()) return setError(t('reason.required'));
    setBusy(true);
    setError(null);
    try {
      const updated = await tenantsApi.extendTrial(tenant.id, { days: parsed }, reason.trim());
      toast.show({ variant: 'success', message: t('trial.extended') });
      onDone(updated);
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
      title={t('trial.extend_title')}
      size="sm"
      footer={
        <>
          <Button variant="secondary" type="button" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" form="extend-trial-form" isLoading={busy}>
            {t('trial.extend')}
          </Button>
        </>
      }
    >
      <form id="extend-trial-form" onSubmit={submit} className="space-y-ds-4" noValidate>
        <p className="text-md text-text-secondary">{t('trial.extend_explain')}</p>
        {error && <Alert variant="error">{error}</Alert>}
        <Input name="days" type="number" min={1} max={90} step={1} label={t('trial.days')} value={days} onChange={(e) => setDays(e.target.value)} />
        <Textarea name="reason" rows={3} maxLength={MAX} label={t('reason.label')} hint={t('reason.hint', { max: MAX })} value={reason} onChange={(e) => setReason(e.target.value)} />
      </form>
    </Modal>
  );
}

/**
 * 028 US6: *Activate* - the plan the clinic now pays for and a reason; the API asks for the authenticator code over the
 * dialog. Retired plans are not offered.
 */
export function ActivateDialog({ tenant, open, onClose, onDone }: DialogProps) {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const [plans, setPlans] = useState<Plan[]>([]);
  const [planId, setPlanId] = useState('');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setReason('');
    setError(null);
    let cancelled = false;
    plansApi
      .list('active')
      .then((list) => {
        if (cancelled) return;
        setPlans(list);
        setPlanId(tenant.plan && list.some((p) => p.id === tenant.plan?.id) ? tenant.plan.id : (list[0]?.id ?? ''));
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(isApiError(err) ? err.message : t('errors.unexpected', { reference: '' }));
      });
    return () => {
      cancelled = true;
    };
  }, [open, tenant.plan, t]);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!planId) return setError(t('trial.plan_required'));
    if (!reason.trim()) return setError(t('reason.required'));
    setBusy(true);
    setError(null);
    try {
      const updated = await tenantsApi.activate(tenant.id, planId, reason.trim());
      toast.show({ variant: 'success', message: t('trial.activated') });
      onDone(updated);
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
      title={t('trial.activate_title')}
      size="sm"
      footer={
        <>
          <Button variant="secondary" type="button" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" form="activate-form" isLoading={busy}>
            {t('trial.activate')}
          </Button>
        </>
      }
    >
      <form id="activate-form" onSubmit={submit} className="space-y-ds-4" noValidate>
        <p className="text-md text-text-secondary">{t('trial.activate_explain')}</p>
        {error && <Alert variant="error">{error}</Alert>}
        <Select
          name="plan"
          label={t('trial.plan')}
          value={planId}
          options={plans.map((p) => ({ value: p.id, label: i18n.language === 'ar' ? p.name_ar : p.name }))}
          onChange={(e) => setPlanId(e.target.value)}
        />
        <Textarea name="reason" rows={3} maxLength={MAX} label={t('reason.label')} hint={t('reason.hint', { max: MAX })} value={reason} onChange={(e) => setReason(e.target.value)} />
      </form>
    </Modal>
  );
}
