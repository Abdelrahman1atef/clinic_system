import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import * as encountersApi from '../../api/encounters';
import * as servicesApi from '../../api/services';
import { useFieldErrors } from '../../hooks/useFieldErrors';
import { Alert, Button, Checkbox, Input, Modal, Select, Textarea } from '../ui';

export interface ProcedureDialogProps {
  open: boolean;
  encounterId: string;
  procedure: encountersApi.Procedure | null;
  onClose: () => void;
  onSaved: (procedure: encountersApi.Procedure) => void;
}

/** Spec §9 rule 6: pick a service to snapshot name/price (overridable) or go fully custom. */
export function ProcedureDialog({ open, encounterId, procedure, onClose, onSaved }: ProcedureDialogProps) {
  const { t } = useTranslation();
  const form = useFieldErrors();
  const [saving, setSaving] = useState(false);
  const [services, setServices] = useState<servicesApi.Service[]>([]);
  const [draft, setDraft] = useState({
    service_id: '', name: '', description: '', tooth_number: '', tooth_surface: [] as string[], quantity: 1, unit_price: '', discount: '0', notes: '',
  });

  useEffect(() => {
    servicesApi.list().then((r) => setServices(r.items)).catch(() => setServices([]));
  }, []);

  useEffect(() => {
    form.reset();
    setDraft(
      procedure
        ? {
            service_id: procedure.service_id ?? '', name: procedure.name, description: procedure.description ?? '',
            tooth_number: procedure.tooth_number != null ? String(procedure.tooth_number) : '', tooth_surface: procedure.tooth_surface ?? [],
            quantity: procedure.quantity, unit_price: procedure.unit_price, discount: procedure.discount, notes: procedure.notes ?? '',
          }
        : { service_id: '', name: '', description: '', tooth_number: '', tooth_surface: [], quantity: 1, unit_price: '', discount: '0', notes: '' }
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [procedure, open]);

  const total = useMemo(() => {
    const subtotal = (Number(draft.unit_price) || 0) * (Number(draft.quantity) || 0);
    const discount = Number(draft.discount) || 0;
    return Math.max(subtotal - discount, 0).toFixed(2);
  }, [draft.unit_price, draft.quantity, draft.discount]);

  const pickService = (id: string) => {
    const service = services.find((s) => s.id === id);
    setDraft((d) => ({ ...d, service_id: id, name: service ? service.name : d.name, unit_price: service ? service.price : d.unit_price }));
  };

  const toggleSurface = (surface: string) =>
    setDraft((d) => ({ ...d, tooth_surface: d.tooth_surface.includes(surface) ? d.tooth_surface.filter((s) => s !== surface) : [...d.tooth_surface, surface] }));

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    form.reset();
    try {
      const input: encountersApi.ProcedureInput = {
        service_id: draft.service_id || undefined,
        name: draft.name || undefined,
        description: draft.description || undefined,
        tooth_number: draft.tooth_number ? Number(draft.tooth_number) : null,
        tooth_surface: draft.tooth_surface,
        quantity: Number(draft.quantity) || 1,
        unit_price: draft.unit_price,
        discount: draft.discount,
        notes: draft.notes || undefined,
      };
      const saved = procedure ? await encountersApi.updateProcedure(procedure.id, input) : await encountersApi.addProcedure(encounterId, input);
      onSaved(saved);
    } catch (err) {
      form.setFromError(err);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={procedure ? t('common.edit') : t('encounter.add_procedure')}
      size="lg"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>{t('common.cancel')}</Button>
          <Button type="submit" form="procedure-form" isLoading={saving}>{t('common.save')}</Button>
        </>
      }
    >
      <form id="procedure-form" onSubmit={submit} className="space-y-ds-4" noValidate>
        {form.banner && <Alert variant="error">{form.banner}</Alert>}
        <Select
          name="service_id"
          label={t('encounter.procedure.service')}
          value={draft.service_id}
          onChange={(e) => pickService(e.target.value)}
          options={[{ value: '', label: t('encounter.procedure.custom') }, ...services.map((s) => ({ value: s.id, label: `${s.name} (${s.price})` }))]}
        />
        <div className="grid grid-cols-1 gap-ds-4 md:grid-cols-2">
          <Input name="name" required label={t('encounter.procedure.name')} value={draft.name} error={form.fieldErrors.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} />
          <Input type="number" name="unit_price" required dir="ltr" min={0} step="0.01" label={t('encounter.procedure.unit_price')} value={draft.unit_price} error={form.fieldErrors.unit_price} onChange={(e) => setDraft({ ...draft, unit_price: e.target.value })} />
          <Input type="number" name="quantity" dir="ltr" min={1} label={t('encounter.procedure.quantity')} value={draft.quantity} error={form.fieldErrors.quantity} onChange={(e) => setDraft({ ...draft, quantity: Number(e.target.value) || 1 })} />
          <Input type="number" name="discount" dir="ltr" min={0} step="0.01" label={t('encounter.procedure.discount')} value={draft.discount} error={form.fieldErrors.discount} onChange={(e) => setDraft({ ...draft, discount: e.target.value })} />
          <Input type="number" name="tooth_number" dir="ltr" label={t('encounter.procedure.tooth_number')} value={draft.tooth_number} error={form.fieldErrors.tooth_number} onChange={(e) => setDraft({ ...draft, tooth_number: e.target.value })} />
        </div>
        <div>
          <p className="mb-ds-1 text-sm font-medium text-text">{t('encounter.procedure.tooth_surface')}</p>
          <div className="flex flex-wrap gap-ds-3">
            {encountersApi.TOOTH_SURFACES.map((surface) => (
              <Checkbox key={surface} label={surface} checked={draft.tooth_surface.includes(surface)} onChange={() => toggleSurface(surface)} />
            ))}
          </div>
        </div>
        <Textarea name="description" label={t('encounter.procedure.description')} value={draft.description} onChange={(e) => setDraft({ ...draft, description: e.target.value })} rows={2} />
        <Textarea name="notes" label={t('encounter.procedure.notes')} value={draft.notes} onChange={(e) => setDraft({ ...draft, notes: e.target.value })} rows={2} />
        <p className="text-md font-semibold text-text" data-testid="procedure-total">
          {t('encounter.procedure.total')}: <span dir="ltr">{total}</span>
        </p>
      </form>
    </Modal>
  );
}

export default ProcedureDialog;
