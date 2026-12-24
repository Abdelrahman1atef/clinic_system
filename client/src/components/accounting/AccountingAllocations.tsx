import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Alert, Button, Card, Input, PageHeader, Select, Skeleton } from '../ui';
import * as accounting from '../../api/accounting';
import * as plansApi from '../../api/treatment-plans';
import { usePermissions } from '../../hooks/usePermissions';
import { useConfirm } from '../../hooks/useConfirm';
import { useAuth } from '../../context/AuthContext';

export default function AccountingAllocations() {
  const { t } = useTranslation();
  const { can } = usePermissions();
  const { confirm, confirmDialog } = useConfirm();
  const { user } = useAuth();
  const [plans, setPlans] = useState<plansApi.PlanSummary[]>([]);
  const [selected, setSelected] = useState('');
  const [pricingMode, setPricingMode] = useState<plansApi.PricingMode | null>(null);
  const [items, setItems] = useState<accounting.PlanAllocation[]>([]);
  const [method, setMethod] = useState<'relative_standalone' | 'equal'>('relative_standalone');
  const [reason, setReason] = useState('');
  const [progress, setProgress] = useState('100');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const reload = useCallback(async () => {
    try { setItems(await accounting.listPlanAllocations()); setError(''); }
    catch (e) { setError(e instanceof Error ? e.message : t('accounting.allocations.load_error')); }
    finally { setLoading(false); }
  }, [t]);

  useEffect(() => {
    let active = true;
    void Promise.all([plansApi.list({ status: 'accepted', take: 100 }), plansApi.list({ status: 'in_progress', take: 100 })])
      .then(([accepted, progressPlans]) => { if (active) setPlans([...new Map([...accepted.items, ...progressPlans.items].map((plan) => [plan.id, plan])).values()]); })
      .catch((e) => { if (active) setError(e instanceof Error ? e.message : t('accounting.allocations.load_error')); })
      .finally(() => { if (active) setLoading(false); });
    void reload();
    return () => { active = false; };
  }, [reload, t]);

  async function choosePlan(id: string) {
    setSelected(id); setPricingMode(null); setError('');
    if (!id) return;
    try { setPricingMode((await plansApi.get(id)).pricing_mode ?? null); }
    catch (e) { setError(e instanceof Error ? e.message : t('accounting.allocations.load_error')); }
  }

  async function prepare(event: FormEvent) {
    event.preventDefault();
    if (!selected || !reason.trim()) return;
    setSaving(true); setError(''); setNotice('');
    try {
      await accounting.preparePlanAllocation(selected, { reason: reason.trim(), allocation_method: method, progress_percent: Number(progress) });
      setNotice(t('accounting.allocation_prepared')); setReason(''); await reload();
    } catch (e) { setError(e instanceof Error ? e.message : t('accounting.allocations.save_error')); }
    finally { setSaving(false); }
  }

  async function approve(id: string) {
    if (!(await confirm(t('accounting.allocations.confirm_approve')))) return;
    setSaving(true); setError(''); setNotice('');
    try { await accounting.approvePlanAllocation(id); setNotice(t('accounting.allocation_approved')); await reload(); }
    catch (e) { setError(e instanceof Error ? e.message : t('accounting.allocations.save_error')); }
    finally { setSaving(false); }
  }

  return <div className="space-y-4">
    <PageHeader title={t('accounting.allocations.title')} />
    {confirmDialog}
    {error && <Alert variant="error">{error}</Alert>}{notice && <Alert variant="success">{notice}</Alert>}
    {can('accounting', 'prepare') && <Card className="space-y-3 p-4">
      <h2 className="font-semibold">{t('accounting.allocations.prepare')}</h2>
      <form onSubmit={(event) => void prepare(event)} className="grid gap-3 sm:grid-cols-2">
        <Select name="treatment_plan" label={t('accounting.allocations.plan')} value={selected} onChange={(event) => void choosePlan(event.target.value)}
          options={[{ value: '', label: t('accounting.allocations.choose_plan') }, ...plans.map((plan) => ({ value: plan.id, label: `${plan.plan_number} · ${plan.patient.first_name} ${plan.patient.last_name}` }))]} />
        <Select name="allocation_method" label={t('accounting.allocations.method')} value={method} onChange={(event) => setMethod(event.target.value as typeof method)}
          options={[{ value: 'relative_standalone', label: t('accounting.allocations.relative') }, { value: 'equal', label: t('accounting.allocations.equal') }]} />
        <Input name="progress_percent" type="number" min="0.01" max="100" step="0.01" label={t('accounting.allocations.progress')} value={progress} onChange={(event) => setProgress(event.target.value)} required />
        <Input name="reason" label={t('accounting.allocations.reason')} value={reason} onChange={(event) => setReason(event.target.value)} required />
        {selected && pricingMode !== null && pricingMode !== 'fixed_plan' && <p role="status" className="text-sm">{t('accounting.allocations.per_session')}</p>}
        <div><Button type="submit" disabled={saving || !selected || pricingMode !== 'fixed_plan' || !reason.trim()}>{saving ? t('common.saving') : t('accounting.allocations.prepare_action')}</Button></div>
      </form>
    </Card>}
    <Card className="space-y-3 p-4"><h2 className="font-semibold">{t('accounting.allocations.inbox')}</h2>
      {loading ? <Skeleton className="h-24" /> : items.length === 0 ? <p>{t('accounting.allocations.empty')}</p> : <ul className="space-y-3">
        {items.map((item) => <li key={item.id} className="rounded border p-3">
          <div className="flex flex-wrap items-start justify-between gap-2"><div><p className="font-medium">{item.plan.plan_number} · {item.plan.patient.first_name} {item.plan.patient.last_name}</p>
            <p className="text-sm">{item.plan.title} · {t(`accounting.allocations.status_${item.status}`, { defaultValue: item.status })} · {item.progress_percent}%</p>
            <p className="text-sm">{item.reason}</p></div>
            {item.status === 'draft' && can('accounting', 'approve') && item.prepared_by !== user?.id && <Button type="button" disabled={saving} onClick={() => void approve(item.id)}>{t('accounting.allocations.approve')}</Button>}
          </div>
        </li>)}
      </ul>}
    </Card>
  </div>;
}
