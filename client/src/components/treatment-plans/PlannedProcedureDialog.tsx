import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import * as treatmentPlansApi from '../../api/treatment-plans';
import * as servicesApi from '../../api/services';
import * as providersApi from '../../api/providers';
import { providerName } from '../../api/providers';
import { ApiError } from '../../api/client';
import { useFieldErrors } from '../../hooks/useFieldErrors';
import { useToothLabelMode } from '../../hooks/useToothLabelMode';
import { Alert, Button, Input, Modal, Select } from '../ui';
import { SuggestedTextarea } from '../text-suggestions/SuggestedTextarea';
import SurfacePicker from '../dental/SurfacePicker';
import ToothNumberInput from '../dental/ToothNumberInput';
import ToothNumbersInput from '../dental/ToothNumbersInput';
import PickOnChartButton from '../dental/picker/PickOnChartButton';
import ToothPickerPanel from '../dental/picker/ToothPickerPanel';
import { TEETH, isValidToothNumber, surfacesFor, surfacesOnTooth, toothLabel } from '../dental/teeth';
import { DENTAL_PROCEDURE_KINDS } from '../dental/work';
import { useCurrency } from '../../hooks/useCurrency';

export interface PlannedProcedureDialogProps {
  open: boolean;
  phaseId: string;
  /** 016 US3: the patient whose chart *Pick on chart* reads. */
  patientId?: string;
  patientDateOfBirth?: string | null;
  item: treatmentPlansApi.PlannedProcedureView | null;
  /** Prices are locked (research R6): shown disabled with a hint. */
  pricesLocked?: boolean;
  /** 013 B011-5: the plan's change control refuses content edits for this user — lock those fields. */
  contentLocked?: boolean;
  onClose: () => void;
  /** `again` (014 S011-1): *Save and add another* — the dialog stays open with a fresh form. `partial` (owner
   * 2026-10-23): some of several teeth were saved before an error — the dialog stays open for the rest. */
  onSaved: (options?: { again?: boolean; partial?: boolean }) => void;
}

/**
 * 013 B011-5: an edit sends only the fields the user changed — resending unchanged content or prices would be
 * refused on a presented/accepted plan even when only the notes, provider or date were edited.
 */
const changedItemFields = (item: treatmentPlansApi.PlannedProcedureView, input: treatmentPlansApi.ItemInput): treatmentPlansApi.ItemInput => {
  const out: treatmentPlansApi.ItemInput = {};
  if ((input.service_id ?? null) !== (item.service_id ?? null)) out.service_id = input.service_id;
  if (input.name !== undefined && input.name !== item.name) out.name = input.name;
  if ((input.tooth_number ?? null) !== (item.tooth_number ?? null)) out.tooth_number = input.tooth_number;
  if ((input.tooth_surfaces ?? []).join(',') !== item.tooth_surfaces.join(',')) out.tooth_surfaces = input.tooth_surfaces;
  if ((input.dental_kind ?? null) !== (item.dental_kind ?? null)) out.dental_kind = input.dental_kind;
  if (input.estimated_price !== undefined && input.estimated_price !== Number(item.estimated_price)) out.estimated_price = input.estimated_price;
  if (input.discount !== undefined && input.discount !== Number(item.discount)) out.discount = input.discount;
  if ((input.provider_id ?? null) !== (item.provider_id ?? null)) out.provider_id = input.provider_id;
  if ((input.notes ?? '') !== (item.notes ?? '')) out.notes = input.notes ?? '';
  return out;
};

