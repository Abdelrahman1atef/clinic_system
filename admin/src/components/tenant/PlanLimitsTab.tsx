import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Repeat } from 'lucide-react';
import {
  Alert, Badge, Button, DetailCard, DetailRow, Input, Modal, ProgressBar, Select, Table, TableActions, TableBody, TableCard, TableCell, TableEmpty, TableHead, TableHeaderCell, TableRow,
  Textarea, Toggle, useToast,
} from '@clinic/ui';
import * as plansApi from '../../api/plans';
import { LIMIT_KEYS, type LimitKey, type Plan } from '../../api/plans';
import * as tenantsApi from '../../api/tenants';
import type { TenantDetail, TenantLimits } from '../../api/tenants';
import { isApiError } from '../../api/client';
import { useAuth } from '../../context/AuthContext';
import ReasonDialog from '../ReasonDialog';
import { formatLimit, limitState } from './limits';
import { dateLocale } from '@clinic/ui/date-locale';

const MAX = 500;
const DAY_MS = 86_400_000;
const dateInput = (date: Date) => date.toISOString().slice(0, 10);

/**
 * 028 US3 (contracts/ui.md *Clinic → Plan & limits*): the clinic's plan with its history, and — for roles holding
 * `tenants:plan` — *Change plan*: a plan (retired ones are not offered) and a reason, two clicks plus the authenticator code
 * the API asks for. Under it (US4, T054) each limit shows the plan's figure, what applies now and a usage bar that turns amber
 * at 80 % and red at 100 %; roles holding `tenants:limits` set an override (a value or unlimited, an end date and a reason)
 * or remove it.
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
  const [limits, setLimits] = useState<TenantLimits | null>(null);
  const [limitsError, setLimitsError] = useState<string | null>(null);
  const [overriding, setOverriding] = useState<LimitKey | null>(null);
  const [removing, setRemoving] = useState<LimitKey | null>(null);

  const number = new Intl.NumberFormat(i18n.language);
  const name = (p: { name: string; name_ar: string }) => (i18n.language === 'ar' ? p.name_ar : p.name);

  const loadLimits = useCallback(async () => {
    try {
      setLimits(await tenantsApi.limits(tenant.id));
      setLimitsError(null);
    } catch (err) {
      setLimitsError(isApiError(err) ? err.message : t('errors.unexpected', { reference: '' }));
    }
  }, [tenant.id, t]);

  useEffect(() => {
    void loadLimits();
  }, [loadLimits, tenant.plan?.id]);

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
  const unlimited = t('plans.unlimited');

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
      </DetailCard>

      <TableCard title={t('planLimits.limits_title')} className="mt-ds-5">
        {limitsError && <Alert variant="error" className="m-ds-4">{limitsError}</Alert>}
        <Table>
          <TableHead>
            <TableRow>
              <TableHeaderCell>{t('planLimits.limit')}</TableHeaderCell>
              <TableHeaderCell>{t('planLimits.plan_value')}</TableHeaderCell>
              <TableHeaderCell>{t('planLimits.applies')}</TableHeaderCell>
              <TableHeaderCell>{t('planLimits.usage')}</TableHeaderCell>
              {can('tenants:limits') && <TableHeaderCell>{t('plans.actions')}</TableHeaderCell>}
            </TableRow>
          </TableHead>
          <TableBody>
            {LIMIT_KEYS.map((key) => {
              const planValue = limits ? limits.plan[key] : tenant.plan?.limits?.[key] ?? null;
              const effective = limits ? limits.effective[key] : planValue;
              const used = limits?.usage[key];
              const override = limits?.overrides.find((o) => o.limit_key === key);
              const state = used === undefined ? 'ok' : limitState(used, effective);
              return (
                <TableRow key={key} data-testid={`limit-${key}`}>
                  <TableCell>{t(`limits.${key}`)}</TableCell>
                  <TableCell>{formatLimit(key, planValue, number, unlimited)}</TableCell>
                  <TableCell>
                    {formatLimit(key, effective, number, unlimited)}
                    {override && (
                      <div className="mt-ds-1">
                        <Badge variant="info">{t('planLimits.override_until', { date: new Date(override.ends_at).toLocaleDateString(dateLocale(i18n.language)) })}</Badge>
                        <p className="mt-ds-1 text-sm text-text-secondary">{override.reason}</p>
                      </div>
                    )}
                  </TableCell>
                  <TableCell className="min-w-48">
                    {used === undefined ? (
                      <span className="text-text-faint">—</span>
                    ) : effective === null ? (
                      <span className="text-sm text-text-secondary">{t('planLimits.used_unlimited', { used: formatLimit(key, used, number, '') })}</span>
                    ) : (
                      <ProgressBar
                        value={used}
                        max={Math.max(effective, 1)}
                        tone={state === 'reached' ? 'danger' : state === 'near' ? 'warning' : 'primary'}
                        label={t('planLimits.used_of', { used: formatLimit(key, used, number, ''), allowed: formatLimit(key, effective, number, '') })}
                      />
                    )}
                    {state !== 'ok' && (
                      <Badge variant={state === 'reached' ? 'danger' : 'warning'} className="mt-ds-1">
                        {t(`planLimits.state_${state}`)}
                      </Badge>
                    )}
                  </TableCell>
                  {can('tenants:limits') && (
                    <TableCell>
                      <TableActions>
                        <Button size="sm" variant="secondary" onClick={() => setOverriding(key)}>
                          {t('planLimits.override')}
                        </Button>
                        {override && (
                          <Button size="sm" variant="secondary" onClick={() => setRemoving(key)}>
                            {t('planLimits.remove_override')}
                          </Button>
                        )}
                      </TableActions>
                    </TableCell>
                  )}
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </TableCard>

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
                <TableCell className="whitespace-nowrap text-text-secondary">{new Date(h.created_at).toLocaleString(dateLocale(i18n.language))}</TableCell>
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

      <OverrideDialog
        tenantId={tenant.id}
        limit={overriding}
        current={overriding ? limits?.effective[overriding] ?? null : null}
        onClose={() => setOverriding(null)}
        onSaved={() => {
          setOverriding(null);
          void loadLimits();
        }}
      />

      <ReasonDialog
        open={removing !== null}
        title={t('planLimits.remove_title', { limit: removing ? t(`limits.${removing}`) : '' })}
        explain={t('planLimits.remove_explain')}
        confirmLabel={t('planLimits.remove_override')}
        danger
        onClose={() => setRemoving(null)}
        onConfirm={async (why) => {
          if (!removing) return;
          await tenantsApi.removeLimitOverride(tenant.id, removing, why);
          toast.show({ variant: 'success', message: t('planLimits.override_removed') });
          void loadLimits();
        }}
      />
    </>
  );
}

/**
 * *Override limit* (P36): a value (or unlimited), an end date (tomorrow to two years ahead — the API checks it too) and a
 * reason of at least three characters. The authenticator code, when the API asks for one, opens over this dialog.
 */
