import { useEffect, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import * as invoicesApi from '../../api/invoices';
import * as servicesApi from '../../api/services';
import { ApiError } from '../../api/client';
import { useFieldErrors } from '../../hooks/useFieldErrors';
import { usePermissions } from '../../hooks/usePermissions';
import { Alert, Button, Input, Modal, Select, Toggle, useToast } from '../ui';
import ToothNumberInput from '../dental/ToothNumberInput';
import { useToothLabelMode } from '../../hooks/useToothLabelMode';
import { useCurrency } from '../../hooks/useCurrency';

export interface InvoiceLineDialogProps {
  open: boolean;
  invoiceId: string;
  /** The line being edited; `null` adds a new one. */
  item: invoicesApi.InvoiceItem | null;
  onClose: () => void;
  onSaved: () => void;
}

const LINE_KINDS: invoicesApi.LineKind[] = ['consultation', 'procedure', 'medication', 'other'];

interface Form {
  service_id: string;
  description: string;
  quantity: string;
  unit_price: string;
  discount: string;
  line_kind: invoicesApi.LineKind;
  tooth_number: number | null;
  vat_exempt: boolean;
}

const formOf = (item: invoicesApi.InvoiceItem | null, zero: string): Form => ({
  service_id: item?.service_id ?? '',
  description: item?.description ?? '',
  quantity: String(item?.quantity ?? 1),
  unit_price: item?.unit_price ?? zero,
  discount: item?.discount ?? zero,
  line_kind: item?.line_kind ?? 'procedure',
  tooth_number: item?.tooth_number ?? null,
  vat_exempt: item?.vat_exempt ?? false,
});

/**
 * 022 US2 (contracts/ui.md *Invoice*): add or edit one line of a draft. Picking a price-list service fills the description,
 * price, kind and VAT flag (the server fills what is left blank); the discount cannot exceed the line.
 */
export function InvoiceLineDialog({ open, invoiceId, item, onClose, onSaved }: InvoiceLineDialogProps) {
  const { t, i18n } = useTranslation();
  const units = useCurrency();
  const { can } = usePermissions();
  const toast = useToast();
  const [form, setForm] = useState<Form>(formOf(item, units.zero));
  const [services, setServices] = useState<servicesApi.Service[]>([]);
  const [saving, setSaving] = useState(false);
  // Audit 2026-10-25 CLN-02: the tooth is typed in the reader's notation ("37" in FDI is stored 18), as on the visit.
  const [toothInvalid, setToothInvalid] = useState(false);
  const [labelMode] = useToothLabelMode();
  const { fieldErrors, banner, setFromError, clearField, reset } = useFieldErrors();

  useEffect(() => {
    if (!open) return;
    reset();
    setForm(formOf(item, units.zero));
    setToothInvalid(false);
    let cancelled = false;
    servicesApi
      .list({})
      .then((r) => !cancelled && setServices(r.items))
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, item]);

  const set = <K extends keyof Form>(field: K, value: Form[K]) => {
    setForm((prev) => ({ ...prev, [field]: value }));
    clearField(field);
  };

  const pickService = (id: string) => {
    const service = services.find((s) => s.id === id);
    setForm((prev) =>
      service
        ? {
            ...prev,
            service_id: id,
            description: i18n.language === 'ar' && service.name_ar ? service.name_ar : service.name,
            unit_price: service.default_price,
            line_kind: service.line_kind ?? 'procedure',
            vat_exempt: service.vat_exempt ?? false,
          }
        : { ...prev, service_id: '' }
    );
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    reset();
    if (toothInvalid) {
      setFromError(new ApiError(400, t('errors.validation_failed'), { tooth_number: t('dental.tooth_input.invalid', { notation: t(`dental.label_mode.${labelMode}`) }) }));
      return;
    }
    setSaving(true);
    const input: invoicesApi.ItemInput = {
      description: form.description.trim() || undefined,
      service_id: form.service_id || null,
      quantity: Number(form.quantity) || 1,
      unit_price: form.unit_price === '' ? 0 : form.unit_price,
      discount: form.discount === '' ? 0 : form.discount,
      line_kind: form.line_kind,
      tooth_number: form.tooth_number,
      ...(form.service_id ? {} : { vat_exempt: form.vat_exempt }),
    };
    try {
      if (item) await invoicesApi.updateItem(item.id, input);
      else await invoicesApi.addItem(invoiceId, input);
      toast.show({ variant: 'success', message: t('invoice.line_saved') });
      onSaved();
    } catch (err) {
      setFromError(err);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={item ? t('invoice.edit_line') : t('invoice.add_line')}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>{t('common.cancel')}</Button>
          <Button type="submit" form="invoice-line-form" isLoading={saving}>{t('common.save')}</Button>
        </>
      }
    >
      <form id="invoice-line-form" onSubmit={submit} noValidate className="flex flex-col gap-ds-4">
        {banner && <Alert variant="error">{banner}</Alert>}
        <Select
          name="service_id"
          label={t('invoice.from_price_list')}
          value={form.service_id}
          error={fieldErrors.service_id}
          options={[
            { value: '', label: t('invoice.custom_line') },
            ...services.map((s) => ({ value: s.id, label: i18n.language === 'ar' && s.name_ar ? s.name_ar : s.name })),
          ]}
          onChange={(e) => pickService(e.target.value)}
        />
        <Input name="description" label={t('invoice.description')} required maxLength={255} value={form.description} error={fieldErrors.description} onChange={(e) => set('description', e.target.value)} />
        <div className="grid grid-cols-1 gap-ds-4 sm:grid-cols-3">
          <Input name="quantity" label={t('invoice.quantity')} type="number" min="1" step="1" value={form.quantity} error={fieldErrors.quantity} onChange={(e) => set('quantity', e.target.value)} />
          <Input name="unit_price" label={t('invoice.unit_price')} type="number" min="0" step={units.step} inputMode="decimal" value={form.unit_price} error={fieldErrors.unit_price} onChange={(e) => set('unit_price', e.target.value)} />
          {/* 037 (MVP v1.33 §12 rule 30): a line discount is set by Invoices Discount holders only. */}
          {can('invoices', 'discount') && (
            <Input name="discount" label={t('invoice.discount')} type="number" min="0" step={units.step} inputMode="decimal" value={form.discount} error={fieldErrors.discount} onChange={(e) => set('discount', e.target.value)} />
          )}
        </div>
        <div className="grid grid-cols-1 gap-ds-4 sm:grid-cols-2">
          <Select
            name="line_kind"
            label={t('invoice.kind')}
            value={form.line_kind}
            error={fieldErrors.line_kind}
            options={LINE_KINDS.map((k) => ({ value: k, label: t(`invoice.line_kind.${k}`) }))}
            onChange={(e) => set('line_kind', e.target.value as invoicesApi.LineKind)}
          />
          <ToothNumberInput
            label={t('invoice.tooth')}
            value={form.tooth_number}
            error={fieldErrors.tooth_number}
            onChange={(tooth, invalid) => {
              set('tooth_number', tooth);
              setToothInvalid(invalid);
            }}
          />
        </div>
        {/* 061 (owner decision 2026-10-31): a service line's tax follows its service; a line without one keeps its own flag. */}
        {form.service_id ? (
          <p className="text-sm text-text-secondary">{t('invoice.vat_follows_service')}</p>
        ) : (
          <Toggle name="vat_exempt" label={t('invoice.vat_exempt_line')} checked={form.vat_exempt} onChange={(v) => set('vat_exempt', v)} />
        )}
      </form>
    </Modal>
  );
}

export default InvoiceLineDialog;
