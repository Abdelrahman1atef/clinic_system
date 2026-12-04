import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Alert, Badge, Button, Checkbox, Input, Modal, Toggle } from '@clinic/ui';
import * as plansApi from '../../api/plans';
import { LIMIT_KEYS, type LimitKey, type ModuleInfo, type Plan, type PlanLimits } from '../../api/plans';
import { useFieldErrors } from '../../hooks/useFieldErrors';

export interface PlanEditorProps {
  open: boolean;
  /** The plan being edited, or null to create one. */
  plan: Plan | null;
  modules: ModuleInfo[];
  onClose: () => void;
  onSaved: (plan: Plan) => void;
}

interface Form {
  code: string;
  name: string;
  name_ar: string;
  price_monthly: string;
  price_yearly: string;
  /** `null` = unlimited. */
  limits: Record<LimitKey, string | null>;
  module_keys: Set<string>;
  is_public: boolean;
  sort_order: string;
}

const blank = (modules: ModuleInfo[]): Form => ({
  code: '',
  name: '',
  name_ar: '',
  price_monthly: '0',
  price_yearly: '0',
  limits: { users: null, providers: null, branches: null, messages_per_month: null, storage_bytes: null },
  module_keys: new Set(modules.filter((m) => m.kind === 'essential').map((m) => m.key)),
  is_public: false,
  sort_order: '0',
});

const fromPlan = (plan: Plan): Form => ({
  code: plan.code,
  name: plan.name,
  name_ar: plan.name_ar,
  price_monthly: String(plan.price_monthly),
  price_yearly: String(plan.price_yearly),
  limits: Object.fromEntries(LIMIT_KEYS.map((k) => [k, plan.limits[k] === null || plan.limits[k] === undefined ? null : String(plan.limits[k])])) as Form['limits'],
  module_keys: new Set(plan.module_keys),
  is_public: plan.is_public,
  sort_order: String(plan.sort_order),
});

const KIND_ORDER: ModuleInfo['kind'][] = ['essential', 'records', 'tool'];

/**
 * 028 US3 (contracts/ui.md *Plans*): the plan drawer — names in both languages, prices with the *placeholder* badge (the
 * real prices are an owner decision, D4), the five limits each with an *Unlimited* toggle, the module checklist grouped by
 * kind, whether the plan is public and its order. Editing sends the `updated_at` that was read, so a plan someone else
 * changed meanwhile is refused instead of overwritten.
 */