function OverrideDialog({ tenantId, limit, current, onClose, onSaved }: { tenantId: string; limit: LimitKey | null; current: number | null; onClose: () => void; onSaved: () => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const [unlimited, setUnlimited] = useState(false);
  const [value, setValue] = useState('');
  const [endsAt, setEndsAt] = useState(dateInput(new Date(Date.now() + 30 * DAY_MS)));
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!limit) return;
    setUnlimited(false);
    setValue(current === null ? '' : String(current));
    setEndsAt(dateInput(new Date(Date.now() + 30 * DAY_MS)));
    setReason('');
    setError(null);
  }, [limit, current]);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!limit) return;
    const parsed = Number(value);
    if (!unlimited && (value.trim() === '' || !Number.isInteger(parsed) || parsed < 0)) return setError(t('planLimits.value_invalid'));
    if (reason.trim().length < 3) return setError(t('planLimits.reason_short'));
    if (!endsAt) return setError(t('planLimits.end_required'));
    setBusy(true);
    setError(null);
    try {
      await tenantsApi.setLimitOverride(tenantId, limit, { value: unlimited ? null : parsed, reason: reason.trim(), ends_at: new Date(`${endsAt}T23:59:59`).toISOString() });
      toast.show({ variant: 'success', message: t('planLimits.override_saved') });
      onSaved();
    } catch (err) {
      setError(isApiError(err) ? err.message : t('errors.unexpected', { reference: '' }));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={limit !== null}
      onClose={onClose}
      title={t('planLimits.override_title', { limit: limit ? t(`limits.${limit}`) : '' })}
      size="sm"
      footer={
        <>
          <Button variant="secondary" type="button" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" form="limit-override-form" isLoading={busy}>
            {t('planLimits.override')}
          </Button>
        </>
      }
    >
      <form id="limit-override-form" onSubmit={submit} className="space-y-ds-4" noValidate>
        <p className="text-md text-text-secondary">{t('planLimits.override_explain')}</p>
        {error && <Alert variant="error">{error}</Alert>}
        <Toggle name="unlimited" label={t('planLimits.unlimited_toggle')} checked={unlimited} onChange={setUnlimited} />
        <Input name="value" type="number" min={0} step={1} label={t('planLimits.value')} value={value} disabled={unlimited} onChange={(e) => setValue(e.target.value)} />
        <Input
          name="ends_at"
          type="date"
          label={t('planLimits.ends_at')}
          min={dateInput(new Date(Date.now() + DAY_MS))}
          max={dateInput(new Date(Date.now() + 730 * DAY_MS))}
          value={endsAt}
          onChange={(e) => setEndsAt(e.target.value)}
        />
        <Textarea name="reason" rows={3} maxLength={MAX} label={t('reason.label')} hint={t('reason.hint', { max: MAX })} value={reason} onChange={(e) => setReason(e.target.value)} />
      </form>
    </Modal>
  );
}
