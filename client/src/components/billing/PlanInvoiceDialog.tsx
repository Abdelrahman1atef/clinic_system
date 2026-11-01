import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import * as invoicesApi from '../../api/invoices';
import type { PlanDetail } from '../../api/treatment-plans';
import { useFieldErrors } from '../../hooks/useFieldErrors';
import { Alert, Button, Checkbox, Modal, SegmentedControl, Select } from '../ui';

export interface PlanInvoiceDialogProps {
  open: boolean;
  plan: PlanDetail;
  /** The plan's items already on a live invoice (`GET /treatment-plans/:id/invoices`): shown, but not choosable. */
  invoicedIds?: readonly string[];
  onClose: () => void;
  /** The draft that was created (the plan page opens it). */
  onCreated: (invoice: invoicesApi.PlanInvoiceResult) => void;
}

type Scope = invoicesApi.PlanInvoiceInput['scope'];

/**
 * 022 US6 (contracts/ui.md *PlanInvoiceDialog*; MVP v1.17 §12 rule 13): invoice the whole plan, one phase, or chosen items at
 * the accepted prices. *Create* is the second click for a phase. Items already invoiced are disabled here and skipped by the
 * server (which lists what it left out — the plan page says so after creating).
 */
export function PlanInvoiceDialog({ open, plan, invoicedIds = [], onClose, onCreated }: PlanInvoiceDialogProps) {
  const { t } = useTranslation();
  const [scope, setScope] = useState<Scope>('plan');
  const [phaseId, setPhaseId] = useState('');
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [saving, setSaving] = useState(false);
  const { fieldErrors, banner, setFromError, reset } = useFieldErrors();

  const items = useMemo(() => plan.phases.flatMap((p) => p.procedures).filter((i) => i.status !== 'cancelled'), [plan]);
  // 057 (MVP v1.57 §12): a fixed-price plan is billed by its agreement - the whole amount, or one phase - never item by item.
  const fixed = plan.pricing_mode === 'fixed_plan';
  const byPhase = fixed && plan.agreement?.billing_schedule === 'by_phase';

  useEffect(() => {
    if (!open) return;
    reset();
    setScope(byPhase ? 'phase' : 'plan');
    setPhaseId(plan.phases[0]?.id ?? '');
    setPicked(new Set());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, plan.id]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (saving) return;
    setSaving(true);
    reset();
    try {
      onCreated(
        await invoicesApi.forPlan(plan.id, scope === 'phase' ? { scope, phase_id: phaseId } : scope === 'items' ? { scope, planned_procedure_ids: [...picked] } : { scope })
      );
    } catch (err) {
      setFromError(err);
    } finally {
      setSaving(false);
    }
  };

  const toggle = (id: string) =>
    setPicked((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const disabled = (scope === 'items' && picked.size === 0) || (scope === 'phase' && !phaseId);

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={t('planInvoice.title')}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>{t('common.cancel')}</Button>
          <Button type="submit" form="plan-invoice-form" isLoading={saving} disabled={disabled}>{t('planInvoice.create')}</Button>
        </>
      }
    >
      <form id="plan-invoice-form" onSubmit={submit} noValidate className="flex flex-col gap-ds-4">
        {banner && <Alert variant="error">{banner}</Alert>}
        {!fixed && <p className="text-sm text-text-secondary">{t('planInvoice.hint')}</p>}
        {fixed && <Alert variant="info">{t(byPhase ? 'planAgreement.invoice_by_phase' : 'planAgreement.invoice_full')}</Alert>}
        {!fixed && <SegmentedControl
          name="plan-invoice-scope"
          label={t('planInvoice.scope.label')}
          value={scope}
          onChange={(v) => v && setScope(v)}
          options={[
            { value: 'plan', label: t('planInvoice.scope.plan') },
            { value: 'phase', label: t('planInvoice.scope.phase') },
            { value: 'items', label: t('planInvoice.scope.items') },
          ]}
        />}
        {scope === 'phase' && (
          <Select
            name="phase_id"
            label={t('planInvoice.phase')}
            value={phaseId}
            error={fieldErrors.phase_id}
            onChange={(e) => setPhaseId(e.target.value)}
            options={plan.phases.map((p) => ({ value: p.id, label: `${p.phase_number}. ${p.name}` }))}
          />
        )}
        {scope === 'items' && (
          <fieldset className="flex flex-col gap-ds-2">
            <legend className="mb-ds-1 text-sm font-semibold text-text">{t('planInvoice.items')}</legend>
            {items.map((i) => {
              const invoiced = invoicedIds.includes(i.id);
              return (
                <Checkbox
                  key={i.id}
                  label={invoiced ? `${i.name} · ${i.final_price} (${t('planInvoice.already_invoiced')})` : `${i.name} · ${i.final_price}`}
                  checked={!invoiced && picked.has(i.id)}
                  disabled={invoiced}
                  onChange={() => toggle(i.id)}
                />
              );
            })}
            {fieldErrors.planned_procedure_ids && <p className="text-sm text-danger">{fieldErrors.planned_procedure_ids}</p>}
          </fieldset>
        )}
      </form>
    </Modal>
  );
}

export default PlanInvoiceDialog;