export default function PlanEditor({ open, plan, modules, onClose, onSaved }: PlanEditorProps) {
  const { t, i18n } = useTranslation();
  const [form, setForm] = useState<Form>(() => blank(modules));
  const [busy, setBusy] = useState(false);
  const { fieldErrors, banner, setFromError, clearField, reset } = useFieldErrors();

  useEffect(() => {
    if (open) {
      setForm(plan ? fromPlan(plan) : blank(modules));
      reset();
    }
    // Re-seed only when the dialog opens for a (different) plan.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, plan?.id]);

  const grouped = useMemo(() => KIND_ORDER.map((kind) => ({ kind, items: modules.filter((m) => m.kind === kind) })).filter((g) => g.items.length > 0), [modules]);
  const editing = plan !== null;
  const set = <K extends keyof Form>(key: K, value: Form[K]) => {
    setForm((f) => ({ ...f, [key]: value }));
    clearField(key);
  };
  const toggleModule = (key: string, on: boolean) => {
    const next = new Set(form.module_keys);
    if (on) next.add(key);
    else next.delete(key);
    set('module_keys', next);
  };
  const label = (m: { name: string; name_ar: string }) => (i18n.language === 'ar' ? m.name_ar : m.name);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    reset();
    try {
      const limits = Object.fromEntries(LIMIT_KEYS.map((k) => [k, form.limits[k] === null ? null : Number(form.limits[k])])) as PlanLimits;
      const common = {
        name: form.name.trim(),
        name_ar: form.name_ar.trim(),
        price_monthly: Number(form.price_monthly),
        price_yearly: Number(form.price_yearly),
        limits,
        module_keys: [...form.module_keys],
        is_public: form.is_public,
        sort_order: Number(form.sort_order) || 0,
      };
      const saved = plan ? await plansApi.update(plan.id, plan.updated_at, common) : await plansApi.create({ code: form.code.trim(), ...common });
      onSaved(saved);
      onClose();
    } catch (err) {
      setFromError(err);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      variant="sheet"
      size="lg"
      title={editing ? t('plans.editor.edit_title', { name: plan.name }) : t('plans.editor.new_title')}
      footer={
        <>
          <Button variant="secondary" type="button" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" form="plan-form" isLoading={busy}>
            {t('common.save')}
          </Button>
        </>
      }
    >
      <form id="plan-form" onSubmit={submit} className="space-y-ds-5" noValidate>
        {banner && <Alert variant="error">{banner}</Alert>}

        <div className="grid grid-cols-1 gap-ds-4 md:grid-cols-2">
          <Input name="code" aria-label={t('plans.code')} hint={editing ? t('plans.editor.code_locked') : t('plans.editor.code_hint')} value={form.code} disabled={editing} dir="ltr" error={fieldErrors.code} onChange={(e) => set('code', e.target.value)} />
          <Input name="sort_order" type="number" min={0} label={t('plans.editor.sort_order')} value={form.sort_order} error={fieldErrors.sort_order} onChange={(e) => set('sort_order', e.target.value)} />
          <Input name="name" label={t('plans.editor.name_en')} value={form.name} error={fieldErrors.name} onChange={(e) => set('name', e.target.value)} />
          <Input name="name_ar" label={t('plans.editor.name_ar')} dir="rtl" value={form.name_ar} error={fieldErrors.name_ar} onChange={(e) => set('name_ar', e.target.value)} />
        </div>

        <fieldset className="space-y-ds-3">
          <legend className="flex items-center gap-ds-2 text-md font-semibold text-text-primary">
            {t('plans.editor.prices')}
            <Badge variant="warning">{t('plans.placeholder')}</Badge>
          </legend>
          <div className="grid grid-cols-1 gap-ds-4 md:grid-cols-2">
            <Input name="price_monthly" type="number" min={0} step="0.01" label={t('plans.editor.price_monthly')} value={form.price_monthly} error={fieldErrors.price_monthly} onChange={(e) => set('price_monthly', e.target.value)} />
            <Input name="price_yearly" type="number" min={0} step="0.01" label={t('plans.editor.price_yearly')} value={form.price_yearly} error={fieldErrors.price_yearly} onChange={(e) => set('price_yearly', e.target.value)} />
          </div>
        </fieldset>

        <fieldset className="space-y-ds-3">
          <legend className="text-md font-semibold text-text-primary">{t('plans.editor.limits')}</legend>
          {fieldErrors.limits && <Alert variant="error">{fieldErrors.limits}</Alert>}
          {LIMIT_KEYS.map((key) => {
            const value = form.limits[key];
            return (
              <div key={key} className="flex flex-wrap items-end gap-ds-4">
                <Input
                  name={`limit_${key}`}
                  type="number"
                  min={0}
                  step={1}
                  label={t(`limits.${key}`)}
                  value={value ?? ''}
                  disabled={value === null}
                  className="min-w-40"
                  onChange={(e) => set('limits', { ...form.limits, [key]: e.target.value })}
                />
                <Toggle
                  name={`unlimited_${key}`}
                  label={t('plans.editor.unlimited')}
                  checked={value === null}
                  onChange={(on) => set('limits', { ...form.limits, [key]: on ? null : '0' })}
                />
              </div>
            );
          })}
        </fieldset>

        <fieldset className="space-y-ds-4">
          <legend className="text-md font-semibold text-text-primary">{t('plans.editor.modules')}</legend>
          {fieldErrors.module_keys && <Alert variant="error">{fieldErrors.module_keys}</Alert>}
          {grouped.map((group) => (
            <div key={group.kind} className="space-y-ds-2">
              <h3 className="text-sm font-semibold text-text-secondary">{t(`plans.editor.kinds.${group.kind}`)}</h3>
              {group.items.map((m) => (
                <div key={m.key}>
                  <Checkbox
                    name={`module_${m.key}`}
                    label={
                      <span>
                        {label(m)} <span dir="ltr" className="text-sm text-text-secondary">{m.key}</span>
                      </span>
                    }
                    checked={form.module_keys.has(m.key)}
                    disabled={m.kind === 'essential'}
                    onChange={(e) => toggleModule(m.key, e.target.checked)}
                  />
                  {m.sub_features.map((sub) => (
                    <div key={sub} className="ms-ds-6">
                      <Checkbox
                        name={`module_${sub}`}
                        label={<span dir="ltr" className="text-sm">{sub}</span>}
                        checked={form.module_keys.has(sub)}
                        onChange={(e) => toggleModule(sub, e.target.checked)}
                      />
                    </div>
                  ))}
                </div>
              ))}
            </div>
          ))}
        </fieldset>

        <Toggle name="is_public" label={t('plans.editor.is_public')} checked={form.is_public} onChange={(on) => set('is_public', on)} />
      </form>
    </Modal>
  );
}