/** T025 — add or edit a planned procedure: service picker, tooth/surfaces, kind, pricing. */
export function PlannedProcedureDialog({ open, phaseId, patientId, patientDateOfBirth, item, pricesLocked = false, contentLocked = false, onClose, onSaved }: PlannedProcedureDialogProps) {
  const { t, i18n } = useTranslation();
  const units = useCurrency();
  const form = useFieldErrors();
  const [labelMode] = useToothLabelMode();
  const [saving, setSaving] = useState(false);
  // 014 P6 (S011-1): bumped after *Save and add another* so the form starts over.
  const [resetKey, setResetKey] = useState(0);
  // 013 B010-1: the typed tooth is read in the chart's notation; an unreadable one blocks the save.
  const [toothInvalid, setToothInvalid] = useState(false);
  // 016 US3: *Pick on chart* swaps the body for the tooth picker; the form state stays in `draft`.
  const [picking, setPicking] = useState(false);
  const [services, setServices] = useState<servicesApi.Service[]>([]);
  const [providers, setProviders] = useState<providersApi.Provider[]>([]);
  const [draft, setDraft] = useState({
    service_id: '', name: '', tooth_number: '', tooth_surfaces: [] as string[],
    dental_kind: '' as treatmentPlansApi.PlannedProcedureView['dental_kind'] | '',
    estimated_price: '', discount: '0', provider_id: '', notes: '',
    // Owner 2026-10-23: a new item may name several teeth — `tooth_number` is the first, these the rest.
    more_teeth: [] as number[],
  });
  // Owner 2026-10-23: the teeth a failed multi-tooth save had already added (they leave the field).
  const [savedSome, setSavedSome] = useState<number[]>([]);

  useEffect(() => {
    servicesApi.list().then((r) => setServices(r.items)).catch(() => setServices([]));
    providersApi.list().then(setProviders).catch(() => setProviders([]));
  }, []);

  useEffect(() => {
    setPicking(false);
  }, [open]);

  useEffect(() => {
    form.reset();
    setToothInvalid(false);
    setSavedSome([]);
    setDraft(
      item
        ? {
            service_id: item.service_id ?? '', name: item.name, tooth_number: item.tooth_number != null ? String(item.tooth_number) : '',
            tooth_surfaces: item.tooth_surfaces, dental_kind: item.dental_kind ?? '', estimated_price: item.estimated_price, discount: item.discount,
            provider_id: item.provider_id ?? '', notes: item.notes ?? '', more_teeth: [],
          }
        : { service_id: '', name: '', tooth_number: '', tooth_surfaces: [], dental_kind: '', estimated_price: '', discount: '0', provider_id: '', notes: '', more_teeth: [] }
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [item, open, resetKey]);

  const pickService = (id: string) => {
    const service = services.find((s) => s.id === id);
    setDraft((d) => ({
      ...d,
      service_id: id,
      name: service ? service.name : d.name,
      estimated_price: service ? service.default_price : d.estimated_price,
      dental_kind: service ? (service.dental_kind ?? '') : d.dental_kind,
    }));
  };

  const toothNumber = Number(draft.tooth_number);
  const validTooth = draft.tooth_number !== '' && isValidToothNumber(toothNumber);
  // Owner 2026-10-23: a new item may name several teeth, added one planned procedure each.
  const multiTooth = !item;
  const chosenTeeth = validTooth ? [toothNumber, ...draft.more_teeth] : [];
  const several = chosenTeeth.length > 1;
  const labelOf = (n: number) => (TEETH.get(n) ? toothLabel(TEETH.get(n)!, labelMode) : String(n));

  const changeTooth = (value: string) => {
    const next = Number(value);
    setDraft((d) => {
      const allowed = value !== '' && isValidToothNumber(next) ? new Set<string>(surfacesFor(next)) : new Set<string>();
      return { ...d, tooth_number: value, tooth_surfaces: d.tooth_surfaces.filter((s) => allowed.has(s)) };
    });
  };

  /** The first tooth drives the form (surfaces); the rest are added alongside. */
  const changeTeeth = (list: number[]) => {
    changeTooth(list.length > 0 ? String(list[0]) : '');
    setDraft((d) => ({ ...d, more_teeth: list.slice(1) }));
  };

  const finalPrice = useMemo(() => {
    const estimated = Number(draft.estimated_price) || 0;
    const discount = Number(draft.discount) || 0;
    return units.fixed(Math.max(estimated - discount, 0));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draft.estimated_price, draft.discount, units.digits]);
  const grandPrice = units.fixed(Number(finalPrice) * Math.max(chosenTeeth.length, 1));

  const submit = (e: FormEvent) => {
    e.preventDefault();
    void save(false);
  };

  const save = async (again: boolean) => {
    form.reset();
    if (toothInvalid) {
      form.setFromError(new ApiError(400, t('errors.validation_failed'), { tooth_number: t('dental.tooth_input.invalid', { notation: t(`dental.label_mode.${labelMode}`) }) }));
      return;
    }
    setSaving(true);
    setSavedSome([]);
    const inputFor = (tooth: number | null): treatmentPlansApi.ItemInput => ({
      service_id: draft.service_id || undefined,
      name: draft.name || undefined,
      tooth_number: tooth,
      // Owner 2026-10-23: with several teeth each item takes the surfaces as that tooth has them.
      tooth_surfaces: validTooth && tooth != null ? (several ? surfacesOnTooth(tooth, draft.tooth_surfaces) : draft.tooth_surfaces) : [],
      dental_kind: validTooth && draft.dental_kind ? draft.dental_kind : null,
      estimated_price: draft.estimated_price !== '' ? Number(draft.estimated_price) : undefined,
      discount: draft.discount !== '' ? Number(draft.discount) : undefined,
      provider_id: draft.provider_id || null,
      notes: draft.notes || undefined,
    });
    const targets: (number | null)[] = several ? chosenTeeth : [draft.tooth_number ? Number(draft.tooth_number) : null];
    let done = 0;
    try {
      for (const tooth of targets) {
        if (item) await treatmentPlansApi.updateItem(item.id, changedItemFields(item, inputFor(tooth)));
        else await treatmentPlansApi.addItem(phaseId, inputFor(tooth));
        done += 1;
      }
    } catch (err) {
      if (done > 0) {
        // A retry adds only the teeth still in the field; the plan shows the ones already added.
        setSavedSome(chosenTeeth.slice(0, done));
        changeTeeth(chosenTeeth.slice(done));
        onSaved({ partial: true });
      }
      form.setFromError(err);
      setSaving(false);
      return;
    }
    setSaving(false);
    onSaved({ again });
    if (again) setResetKey((k) => k + 1);
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={item ? t('treatment_plan.dialog.item_edit_title') : t('treatment_plan.dialog.item_new_title')}
      size="lg"
      footer={
        picking ? undefined : <>
          <Button variant="secondary" onClick={onClose}>{t('common.cancel')}</Button>
          {!item && (
            <Button variant="secondary" disabled={saving} onClick={() => void save(true)}>{t('common.save_and_add_another')}</Button>
          )}
          <Button type="submit" form="planned-procedure-form" isLoading={saving}>{t('common.save')}</Button>
        </>
      }
    >
      {picking && patientId && (
        <ToothPickerPanel
          mode={multiTooth ? 'multiple' : 'single'}
          value={chosenTeeth}
          patientId={patientId}
          patientDateOfBirth={patientDateOfBirth}
          onConfirm={(picked) => {
            setToothInvalid(false);
            if (multiTooth) changeTeeth(picked);
            else changeTooth(String(picked[0]));
            setPicking(false);
          }}
          onCancel={() => setPicking(false)}
        />
      )}
      <form hidden={picking} id="planned-procedure-form" onSubmit={submit} className="space-y-ds-4" noValidate>
        {form.banner && <Alert variant="error">{form.banner}</Alert>}
        {savedSome.length > 0 && <Alert variant="info">{t('treatment_plan.dialog.saved_some', { teeth: savedSome.map(labelOf).join(', ') })}</Alert>}
        {pricesLocked && <Alert variant="info">{t('treatment_plan.hints.prices_locked')}</Alert>}
        <Select
          name="service_id"
          label={t('treatment_plan.dialog.service')}
          value={draft.service_id}
          disabled={contentLocked}
          onChange={(e) => pickService(e.target.value)}
          options={[{ value: '', label: t('treatment_plan.dialog.custom') }, ...services.map((s) => ({ value: s.id, label: `${s.name} (${s.default_price})` }))]}
        />
        <div className="grid grid-cols-1 gap-ds-4 md:grid-cols-2">
          <Input name="name" required disabled={contentLocked} label={t('encounter.procedure.name')} value={draft.name} error={form.fieldErrors.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} />
          <div className="flex items-end gap-ds-2">
            <div className="min-w-0 flex-1">
              {multiTooth ? (
                <ToothNumbersInput
                  label={t('treatment_plan.dialog.tooth_numbers')}
                  value={chosenTeeth}
                  error={form.fieldErrors.tooth_number}
                  onChange={(list, invalid) => {
                    setToothInvalid(invalid);
                    changeTeeth(list);
                  }}
                />
              ) : (
                <ToothNumberInput
                  disabled={contentLocked}
                  label={t('treatment_plan.dialog.tooth_number')}
                  value={draft.tooth_number === '' ? null : Number(draft.tooth_number)}
                  error={form.fieldErrors.tooth_number}
                  onChange={(n, invalid) => {
                    setToothInvalid(invalid);
                    changeTooth(n == null ? '' : String(n));
                  }}
                />
              )}
            </div>
            {patientId && <PickOnChartButton disabled={contentLocked} onClick={() => setPicking(true)} />}
          </div>
          <Input
            type="number" name="estimated_price" dir="ltr" min={0} step={units.step} disabled={pricesLocked}
            label={t('encounter.procedure.unit_price')} value={draft.estimated_price} error={form.fieldErrors.estimated_price}
            onChange={(e) => setDraft({ ...draft, estimated_price: e.target.value })}
          />
          <Input
            type="number" name="discount" dir="ltr" min={0} step={units.step} disabled={pricesLocked}
            label={t('treatment_plan.dialog.discount')} value={draft.discount} error={form.fieldErrors.discount}
            onChange={(e) => setDraft({ ...draft, discount: e.target.value })}
          />
        </div>
        {validTooth && contentLocked && draft.tooth_surfaces.length > 0 && (
          <p className="text-sm text-text-secondary">
            {t('encounter.procedure.tooth_surface')}: <span dir="ltr">{draft.tooth_surfaces.join(', ')}</span>
          </p>
        )}
        {validTooth && !contentLocked && (
          <div>
            <SurfacePicker
              toothNumber={toothNumber}
              value={draft.tooth_surfaces}
              onChange={(tooth_surfaces) => setDraft((d) => ({ ...d, tooth_surfaces }))}
              label={t('encounter.procedure.tooth_surface')}
              error={form.fieldErrors.tooth_surfaces}
            />
            {several && <p className="mt-ds-1 text-sm text-text-secondary">{t('encounter.procedure.surfaces_each')}</p>}
          </div>
        )}
        {validTooth && (
          <Select
            name="dental_kind"
            disabled={contentLocked}
            label={t('dental.procedure_fields.kind')}
            value={draft.dental_kind ?? ''}
            onChange={(e) => setDraft({ ...draft, dental_kind: e.target.value as treatmentPlansApi.PlannedProcedureView['dental_kind'] })}
            options={DENTAL_PROCEDURE_KINDS.map((kind) => ({ value: kind, label: t(`dental.procedure_kind.${kind}`) }))}
          />
        )}
        <Select
          name="provider_id"
          label={t('treatment_plan.provider')}
          value={draft.provider_id}
          error={form.fieldErrors.provider_id}
          onChange={(e) => setDraft({ ...draft, provider_id: e.target.value })}
          options={[{ value: '', label: '—' }, ...providers.map((p) => ({ value: p.id, label: providerName(p, i18n.language) }))]}
        />
        <SuggestedTextarea suggestions="plan_notes" name="notes" label={t('treatment_plan.notes')} value={draft.notes} onValueChange={(notes) => setDraft({ ...draft, notes })} rows={2} />
        <p className="text-md font-semibold text-text" data-testid="item-final-price">
          {t('treatment_plan.dialog.final_price')}: <span dir="ltr">{several ? t('encounter.procedure.total_teeth', { total: grandPrice, count: chosenTeeth.length, each: finalPrice }) : finalPrice}</span>
        </p>
      </form>
    </Modal>
  );
}

export default PlannedProcedureDialog;
