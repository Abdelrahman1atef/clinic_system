import { useEffect, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Repeat } from 'lucide-react';
import { Alert, Badge, Button, DetailCard, DetailRow, Modal, Select, Table, TableBody, TableCard, TableCell, TableEmpty, TableHead, TableHeaderCell, TableRow, Textarea, useToast } from '@clinic/ui';
import * as plansApi from '../../api/plans';
import { LIMIT_KEYS, type Plan } from '../../api/plans';
import * as tenantsApi from '../../api/tenants';
import type { TenantDetail } from '../../api/tenants';
import { isApiError } from '../../api/client';
import { useAuth } from '../../context/AuthContext';

const MAX = 500;

/**
 * 028 US3 (contracts/ui.md *Clinic → Plan & limits*): the clinic's plan with its limits and the plan history, and — for
 * roles holding `tenants:plan` — *Change plan*: a plan (retired ones are not offered) and a reason, two clicks plus the
 * authenticator code the API asks for. Usage bars and overrides join this tab with the limits story.
 */
export default function PlanLimitsTab({ tenant, onChanged }: { tenant: TenantDetail; onChanged: () => void }) {
  const { t, i18n } = useTranslation();
  const { can } = useAuth();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [plans, setPlans] = useState<Plan[]>([]);
  const [planId, setPlanId] = useState('');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const number = new Intl.NumberFormat(i18n.language);
  const name = (p: { name: string; name_ar: string }) => (i18n.language === 'ar' ? p.name_ar : p.name);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    plansApi
      .list('active')
      .then((list) => !cancelled && setPlans(list))
      .catch((err: unknown) => !cancelled && setError(isApiError(err) ? err.message : t('errors.unexpected', { reference: '' })));
    return () => {
      cancelled = true;
    };
  }, [open, t]);

  const close = () => {
    setOpen(false);
    setPlanId('');
    setReason('');
    setError(null);
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!planId) return setError(t('planLimits.pick_plan'));
    if (!reason.trim()) return setError(t('reason.required'));
    setBusy(true);
    setError(null);
    try {
      await tenantsApi.assignPlan(tenant.id, planId, reason.trim());
      toast.show({ variant: 'success', message: t('planLimits.changed') });
      close();
      onChanged();
    } catch (err) {
      setError(isApiError(err) ? err.message : t('errors.unexpected', { reference: '' }));
    } finally {
      setBusy(false);
    }
  };

  const options = plans.filter((p) => p.id !== tenant.plan?.id).map((p) => ({ value: p.id, label: `${name(p)} (${p.code})` }));

  return (
    <>
      <DetailCard
        title={t('planLimits.plan')}
        actions={
          can('tenants:plan') && (
            <Button size="sm" variant="secondary" onClick={() => setOpen(true)}>
              <Repeat className="h-4 w-4" aria-hidden="true" />
              {t('planLimits.change')}
            </Button>
          )
        }
      >
        <DetailRow label={t('planLimits.plan')} value={tenant.plan ? name(tenant.plan) : t('tenants.never')} />
        {LIMIT_KEYS.map((key) => {
          const value = tenant.plan?.limits?.[key];
          return <DetailRow key={key} label={t(`limits.${key}`)} value={value === null || value === undefined ? t('plans.unlimited') : number.format(value)} />;
        })}
      </DetailCard>

      <TableCard title={t('planLimits.history')} className="mt-ds-5">
        <Table>
          <TableHead>
            <TableRow>
              <TableHeaderCell>{t('tenant.when')}</TableHeaderCell>
              <TableHeaderCell>{t('tenant.change')}</TableHeaderCell>
              <TableHeaderCell>{t('tenant.reason')}</TableHeaderCell>
              <TableHeaderCell>{t('tenant.by')}</TableHeaderCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {tenant.plan_history.length === 0 && <TableEmpty colSpan={4} message={t('planLimits.no_history')} />}
            {tenant.plan_history.map((h) => (
              <TableRow key={h.id}>
                <TableCell className="whitespace-nowrap text-text-secondary">{new Date(h.created_at).toLocaleString(i18n.language)}</TableCell>
                <TableCell>
                  {h.from_plan ? <Badge variant="secondary">{name(h.from_plan)}</Badge> : <span className="text-text-faint">—</span>} → <Badge variant="primary">{name(h.to_plan)}</Badge>
                </TableCell>
                <TableCell>{h.reason}</TableCell>
                <TableCell>{h.admin_name ?? t('tenant.system')}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </TableCard>

      <Modal
        open={open}
        onClose={close}
        title={t('planLimits.change_title', { name: i18n.language === 'ar' && tenant.name_ar ? tenant.name_ar : tenant.name })}
        size="sm"
        footer={
          <>
            <Button variant="secondary" type="button" onClick={close}>
              {t('common.cancel')}
            </Button>
            <Button type="submit" form="plan-change-form" isLoading={busy}>
              {t('planLimits.change')}
            </Button>
          </>
        }
      >
        <form id="plan-change-form" onSubmit={submit} className="space-y-ds-4" noValidate>
          <p className="text-md text-text-secondary">{t('planLimits.change_explain')}</p>
          {error && <Alert variant="error">{error}</Alert>}
          <Select name="plan_id" label={t('planLimits.new_plan')} placeholder={t('planLimits.pick_plan')} options={options} value={planId} onChange={(e) => setPlanId(e.target.value)} />
          <Textarea name="reason" rows={3} maxLength={MAX} label={t('reason.label')} hint={t('reason.hint', { max: MAX })} value={reason} onChange={(e) => setReason(e.target.value)} />
        </form>
      </Modal>
    </>
  );
}
